import type { Store } from "../db.ts";
import type { Brain } from "../engine/brain.ts";
import type { Agent, Bond, ConversationResult, Gender, Milestone, Relationship, Skills } from "../types.ts";
import { SKILLS } from "../types.ts";
import { TICKS_PER_YEAR, HOURS_PER_DAY, ageAt, dayOf, hourOf, lifeStage } from "../clock.ts";
import { conversationTask, namingTask, reflectionTask, type Side } from "./prompts.ts";
import { OCCUPATION_FOR_SKILL, bondBetween, clampNum, labelFor, skillForOccupation, standing, turningPoint } from "./social.ts";

const DAY = HOURS_PER_DAY;
const firstName = (a: Agent) => a.name.split(" ")[0]!;
const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);

function weightedPick<T>(items: T[], weight: (t: T) => number): T | undefined {
  const ws = items.map((i) => Math.max(0, weight(i)));
  const total = ws.reduce((s, w) => s + w, 0);
  if (total <= 0) return undefined;
  let r = Math.random() * total;
  for (let i = 0; i < items.length; i++) {
    r -= ws[i]!;
    if (r <= 0) return items[i];
  }
  return items[items.length - 1];
}

export class World {
  running = false;
  private busy = false;
  private timer: NodeJS.Timeout | undefined;
  private announcedPause = 0;
  /** Extra work run every tick after conversations (for example the studio). */
  jobs: ((tick: number) => Promise<void>)[] = [];

  private store: Store;
  private brain: Brain;
  constructor(store: Store, brain: Brain) {
    this.store = store;
    this.brain = brain;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.store.setMeta("running", "1");
    this.schedule(0);
  }

  pause(): void {
    this.running = false;
    this.store.setMeta("running", "0");
    if (this.timer) clearTimeout(this.timer);
  }

  private schedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(async () => {
      const started = Date.now();
      await this.step().catch((e) => console.error("tick failed:", e));
      if (this.running) this.schedule(Math.max(0, this.store.settings().tickSeconds * 1000 - (Date.now() - started)));
    }, ms);
  }

  /** Advance the town by one simulated hour. */
  async step(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const tick = this.store.tick + 1;
      this.store.tick = tick;
      const hour = hourOf(tick);

      this.store.tx(() => {
        this.routine(tick);
        if (hour === 0) this.dailyUpkeep(tick);
      });
      await this.births(tick);
      if (hour >= 7 && hour <= 22) await this.socialise(tick);
      for (const job of this.jobs) await job(tick).catch((e) => console.error("job failed:", e));
      if (hour === 22) await this.reflect(tick);
      this.noteQuietPeriods(tick);
    } finally {
      this.busy = false;
    }
  }

  // -------------------------------------------------------------------------
  // Cheap, rule-based daily life: sleep, school, work, energy, money.

  private routine(tick: number): void {
    const hour = hourOf(tick);
    for (const a of this.store.agents()) {
      const age = ageAt(a.born_tick, tick);
      const stage = lifeStage(age);
      const patch: Partial<Agent> = {};
      const asleep = hour < 7 || hour >= 23 || (stage === "baby" && hour % 4 === 0);
      if (asleep) {
        patch.activity = "asleep";
        patch.energy = clampNum(a.energy + 7, 0, 100);
      } else if (stage === "baby") {
        patch.activity = "at home with family";
      } else if ((stage === "child" || stage === "teen") && hour >= 9 && hour < 15) {
        patch.activity = "at school";
        const s = { ...a.skills };
        const k = SKILLS[Math.floor(Math.random() * SKILLS.length)]!;
        s[k] = clampNum(s[k] + 0.15, 0, 100);
        patch.skills = s;
        patch.energy = clampNum(a.energy - 1, 0, 100);
      } else if (stage === "adult" && a.occupation && hour >= 9 && hour < 17) {
        const skill = skillForOccupation(a.occupation);
        patch.activity = `working as ${/^[aeiou]/i.test(a.occupation) ? "an" : "a"} ${a.occupation}`;
        if (skill) {
          const s = { ...a.skills };
          s[skill] = clampNum(s[skill] + 0.04 * (1 - s[skill] / 120), 0, 100);
          patch.skills = s;
          patch.wealth = a.wealth + 2 + s[skill] / 40;
        }
        patch.energy = clampNum(a.energy - 3, 0, 100);
      } else {
        patch.activity = "free time";
        patch.energy = clampNum(a.energy - 1.5, 0, 100);
      }
      this.store.updateAgent(a.id, patch);
    }
  }

  private dailyUpkeep(tick: number): void {
    const agents = this.store.agents();
    const byId = new Map(agents.map((a) => [a.id, a]));
    for (const a of agents) {
      const age = ageAt(a.born_tick, tick);
      const prevAge = ageAt(a.born_tick, tick - DAY);
      const stage = lifeStage(age);
      // Cost of living; parents cover children.
      if (stage === "adult") {
        this.store.updateAgent(a.id, { wealth: a.wealth - 12 });
      } else {
        for (const pid of [a.parent_a, a.parent_b]) {
          const p = pid ? byId.get(pid) : undefined;
          if (p) this.store.updateAgent(p.id, { wealth: (this.store.agent(p.id)?.wealth ?? p.wealth) - 4 });
        }
        // Children pick up their parents' strengths.
        const s: Skills = { ...a.skills };
        for (const k of SKILLS) {
          const best = Math.max(...[a.parent_a, a.parent_b].map((pid) => (pid ? (byId.get(pid)?.skills[k] ?? 0) : 0)));
          if (best > s[k]) s[k] = clampNum(s[k] + 0.2 + (best - s[k]) * 0.01, 0, 100);
        }
        this.store.updateAgent(a.id, { skills: s });
      }
      if (age > prevAge) {
        if (age === 13) {
          this.store.addEvent(tick, "milestone", [a.id], `${a.name} turned 13 and is now a teenager.`);
        } else if (age === 18) {
          const best = SKILLS.reduce((x, y) => (a.skills[y] > a.skills[x] ? y : x));
          const occupation = OCCUPATION_FOR_SKILL[best];
          this.store.updateAgent(a.id, { occupation, goal: `Make a name for myself as ${/^[aeiou]/i.test(occupation) ? "an" : "a"} ${occupation}.` });
          this.store.addEvent(tick, "milestone", [a.id], `${a.name} came of age and started work as ${/^[aeiou]/i.test(occupation) ? "an" : "a"} ${occupation}.`);
        } else if (age >= 18) {
          this.store.addEvent(tick, "birthday", [a.id], `${a.name} turned ${age}.`);
        }
      }
    }
    // Friendships that are not tended fade slowly.
    this.store.db
      .prepare("UPDATE relationships SET affinity = affinity * 0.985 WHERE kin = '' AND last_tick < ?")
      .run(tick - 5 * DAY);
  }

  // -------------------------------------------------------------------------
  // Conversations: the heart of the town.

  private place(a: Agent, b: Agent, tick: number): string {
    const hour = hourOf(tick);
    const stA = lifeStage(ageAt(a.born_tick, tick));
    const stB = lifeStage(ageAt(b.born_tick, tick));
    if ((stA === "child" || stA === "teen") && (stB === "child" || stB === "teen")) return hour < 15 ? "the schoolyard" : "the park by the river";
    if (hour >= 9 && hour < 17 && a.occupation && b.occupation) return "the studio";
    const evening = ["the café on Mill Street", "the town square", "the riverside path", "the bakery queue", "the library", "the corner pub", "the community garden"];
    return evening[(a.id * 7 + b.id * 3 + dayOf(tick)) % evening.length]!;
  }

  private pickPairs(tick: number, max: number): [Agent, Agent][] {
    const awake = this.store
      .agents()
      .filter((a) => a.activity !== "asleep" && lifeStage(ageAt(a.born_tick, tick)) !== "baby" && a.energy > 10);
    const bonds = this.store.bonds();
    const used = new Set<number>();
    const pairs: [Agent, Agent][] = [];
    for (let i = 0; i < max; i++) {
      const free = awake.filter((a) => !used.has(a.id));
      const init = weightedPick(free, (a) => 0.3 + a.traits.extraversion / 100 + a.energy / 300);
      if (!init) break;
      const initAge = ageAt(init.born_tick, tick);
      const target = weightedPick(
        free.filter((a) => a.id !== init.id),
        (o) => {
          const r = this.store.rel(init.id, o.id);
          const oAge = ageAt(o.born_tick, tick);
          let w = 1 + Math.max(0, r.affinity) / 25;
          if (r.kin) w += 1.5;
          if (init.occupation && init.occupation === o.occupation) w += 0.8;
          if (bondBetween(bonds, init.id, o.id)) w += 2.5;
          if (initAge >= 18 && oAge >= 18 && !r.kin) w += r.attraction / 30;
          if (r.affinity < -15) w += 0.7; // unfinished business
          if ((initAge < 18) !== (oAge < 18) && !r.kin) w *= 0.35;
          return w;
        },
      );
      if (!target) break;
      used.add(init.id);
      used.add(target.id);
      pairs.push([init, target]);
    }
    return pairs;
  }

  private milestonesFor(a: Agent, b: Agent, tick: number, ab: Relationship, ba: Relationship): Milestone[] {
    const ageA = ageAt(a.born_tick, tick);
    const ageB = ageAt(b.born_tick, tick);
    if (ageA < 18 || ageB < 18 || ab.kin || ba.kin) return [];
    const bonds = this.store.bonds();
    const together = bondBetween(bonds, a.id, b.id);
    const out: Milestone[] = [];
    if (!together) {
      const free = !this.store.activeBondOf(a.id) && !this.store.activeBondOf(b.id);
      if (free && Math.min(ab.attraction, ba.attraction) >= 40 && Math.min(ab.affinity, ba.affinity) >= 30) out.push("start_dating");
      return out;
    }
    out.push("break_up");
    const mutual = Math.min(ab.affinity, ba.affinity);
    if (together.status === "dating" && tick - together.since_tick >= 5 * DAY && mutual >= 55) out.push("get_married");
    const established = together.status === "married" || tick - together.since_tick >= 10 * DAY;
    if (established && !together.expecting_until && ageA <= 48 && ageB <= 48 && mutual >= 50) {
      const kids = this.store.agents().filter((c) => (c.parent_a === a.id && c.parent_b === b.id) || (c.parent_a === b.id && c.parent_b === a.id));
      const youngest = Math.min(...kids.map((c) => tick - c.born_tick), Infinity);
      if (kids.length < 4 && youngest >= TICKS_PER_YEAR) out.push("decide_to_have_child");
    }
    return out;
  }

  private side(self: Agent, other: Agent, tick: number): Side {
    const rel = this.store.rel(self.id, other.id);
    const bond = this.store.activeBondOf(self.id);
    const partnerId = bond ? (bond.a_id === self.id ? bond.b_id : bond.a_id) : null;
    const together = bond && partnerId === other.id ? bond : undefined;
    return {
      agent: self,
      age: ageAt(self.born_tick, tick),
      rel,
      label: labelFor(rel, together),
      memoriesAbout: this.store.memoriesAbout(self.id, other.id, 5).map((m) => m.content).reverse(),
      lessons: this.store.lessons(self.id, 3).map((m) => m.content),
      partnerName: partnerId ? (this.store.agent(partnerId)?.name ?? null) : null,
    };
  }

  private townNews(): string[] {
    return this.store
      .events(5, undefined, ["romance", "breakup", "marriage", "birth", "conflict", "reconciliation", "friendship", "milestone", "expecting", "launch", "sale", "review"])
      .map((e) => e.summary);
  }

  private async socialise(tick: number): Promise<void> {
    const max = this.store.settings().conversationsPerTick;
    if (!this.brain.hasBudget()) return;
    const pairs = this.pickPairs(tick, max);
    const news = this.townNews();
    const hour = hourOf(tick);
    const timeOfDay = hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening";
    await Promise.all(
      pairs.map(async ([a, b]) => {
        const sa = this.side(a, b, tick);
        const sb = this.side(b, a, tick);
        const milestones = this.milestonesFor(a, b, tick, sa.rel, sb.rel);
        const result = await this.brain.run(
          conversationTask({ a: sa, b: sb, place: this.place(a, b, tick), timeOfDay, milestones, townNews: news }),
        );
        if (result) this.store.tx(() => this.applyConversation(tick, a, b, result));
      }),
    );
  }

  private applyConversation(tick: number, a: Agent, b: Agent, c: ConversationResult): void {
    const before = standing(this.store.rel(a.id, b.id), this.store.rel(b.id, a.id));
    const adults = ageAt(a.born_tick, tick) >= 18 && ageAt(b.born_tick, tick) >= 18;
    const update = (from: Agent, to: Agent, f: ConversationResult["a_feels"]) => {
      const r = this.store.rel(from.id, to.id);
      const canAttract = adults && !r.kin;
      const next: Relationship = {
        ...r,
        affinity: clampNum(r.affinity + f.affinity, -100, 100),
        trust: clampNum(r.trust + f.trust, 0, 100),
        attraction: canAttract ? clampNum(r.attraction + f.attraction, 0, 100) : r.attraction,
        interactions: r.interactions + 1,
        last_tick: tick,
      };
      this.store.saveRel(next);
      if (f.memory) this.store.addMemory({ agent_id: from.id, tick, kind: "observation", content: f.memory, importance: f.importance, about_id: to.id });
      if (f.lesson) this.store.addMemory({ agent_id: from.id, tick, kind: "lesson", content: f.lesson, importance: 6, about_id: null });
      this.store.updateAgent(from.id, { energy: clampNum(from.energy - 4, 0, 100) });
      return next;
    };
    const ab = update(a, b, c.a_feels);
    const ba = update(b, a, c.b_feels);

    if (c.skill_shared !== "none") {
      const k = c.skill_shared;
      const [teacher, learner] = a.skills[k] >= b.skills[k] ? [a, b] : [b, a];
      const fresh = this.store.agent(learner.id)!;
      if (teacher.skills[k] > fresh.skills[k]) {
        const s = { ...fresh.skills, [k]: clampNum(fresh.skills[k] + Math.min(3, (teacher.skills[k] - fresh.skills[k]) * 0.1), 0, 100) };
        this.store.updateAgent(learner.id, { skills: s });
      }
    }

    const name = (s: "A" | "B") => (s === "A" ? a.name : b.name);
    this.store.addEvent(tick, "conversation", [a.id, b.id], c.summary, {
      setting: c.setting,
      dialogue: c.dialogue.map((d) => ({ speaker: name(d.speaker), line: d.line })),
      feelings: {
        [a.name]: { affinity: c.a_feels.affinity, trust: c.a_feels.trust, attraction: adults ? c.a_feels.attraction : 0 },
        [b.name]: { affinity: c.b_feels.affinity, trust: c.b_feels.trust, attraction: adults ? c.b_feels.attraction : 0 },
      },
      milestone: c.milestone,
      skill_shared: c.skill_shared,
    });

    const after = standing(ab, ba);
    const tp = turningPoint(before, after);
    if (tp && !bondBetween(this.store.bonds(), a.id, b.id)) {
      this.store.addEvent(tick, tp.type, [a.id, b.id], `${firstName(a)} and ${firstName(b)} ${tp.verb}.`);
    }
    this.applyMilestone(tick, a, b, c.milestone, ab, ba);
  }

  private applyMilestone(tick: number, a: Agent, b: Agent, m: Milestone, ab: Relationship, ba: Relationship): void {
    if (m === "none") return;
    // Re-check eligibility against the updated feelings.
    if (!this.milestonesFor(a, b, tick, ab, ba).includes(m)) return;
    const bond = bondBetween(this.store.bonds(), a.id, b.id);
    const memo = (id: number, about: number, text: string) =>
      this.store.addMemory({ agent_id: id, tick, kind: "observation", content: text, importance: 9, about_id: about });
    const an = firstName(a);
    const bn = firstName(b);
    switch (m) {
      case "start_dating":
        this.store.insertBond(a.id, b.id, tick);
        memo(a.id, b.id, `${bn} and I are together now.`);
        memo(b.id, a.id, `${an} and I are together now.`);
        this.store.addEvent(tick, "romance", [a.id, b.id], `${an} and ${bn} are now a couple.`);
        break;
      case "break_up":
        if (!bond) return;
        this.store.updateBond(bond.id, { status: "ended", ended_tick: tick, expecting_until: null });
        for (const x of [ab, ba]) {
          this.store.saveRel({ ...x, affinity: clampNum(x.affinity - 12, -100, 100), trust: clampNum(x.trust - 15, 0, 100), attraction: clampNum(x.attraction - 20, 0, 100) });
        }
        memo(a.id, b.id, `${bn} and I broke up.`);
        memo(b.id, a.id, `${an} and I broke up.`);
        this.store.addEvent(tick, "breakup", [a.id, b.id], `${an} and ${bn} have broken up.`);
        break;
      case "get_married":
        if (!bond) return;
        this.store.updateBond(bond.id, { status: "married", married_tick: tick });
        memo(a.id, b.id, `I married ${bn}.`);
        memo(b.id, a.id, `I married ${an}.`);
        this.store.addEvent(tick, "marriage", [a.id, b.id], `${an} and ${bn} got married. Half the town came.`);
        break;
      case "decide_to_have_child":
        if (!bond) return;
        this.store.updateBond(bond.id, { expecting_until: tick + 6 * DAY });
        memo(a.id, b.id, `${bn} and I are expecting a baby.`);
        memo(b.id, a.id, `${an} and I are expecting a baby.`);
        this.store.addEvent(tick, "expecting", [a.id, b.id], `${an} and ${bn} are expecting a child.`);
        break;
    }
  }

  // -------------------------------------------------------------------------
  // New generations.

  private async births(tick: number): Promise<void> {
    const due = this.store.bonds().filter((b) => b.expecting_until !== null && b.expecting_until <= tick);
    for (const bond of due) await this.birth(tick, bond);
  }

  private async birth(tick: number, bond: Bond): Promise<void> {
    const pa = this.store.agent(bond.a_id);
    const pb = this.store.agent(bond.b_id);
    this.store.updateBond(bond.id, { expecting_until: null });
    if (!pa || !pb) return;
    const r = Math.random();
    const gender: Gender = r < 0.48 ? "female" : r < 0.96 ? "male" : "nonbinary";
    const taken = this.store.agents().map((a) => a.name);
    const task = namingTask(pa, pb, gender, taken);
    const named = (await this.brain.run(task)) ?? task.mock();
    let name = named.name;
    if (taken.includes(name)) name = task.mock().name;

    const mix = (x: number, y: number) => Math.round(clampNum((x + y) / 2 + rand(-14, 14), 5, 95));
    const t = pa.traits;
    const u = pb.traits;
    const traits = {
      openness: mix(t.openness, u.openness),
      conscientiousness: mix(t.conscientiousness, u.conscientiousness),
      extraversion: mix(t.extraversion, u.extraversion),
      agreeableness: mix(t.agreeableness, u.agreeableness),
      neuroticism: mix(t.neuroticism, u.neuroticism),
    };
    const skills = Object.fromEntries(
      SKILLS.map((k) => [k, Math.round(((pa.skills[k] + pb.skills[k]) / 2) * 0.1 + rand(0, 6))]),
    ) as Skills;

    this.store.tx(() => {
      const id = this.store.insertAgent({
        name, gender, born_tick: tick, traits, skills,
        backstory: `Born on Day ${dayOf(tick)} into the family of ${pa.name} and ${pb.name}.`,
        values_text: "Still forming.", fears: "The dark, mostly.", goal: "Grow up.",
        occupation: "", mood: "curious", energy: 100, wealth: 0,
        parent_a: pa.id, parent_b: pb.id, generation: Math.max(pa.generation, pb.generation) + 1,
        status: "alive", activity: "at home with family",
      });
      const siblings = new Set<number>();
      for (const other of this.store.agents()) {
        if (other.id === id) continue;
        if (other.id === pa.id || other.id === pb.id) {
          this.store.saveRel({ from_id: id, to_id: other.id, affinity: 70, trust: 90, attraction: 0, kin: "parent", interactions: 0, last_tick: tick });
          this.store.saveRel({ from_id: other.id, to_id: id, affinity: 85, trust: 80, attraction: 0, kin: "child", interactions: 0, last_tick: tick });
        } else if (other.parent_a && [pa.id, pb.id].some((p) => p === other.parent_a || p === other.parent_b)) {
          siblings.add(other.id);
          this.store.saveRel({ from_id: id, to_id: other.id, affinity: 40, trust: 60, attraction: 0, kin: "sibling", interactions: 0, last_tick: tick });
          this.store.saveRel({ from_id: other.id, to_id: id, affinity: 40, trust: 60, attraction: 0, kin: "sibling", interactions: 0, last_tick: tick });
        } else {
          this.store.saveRel({ from_id: id, to_id: other.id, affinity: 5, trust: 40, attraction: 0, kin: "", interactions: 0, last_tick: tick });
          this.store.saveRel({ from_id: other.id, to_id: id, affinity: 5, trust: 40, attraction: 0, kin: "", interactions: 0, last_tick: tick });
        }
      }
      for (const p of [pa, pb]) {
        this.store.addMemory({ agent_id: p.id, tick, kind: "observation", content: `Our child ${name.split(" ")[0]} was born today.`, importance: 10, about_id: id });
      }
      this.store.addEvent(tick, "birth", [id, pa.id, pb.id], `${pa.name} and ${pb.name} welcomed a baby: ${name}.`);
    });
  }

  // -------------------------------------------------------------------------
  // End-of-day reflection: memories become lessons, moods and goals shift.

  private async reflect(tick: number): Promise<void> {
    const limit = this.store.settings().reflectionsPerDay;
    const candidates = this.store
      .agents()
      .filter((a) => ageAt(a.born_tick, tick) >= 13)
      .map((a) => {
        const since = Number(this.store.getMeta(`reflected:${a.id}`) ?? -Infinity);
        const recent = this.store.memoriesSince(a.id, Number.isFinite(since) ? since : -1e9);
        return { a, recent, score: recent.reduce((s, m) => s + m.importance, 0) };
      })
      .filter((c) => c.recent.length >= 2)
      .sort((x, y) => y.score - x.score)
      .slice(0, limit);

    for (const { a, recent } of candidates) {
      if (!this.brain.hasBudget()) break;
      const rels = this.store
        .relsFrom(a.id)
        .filter((r) => r.kin || Math.abs(r.affinity) >= 20 || r.attraction >= 30)
        .sort((x, y) => Math.abs(y.affinity) - Math.abs(x.affinity))
        .slice(0, 8)
        .map((r) => {
          const o = this.store.agent(r.to_id);
          const bond = bondBetween(this.store.bonds(), a.id, r.to_id);
          return o ? `${o.name}: ${labelFor(r, bond)} (affinity ${Math.round(r.affinity)}, trust ${Math.round(r.trust)})` : "";
        })
        .filter(Boolean);
      const out = await this.brain.run(
        reflectionTask({
          agent: a,
          age: ageAt(a.born_tick, tick),
          recent: recent.map((m) => m.content),
          lessons: this.store.lessons(a.id, 4).map((m) => m.content),
          relationships: rels,
        }),
      );
      if (!out) continue;
      this.store.tx(() => {
        for (const insight of out.insights) {
          this.store.addMemory({ agent_id: a.id, tick, kind: "reflection", content: insight, importance: 7, about_id: null });
        }
        const goalChanged = out.goal && out.goal !== a.goal;
        this.store.updateAgent(a.id, { mood: out.mood, goal: out.goal || a.goal });
        if (goalChanged) this.store.addEvent(tick, "goal", [a.id], `${a.name} has a new goal: ${out.goal}`);
        this.store.setMeta(`reflected:${a.id}`, String(tick));
      });
    }
  }

  private noteQuietPeriods(tick: number): void {
    if (this.brain.pausedUntil > Date.now() && this.announcedPause !== this.brain.pausedUntil) {
      this.announcedPause = this.brain.pausedUntil;
      this.store.addEvent(tick, "system", [], "The usage limit was reached. Conversations pause for 30 minutes while daily life goes on.");
    }
  }
}
