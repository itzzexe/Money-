// Thin client for the few Stripe endpoints the studio needs: products, prices,
// payment links and checkout sessions. The secret key comes from STRIPE_SECRET_KEY.

export interface StripeLink {
  productId: string;
  priceId: string;
  linkId: string;
  url: string;
}

export interface StripeSale {
  sessionId: string;
  amountCents: number;
  currency: string;
  created: number;
  paymentIntent: string | null;
  fields: Record<string, string>; // answers to custom fields, by key
}

interface RawSession {
  id: string;
  payment_status: string;
  amount_total: number;
  currency: string;
  created: number;
  payment_link: string | null;
  payment_intent: string | null;
  custom_fields?: { key: string; text?: { value: string | null }; dropdown?: { value: string | null } }[];
}

function toSale(s: RawSession): StripeSale {
  const fields: Record<string, string> = {};
  for (const f of s.custom_fields ?? []) fields[f.key] = (f.text?.value ?? f.dropdown?.value ?? "").toString();
  return { sessionId: s.id, amountCents: s.amount_total, currency: s.currency, created: s.created, paymentIntent: s.payment_intent, fields };
}

export interface PublishOptions {
  key: string;
  name: string;
  description: string;
  priceCents: number;
  redirectUrl: string;
  /** Pay what you want, with this minimum (cents). */
  payWhatYouWant?: { minimum: number; preset: number };
  /** One free-text question shown at checkout. */
  question?: { key: string; label: string; maxLength: number };
}

type Fetch = typeof fetch;

function form(data: Record<string, string | number | undefined>): string {
  return Object.entries(data)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join("&");
}

export class Stripe {
  private key: string;
  private fetch: Fetch;
  constructor(key: string, fetchImpl: Fetch = fetch) {
    this.key = key;
    this.fetch = fetchImpl;
  }

  static fromEnv(): Stripe | null {
    const key = process.env.STRIPE_SECRET_KEY;
    return key ? new Stripe(key) : null;
  }

  get testMode(): boolean {
    return this.key.startsWith("sk_test_") || this.key.startsWith("rk_test_");
  }

  private async call<T>(method: "GET" | "POST", path: string, body?: Record<string, string | number | undefined>, idempotencyKey?: string): Promise<T> {
    const headers: Record<string, string> = { authorization: `Bearer ${this.key}` };
    if (body) headers["content-type"] = "application/x-www-form-urlencoded";
    if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
    const res = await this.fetch(`https://api.stripe.com/v1/${path}`, { method, headers, body: body ? form(body) : undefined });
    const json = (await res.json()) as T & { error?: { message?: string } };
    if (!res.ok) throw new Error(`Stripe ${path}: ${json.error?.message ?? res.status}`);
    return json;
  }

  /** Creates a product, a one-off price and a payment link that redirects to `redirectUrl` after payment. */
  async publish(opts: PublishOptions): Promise<StripeLink> {
    const product = await this.call<{ id: string }>("POST", "products", { name: opts.name, description: opts.description.slice(0, 4900) }, `${opts.key}-product`);
    const price = await this.call<{ id: string }>(
      "POST",
      "prices",
      opts.payWhatYouWant
        ? { product: product.id, currency: "usd", "custom_unit_amount[enabled]": "true", "custom_unit_amount[minimum]": opts.payWhatYouWant.minimum, "custom_unit_amount[preset]": opts.payWhatYouWant.preset }
        : { product: product.id, unit_amount: opts.priceCents, currency: "usd" },
      `${opts.key}-price`,
    );
    const link = await this.call<{ id: string; url: string }>(
      "POST",
      "payment_links",
      {
        "line_items[0][price]": price.id,
        "line_items[0][quantity]": 1,
        "after_completion[type]": "redirect",
        "after_completion[redirect][url]": opts.redirectUrl,
        ...(opts.question
          ? {
              "custom_fields[0][key]": opts.question.key,
              "custom_fields[0][label][type]": "custom",
              "custom_fields[0][label][custom]": opts.question.label.slice(0, 50),
              "custom_fields[0][type]": "text",
              "custom_fields[0][text][maximum_length]": opts.question.maxLength,
            }
          : {}),
      },
      `${opts.key}-link`,
    );
    return { productId: product.id, priceId: price.id, linkId: link.id, url: link.url };
  }

  /** Completed, paid checkout sessions for a payment link. */
  async sales(linkId: string): Promise<StripeSale[]> {
    const out: StripeSale[] = [];
    let startingAfter: string | undefined;
    for (let page = 0; page < 20; page++) {
      const q = form({ payment_link: linkId, status: "complete", limit: 100, starting_after: startingAfter });
      const res = await this.call<{ data: RawSession[]; has_more: boolean }>("GET", `checkout/sessions?${q}`);
      for (const s of res.data) if (s.payment_status === "paid") out.push(toSale(s));
      if (!res.has_more || !res.data.length) break;
      startingAfter = res.data[res.data.length - 1]!.id;
    }
    return out;
  }

  /** The paid session, if it is a purchase through the given payment link. */
  async paidSession(sessionId: string, linkId: string): Promise<StripeSale | null> {
    if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return null;
    try {
      const s = await this.call<RawSession>("GET", `checkout/sessions/${sessionId}`);
      return s.payment_status === "paid" && s.payment_link === linkId ? toSale(s) : null;
    } catch {
      return null;
    }
  }

  /** True when the session is a paid purchase through the given payment link. */
  async verifyPurchase(sessionId: string, linkId: string): Promise<boolean> {
    return !!(await this.paidSession(sessionId, linkId));
  }

  /**
   * What actually reached the account for a payment, after Stripe's fees.
   * Null while Stripe has not settled the numbers yet.
   */
  async netOf(paymentIntent: string): Promise<{ net: number; currency: string } | null> {
    const pi = await this.call<{ latest_charge: { balance_transaction: { net: number; currency: string } | string | null } | null }>(
      "GET",
      `payment_intents/${encodeURIComponent(paymentIntent)}?expand[]=latest_charge.balance_transaction`,
    );
    const bt = pi.latest_charge?.balance_transaction;
    return bt && typeof bt === "object" ? { net: bt.net, currency: bt.currency } : null;
  }

  /** Money in the Stripe account, in cents, by currency. */
  async balance(): Promise<{ available: number; pending: number }> {
    const b = await this.call<{ available: { amount: number; currency: string }[]; pending: { amount: number; currency: string }[] }>("GET", "balance");
    const pick = (xs: { amount: number; currency: string }[]) => xs.filter((x) => x.currency === "usd").reduce((s, x) => s + x.amount, 0);
    return { available: pick(b.available), pending: pick(b.pending) };
  }

  /** Sends money from the Stripe balance to the owner's bank account on file. */
  async payout(cents: number, key: string): Promise<{ id: string; status: string; arrival_date: number }> {
    return this.call("POST", "payouts", { amount: cents, currency: "usd", description: "Agentville withdrawal" }, key);
  }

  /** Refunds a payment in full. */
  async refund(paymentIntent: string, key: string): Promise<{ id: string; status: string }> {
    return this.call("POST", "refunds", { payment_intent: paymentIntent, reason: "requested_by_customer" }, key);
  }
}
