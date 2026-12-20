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
import type { Agent, Settings } from "./types.ts";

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
    activity: a.activity, energy: Math.round(a.energy), wealth: Math.round(a.wealth), generation: a.generation,
    partner: partnerOf(a.id),
  };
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
