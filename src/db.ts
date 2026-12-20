import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Agent, Bond, Memory, Relationship, Settings, TownEvent } from "./types.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS agents (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  gender TEXT NOT NULL,
  born_tick INTEGER NOT NULL,
  traits TEXT NOT NULL,
  skills TEXT NOT NULL,
  backstory TEXT NOT NULL DEFAULT '',
  values_text TEXT NOT NULL DEFAULT '',
  fears TEXT NOT NULL DEFAULT '',
  goal TEXT NOT NULL DEFAULT '',
  occupation TEXT NOT NULL DEFAULT '',
  mood TEXT NOT NULL DEFAULT 'calm',
  energy REAL NOT NULL DEFAULT 80,
  wealth REAL NOT NULL DEFAULT 100,
  parent_a INTEGER,
  parent_b INTEGER,
  generation INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'alive',
  activity TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS relationships (
  from_id INTEGER NOT NULL,
  to_id INTEGER NOT NULL,
  affinity REAL NOT NULL DEFAULT 0,
  trust REAL NOT NULL DEFAULT 30,
  attraction REAL NOT NULL DEFAULT 0,
  kin TEXT NOT NULL DEFAULT '',
  interactions INTEGER NOT NULL DEFAULT 0,
  last_tick INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (from_id, to_id)
);
CREATE TABLE IF NOT EXISTS bonds (
  id INTEGER PRIMARY KEY,
  a_id INTEGER NOT NULL,
  b_id INTEGER NOT NULL,
  status TEXT NOT NULL,
  since_tick INTEGER NOT NULL,
  married_tick INTEGER,
  ended_tick INTEGER,
  expecting_until INTEGER
);
CREATE TABLE IF NOT EXISTS memories (
  id INTEGER PRIMARY KEY,
  agent_id INTEGER NOT NULL,
  tick INTEGER NOT NULL,
  kind TEXT NOT NULL,
  content TEXT NOT NULL,
  importance INTEGER NOT NULL DEFAULT 3,
  about_id INTEGER
);
CREATE INDEX IF NOT EXISTS memories_agent ON memories(agent_id, tick);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY,
  tick INTEGER NOT NULL,
  type TEXT NOT NULL,
  actors TEXT NOT NULL,
  summary TEXT NOT NULL,
  detail TEXT
);
CREATE TABLE IF NOT EXISTS llm_calls (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  engine TEXT NOT NULL,
  model TEXT NOT NULL,
  purpose TEXT NOT NULL,
  ok INTEGER NOT NULL,
  ms INTEGER NOT NULL,
  error TEXT
);
`;

export const DEFAULT_SETTINGS: Settings = {
  engine: "mock",
  tickSeconds: 60,
  conversationsPerTick: 1,
  reflectionsPerDay: 4,
  maxCallsPerHour: 40,
  cliChatModel: "haiku",
  cliDeepModel: "opus",
  apiChatModel: "claude-haiku-5-5",
  apiDeepModel: "claude-opus-5-5",
  studioEnabled: true,
  studioMaxActive: 1,
};

type Row = Record<string, unknown>;

function parseAgent(r: Row): Agent {
  return {
    ...(r as unknown as Agent),
    traits: JSON.parse(r.traits as string),
    skills: JSON.parse(r.skills as string),
  };
}

export class Store {
  db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec(SCHEMA);
  }

  /** Wipes the town but keeps settings. */
  reset(): void {
    const settings = this.getMeta("settings");
    this.db.exec("DELETE FROM agents; DELETE FROM relationships; DELETE FROM bonds; DELETE FROM memories; DELETE FROM events; DELETE FROM meta;");
    if (settings) this.setMeta("settings", settings);
  }

  tx<T>(fn: () => T): T {
    this.db.exec("BEGIN");
    try {
      const out = fn();
      this.db.exec("COMMIT");
      return out;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  // ---- meta ----
  getMeta(key: string): string | undefined {
    const r = this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as Row | undefined;
    return r?.value as string | undefined;
  }
  setMeta(key: string, value: string): void {
    this.db.prepare("INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  }
  get tick(): number {
    return Number(this.getMeta("tick") ?? 8);
  }
  set tick(t: number) {
    this.setMeta("tick", String(t));
  }
  settings(): Settings {
    const raw = this.getMeta("settings");
    return { ...DEFAULT_SETTINGS, ...(raw ? JSON.parse(raw) : {}) };
  }
  saveSettings(s: Partial<Settings>): Settings {
    const next = { ...this.settings(), ...s };
    this.setMeta("settings", JSON.stringify(next));
    return next;
  }

  // ---- agents ----
  insertAgent(a: Omit<Agent, "id">): number {
    const r = this.db
      .prepare(
        `INSERT INTO agents(name, gender, born_tick, traits, skills, backstory, values_text, fears, goal, occupation, mood, energy, wealth, parent_a, parent_b, generation, status, activity)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        a.name, a.gender, a.born_tick, JSON.stringify(a.traits), JSON.stringify(a.skills), a.backstory, a.values_text,
        a.fears, a.goal, a.occupation, a.mood, a.energy, a.wealth, a.parent_a, a.parent_b, a.generation, a.status, a.activity,
      );
    return Number(r.lastInsertRowid);
  }
  agents(): Agent[] {
    return (this.db.prepare("SELECT * FROM agents WHERE status = 'alive' ORDER BY id").all() as Row[]).map(parseAgent);
  }
  agent(id: number): Agent | undefined {
    const r = this.db.prepare("SELECT * FROM agents WHERE id = ?").get(id) as Row | undefined;
    return r ? parseAgent(r) : undefined;
  }
  updateAgent(id: number, patch: Partial<Agent>): void {
    const keys = Object.keys(patch) as (keyof Agent)[];
    if (!keys.length) return;
    const vals = keys.map((k) => {
      const v = patch[k];
      return typeof v === "object" && v !== null ? JSON.stringify(v) : (v as string | number | null);
    });
    this.db.prepare(`UPDATE agents SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...vals, id);
  }

  // ---- relationships ----
  rel(from: number, to: number): Relationship {
    const r = this.db.prepare("SELECT * FROM relationships WHERE from_id = ? AND to_id = ?").get(from, to) as Row | undefined;
    if (r) return r as unknown as Relationship;
    return { from_id: from, to_id: to, affinity: 0, trust: 30, attraction: 0, kin: "", interactions: 0, last_tick: 0 };
  }
  saveRel(r: Relationship): void {
    this.db
      .prepare(
        `INSERT INTO relationships(from_id, to_id, affinity, trust, attraction, kin, interactions, last_tick) VALUES(?,?,?,?,?,?,?,?)
         ON CONFLICT(from_id, to_id) DO UPDATE SET affinity=excluded.affinity, trust=excluded.trust, attraction=excluded.attraction,
         kin=excluded.kin, interactions=excluded.interactions, last_tick=excluded.last_tick`,
      )
      .run(r.from_id, r.to_id, r.affinity, r.trust, r.attraction, r.kin, r.interactions, r.last_tick);
  }
  relsFrom(id: number): Relationship[] {
    return this.db.prepare("SELECT * FROM relationships WHERE from_id = ?").all(id) as unknown as Relationship[];
  }
  allRels(): Relationship[] {
    return this.db.prepare("SELECT * FROM relationships").all() as unknown as Relationship[];
  }

  // ---- bonds ----
  activeBondOf(id: number): Bond | undefined {
    return this.db
      .prepare("SELECT * FROM bonds WHERE status != 'ended' AND (a_id = ? OR b_id = ?)")
      .get(id, id) as unknown as Bond | undefined;
  }
  bonds(includeEnded = false): Bond[] {
    const sql = includeEnded ? "SELECT * FROM bonds ORDER BY id" : "SELECT * FROM bonds WHERE status != 'ended' ORDER BY id";
    return this.db.prepare(sql).all() as unknown as Bond[];
  }
  insertBond(a: number, b: number, tick: number): number {
    const r = this.db.prepare("INSERT INTO bonds(a_id, b_id, status, since_tick) VALUES(?,?,'dating',?)").run(a, b, tick);
    return Number(r.lastInsertRowid);
  }
  updateBond(id: number, patch: Partial<Bond>): void {
    const keys = Object.keys(patch) as (keyof Bond)[];
    this.db
      .prepare(`UPDATE bonds SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`)
      .run(...keys.map((k) => patch[k] as string | number | null), id);
  }

  // ---- memories ----
  addMemory(m: Omit<Memory, "id">): void {
    this.db
      .prepare("INSERT INTO memories(agent_id, tick, kind, content, importance, about_id) VALUES(?,?,?,?,?,?)")
      .run(m.agent_id, m.tick, m.kind, m.content, m.importance, m.about_id);
  }
  memories(agentId: number, limit = 40): Memory[] {
    return this.db
      .prepare("SELECT * FROM memories WHERE agent_id = ? ORDER BY tick DESC, id DESC LIMIT ?")
      .all(agentId, limit) as unknown as Memory[];
  }
  memoriesAbout(agentId: number, aboutId: number, limit = 5): Memory[] {
    return this.db
      .prepare("SELECT * FROM memories WHERE agent_id = ? AND about_id = ? ORDER BY tick DESC LIMIT ?")
      .all(agentId, aboutId, limit) as unknown as Memory[];
  }
  lessons(agentId: number, limit = 4): Memory[] {
    return this.db
      .prepare("SELECT * FROM memories WHERE agent_id = ? AND kind IN ('lesson','reflection') ORDER BY tick DESC LIMIT ?")
      .all(agentId, limit) as unknown as Memory[];
  }
  memoriesSince(agentId: number, tick: number): Memory[] {
    return this.db
      .prepare("SELECT * FROM memories WHERE agent_id = ? AND tick > ? AND kind = 'observation' ORDER BY importance DESC, tick DESC LIMIT 15")
      .all(agentId, tick) as unknown as Memory[];
  }

  // ---- events ----
  addEvent(tick: number, type: string, actors: number[], summary: string, detail?: unknown): number {
    const r = this.db
      .prepare("INSERT INTO events(tick, type, actors, summary, detail) VALUES(?,?,?,?,?)")
      .run(tick, type, JSON.stringify(actors), summary, detail === undefined ? null : JSON.stringify(detail));
    return Number(r.lastInsertRowid);
  }
  events(limit = 60, beforeId?: number, types?: string[]): TownEvent[] {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (beforeId) {
      where.push("id < ?");
      args.push(beforeId);
    }
    if (types?.length) {
      where.push(`type IN (${types.map(() => "?").join(",")})`);
      args.push(...types);
    }
    const sql = `SELECT id, tick, type, actors, summary FROM events ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY id DESC LIMIT ?`;
    return (this.db.prepare(sql).all(...args, limit) as Row[]).map((r) => ({
      ...(r as unknown as TownEvent),
      actors: JSON.parse(r.actors as string),
      detail: undefined,
    }));
  }
  eventsFor(agentId: number, limit = 30): TownEvent[] {
    return (this.db
      .prepare("SELECT id, tick, type, actors, summary FROM events WHERE EXISTS (SELECT 1 FROM json_each(events.actors) WHERE value = ?) ORDER BY id DESC LIMIT ?")
      .all(agentId, limit) as Row[]).map((r) => ({ ...(r as unknown as TownEvent), actors: JSON.parse(r.actors as string), detail: undefined }));
  }
  event(id: number): TownEvent | undefined {
    const r = this.db.prepare("SELECT * FROM events WHERE id = ?").get(id) as Row | undefined;
    if (!r) return undefined;
    return { ...(r as unknown as TownEvent), actors: JSON.parse(r.actors as string), detail: r.detail ? JSON.parse(r.detail as string) : null };
  }
  countEvents(type: string): number {
    return Number((this.db.prepare("SELECT COUNT(*) AS n FROM events WHERE type = ?").get(type) as Row).n);
  }

  // ---- llm usage ----
  logCall(engine: string, model: string, purpose: string, ok: boolean, ms: number, error?: string): void {
    this.db
      .prepare("INSERT INTO llm_calls(at, engine, model, purpose, ok, ms, error) VALUES(?,?,?,?,?,?,?)")
      .run(Date.now(), engine, model, purpose, ok ? 1 : 0, ms, error ?? null);
  }
  callsSince(ms: number): number {
    return Number((this.db.prepare("SELECT COUNT(*) AS n FROM llm_calls WHERE at > ? AND engine != 'mock'").get(ms) as Row).n);
  }
}
