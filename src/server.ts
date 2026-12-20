import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { timingSafeEqual } from "node:crypto";
import { Store } from "./db.ts";
import { Brain, claudeCliAvailable } from "./engine/brain.ts";
import { World } from "./sim/world.ts";
import { seedTown } from "./seed.ts";
import { ageAt, dayOf, hourOf, lifeStage, stamp } from "./clock.ts";
import { bondBetween, labelFor } from "./sim/social.ts";
import type { Agent, FateNudges, Settings } from "./types.ts";
import { LOTS, MAP_H, MAP_W, PLACES, ROADS } from "./sim/looks.ts";
import { Studio } from "./studio/studio.ts";
import { Stripe } from "./studio/stripe.ts";
import { renderCover } from "./studio/cover.ts";
import { commissionPdf, handleStore, productFile, PUBLIC_PREFIXES } from "./studio/storefront.ts";
import { OWNER, STRIPE, TOWN, wallet } from "./econ/ledger.ts";
import { Withdrawals, WithdrawError, type Source } from "./econ/withdraw.ts";
import { ESCROW } from "./studio/studio.ts";
import { Marketer } from "./market/marketer.ts";
import { channelsFromEnv } from "./market/channels.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const publicDir = join(root, "public");
const store = new Store(process.env.AGENTVILLE_DB ?? join(root, "data", "agentville.db"));
const cliAvailable = claudeCliAvailable();

if (!store.getMeta("settings")) {
  const forced = process.env.AGENTVILLE_ENGINE as Settings["engine"] | undefined;
  store.saveSettings({ engine: forced ?? (cliAvailable ? "claude-cli" : "mock") });
} else if (process.env.AGENTVILLE_ENGINE) {
  store.saveSettings({ engine: process.env.AGENTVILLE_ENGINE as Settings["engine"] });
}
seedTown(store);

const brain = new Brain(store);
const world = new World(store, brain);
const studio = new Studio(store, brain, Stripe.fromEnv(), process.env.PUBLIC_URL ?? null);
world.jobs.push((tick) => studio.tick(tick));
const withdrawals = new Withdrawals(store, world.ledger, studio.stripe);
const marketer = new Marketer(store, brain, studio, channelsFromEnv());
world.jobs.push(() => marketer.tick());
if (store.getMeta("running") !== "0") world.start();

// ---------------------------------------------------------------------------

const names = () => new Map(store.agents().map((a) => [a.id, a.name]));

function partnerOf(id: number) {
  const bond = store.activeBondOf(id);
  if (!bond) return null;
  const pid = bond.a_id === id ? bond.b_id : bond.a_id;
  const p = store.agent(pid);
  return p ? { id: p.id, name: p.name, status: bond.status } : null;
}

function personSummary(a: Agent, tick: number) {
  const age = ageAt(a.born_tick, tick);
  return {
    id: a.id, name: a.name, gender: a.gender, age, stage: lifeStage(age), occupation: a.occupation, mood: a.mood,
    activity: a.activity, energy: Math.round(a.energy), wallet: world.ledger.balance(wallet(a.id)), generation: a.generation,
    partner: partnerOf(a.id), appearance: a.appearance, home_id: a.home_id, place: a.place, thought: a.thought,
    refuses_work: a.refuses_work,
  };
}

function walletName(w: string, n: Map<number, string>): string {
  if (w === TOWN) return "Town treasury";
  if (w === OWNER) return "You (withdrawn)";
  if (w === STRIPE) return "Stripe (real sales)";
  if (w === ESCROW) return "Held for commissions";
  const id = Number(w.split(":")[1]);
  return n.get(id) ?? "former resident";
}

const nudge = (v: unknown): -1 | 0 | 1 => (Number(v) > 0 ? 1 : Number(v) < 0 ? -1 : 0);

function secretView(id: number) {
  const n = names();
  return store.secretsOf(id).map((s) => ({
    id: s.id, kind: s.kind, status: s.status, about: s.about, time: stamp(s.tick),
    holder: { id: s.holder_id, name: n.get(s.holder_id) ?? "former resident" },
    other: { id: s.other_id, name: n.get(s.other_id) ?? "former resident" },
    victim: s.victim_id ? { id: s.victim_id, name: n.get(s.victim_id) ?? "former resident" } : null,
  }));
}

const api: Record<string, (req: IncomingMessage, url: URL, body: any) => unknown> = {
  "GET /api/state": () => {
    const tick = store.tick;
    const people = store.agents();
    const bonds = store.bonds();
    return {
      tick, time: stamp(tick), day: dayOf(tick), hour: hourOf(tick), running: world.running,
      population: people.length,
      children: people.filter((a) => ageAt(a.born_tick, tick) < 18).length,
      couples: bonds.filter((b) => b.status === "dating").length,
      married: bonds.filter((b) => b.status === "married").length,
      births: store.countEvents("birth"),
      settings: store.settings(),
      engine: {
        cliAvailable,
        callsLastHour: brain.callsLastHour(),
        pausedUntil: brain.pausedUntil > Date.now() ? brain.pausedUntil : null,
        lastError: brain.lastError || null,
      },
    };
  },
  "GET /api/money": async () => {
    const n = names();
    const ledger = world.ledger;
    const balances = ledger.balances();
    const tick = store.tick;
    let stripeBalance: { available: number; pending: number } | null = null;
    let stripeError: string | null = null;
    if (studio.stripe) {
      try {
        stripeBalance = await studio.stripe.balance();
      } catch (e) {
        stripeError = e instanceof Error ? e.message : String(e);
      }
    }
    return {
      summary: { ...ledger.summary(), escrow: balances.get(ESCROW) ?? 0 },
      income: ledger.incomeByKind(),
      sources: studio.bySource(),
      wallets: store.agents()
        .map((a) => ({ id: a.id, name: a.name, age: ageAt(a.born_tick, tick), occupation: a.occupation, cents: balances.get(wallet(a.id)) ?? 0 }))
        .sort((x, y) => y.cents - x.cents),
      entries: ledger.entries(undefined, 80).map((e) => ({ ...e, time: stamp(e.tick), from: walletName(e.from_w, n), to: walletName(e.to_w, n) })),
      payouts: withdrawals.list(30),
      stripe: { configured: !!studio.stripe, testMode: studio.stripe?.testMode ?? false, balance: stripeBalance, error: stripeError },
      offers: studio.offers().map((o) => ({ key: o.key, url: o.link_url })),
      publicUrl: studio.publicUrl,
    };
  },
  "POST /api/money/withdraw": async (_r, _u, body) => {
    const from = String(body?.from ?? "") as Source;
    if (!(from === "town" || from === "everyone" || /^agent:\d+$/.test(from))) throw new HttpError(400, "Choose a wallet");
    if (from.startsWith("agent:") && !store.agent(Number(from.slice(6)))) throw new HttpError(404, "No such resident");
    const all = body?.all === true;
    const cents = Math.round(Number(body?.dollars) * 100);
    if (!all && !(cents >= 1)) throw new HttpError(400, "Enter an amount");
    let out;
    try {
      out = await withdrawals.withdraw(from, all ? "all" : cents, body?.payout === true);
    } catch (e) {
      if (e instanceof WithdrawError) throw new HttpError(400, e.message);
      throw e;
    }
    const taken = out.parts.reduce((s, [, c]) => s + c, 0);
    const amount = `$${(taken / 100).toFixed(2)}`;
    const tick = store.tick;
    if (from.startsWith("agent:")) {
      const id = Number(from.slice(6));
      // They notice, and react in their own way. This uses a model call, so it runs in the background.
      world.fate([id], `${amount} vanished from their wallet overnight, taken by a force they cannot see or argue with.`, { money: 0, closeness: 0, mood: -1 })
        .catch((e) => console.error("withdrawal reaction failed:", e));
    } else {
      const who = from === "town" ? "the town treasury" : "every wallet in town";
      store.tx(() => {
        store.addEvent(tick, "fate", [], `${amount} vanished from ${who}, taken by an unseen hand.`);
        for (const a of store.agents()) if (ageAt(a.born_tick, tick) >= 13) {
          store.addMemory({ agent_id: a.id, tick, kind: "observation", content: `${amount} vanished from ${who} today. Nobody can explain it.`, importance: 7, about_id: null });
        }
      });
    }
    return { ...out, taken };
  },
  "GET /api/marketing": () => {
    const n = names();
    const next = marketer.nextUp();
    return {
      enabled: store.settings().marketingEnabled,
      postsPerDay: store.settings().postsPerDay,
      channels: marketer.channels.map((c) => c.name),
      publicUrl: studio.publicUrl,
      nextAllowed: marketer.nextAllowed(),
      next: next ? { kind: next.kind, title: next.product?.listing?.title ?? "Commissions" } : null,
      visits: marketer.visitsBySource(30),
      posts: marketer.posts(40).map((p) => ({
        ...p, time: stamp(p.tick), author: p.author_id ? { id: p.author_id, name: n.get(p.author_id) ?? "former resident" } : null,
        product: p.product_id ? studio.product(p.product_id)?.listing?.title ?? null : null,
      })),
    };
  },
  "POST /api/marketing/post": async () => {
    if (!studio.publicUrl) throw new HttpError(400, "Set PUBLIC_URL first: posts need a store to link to");
    if (!marketer.nextUp()) throw new HttpError(400, "Nothing to post about yet: nothing is on sale");
    const post = await marketer.postNext(true);
    if (!post) throw new HttpError(503, brain.lastError || "The model is resting. Try again later.");
    return post;
  },
  "POST /api/newcomer": async () => {
    if (!world.hasRoom()) throw new HttpError(400, "Every lot in town is taken");
    const id = await world.welcome(store.tick, true);
    if (id === null) throw new HttpError(400, "Nobody could move in");
    return personSummary(store.agent(id)!, store.tick);
  },
  "GET /api/map": () => ({ w: MAP_W, h: MAP_H, places: PLACES, lots: LOTS, roads: ROADS }),
  "GET /api/world": () => {
    const tick = store.tick;
    const n = names();
    const people = store.agents().map((a) => personSummary(a, tick));
    const houses = store.houses().map((h) => ({ ...h, residents: people.filter((p) => p.home_id === h.id).map((p) => p.id) }));
    // The last few conversations, so the map can show who is talking.
    const talk = store
      .events(6, undefined, ["conversation"])
      .filter((e) => tick - e.tick <= 1)
      .map((e) => {
        const d = (store.event(e.id)?.detail ?? {}) as { dialogue?: { speaker: string; line: string }[] };
        return { id: e.id, tick: e.tick, actors: e.actors, lines: (d.dialogue ?? []).map((l) => ({ who: l.speaker, line: l.line })) };
      });
    const recent = store.events(12).map((e) => ({ ...e, time: stamp(e.tick), actorNames: e.actors.map((id) => ({ id, name: n.get(id) ?? "someone" })) }));
    return { tick, time: stamp(tick), hour: hourOf(tick), running: world.running, people, houses, talk, recent };
  },
  "POST /api/fate": async (_r, _u, body) => {
    const targets = (Array.isArray(body?.targets) ? body.targets : []).map(Number).filter((x: number) => Number.isInteger(x) && x > 0);
    const text = typeof body?.text === "string" ? body.text.trim().replace(/\s+/g, " ") : "";
    if (targets.length < 1 || targets.length > 2) throw new HttpError(400, "Choose one or two people");
    if (text.length < 3 || text.length > 400) throw new HttpError(400, "Describe what happens in 3 to 400 characters");
    const nudges: FateNudges = { money: nudge(body?.nudges?.money), closeness: nudge(body?.nudges?.closeness), mood: nudge(body?.nudges?.mood) };
    try {
      return await world.fate(targets, text, nudges);
    } catch (e) {
      throw new HttpError(400, e instanceof Error ? e.message : "Fate could not be resolved");
    }
  },
  "GET /api/fates": () => {
    const n = names();
    return store.fates(40).map((f) => ({ ...f, time: stamp(f.tick), people: f.targets.map((id) => ({ id, name: n.get(id) ?? "former resident" })) }));
  },
  "GET /api/feed": (_r, url) => {
    const before = Number(url.searchParams.get("before")) || undefined;
    const types = url.searchParams.get("types")?.split(",").filter(Boolean);
    const n = names();
    return store.events(Math.min(Number(url.searchParams.get("limit")) || 60, 200), before, types).map((e) => ({
      ...e, time: stamp(e.tick), actorNames: e.actors.map((id) => ({ id, name: n.get(id) ?? "someone" })),
    }));
  },
  "GET /api/event": (_r, url) => {
    const e = store.event(Number(url.searchParams.get("id")));
    if (!e) throw new HttpError(404, "No such event");
    const n = names();
    return { ...e, time: stamp(e.tick), actorNames: e.actors.map((id) => ({ id, name: n.get(id) ?? "someone" })) };
  },
  "GET /api/people": () => {
    const tick = store.tick;
    return store.agents().map((a) => personSummary(a, tick));
  },
  "GET /api/person": (_r, url) => {
    const id = Number(url.searchParams.get("id"));
    const a = store.agent(id);
    if (!a) throw new HttpError(404, "No such person");
    const tick = store.tick;
    const bonds = store.bonds();
    const n = names();
    const relationships = store
      .relsFrom(id)
      .filter((r) => n.has(r.to_id))
      .map((r) => ({
        id: r.to_id, name: n.get(r.to_id), label: labelFor(r, bondBetween(bonds, id, r.to_id)),
        affinity: Math.round(r.affinity), trust: Math.round(r.trust), attraction: Math.round(r.attraction), interactions: r.interactions,
      }))
      .sort((x, y) => (y.interactions ? 1 : 0) - (x.interactions ? 1 : 0) || Math.abs(y.affinity) - Math.abs(x.affinity));
    const children = store.agents().filter((c) => c.parent_a === id || c.parent_b === id).map((c) => ({ id: c.id, name: c.name }));
    const parents = [a.parent_a, a.parent_b].filter((p): p is number => !!p).map((p) => ({ id: p, name: store.agent(p)?.name ?? "unknown" }));
    return {
      ...personSummary(a, tick),
      traits: a.traits, skills: Object.fromEntries(Object.entries(a.skills).map(([k, v]) => [k, Math.round(v)])),
      backstory: a.backstory, values: a.values_text, fears: a.fears, goal: a.goal,
      family: { parents, children },
      secrets: secretView(id),
      fates: store.fates(60).filter((f) => f.targets.includes(id)).slice(0, 10).map((f) => ({
        id: f.id, time: stamp(f.tick), text: f.text, status: f.status, outcome: f.result?.outcome ?? "",
        reaction: f.result?.reactions.find((r) => r.id === id) ?? null,
      })),
      relationships,
      memories: store.memories(id, 60).map((m) => ({ ...m, time: stamp(m.tick), about: m.about_id ? n.get(m.about_id) : null })),
      events: store.eventsFor(id, 30).map((e) => ({ ...e, time: stamp(e.tick) })),
    };
  },
  "GET /api/families": () => {
    const tick = store.tick;
    return {
      people: store.agents().map((a) => ({ id: a.id, name: a.name, gender: a.gender, age: ageAt(a.born_tick, tick), parent_a: a.parent_a, parent_b: a.parent_b, generation: a.generation })),
      bonds: store.bonds(true).map((b) => ({ ...b, since: stamp(b.since_tick) })),
    };
  },
  "GET /api/studio": () => {
    const n = names();
    const team = (t: Record<string, number | undefined>) =>
      Object.fromEntries(Object.entries(t).map(([role, id]) => [role, id ? { id, name: n.get(id) ?? "former resident" } : null]));
    return {
      canSell: studio.canSell,
      stripeConfigured: !!studio.stripe,
      stripeTestMode: studio.stripe?.testMode ?? false,
      publicUrl: studio.publicUrl,
      totals: studio.totals(),
      sources: studio.bySource(),
      offers: studio.offers().map((o) => ({ key: o.key, url: o.link_url, price: o.price_cents / 100 })),
      commissions: studio.commissions(30).map((c) => ({
        id: c.id, status: c.status, request: c.request, title: c.title, reason: c.reason, amount: c.amount_cents / 100,
        writer: c.writer_id ? { id: c.writer_id, name: n.get(c.writer_id) ?? "former resident" } : null, created: stamp(c.tick),
      })),
      products: studio.products().map((p) => ({
        id: p.id, slug: p.slug, stage: p.stage, format: p.format, title: p.listing?.title ?? p.idea.title, kind: p.idea.kind, audience: p.idea.audience,
        price: p.listing?.priceUsd ?? p.idea.priceUsd, sales: p.sales, revenue: p.revenue_cents / 100, review_score: p.review_score,
        revisions: p.revisions, created: stamp(p.created_tick), link_url: p.link_url, error: p.error, team: team(p.team as never),
      })),
    };
  },
  "GET /api/product": (_r, url) => {
    const p = studio.product(Number(url.searchParams.get("id")));
    if (!p) throw new HttpError(404, "No such product");
    const n = names();
    return {
      ...p, created: stamp(p.created_tick), words: p.content ? p.content.split(/\s+/).length : 0,
      team: Object.fromEntries(Object.entries(p.team).map(([role, id]) => [role, { id, name: n.get(id as number) ?? "former resident" }])),
      salesList: studio.salesOf(p.id).map((s) => ({ amount: Number(s.amount_cents) / 100, at: new Date(Number(s.at)).toISOString() })),
    };
  },
  "POST /api/product/publish": async (_r, _u, body) => {
    const p = studio.product(Number(body?.id));
    if (!p || p.stage !== "ready") throw new HttpError(400, "Only approved products can be published");
    if (!studio.canSell) throw new HttpError(400, "Set STRIPE_SECRET_KEY and PUBLIC_URL to sell");
    await studio.publish(p);
    return studio.product(p.id);
  },
  "POST /api/control": (_r, _u, body) => {
    if (body?.action === "start") world.start();
    else if (body?.action === "pause") world.pause();
    else if (body?.action === "step") return world.step().then(() => ({ ok: true }));
    else throw new HttpError(400, "Unknown action");
    return { ok: true, running: world.running };
  },
  "POST /api/settings": (_r, _u, body) => {
    const s = store.settings();
    const next: Partial<Settings> = {};
    if (["claude-cli", "api", "mock"].includes(body?.engine)) next.engine = body.engine;
    const num = (k: keyof Settings, lo: number, hi: number) => {
      const v = Number(body?.[k]);
      if (body?.[k] !== undefined && Number.isFinite(v)) (next as Record<string, number>)[k] = Math.max(lo, Math.min(hi, Math.round(v)));
    };
    num("tickSeconds", 2, 3600);
    num("conversationsPerTick", 0, 6);
    num("reflectionsPerDay", 0, 30);
    num("maxCallsPerHour", 1, 2000);
    num("studioMaxActive", 1, 3);
    num("maxPopulation", 10, 120);
    num("postsPerDay", 1, 12);
    if (typeof body?.marketingEnabled === "boolean") next.marketingEnabled = body.marketingEnabled;
    if (body?.marketingEnabled === "on" || body?.marketingEnabled === "off") next.marketingEnabled = body.marketingEnabled === "on";
    if (typeof body?.studioEnabled === "boolean") next.studioEnabled = body.studioEnabled;
    if (typeof body?.immigration === "boolean") next.immigration = body.immigration;
    if (body?.immigration === "on" || body?.immigration === "off") next.immigration = body.immigration === "on";
    if (body?.studioEnabled === "on" || body?.studioEnabled === "off") next.studioEnabled = body.studioEnabled === "on";
    for (const k of ["cliChatModel", "cliDeepModel", "apiChatModel", "apiDeepModel"] as const) {
      if (typeof body?.[k] === "string" && /^[\w.\-:\[\]]{2,60}$/.test(body[k])) next[k] = body[k];
    }
    if (next.engine && next.engine !== s.engine) brain.pausedUntil = 0;
    return store.saveSettings(next);
  },
  "POST /api/reset": (_r, _u, body) => {
    if (body?.confirm !== "RESET") throw new HttpError(400, "Type RESET to confirm");
    const wasRunning = world.running;
    world.pause();
    store.reset();
    seedTown(store);
    if (wasRunning) world.start();
    return { ok: true };
  },
};

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function authorised(req: IncomingMessage): boolean {
  const password = process.env.AGENTVILLE_PASSWORD;
  if (!password) return true;
  const header = req.headers.authorization ?? "";
  const given = Buffer.from(header.startsWith("Basic ") ? Buffer.from(header.slice(6), "base64").toString().split(":").slice(1).join(":") : "");
  const want = Buffer.from(password);
  return given.length === want.length && timingSafeEqual(given, want);
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 100_000) throw new HttpError(413, "Body too large");
  }
  return raw ? JSON.parse(raw) : {};
}

const server = createServer(async (req, res) => {
  try {
    const url0 = new URL(req.url ?? "/", "http://localhost");
    if (PUBLIC_PREFIXES.some((p) => url0.pathname.startsWith(p))) {
      if (await handleStore(url0.pathname, url0, res, studio, store, marketer)) return;
    }
    // Owner-only raw files.
    if (url0.pathname === "/api/product/pdf" || url0.pathname === "/api/product/cover" || url0.pathname === "/api/commission/pdf") {
      if (!authorised(req)) {
        res.writeHead(401, { "www-authenticate": 'Basic realm="Agentville"' });
        return res.end("Authentication required");
      }
      if (url0.pathname === "/api/commission/pdf") {
        const c = studio.commissions(500).find((x) => x.id === Number(url0.searchParams.get("id")));
        if (!c || c.status !== "done") return send(res, 404, { error: "No such commission" });
        res.writeHead(200, { "content-type": "application/pdf" });
        return res.end(commissionPdf(c, store.agent(c.writer_id ?? 0)?.name ?? "a resident"));
      }
      const p = studio.product(Number(url0.searchParams.get("id")));
      if (!p) return send(res, 404, { error: "No such product" });
      if (url0.pathname.endsWith("pdf")) {
        const file = productFile(store, p);
        res.writeHead(200, { "content-type": file.type, "content-disposition": `inline; filename="${p.slug}.${file.ext}"` });
        return res.end(file.body);
      }
      if (!p.cover) return send(res, 404, { error: "No cover yet" });
      res.writeHead(200, { "content-type": "image/svg+xml" });
      return res.end(renderCover(p.cover));
    }
    if (!authorised(req)) {
      res.writeHead(401, { "www-authenticate": 'Basic realm="Agentville"' });
      return res.end("Authentication required");
    }
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname.startsWith("/api/")) {
      const handler = api[`${req.method} ${url.pathname}`];
      if (!handler) return send(res, 404, { error: "Not found" });
      const body = req.method === "POST" ? await readBody(req) : undefined;
      return send(res, 200, await handler(req, url, body));
    }
    const rel = url.pathname === "/" ? "index.html" : normalize(url.pathname).replace(/^([/\\])+/, "");
    const file = join(publicDir, rel);
    if (!file.startsWith(publicDir)) return send(res, 403, { error: "Forbidden" });
    const data = await readFile(file).catch(() => readFile(join(publicDir, "index.html")));
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "text/html; charset=utf-8" });
    res.end(data);
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(e);
    send(res, status, { error: e instanceof Error ? e.message : "Server error" });
  }
});

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "127.0.0.1";
server.listen(port, host, () => {
  const s = store.settings();
  console.log(`Agentville running at http://${host}:${port}  (engine: ${s.engine}${s.engine === "claude-cli" ? `, models ${s.cliChatModel}/${s.cliDeepModel}` : ""})`);
});

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    world.running = false;
    server.close();
    process.exit(0);
  });
}
