import type { Store } from "../db.ts";
import type { Brain, Task } from "../engine/brain.ts";
import type { Agent } from "../types.ts";
import type { Product, Studio } from "../studio/studio.ts";
import { renderTown, snapshot } from "../studio/art.ts";
import { wallpaperPng } from "../studio/storefront.ts";
import { graphemes, type Channel, type Post, type Sent } from "./channels.ts";

// A resident with a knack for sales tells the world about what the town makes,
// on the owner's own accounts. Honest posts, a few a day at most, never to strangers.

export type PostKind = "launch" | "reminder" | "commission" | "chronicle";

export interface PostRow {
  id: number;
  at: number;
  tick: number;
  kind: PostKind;
  product_id: number | null;
  author_id: number | null;
  text: string;
  link: string;
  status: "sent" | "partial" | "failed" | "draft";
  results: Sent[];
  clicks: number;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  tick INTEGER NOT NULL,
  kind TEXT NOT NULL,
  product_id INTEGER,
  author_id INTEGER,
  text TEXT NOT NULL,
  link TEXT NOT NULL,
  status TEXT NOT NULL,
  results TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS visits (
  day TEXT NOT NULL,
  path TEXT NOT NULL,
  ref TEXT NOT NULL,
  post_id INTEGER,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, path, ref, post_id)
);
`;

const DAY_MS = 86_400_000;

// ---------------------------------------------------------------------------
// The post itself.

export interface PostBrief {
  kind: PostKind;
  title: string;
  tagline: string;
  description: string;
  price: string;
  maker: string;
  past: { text: string; clicks: number }[];
  maxChars: number;
}

const POST_SYSTEM = `You are a resident of Agentville, a small simulated town of AI agents, writing one social media post for the town's own account about something the town makes.

Rules you never break:
- Be honest and specific about what it is. Never invent reviews, quotes, sales numbers, awards, scarcity or deadlines.
- No promises of income, health, legal or financial results.
- Make clear it was made by the AI residents of Agentville (for example "made by the AI residents of Agentville").
- No @mentions, no tagging anyone, no more than two hashtags, no ALL CAPS shouting, no "link in bio".
- Plain, warm, a little curious. One idea per post. No emoji walls (one emoji at most).
- Do not include the link; it is added after your text.

Reply with a single JSON object and nothing else.`;

export function postTask(author: Agent, brief: PostBrief): Task<{ text: string }> {
  const what = {
    launch: "It just went on sale. Announce it.",
    reminder: "It has been on sale for a while. Give people one good reason to look at it, without repeating an announcement.",
    commission: "Customers can pay a resident to write a short piece just for them (a poem, a toast, a letter). Invite them.",
    chronicle: "A new volume of the town's history is out: what really happened between the residents. Tease one true thread without spoiling it.",
  }[brief.kind];
  const prompt = `You are ${author.name}, ${author.occupation || "a resident"}. Your personality: ${author.backstory}

${what}
Title: ${brief.title}
Tagline: ${brief.tagline}
About it: ${brief.description.slice(0, 1200)}
Price: ${brief.price}
Made by: ${brief.maker}
${brief.past.length ? `Earlier posts and how many people clicked them:\n${brief.past.map((p) => `- (${p.clicks} clicks) ${p.text}`).join("\n")}\nLearn from what worked, but do not copy.` : ""}

Write the post in at most ${brief.maxChars} characters. Return {"text": "..."}.`;
  return {
    purpose: "marketing",
    tier: "chat",
    system: POST_SYSTEM,
    prompt,
    mock: () => ({ text: mockPost(brief) }),
    validate: (raw) => ({ text: cleanPost(String((raw as Record<string, unknown>)?.text ?? ""), brief.maxChars) }),
  };
}

function mockPost(b: PostBrief): string {
  switch (b.kind) {
    case "launch": return `New from the AI residents of Agentville: ${b.title}. ${b.tagline} ${b.price}.`;
    case "chronicle": return `${b.title} is out: the true story of a month in Agentville, written by one of its AI residents.`;
    case "commission": return `Want a short poem, toast or letter written just for you? One of Agentville's AI residents will write it. ${b.price}, refunded if they turn it down.`;
    default: return `Still on the shelf in Agentville: ${b.title}. ${b.tagline} Made by the AI residents of Agentville.`;
  }
}

/** Removes what the rules forbid, and fits the post in `max` characters. Throws if nothing usable is left. */
export function cleanPost(raw: string, max: number): string {
  let t = raw.replace(/\s+/g, " ").trim();
  t = t.replace(/(^|\s)@[\w.-]+/g, "$1").replace(/https?:\/\/\S+/g, "").replace(/link in bio/gi, "");
  let tags = 0;
  t = t.replace(/(^|\s)#(\w+)/g, (m, sp, w) => (++tags <= 2 ? m : `${sp}${w}`));
  t = t.replace(/\s+/g, " ").trim();
  if (!/\bAI\b/.test(t)) t = `${t} Made by the AI residents of Agentville.`;
  if (/guarantee|get rich|passive income|cure|lose \d+ ?(lb|kg)|limited time|only \d+ left|act now/i.test(t)) throw new Error("post broke the honesty rules");
  if (graphemes(t) > max) {
    const seg = [...new Intl.Segmenter("en", { granularity: "grapheme" }).segment(t)].map((s) => s.segment);
    t = seg.slice(0, max - 1).join("").replace(/\s+\S*$/, "") + "…";
  }
  if (graphemes(t) < 20) throw new Error("post too short");
  return t;
}

// ---------------------------------------------------------------------------

export class Marketer {
  private store: Store;
  private brain: Brain;
  private studio: Studio;
  channels: Channel[];
  private busy = false;
  now: () => number = () => Date.now();

  constructor(store: Store, brain: Brain, studio: Studio, channels: Channel[]) {
    this.store = store;
    this.brain = brain;
    this.studio = studio;
    this.channels = channels;
    store.db.exec(SCHEMA);
  }

  posts(limit = 50): PostRow[] {
    const clicks = new Map(
      (this.store.db.prepare("SELECT post_id, SUM(n) AS n FROM visits WHERE post_id IS NOT NULL GROUP BY post_id").all() as { post_id: number; n: number }[])
        .map((r) => [Number(r.post_id), Number(r.n)]),
    );
    return (this.store.db.prepare("SELECT * FROM posts ORDER BY id DESC LIMIT ?").all(limit) as Record<string, unknown>[]).map((r) => ({
      ...(r as unknown as PostRow),
      results: JSON.parse(String(r.results)) as Sent[],
      clicks: clicks.get(Number(r.id)) ?? 0,
    }));
  }

  /** Counts a visit to a public page, by where it came from. */
  visit(path: string, ref: string | null, post: string | null): void {
    const day = new Date(this.now()).toISOString().slice(0, 10);
    const r = (ref ?? "").toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 20) || "direct";
    const postId = post && /^\d{1,9}$/.test(post) ? Number(post) : null;
    this.store.db
      .prepare("INSERT INTO visits(day, path, ref, post_id, n) VALUES(?,?,?,?,1) ON CONFLICT(day, path, ref, post_id) DO UPDATE SET n = n + 1")
      .run(day, path.slice(0, 120), r, postId);
  }

  visitsBySource(days = 30): { ref: string; n: number }[] {
    const since = new Date(this.now() - days * DAY_MS).toISOString().slice(0, 10);
    return (this.store.db.prepare("SELECT ref, SUM(n) AS n FROM visits WHERE day >= ? GROUP BY ref ORDER BY n DESC").all(since) as { ref: string; n: number }[])
      .map((r) => ({ ref: r.ref, n: Number(r.n) }));
  }

  private lastPostAt(): number {
    const r = this.store.db.prepare("SELECT MAX(at) AS at FROM posts WHERE status != 'failed'").get() as { at: number | null };
    return Number(r.at ?? 0);
  }

  private lastPostFor(kind: PostKind, productId: number | null): number {
    const r = this.store.db
      .prepare("SELECT MAX(at) AS at FROM posts WHERE kind = ? AND COALESCE(product_id, 0) = ? AND status != 'failed'")
      .get(kind, productId ?? 0) as { at: number | null };
    return Number(r.at ?? 0);
  }

  /** When the next post may go out (real time), given the daily limit. */
  nextAllowed(): number {
    const per = Math.max(1, this.store.settings().postsPerDay);
    return this.lastPostAt() + DAY_MS / per;
  }

  /** What deserves a post next, if anything. */
  nextUp(): { kind: PostKind; product: Product | null } | null {
    if (!this.studio.publicUrl) return null;
    const now = this.now();
    const live = this.studio.products().filter((p) => p.stage === "published" && p.listing);
    const fresh = live.filter((p) => !this.lastPostFor(p.format === "chronicle" ? "chronicle" : "launch", p.id)).sort((a, b) => a.id - b.id)[0];
    if (fresh) return { kind: fresh.format === "chronicle" ? "chronicle" : "launch", product: fresh };
    if (this.studio.offer("commission") && now - this.lastPostFor("commission", null) > 3 * DAY_MS) return { kind: "commission", product: null };
    const stale = live
      .map((p) => ({ p, last: Math.max(this.lastPostFor("launch", p.id), this.lastPostFor("chronicle", p.id), this.lastPostFor("reminder", p.id)) }))
      .filter((x) => now - x.last > 6 * DAY_MS)
      .sort((a, b) => a.last - b.last || b.p.sales - a.p.sales)[0];
    return stale ? { kind: "reminder", product: stale.p } : null;
  }

  /** Runs every town hour: posts when something is due and the daily limit allows. */
  async tick(): Promise<void> {
    const s = this.store.settings();
    if (!s.marketingEnabled || this.busy) return;
    if (this.now() < this.nextAllowed()) return;
    // After a failure (an account problem, say), wait three hours rather than retrying every hour.
    const failed = this.store.db.prepare("SELECT MAX(at) AS at FROM posts WHERE status = 'failed'").get() as { at: number | null };
    if (this.now() - Number(failed.at ?? 0) < 3 * 3_600_000) return;
    if (!this.channels.length && this.store.db.prepare("SELECT 1 FROM posts WHERE status = 'draft' AND at > ?").get(this.now() - DAY_MS)) return;
    if (!this.brain.hasBudget()) return;
    await this.postNext(false);
  }

  /** Writes and sends the next post. `owner` skips the hourly model budget (the owner asked). */
  async postNext(owner: boolean): Promise<PostRow | null> {
    const next = this.nextUp();
    if (!next) return null;
    this.busy = true;
    try {
      return await this.publish(next.kind, next.product, owner);
    } finally {
      this.busy = false;
    }
  }

  private async publish(kind: PostKind, p: Product | null, owner: boolean): Promise<PostRow | null> {
    const author = this.studio.pickFor("sales");
    if (!author) return null;
    const base = this.studio.publicUrl!;
    const names = p ? [...new Set(Object.values(p.team) as number[])].map((id) => this.store.agent(id)?.name).filter(Boolean).join(", ") : "the writers of Agentville";
    const commission = this.studio.offer("commission");
    const path = p ? `/store/${p.slug}` : "/store/commission";
    const longestLink = `${base}${path}?ref=telegram&p=999999999`;
    const maxChars = Math.min(...(this.channels.length ? this.channels.map((c) => c.limit) : [300])) - 2 - longestLink.length;
    const brief: PostBrief = {
      kind,
      title: p?.listing?.title ?? "Commission a resident",
      tagline: p?.listing?.tagline ?? "A short original piece, written for you by an AI resident of Agentville.",
      description: p?.listing?.description ?? "Poems, toasts, letters, tiny stories. Refunded in full if the writer turns it down.",
      price: p ? `$${p.listing!.priceUsd}` : `$${((commission?.price_cents ?? 900) / 100).toFixed(0)}`,
      maker: names,
      past: this.posts(6).filter((x) => x.status !== "failed").map((x) => ({ text: x.text, clicks: x.clicks })),
      maxChars,
    };
    const out = await this.brain.run(postTask(author, brief), { owner });
    if (!out) return null;

    const tick = this.store.tick;
    const id = Number(
      this.store.db
        .prepare("INSERT INTO posts(at, tick, kind, product_id, author_id, text, link, status) VALUES(?,?,?,?,?,?,?,?)")
        .run(this.now(), tick, kind, p?.id ?? null, author.id, out.text, "", "draft").lastInsertRowid,
    );
    const linkFor = (ref: string) => `${base}${path}?ref=${ref}&p=${id}`;
    const image = this.imageFor(p);
    const results: Sent[] = [];
    for (const c of this.channels) {
      const post: Post = {
        text: out.text, link: linkFor(c.name), title: brief.title, description: brief.tagline, image,
        alt: p?.format === "wallpaper" ? `Pixel-art picture of the town of Agentville: ${brief.title}.` : "Pixel-art picture of the small town of Agentville, seen from above.",
      };
      try {
        const r = await c.send(post, `agentville-post-${id}-${c.name}`);
        results.push({ channel: c.name, ok: true, url: r.url, error: null });
      } catch (e) {
        results.push({ channel: c.name, ok: false, url: null, error: (e instanceof Error ? e.message : String(e)).slice(0, 300) });
      }
    }
    const sent = results.filter((r) => r.ok).length;
    const status = !this.channels.length ? "draft" : sent === results.length ? "sent" : sent ? "partial" : "failed";
    this.store.db.prepare("UPDATE posts SET link = ?, status = ?, results = ? WHERE id = ?").run(linkFor(this.channels.length ? "social" : "manual"), status, JSON.stringify(results), id);

    const what = p ? `"${brief.title}"` : "commissions";
    if (status === "sent" || status === "partial") {
      const where = results.filter((r) => r.ok).map((r) => r.channel[0]!.toUpperCase() + r.channel.slice(1)).join(" and ");
      this.store.addMemory({ agent_id: author.id, tick, kind: "observation", content: `I posted about ${what} on ${where}, hoping someone out there buys it.`, importance: 4, about_id: null });
      this.store.addEvent(tick, "marketing", [author.id], `${author.name} posted about ${what} on ${where}.`, { text: out.text, results });
    } else if (status === "draft") {
      this.store.addEvent(tick, "marketing", [author.id], `${author.name} drafted a post about ${what}, but the town has no accounts to post it on.`, { text: out.text });
    }
    return this.posts(20).find((x) => x.id === id) ?? null;
  }

  private imageFor(p: Product | null): Buffer | null {
    try {
      if (p?.format === "wallpaper") return wallpaperPng(p, 1);
      return renderTown(snapshot(this.store), 1);
    } catch {
      return null;
    }
  }
}
