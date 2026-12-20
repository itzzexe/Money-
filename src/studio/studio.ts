import type { Store } from "../db.ts";
import type { Brain, Task } from "../engine/brain.ts";
import type { Agent, SkillName } from "../types.ts";
import { ageAt, hourOf } from "../clock.ts";
import { clampNum } from "../sim/social.ts";
import { coverTask, draftTask, ideaTask, listingTask, reviewTask, type Idea, type Listing } from "./tasks.ts";
import type { CoverSpec } from "./cover.ts";
import type { Stripe } from "./stripe.ts";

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
`;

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

  constructor(store: Store, brain: Brain, stripe: Stripe | null, publicUrl: string | null) {
    this.store = store;
    this.brain = brain;
    this.stripe = stripe;
    this.publicUrl = publicUrl?.replace(/\/$/, "") ?? null;
    store.db.exec(SCHEMA);
  }

  // ---- persistence ----
  private parse(r: Row): Product {
    return {
      ...(r as unknown as Product),
      idea: J(r.idea), cover: J(r.cover), listing: J(r.listing), team: J(r.team),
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
    const r = this.store.db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents),0) AS cents FROM sales").get() as Row;
    return { sales: Number(r.n), revenueCents: Number(r.cents) };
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

  private async run<T>(task: Task<T>): Promise<T | null> {
    return this.brain.run(task);
  }

  // ---- the working day ----

  async tick(tick: number): Promise<void> {
    const s = this.store.settings();
    if (Date.now() - this.lastSync > 10 * 60_000) await this.syncSales().catch((e) => console.error("sales sync failed:", e));
    if (!s.studioEnabled) return;
    const hour = hourOf(tick);
    if (hour < 9 || hour >= 17) return;
    await this.publishReady();
    if (!this.brain.hasBudget()) return;

    const active = this.products().filter((p) => ACTIVE.includes(p.stage)).sort((a, b) => a.id - b.id);
    if (active.length) await this.advance(active[0]!);
    else if (this.products().filter((p) => p.stage === "ready").length < 3 && active.length < s.studioMaxActive) await this.startProduct(tick);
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
    const out = await this.run(draftTask(writer, p.idea, p.revisions ? p.review_notes : "", p.content));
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
        description: `${p.listing.tagline} Made by the AI residents of Agentville.`,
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

  async syncSales(): Promise<void> {
    this.lastSync = Date.now();
    if (!this.stripe) return;
    for (const p of this.products().filter((x) => x.stage === "published" && x.link_id)) {
      const sales = await this.stripe.sales(p.link_id!);
      for (const s of sales) {
        const inserted = this.store.db
          .prepare("INSERT OR IGNORE INTO sales(product_id, session_id, amount_cents, currency, at, tick) VALUES(?,?,?,?,?,?)")
          .run(p.id, s.sessionId, s.amountCents, s.currency, s.created * 1000, this.store.tick);
        if (inserted.changes) this.recordSale(p.id, s.amountCents);
      }
    }
  }

  /** A real sale: the team is paid in town credits, and they feel it. */
  recordSale(productId: number, amountCents: number): void {
    const p = this.product(productId)!;
    const count = p.sales + 1;
    const title = p.listing?.title ?? p.idea.title;
    const team = [...new Set(Object.values(p.team) as number[])].map((id) => this.member(id)).filter((a): a is Agent => !!a);
    this.store.tx(() => {
      this.update(p.id, { sales: count, revenue_cents: p.revenue_cents + amountCents });
      // The team splits 70% of the revenue, paid as town credits (10 credits per dollar).
      const share = ((amountCents / 100) * 0.7 * 10) / Math.max(1, team.length);
      for (const a of team) {
        this.store.updateAgent(a.id, { wealth: (this.store.agent(a.id)?.wealth ?? a.wealth) + share, mood: count === 1 ? "proud" : a.mood });
        if (count <= 3 || [10, 25, 50, 100].includes(count)) this.remember(a, count === 1 ? `Someone bought "${title}". A real person paid for our work.` : `"${title}" has sold ${count} copies.`, count === 1 ? 9 : 5);
      }
      for (const a of team) for (const b of team) if (a.id !== b.id && count <= 3) this.nudge(a, b, 2, 2);
      this.event("sale", team.map((a) => a.id), count === 1 ? `First sale: someone bought "${title}" for $${(amountCents / 100).toFixed(2)}.` : `"${title}" sold another copy (${count} total).`);
    });
  }
}
