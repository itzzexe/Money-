import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/db.ts";
import { Brain, extractJson } from "../src/engine/brain.ts";
import { World } from "../src/sim/world.ts";
import { seedTown } from "../src/seed.ts";
import { validateConversation } from "../src/sim/prompts.ts";
import { labelFor, standing, turningPoint } from "../src/sim/social.ts";

test("extractJson tolerates code fences and chatter", () => {
  assert.deepEqual(extractJson('Sure!\n```json\n{"a": 1}\n```'), { a: 1 });
});

test("conversation validation clamps numbers and rejects unknown milestones", () => {
  const out = validateConversation(
    {
      dialogue: [{ speaker: "A", line: "hi" }, { speaker: "B", line: "hey" }, { speaker: "C", line: "?" }],
      summary: "x",
      a_feels: { affinity: 99, trust: -99, attraction: 3, memory: "m", importance: 50 },
      b_feels: {},
      milestone: "get_married",
      skill_shared: "juggling",
    },
    ["start_dating"],
  );
  assert.equal(out.dialogue.length, 2);
  assert.equal(out.a_feels.affinity, 15);
  assert.equal(out.a_feels.trust, -15);
  assert.equal(out.a_feels.importance, 10);
  assert.equal(out.milestone, "none");
  assert.equal(out.skill_shared, "none");
});

test("relationship labels and turning points", () => {
  const r = { from_id: 1, to_id: 2, affinity: 35, trust: 50, attraction: 0, kin: "" as const, interactions: 2, last_tick: 0 };
  assert.equal(labelFor(r), "friend");
  assert.equal(labelFor({ ...r, affinity: -20 }), "rival");
  assert.equal(turningPoint(standing({ ...r, affinity: -20 }, { ...r, affinity: -20 }), standing(r, r))?.type, "reconciliation");
});

test("the town lives: conversations, relationships, couples and children emerge offline", async () => {
  const store = new Store(":memory:");
  store.saveSettings({ engine: "mock", conversationsPerTick: 5, reflectionsPerDay: 6 });
  seedTown(store);
  const world = new World(store, new Brain(store));
  for (let i = 0; i < 24 * 120; i++) await world.step();

  const count = (t: string) => store.countEvents(t);
  assert.ok(count("conversation") > 500, "people talk");
  assert.ok(store.memories(1, 100).length > 10, "people remember");
  assert.ok(count("romance") >= 1, "someone fell in love");
  assert.ok(count("birth") >= 1, "a child was born");
  const kids = store.agents().filter((a) => a.parent_a);
  assert.ok(kids.length >= 1);
  const kid = kids[0]!;
  assert.equal(store.rel(kid.id, kid.parent_a!).kin, "parent");
  // nobody is in two active relationships
  const active = store.bonds().flatMap((b) => [b.a_id, b.b_id]);
  assert.equal(new Set(active).size, active.length);
  console.log(
    `120 days: ${count("conversation")} conversations, ${count("friendship")} friendships, ${count("conflict")} conflicts, ` +
      `${count("reconciliation")} reconciliations, ${count("romance")} romances, ${count("breakup")} break-ups, ` +
      `${count("marriage")} marriages, ${count("birth")} births, population ${store.agents().length}`,
  );
});

test("fate: people react in their own way and the push is weighted by their stance", async () => {
  const store = new Store(":memory:");
  store.saveSettings({ engine: "mock" });
  seedTown(store);
  const world = new World(store, new Brain(store));
  const before = store.rel(1, 2).affinity;
  const { result } = await world.fate([1, 2], "They get stuck in a lift together.", { money: 1, closeness: 1, mood: 0 });
  assert.equal(result.reactions.length, 2);
  const stance = result.reactions.find((r) => r.id === 1)!.stance;
  const after = store.rel(1, 2).affinity;
  if (stance === "refuse") assert.equal(after, before);
  if (stance === "defy") assert.ok(after < before, "defiance pushes the other way");
  if (stance === "embrace" || stance === "accept") assert.ok(after > before);
  assert.equal(store.fates()[0]!.status, "resolved");
  assert.ok(store.memories(1, 5).some((m) => m.importance === 8), "they remember it");
  await assert.rejects(world.fate([1, 1], "x y z", { money: 0, closeness: 0, mood: 0 }));
});

test("everyone has a look and a home; affairs and lies never involve children", async () => {
  const store = new Store(":memory:");
  store.saveSettings({ engine: "mock", conversationsPerTick: 5, reflectionsPerDay: 6 });
  seedTown(store);
  const world = new World(store, new Brain(store));
  for (let i = 0; i < 24 * 60; i++) await world.step();
  for (const a of store.agents()) {
    assert.ok(a.appearance.skin && a.appearance.top, `${a.name} has a look`);
    assert.ok(a.home_id, `${a.name} has a home`);
  }
  const YEAR = 24 * 12;
  for (const s of store.secrets().filter((x) => x.kind === "affair")) {
    for (const id of [s.holder_id, s.other_id]) {
      const a = store.agent(id)!;
      assert.ok(s.tick - a.born_tick >= 18 * YEAR, "affairs are between adults");
    }
  }
  for (const k of store.agents().filter((a) => a.parent_a && store.tick - a.born_tick < 18 * YEAR)) {
    const parents = [k.parent_a, k.parent_b].map((id) => store.agent(id!)?.home_id);
    assert.ok(parents.includes(k.home_id), "children live with a parent");
  }
});

test("older databases gain the new columns when opened", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const file = join(mkdtempSync(join(tmpdir(), "av-")), "old.db");
  const old = new DatabaseSync(file);
  old.exec("CREATE TABLE agents (id INTEGER PRIMARY KEY, name TEXT NOT NULL, gender TEXT NOT NULL, born_tick INTEGER NOT NULL, traits TEXT NOT NULL, skills TEXT NOT NULL, backstory TEXT NOT NULL DEFAULT '', values_text TEXT NOT NULL DEFAULT '', fears TEXT NOT NULL DEFAULT '', goal TEXT NOT NULL DEFAULT '', occupation TEXT NOT NULL DEFAULT '', mood TEXT NOT NULL DEFAULT 'calm', energy REAL NOT NULL DEFAULT 80, wealth REAL NOT NULL DEFAULT 100, parent_a INTEGER, parent_b INTEGER, generation INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'alive', activity TEXT NOT NULL DEFAULT '')");
  old.exec(`INSERT INTO agents(name, gender, born_tick, traits, skills) VALUES('Old Timer', 'male', -9000, '{"openness":50,"conscientiousness":50,"extraversion":50,"agreeableness":50,"neuroticism":50}', '{"research":10,"writing":10,"design":10,"sales":10,"analysis":10,"empathy":10}')`);
  old.close();
  const store = new Store(file);
  seedTown(store);
  const a = store.agents()[0]!;
  assert.equal(a.name, "Old Timer");
  assert.ok(a.appearance.skin);
  assert.ok(a.home_id);
});
