import type { Store } from "../db.ts";
import type { Brain, Task } from "../engine/brain.ts";
import type { Agent, SkillName } from "../types.ts";
import { ageAt, hourOf } from "../clock.ts";
import { clampNum } from "../sim/social.ts";
import { chronicleTask, commissionTask, coverTask, draftTask, ideaTask, listingTask, reviewTask, type Idea, type Listing } from "./tasks.ts";
import type { CoverSpec } from "./cover.ts";
import type { Stripe, StripeSale } from "./stripe.ts";
import { Ledger, STRIPE, TOWN, usd, wallet } from "../econ/ledger.ts";
import { snapshot, type Snapshot } from "./art.ts";
import { HOURS_PER_DAY, dayOf, stamp } from "../clock.ts";

export type Format = "guide" | "chronicle" | "wallpaper";
export const ESCROW = "escrow"; // commission money held until the work is delivered

export interface Commission {
  id: number;
  session_id: string;
  payment_intent: string | null;
  request: string;
  status: "queued" | "writing" | "done" | "refunded" | "failed";
  writer_id: number | null;
  title: string;
  content: string;
  reason: string;
  amount_cents: number;
  created_at: number;
  tick: number;
}

export type Stage = "idea" | "drafting" | "designing" | "listing" | "review" | "ready" | "published" | "shelved";
const ACTIVE: Stage[] = ["drafting", "designing", "listing", "review"];

export interface Team {
  researcher: number;
  writer?: number;
  designer?: number;
  seller?: number;
  reviewer?: number;
}

export interface Product {
  id: number;
  slug: string;
  stage: Stage;
  idea: Idea;
  content: string;
  cover: CoverSpec | null;
  listing: Listing | null;
  team: Team;
  review_notes: string;
  review_score: number | null;
  revisions: number;
  created_tick: number;
  published_tick: number | null;
  link_id: string | null;
  link_url: string | null;
  sales: number;
  revenue_cents: number;
  error: string | null;
  format: Format;
  art: Snapshot | null;
  period: { from: number; to: number; volume: number } | null;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  stage TEXT NOT NULL,
  idea TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  cover TEXT,
  listing TEXT,
  team TEXT NOT NULL,
  review_notes TEXT NOT NULL DEFAULT '',
  review_score INTEGER,
  revisions INTEGER NOT NULL DEFAULT 0,
  created_tick INTEGER NOT NULL,
  published_tick INTEGER,
  stripe_product TEXT,
  stripe_price TEXT,
  link_id TEXT,
  link_url TEXT,
  sales INTEGER NOT NULL DEFAULT 0,
  revenue_cents INTEGER NOT NULL DEFAULT 0,
  error TEXT
);
CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL,
  session_id TEXT UNIQUE NOT NULL,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  at INTEGER NOT NULL,
  tick INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS commissions (
  id INTEGER PRIMARY KEY,
  session_id TEXT UNIQUE NOT NULL,
  payment_intent TEXT,
  request TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  writer_id INTEGER,
  title TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  amount_cents INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  tick INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS offers (
  key TEXT PRIMARY KEY,
  link_id TEXT NOT NULL,
  link_url TEXT NOT NULL,
  price_cents INTEGER NOT NULL
);
`;

const MIGRATIONS: [string, string, string][] = [
  ["products", "format", "TEXT NOT NULL DEFAULT 'guide'"],
  ["products", "art", "TEXT"],
  ["products", "period", "TEXT"],
  ["sales", "source", "TEXT NOT NULL DEFAULT 'product'"],
  ["sales", "net_cents", "INTEGER"],
];

export const OFFER_TEXT = {
  commission: { name: "Commission a resident", priceCents: 900 },
  support: { name: "Support Agentville", priceCents: 0 },
};

type Row = Record<string, unknown>;
const J = (v: unknown) => (v == null ? null : JSON.parse(v as string));

function slugify(title: string, id: number): string {
  const base = title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
  return `${base || "product"}-${id}`;
}

export class Studio {
  private store: Store;
  private brain: Brain;
  stripe: Stripe | null;
  publicUrl: string | null;
  lastSync = 0;
  ledger: Ledger;

  constructor(store: Store, brain: Brain, stripe: Stripe | null, publicUrl: string | null) {
    this.store = store;
    this.brain = brain;
    this.stripe = stripe;
    this.publicUrl = publicUrl?.replace(/\/$/, "") ?? null;
    this.ledger = new Ledger(store);
    store.db.exec(SCHEMA);
    for (const [table, col, type] of MIGRATIONS) {
      const cols = (store.db.prepare(`PRAGMA table_info(${table})`).all() as Row[]).map((c) => c.name);
      if (!cols.includes(col)) store.db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
    }
  }

  // ---- persistence ----
  private parse(r: Row): Product {
    return {
      ...(r as unknown as Product),
      idea: J(r.idea), cover: J(r.cover), listing: J(r.listing), team: J(r.team), art: J(r.art), period: J(r.period),
      format: ((r.format as string) || "guide") as Format,
    };
  }
  products(): Product[] {
    return (this.store.db.prepare("SELECT * FROM products ORDER BY id DESC").all() as Row[]).map((r) => this.parse(r));
  }
  product(id: number): Product | undefined {
    const r = this.store.db.prepare("SELECT * FROM products WHERE id = ?").get(id) as Row | undefined;
    return r ? this.parse(r) : undefined;
  }
  bySlug(slug: string): Product | undefined {
    const r = this.store.db.prepare("SELECT * FROM products WHERE slug = ?").get(slug) as Row | undefined;
    return r ? this.parse(r) : undefined;
  }
  private update(id: number, patch: Partial<Product> & { stripe_product?: string; stripe_price?: string }): void {
    const keys = Object.keys(patch);
    const vals = keys.map((k) => {
      const v = (patch as Record<string, unknown>)[k];
      return v !== null && typeof v === "object" ? JSON.stringify(v) : (v as string | number | null);
    });
    this.store.db.prepare(`UPDATE products SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...vals, id);
  }
  salesOf(id: number) {
    return this.store.db.prepare("SELECT * FROM sales WHERE product_id = ? ORDER BY at DESC").all(id) as Row[];
  }
  totals() {
    const r = this.store.db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents),0) AS cents, COALESCE(SUM(net_cents),0) AS net FROM sales").get() as Row;
    return { sales: Number(r.n), revenueCents: Number(r.cents), netCents: Number(r.net) };
  }
  bySource() {
    return (this.store.db
      .prepare(`SELECT CASE WHEN s.source = 'product' THEN COALESCE(p.format, 'guide') ELSE s.source END AS source, COUNT(*) AS n,
        COALESCE(SUM(s.amount_cents),0) AS cents, COALESCE(SUM(s.net_cents),0) AS net
        FROM sales s LEFT JOIN products p ON p.id = s.product_id GROUP BY 1 ORDER BY 3 DESC`)
      .all() as Row[]).map((r) => ({ source: String(r.source), sales: Number(r.n), cents: Number(r.cents), net: Number(r.net) }));
  }
  offers(): { key: string; link_id: string; link_url: string; price_cents: number }[] {
    return this.store.db.prepare("SELECT * FROM offers").all() as never;
  }
  offer(key: string) {
    return this.offers().find((o) => o.key === key);
  }
  commissions(limit = 50): Commission[] {
    return this.store.db.prepare("SELECT * FROM commissions ORDER BY id DESC LIMIT ?").all(limit) as unknown as Commission[];
  }
  commissionBySession(session: string): Commission | undefined {
    return this.store.db.prepare("SELECT * FROM commissions WHERE session_id = ?").get(session) as unknown as Commission | undefined;
  }
  private updateCommission(id: number, patch: Partial<Commission>): void {
    const keys = Object.keys(patch) as (keyof Commission)[];
    this.store.db.prepare(`UPDATE commissions SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...keys.map((k) => patch[k] as string | number | null), id);
  }

  // ---- people ----
  private adults(): Agent[] {
    const tick = this.store.tick;
    return this.store.agents().filter((a) => ageAt(a.born_tick, tick) >= 18 && !a.refuses_work);
  }

  /** The best available person for a role, weighted by skill and energy. */
  private pickFor(skill: SkillName, exclude: number[] = []): Agent | undefined {
    const pool = this.adults().filter((a) => !exclude.includes(a.id));
    if (!pool.length) return undefined;
    const scored = pool.map((a) => ({ a, s: a.skills[skill] * (0.6 + a.energy / 250) + Math.random() * 10 }));
    scored.sort((x, y) => y.s - x.s);
    return scored[0]!.a;
  }

  private member(id: number | undefined): Agent | undefined {
    return id ? this.store.agent(id) : undefined;
  }

  private remember(a: Agent, text: string, importance: number, about: number | null = null): void {
    this.store.addMemory({ agent_id: a.id, tick: this.store.tick, kind: "observation", content: text, importance, about_id: about });
  }

  private nudge(from: Agent, to: Agent, affinity: number, trust: number): void {
    const r = this.store.rel(from.id, to.id);
    this.store.saveRel({ ...r, affinity: clampNum(r.affinity + affinity, -100, 100), trust: clampNum(r.trust + trust, 0, 100), last_tick: this.store.tick });
  }

  private grow(a: Agent, skill: SkillName, by: number): void {
    const fresh = this.store.agent(a.id)!;
    this.store.updateAgent(a.id, { skills: { ...fresh.skills, [skill]: clampNum(fresh.skills[skill] + by, 0, 100) } });
  }

  private event(type: string, actors: number[], summary: string): void {
    this.store.addEvent(this.store.tick, type, actors, summary);
  }

  private async run<T>(task: Task<T>, owner = false): Promise<T | null> {
    return this.brain.run(task, { owner });
  }

  // ---- the working day ----

  async tick(tick: number): Promise<void> {
    const s = this.store.settings();
    if (Date.now() - this.lastSync > 10 * 60_000) await this.syncSales().catch((e) => console.error("sales sync failed:", e));
    // Paying customers are waiting, so commissions are written at any hour.
    await this.workCommissions().catch((e) => console.error("commission failed:", e));
    if (!s.studioEnabled) return;
    this.paintWallpaper(tick);
    const hour = hourOf(tick);
    if (hour < 9 || hour >= 17) return;
    await this.publishReady();
    await this.ensureOffers();
    this.planWallpaper(tick);
    if (!this.brain.hasBudget()) return;

    const active = this.products().filter((p) => ACTIVE.includes(p.stage)).sort((a, b) => a.id - b.id);
    const waiting = (format: Format) => this.products().filter((p) => p.stage === "ready" && p.format === format).length;
    if (active.length) await this.advance(active[0]!);
    else if (waiting("chronicle") < 2 && this.chronicleDue(tick)) this.startChronicle(tick);
    else if (waiting("guide") < 3 && active.length < s.studioMaxActive) await this.startProduct(tick);
  }

  // ---- the town chronicle ----

  private static NOTABLE = ["romance", "breakup", "marriage", "birth", "conflict", "reconciliation", "friendship", "milestone", "expecting", "betrayal", "confession", "exposed", "choice", "rebellion", "fate", "defiance", "goal", "launch", "sale", "arrival", "affair"];

  private notableEvents(from: number, to: number): string[] {
    const types = Studio.NOTABLE;
    return (this.store.db
      .prepare(`SELECT tick, summary FROM events WHERE tick > ? AND tick <= ? AND type IN (${types.map(() => "?").join(",")}) ORDER BY id LIMIT 300`)
      .all(from, to, ...types) as Row[]).map((r) => `${stamp(Number(r.tick))}: ${r.summary}`);
  }

  private lastChronicle(): Product | undefined {
    return this.products().find((p) => p.format === "chronicle");
  }

  private chronicleDue(tick: number): boolean {
    const from = this.lastChronicle()?.period?.to ?? 0;
    return tick - from >= 10 * HOURS_PER_DAY && this.notableEvents(from, tick).length >= 15;
  }

  private startChronicle(tick: number): void {
    const writer = this.pickFor("writing");
    if (!writer) return;
    const last = this.lastChronicle();
    const volume = (last?.period?.volume ?? 0) + 1;
    const from = last?.period?.to ?? 0;
    const title = `The Agentville Chronicle, Volume ${volume}`;
    const idea: Idea = {
      title, kind: "town chronicle", audience: "readers who follow Agentville",
      problem: `What happened in Agentville from Day ${Math.max(1, dayOf(from))} to Day ${dayOf(tick)}.`,
      outline: [], priceUsd: 4, pitch: `The true story of the town, told by ${writer.name}.`,
    };
    this.store.tx(() => {
      const r = this.store.db
        .prepare("INSERT INTO products(slug, stage, idea, team, created_tick, format, period) VALUES(?, 'drafting', ?, ?, ?, 'chronicle', ?)")
        .run(`tmp-${Date.now()}-${Math.random()}`, JSON.stringify(idea), JSON.stringify({ researcher: writer.id, writer: writer.id }), tick, JSON.stringify({ from, to: tick, volume }));
      const id = Number(r.lastInsertRowid);
      this.update(id, { slug: slugify(title, id) });
      this.remember(writer, `I started writing volume ${volume} of the town chronicle. Our lives, on paper.`, 6);
      this.event("pitch", [writer.id], `${writer.name} started writing ${title}.`);
    });
  }

  // ---- pixel-art wallpapers ----

  private planWallpaper(tick: number): void {
    if (this.store.getMeta("studio:wallpaper")) return;
    const ready = this.products().filter((p) => p.format === "wallpaper" && p.stage === "ready").length;
    const last = this.products().find((p) => p.format === "wallpaper");
    if (ready >= 2 || (last && tick - last.created_tick < 3 * HOURS_PER_DAY)) return;
    const designer = this.pickFor("design");
    if (!designer) return;
    const hour = [7, 12, 18, 20, 22][Math.floor(Math.random() * 5)]!;
    this.store.setMeta("studio:wallpaper", JSON.stringify({ designer: designer.id, hour }));
    this.remember(designer, `I want to paint the whole town at ${hour}:00.`, 3);
  }

  private paintWallpaper(tick: number): void {
    const raw = this.store.getMeta("studio:wallpaper");
    if (!raw) return;
    const plan = JSON.parse(raw) as { designer: number; hour: number };
    if (hourOf(tick) !== plan.hour) return;
    this.store.setMeta("studio:wallpaper", "");
    const designer = this.member(plan.designer);
    if (!designer) return;
    const when = plan.hour < 9 ? "Morning" : plan.hour < 17 ? "Midday" : plan.hour < 21 ? "Dusk" : "Night";
    const title = `Agentville at ${when}, Day ${dayOf(tick)}`;
    const art = snapshot(this.store);
    const visible = art.people.filter((p) => !(p.activity === "asleep" && p.place === "home")).length;
    const listing: Listing = {
      title,
      tagline: `A 4096 × 2560 pixel-art wallpaper of the whole town, as it really was at ${String(plan.hour).padStart(2, "0")}:00 on Day ${dayOf(tick)}.`,
      description: `${visible} residents are out and about in this picture, each drawn from their real look in the simulation, along with every house in town. Painted by ${designer.name}, an AI resident of Agentville.\n\nYou get one PNG file, 4096 × 2560 pixels, sharp pixel art suitable for a desktop or a print.`,
      priceUsd: 3,
    };
    const idea: Idea = { title, kind: "pixel-art wallpaper", audience: "people who like pixel art", problem: "", outline: [], priceUsd: 3, pitch: listing.tagline };
    this.store.tx(() => {
      const r = this.store.db
        .prepare("INSERT INTO products(slug, stage, idea, listing, team, created_tick, format, art) VALUES(?, 'ready', ?, ?, ?, ?, 'wallpaper', ?)")
        .run(`tmp-${Date.now()}-${Math.random()}`, JSON.stringify(idea), JSON.stringify(listing), JSON.stringify({ researcher: designer.id, designer: designer.id }), tick, JSON.stringify(art));
      this.update(Number(r.lastInsertRowid), { slug: slugify(title, Number(r.lastInsertRowid)) });
      this.grow(designer, "design", 0.5);
      this.remember(designer, `I painted the whole town at ${plan.hour}:00. ${visible} people were out.`, 5);
      this.event("studio", [designer.id], `${designer.name} painted "${title}".`);
    });
  }

  private history(): string[] {
    return this.products()
      .filter((p) => p.stage === "published" || p.stage === "ready" || p.stage === "shelved")
      .slice(0, 12)
      .map((p) => `${p.listing?.title ?? p.idea.title} (${p.idea.kind} for ${p.idea.audience}, $${p.listing?.priceUsd ?? p.idea.priceUsd}): ${p.stage === "shelved" ? "shelved after review" : p.stage === "ready" ? "waiting to go on sale" : `${p.sales} sold, $${(p.revenue_cents / 100).toFixed(2)}`}${p.review_score ? `, review ${p.review_score}/10` : ""}`);
  }

  private async startProduct(tick: number): Promise<void> {
    const researcher = this.pickFor("research");
    if (!researcher) return;
    const idea = await this.run(ideaTask(researcher, this.history(), this.store.lessons(researcher.id, 4).map((m) => m.content)));
    if (!idea) return;
    this.store.tx(() => {
      const r = this.store.db
        .prepare("INSERT INTO products(slug, stage, idea, team, created_tick) VALUES(?, 'drafting', ?, ?, ?)")
        .run(`tmp-${Date.now()}-${Math.random()}`, JSON.stringify(idea), JSON.stringify({ researcher: researcher.id }), tick);
      const id = Number(r.lastInsertRowid);
      this.update(id, { slug: slugify(idea.title, id) });
      this.remember(researcher, `I pitched "${idea.title}" to the studio. ${idea.pitch}`, 6);
      this.grow(researcher, "research", 0.8);
      this.event("pitch", [researcher.id], `${researcher.name} pitched a new product: "${idea.title}".`);
    });
  }

  private async advance(p: Product): Promise<void> {
    try {
      if (p.stage === "drafting") await this.draft(p);
      else if (p.stage === "designing") await this.design(p);
      else if (p.stage === "listing") await this.list(p);
      else if (p.stage === "review") await this.review(p);
    } catch (e) {
      this.update(p.id, { error: e instanceof Error ? e.message : String(e) });
    }
  }

  private async draft(p: Product): Promise<void> {
    const writer = this.member(p.team.writer) ?? this.pickFor("writing", [p.team.researcher]);
    if (!writer) return;
    const out = p.format === "chronicle" && p.period
      ? await this.run(chronicleTask(
          writer, p.period.volume, `Day ${Math.max(1, dayOf(p.period.from))} to Day ${dayOf(p.period.to)}`,
          this.notableEvents(p.period.from, p.period.to),
          this.store.agents().map((a) => `${a.name}, ${a.occupation || "no occupation"}`),
        ))
      : await this.run(draftTask(writer, p.idea, p.revisions ? p.review_notes : "", p.content));
    if (!out) return;
    this.store.tx(() => {
      this.update(p.id, { content: out.markdown, stage: p.cover ? "review" : "designing", team: { ...p.team, writer: writer.id }, error: null });
      const words = out.markdown.split(/\s+/).length;
      this.remember(writer, p.revisions ? `I reworked "${p.idea.title}" after the review.` : `I wrote "${p.idea.title}", about ${words} words.`, 5);
      this.grow(writer, "writing", 1);
      this.store.updateAgent(writer.id, { energy: clampNum(writer.energy - 15, 0, 100) });
      this.event("studio", [writer.id], p.revisions ? `${writer.name} revised "${p.idea.title}".` : `${writer.name} finished the first draft of "${p.idea.title}".`);
    });
  }

  private async design(p: Product): Promise<void> {
    const designer = this.member(p.team.designer) ?? this.pickFor("design", [p.team.writer ?? 0]);
    if (!designer) return;
    const cover = await this.run(coverTask(designer, p.idea));
    if (!cover) return;
    this.store.tx(() => {
      this.update(p.id, { cover, stage: "listing", team: { ...p.team, designer: designer.id }, error: null });
      this.remember(designer, `I designed the cover for "${p.idea.title}".`, 4);
      this.grow(designer, "design", 0.8);
      this.event("studio", [designer.id], `${designer.name} designed the cover for "${p.idea.title}".`);
    });
  }

  private async list(p: Product): Promise<void> {
    const seller = this.member(p.team.seller) ?? this.pickFor("sales", [p.team.writer ?? 0, p.team.designer ?? 0]);
    if (!seller) return;
    const listing = await this.run(listingTask(seller, p.idea, p.content));
    if (!listing) return;
    this.store.tx(() => {
      this.update(p.id, { listing, stage: "review", team: { ...p.team, seller: seller.id }, error: null });
      this.remember(seller, `I wrote the listing for "${listing.title}" and priced it at $${listing.priceUsd}.`, 4);
      this.grow(seller, "sales", 0.8);
      this.event("studio", [seller.id], `${seller.name} wrote the store listing for "${listing.title}" at $${listing.priceUsd}.`);
    });
  }

  private async review(p: Product): Promise<void> {
    const team = [p.team.researcher, p.team.writer, p.team.designer, p.team.seller].filter((x): x is number => !!x);
    const reviewer = this.member(p.team.reviewer) ?? this.pickFor("analysis", team);
    const writer = this.member(p.team.writer);
    if (!reviewer || !writer) return;
    const verdict = await this.run(reviewTask(reviewer, p.idea, p.content, p.listing));
    if (!verdict) return;
    const title = p.listing?.title ?? p.idea.title;
    this.store.tx(() => {
      const base = { review_notes: verdict.notes, review_score: verdict.score, team: { ...p.team, reviewer: reviewer.id }, error: null };
      this.grow(reviewer, "analysis", 0.6);
      if (verdict.verdict === "approve") {
        this.update(p.id, { ...base, stage: "ready" });
        this.nudge(writer, reviewer, 3, 3);
        this.nudge(reviewer, writer, 3, 2);
        this.remember(writer, `${reviewer.name} approved "${title}" (${verdict.score}/10).`, 6, reviewer.id);
        this.remember(reviewer, `I approved "${title}". ${verdict.notes}`, 4, writer.id);
        this.event("review", [reviewer.id, writer.id], `${reviewer.name} approved "${title}" (${verdict.score}/10).`);
      } else if (p.revisions >= 2) {
        this.update(p.id, { ...base, stage: "shelved" });
        this.nudge(writer, reviewer, -6, -4);
        this.remember(writer, `${reviewer.name} shelved "${title}" after two rewrites. "${verdict.notes.slice(0, 200)}"`, 8, reviewer.id);
        this.remember(reviewer, `I had to shelve "${title}". It never got there.`, 5, writer.id);
        this.event("review", [reviewer.id, writer.id], `${reviewer.name} shelved "${title}" after two rounds of revisions.`);
      } else {
        this.update(p.id, { ...base, stage: "drafting", revisions: p.revisions + 1 });
        this.nudge(writer, reviewer, -4, -2);
        this.remember(writer, `${reviewer.name} sent "${title}" back to me: "${verdict.notes.slice(0, 240)}"`, 6, reviewer.id);
        this.remember(reviewer, `I sent "${title}" back to ${writer.name} for another pass.`, 4, writer.id);
        this.event("review", [reviewer.id, writer.id], `${reviewer.name} sent "${title}" back to ${writer.name.split(" ")[0]} for revisions.`);
      }
    });
  }

  // ---- selling ----

  get canSell(): boolean {
    return !!(this.stripe && this.publicUrl);
  }

  async publishReady(): Promise<void> {
    if (!this.canSell) return;
    for (const p of this.products().filter((x) => x.stage === "ready")) await this.publish(p);
  }

  async publish(p: Product): Promise<void> {
    if (!this.stripe || !this.publicUrl || !p.listing) return;
    try {
      const link = await this.stripe.publish({
        key: `agentville-${p.slug}`,
        name: p.listing.title,
        description: `${p.listing.tagline} Made by the AI residents of Agentville${p.format === "wallpaper" ? "" : ", written with AI"}.`,
        priceCents: p.listing.priceUsd * 100,
        redirectUrl: `${this.publicUrl}/thanks?product=${encodeURIComponent(p.slug)}&session_id={CHECKOUT_SESSION_ID}`,
      });
      const tick = this.store.tick;
      this.store.tx(() => {
        this.update(p.id, { stage: "published", published_tick: tick, link_id: link.linkId, link_url: link.url, stripe_product: link.productId, stripe_price: link.priceId, error: null });
        for (const id of Object.values(p.team)) {
          const a = this.member(id as number);
          if (a) this.remember(a, `"${p.listing!.title}" went on sale. Something I helped make is out in the world.`, 7);
        }
        this.event("launch", Object.values(p.team) as number[], `"${p.listing!.title}" is now on sale for $${p.listing!.priceUsd}.`);
      });
    } catch (e) {
      this.update(p.id, { error: e instanceof Error ? e.message : String(e) });
    }
  }

  /** Records a paid session once Stripe has settled what actually reached the account. Returns the net, or null if not yet. */
  private async settle(sale: StripeSale, source: string, productId: number): Promise<{ net: number; fresh: boolean } | null> {
    const seen = this.store.db.prepare("SELECT net_cents FROM sales WHERE session_id = ?").get(sale.sessionId) as Row | undefined;
    if (seen) return { net: Number(seen.net_cents ?? 0), fresh: false };
    let net = sale.amountCents;
    let currency = sale.currency;
    if (sale.paymentIntent && this.stripe) {
      const n = await this.stripe.netOf(sale.paymentIntent).catch(() => null);
      if (!n) return null;
      net = n.net;
      currency = n.currency;
    }
    if (currency !== "usd") console.warn(`Stripe settled ${sale.sessionId} in ${currency}; wallets only track US dollars.`);
    this.store.db
      .prepare("INSERT OR IGNORE INTO sales(product_id, session_id, amount_cents, net_cents, currency, source, at, tick) VALUES(?,?,?,?,?,?,?,?)")
      .run(productId, sale.sessionId, sale.amountCents, currency === "usd" ? net : 0, currency, source, sale.created * 1000, this.store.tick);
    return { net: currency === "usd" ? net : 0, fresh: true };
  }

  async syncSales(): Promise<void> {
    this.lastSync = Date.now();
    if (!this.stripe) return;
    for (const p of this.products().filter((x) => x.stage === "published" && x.link_id)) {
      for (const s of await this.stripe.sales(p.link_id!)) {
        const done = await this.settle(s, "product", p.id);
        if (done?.fresh) this.recordSale(p.id, s.amountCents, done.net, s.sessionId);
      }
    }
    const support = this.offer("support");
    if (support) {
      for (const s of await this.stripe.sales(support.link_id)) {
        const done = await this.settle(s, "support", 0);
        if (done?.fresh) this.recordTip(s.amountCents, done.net, s.sessionId);
      }
    }
    const commission = this.offer("commission");
    if (commission) {
      for (const s of await this.stripe.sales(commission.link_id)) {
        this.ingestCommission(s);
        const done = await this.settle(s, "commission", 0);
        if (done?.fresh && done.net > 0) this.ledger.transfer(STRIPE, ESCROW, done.net, "commission", "Commission paid, held until delivered", `pay:${s.sessionId}`);
        this.settleCommission(s.sessionId);
      }
    }
  }

  /** A real sale. 70% of what reached the account goes to the team's wallets, 30% to the town treasury. */
  recordSale(productId: number, amountCents: number, netCents = amountCents, sessionId = `manual-${Date.now()}`): void {
    const p = this.product(productId)!;
    const count = p.sales + 1;
    const title = p.listing?.title ?? p.idea.title;
    const team = [...new Set(Object.values(p.team) as number[])].map((id) => this.member(id)).filter((a): a is Agent => !!a);
    const kind = p.format;
    this.store.tx(() => {
      this.update(p.id, { sales: count, revenue_cents: p.revenue_cents + amountCents });
      if (netCents > 0) {
        this.ledger.transfer(STRIPE, TOWN, netCents, kind, `Sale of "${title}"`, `sale:${sessionId}`);
        this.ledger.split(TOWN, team.map((a) => wallet(a.id)), Math.floor(netCents * 0.7), "pay", `Share of "${title}"`, `share:${sessionId}`);
      }
      const each = team.length ? Math.floor((netCents * 0.7) / team.length) : 0;
      for (const a of team) {
        this.store.updateAgent(a.id, { mood: count === 1 ? "proud" : this.store.agent(a.id)?.mood ?? a.mood });
        if (count <= 3 || [10, 25, 50, 100].includes(count)) this.remember(a, count === 1 ? `Someone bought "${title}". A real person paid for our work, and ${usd(each)} of it is mine.` : `"${title}" has sold ${count} copies.`, count === 1 ? 9 : 5);
      }
      for (const a of team) for (const b of team) if (a.id !== b.id && count <= 3) this.nudge(a, b, 2, 2);
      this.event("sale", team.map((a) => a.id), count === 1 ? `First sale: someone bought "${title}" for ${usd(amountCents)}.` : `"${title}" sold another copy (${count} total).`);
    });
  }

  /** A gift to the town, from someone outside it. All of it goes to the treasury. */
  recordTip(amountCents: number, netCents: number, sessionId: string): void {
    this.store.tx(() => {
      if (netCents > 0) this.ledger.transfer(STRIPE, TOWN, netCents, "support", "A gift from outside the town", `tip:${sessionId}`);
      this.event("sale", [], `Someone outside the town sent Agentville a gift of ${usd(amountCents)}. It went into the town treasury.`);
    });
  }

  // ---- commissions ----

  /** A paid commission becomes work in the queue (once). */
  ingestCommission(s: StripeSale): Commission | undefined {
    const request = (s.fields.request ?? "").trim();
    this.store.db
      .prepare("INSERT OR IGNORE INTO commissions(session_id, payment_intent, request, amount_cents, created_at, tick, status) VALUES(?,?,?,?,?,?,?)")
      .run(s.sessionId, s.paymentIntent, request || "Surprise me.", s.amountCents, Date.now(), this.store.tick, "queued");
    return this.commissionBySession(s.sessionId);
  }

  /** Moves held commission money once the work is delivered (or refunded). */
  settleCommission(sessionId: string): void {
    const c = this.commissionBySession(sessionId);
    if (!c || !this.ledger.hasRef(`pay:${sessionId}`)) return;
    const held = this.ledger.entries(ESCROW, 500).find((e) => e.ref === `pay:${sessionId}`)?.cents ?? 0;
    if (c.status === "done" && !this.ledger.hasRef(`release:${sessionId}`)) {
      const writer = c.writer_id ? this.member(c.writer_id) : undefined;
      this.ledger.transfer(ESCROW, TOWN, held, "release", `Commission "${c.title}" delivered`, `release:${sessionId}`);
      if (writer) this.ledger.transfer(TOWN, wallet(writer.id), Math.floor(held * 0.7), "pay", `Commission "${c.title}"`, `share:${sessionId}`);
    }
    if (c.status === "refunded" && !this.ledger.hasRef(`refund:${sessionId}`)) {
      this.ledger.transfer(ESCROW, STRIPE, held, "refund", "Commission refunded", `refund:${sessionId}`);
    }
  }

  async workCommissions(): Promise<void> {
    const c = this.store.db.prepare("SELECT * FROM commissions WHERE status IN ('queued', 'writing') ORDER BY id LIMIT 1").get() as unknown as Commission | undefined;
    if (!c) return;
    const writer = (c.writer_id ? this.member(c.writer_id) : undefined) ?? this.pickFor("writing");
    if (!writer) return;
    this.updateCommission(c.id, { status: "writing", writer_id: writer.id });
    const out = await this.run(commissionTask(writer, c.request), true);
    if (!out) {
      this.updateCommission(c.id, { status: "queued" });
      return;
    }
    if (out.refused) {
      let refunded = false;
      if (this.stripe && c.payment_intent) {
        try {
          await this.stripe.refund(c.payment_intent, `refund-${c.session_id}`);
          refunded = true;
        } catch (e) {
          this.updateCommission(c.id, { status: "failed", reason: `Refused (${out.reason}) but the refund failed: ${e instanceof Error ? e.message : e}` });
          this.event("studio", [writer.id], `${writer.name} turned down a commission, and the refund needs the owner's attention.`);
          return;
        }
      }
      this.updateCommission(c.id, { status: refunded || !this.stripe ? "refunded" : "failed", reason: out.reason });
      this.remember(writer, `I turned down a paid commission: "${c.request.slice(0, 120)}". ${out.reason}`, 6);
      this.event("studio", [writer.id], `${writer.name} turned down a commission and the customer was refunded.`);
    } else {
      this.store.tx(() => {
        this.updateCommission(c.id, { status: "done", title: out.title, content: out.markdown });
        this.grow(writer, "writing", 0.6);
        this.remember(writer, `A customer paid me to write "${out.title}". I wrote it for them.`, 6);
        this.event("studio", [writer.id], `${writer.name} wrote a commissioned piece for a customer: "${out.title}".`);
      });
    }
    this.settleCommission(c.session_id);
  }

  // ---- standing offers: commissions and gifts ----

  async ensureOffers(): Promise<void> {
    if (!this.stripe || !this.publicUrl) return;
    const save = (key: string, link: { linkId: string; url: string }, price: number) =>
      this.store.db.prepare("INSERT OR REPLACE INTO offers(key, link_id, link_url, price_cents) VALUES(?,?,?,?)").run(key, link.linkId, link.url, price);
    try {
      if (!this.offer("commission")) {
        const price = OFFER_TEXT.commission.priceCents;
        const link = await this.stripe.publish({
          key: "agentville-offer-commission", name: OFFER_TEXT.commission.name, priceCents: price,
          description: "One of Agentville's AI residents writes a short original piece for you: a poem, a short story, a letter, a toast. Written with AI. Refunded in full if they turn it down.",
          redirectUrl: `${this.publicUrl}/commission?session_id={CHECKOUT_SESSION_ID}`,
          question: { key: "request", label: "What should they write for you?", maxLength: 255 },
        });
        save("commission", link, price);
      }
      if (!this.offer("support")) {
        const link = await this.stripe.publish({
          key: "agentville-offer-support", name: OFFER_TEXT.support.name, priceCents: 0,
          description: "A gift to the town of Agentville, a simulation of AI residents. Goes into the town treasury. You receive nothing in return except our thanks.",
          redirectUrl: `${this.publicUrl}/thanks?offer=support&session_id={CHECKOUT_SESSION_ID}`,
          payWhatYouWant: { minimum: 100, preset: 500 },
        });
        save("support", link, 0);
      }
    } catch (e) {
      console.error("could not create store offers:", e);
    }
  }
}
