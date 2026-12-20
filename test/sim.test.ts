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
