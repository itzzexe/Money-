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
  async publish(opts: { key: string; name: string; description: string; priceCents: number; redirectUrl: string }): Promise<StripeLink> {
    const product = await this.call<{ id: string }>("POST", "products", { name: opts.name, description: opts.description.slice(0, 4900) }, `${opts.key}-product`);
    const price = await this.call<{ id: string }>("POST", "prices", { product: product.id, unit_amount: opts.priceCents, currency: "usd" }, `${opts.key}-price`);
    const link = await this.call<{ id: string; url: string }>(
      "POST",
      "payment_links",
      {
        "line_items[0][price]": price.id,
        "line_items[0][quantity]": 1,
        "after_completion[type]": "redirect",
        "after_completion[redirect][url]": opts.redirectUrl,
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
      const res = await this.call<{ data: { id: string; payment_status: string; amount_total: number; currency: string; created: number }[]; has_more: boolean }>("GET", `checkout/sessions?${q}`);
      for (const s of res.data) {
        if (s.payment_status === "paid") out.push({ sessionId: s.id, amountCents: s.amount_total, currency: s.currency, created: s.created });
      }
      if (!res.has_more || !res.data.length) break;
      startingAfter = res.data[res.data.length - 1]!.id;
    }
    return out;
  }

  /** True when the session is a paid purchase through the given payment link. */
  async verifyPurchase(sessionId: string, linkId: string): Promise<boolean> {
    if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return false;
    try {
      const s = await this.call<{ payment_status: string; payment_link: string | null }>("GET", `checkout/sessions/${sessionId}`);
      return s.payment_status === "paid" && s.payment_link === linkId;
    } catch {
      return false;
    }
  }
}
