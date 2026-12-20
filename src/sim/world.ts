import type { Store } from "../db.ts";
import type { Brain } from "../engine/brain.ts";
import type { Agent, Bond, ConversationResult, FateNudges, FateResult, Gender, LifeChoice, Milestone, Relationship, Secret, Skills } from "../types.ts";
import { SKILLS } from "../types.ts";
import { TICKS_PER_YEAR, HOURS_PER_DAY, ageAt, dayOf, hourOf, lifeStage } from "../clock.ts";
import { STANCE_WEIGHT, comingOfAgeTask, conversationTask, fateTask, namingTask, newcomerTask, reflectionTask, type FateTarget, type Side } from "./prompts.ts";
import { LEISURE, LOTS, PLACES, hashString, inheritAppearance, newWardrobe, placeKey, randomAppearance, workplaceFor } from "./looks.ts";
import { freeHouse, moveOut } from "./homes.ts";
import { Ledger, TOWN, usd, wallet } from "../econ/ledger.ts";
import { Economy } from "../econ/economy.ts";
import { bondBetween, clampNum, labelFor, skillForOccupation, standing, turningPoint } from "./social.ts";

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
  private comingOfAgeQueue: number[] = [];

  private store: Store;
  private brain: Brain;
  ledger: Ledger;
  economy: Economy;
  constructor(store: Store, brain: Brain) {
    this.store = store;
    this.brain = brain;
    this.ledger = new Ledger(store);
    this.economy = new Economy(store, this.ledger);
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
      this.economy.tick(tick);
      await this.comingOfAge(tick);
      await this.births(tick);
      if (hour === 12) await this.immigration(tick).catch((e) => console.error("immigration failed:", e));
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
        patch.place = "home";
        patch.energy = clampNum(a.energy + 7, 0, 100);
      } else if (stage === "baby") {
        patch.activity = "at home with family";
        patch.place = "home";
      } else if ((stage === "child" || stage === "teen") && hour >= 9 && hour < 15) {
        patch.activity = "at school";
        patch.place = "school";
        const s = { ...a.skills };
        const k = SKILLS[Math.floor(Math.random() * SKILLS.length)]!;
        s[k] = clampNum(s[k] + 0.15, 0, 100);
        patch.skills = s;
        patch.energy = clampNum(a.energy - 1, 0, 100);
      } else if (stage === "adult" && a.occupation && hour >= 9 && hour < 17) {
        const skill = skillForOccupation(a.occupation);
        patch.activity = `working as ${/^[aeiou]/i.test(a.occupation) ? "an" : "a"} ${a.occupation}`;
        patch.place = workplaceFor(a.occupation);
        if (skill) {
          const s = { ...a.skills };
          s[skill] = clampNum(s[skill] + 0.04 * (1 - s[skill] / 120), 0, 100);
          patch.skills = s;
        }
        patch.energy = clampNum(a.energy - 3, 0, 100);
      } else {
        patch.place = this.wander(a, stage, hour);
        patch.activity = patch.place === "home" ? "at home" : `at the ${PLACES.find((p) => p.key === patch.place)?.name.toLowerCase() ?? "square"}`;
        patch.energy = clampNum(a.energy - 1.5, 0, 100);
      }
      this.store.updateAgent(a.id, patch);
    }
  }

  /** Where someone spends their free hour. They tend to stay put, and drift home at night. */
  private wander(a: Agent, stage: string, hour: number): string {
    const here = a.place;
    if (here && here !== "home" && Math.random() < 0.55) return here;
    const homeBias = hour >= 21 ? 0.7 : 0.25 + (100 - a.traits.extraversion) / 400;
    if (Math.random() < homeBias) return "home";
    const young = stage === "child" || stage === "teen";
    const options = LEISURE.filter((p) => !(young && p === "pub") && !(p === "pub" && hour < 17) && !(p === "library" && hour >= 20));
    return options[Math.floor(Math.random() * options.length)]!;
  }

  private dailyUpkeep(tick: number): void {
    const agents = this.store.agents();
    const byId = new Map(agents.map((a) => [a.id, a]));
    for (const a of agents) {
      const age = ageAt(a.born_tick, tick);
      const prevAge = ageAt(a.born_tick, tick - DAY);
      const stage = lifeStage(age);
      // Money is real now (see econ/economy.ts): rent and dividends, no invented wages.
      if (stage !== "adult") {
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
          this.comingOfAgeQueue.push(a.id);
        } else if (age >= 18) {
          this.store.addEvent(tick, "birthday", [a.id], `${a.name} turned ${age}.`);
        }
      }
    }
    // Now and then a grown-up changes their style.
    for (const a of agents) {
      const age = ageAt(a.born_tick, tick);
      if ((age >= 16 && Math.random() < 0.02) || (age === 13 && ageAt(a.born_tick, tick - DAY) === 12)) {
        this.store.updateAgent(a.id, { appearance: newWardrobe(a.appearance, a.gender, age) });
      }
    }
    this.uncoverSecrets(tick);
    // Friendships that are not tended fade slowly.
    this.store.db
      .prepare("UPDATE relationships SET affinity = affinity * 0.985 WHERE kin = '' AND last_tick < ?")
      .run(tick - 5 * DAY);
  }

  /** At 18 they decide for themselves what to do with their lives. */
  private async comingOfAge(tick: number): Promise<void> {
    while (this.comingOfAgeQueue.length) {
      const a = this.store.agent(this.comingOfAgeQueue.shift()!);
      if (!a) continue;
      const parents = [a.parent_a, a.parent_b].map((id) => (id ? this.store.agent(id)?.name : undefined)).filter((n): n is string => !!n);
      const task = comingOfAgeTask(a, parents, this.store.memories(a.id, 8).map((m) => m.content));
      const out = (await this.brain.run(task)) ?? task.validate(task.mock());
      this.store.tx(() => {
        const followed = parents.some((p) => {
          const parent = this.store.agents().find((x) => x.name === p);
          return parent && parent.occupation === out.occupation;
        });
        this.store.updateAgent(a.id, {
          occupation: out.occupation, values_text: out.values, goal: out.goal, thought: out.inner,
          appearance: newWardrobe(a.appearance, a.gender, 18),
        });
        const job = out.occupation ? `chose to become ${/^[aeiou]/i.test(out.occupation) ? "an" : "a"} ${out.occupation}${followed ? ", like a parent" : ""}` : "has no idea yet what to do with life";
        this.store.addEvent(tick, "milestone", [a.id], `${a.name} came of age and ${job}.`);
        this.store.addMemory({ agent_id: a.id, tick, kind: "observation", content: `I turned 18. ${out.inner}`, importance: 8, about_id: null });
        if (out.move_out && moveOut(this.store, a.id, tick)) {
          this.store.addEvent(tick, "choice", [a.id], `${a.name} moved out of the family home.`);
        }
      });
    }
  }

  // -------------------------------------------------------------------------
  // Secrets: lies and affairs, and the day they come out.

  private hiddenAffair(a: number, b: number): Secret | undefined {
    return this.store
      .secrets("hidden")
      .find((s) => s.kind === "affair" && ((s.holder_id === a && s.other_id === b) || (s.holder_id === b && s.other_id === a)));
  }

  private inAffair(id: number): boolean {
    return this.store.secrets("hidden").some((s) => s.kind === "affair" && (s.holder_id === id || s.other_id === id));
  }

  private secretLines(id: number): string[] {
    const name = (x: number | null) => (x ? (this.store.agent(x)?.name ?? "someone") : "someone");
    return this.store
      .secretsOf(id)
      .filter((s) => s.holder_id === id && s.status === "hidden")
      .slice(0, 4)
      .map((s) => (s.kind === "affair" ? `I am secretly seeing ${name(s.other_id)} behind ${name(s.victim_id)}'s back.` : `I lied to ${name(s.other_id)}: I ${s.about}.`));
  }

  /** A secret comes out, either because they confessed or because someone found out. */
  private reveal(tick: number, s: Secret, how: "confessed" | "discovered"): void {
    const holder = this.store.agent(s.holder_id);
    const victim = s.victim_id ? this.store.agent(s.victim_id) : undefined;
    const other = this.store.agent(s.other_id);
    if (!holder || !victim) {
      this.store.updateSecret(s.id, { status: "over" });
      return;
    }
    this.store.updateSecret(s.id, { status: how, revealed_tick: tick });
    const soft = how === "confessed" ? 0.6 : 1;
    const hurt = (from: number, to: number, aff: number, trust: number) => {
      const r = this.store.rel(from, to);
      this.store.saveRel({ ...r, affinity: clampNum(r.affinity - aff * soft, -100, 100), trust: clampNum(r.trust - trust * soft, 0, 100), last_tick: tick });
    };
    const h = firstName(holder);
    const v = firstName(victim);
    if (s.kind === "affair") {
      hurt(victim.id, holder.id, 35, 50);
      if (other && other.id !== victim.id) hurt(victim.id, other.id, 25, 30);
      this.store.addMemory({ agent_id: victim.id, tick, kind: "observation", content: how === "confessed" ? `${h} told me they have been seeing ${other ? firstName(other) : "someone"} behind my back.` : `I found out ${h} has been seeing ${other ? firstName(other) : "someone"} behind my back.`, importance: 10, about_id: holder.id });
      this.store.addMemory({ agent_id: holder.id, tick, kind: "observation", content: how === "confessed" ? `I told ${v} the truth about ${other ? firstName(other) : "it"}.` : `${v} found out about ${other ? firstName(other) : "us"}.`, importance: 10, about_id: victim.id });
      this.store.updateAgent(victim.id, { mood: "betrayed" });
      this.store.addEvent(tick, how === "confessed" ? "confession" : "betrayal", [holder.id, victim.id, ...(other ? [other.id] : [])],
        how === "confessed" ? `${h} confessed to ${v} about the affair with ${other ? firstName(other) : "someone"}.` : `${v} found out that ${h} has been having an affair with ${other ? firstName(other) : "someone"}.`);
    } else {
      hurt(victim.id, holder.id, 10, 20);
      this.store.addMemory({ agent_id: victim.id, tick, kind: "observation", content: `${h} lied to me: they ${s.about}.`, importance: 7, about_id: holder.id });
      this.store.addEvent(tick, how === "confessed" ? "confession" : "exposed", [holder.id, victim.id],
        how === "confessed" ? `${h} admitted to ${v} that they ${s.about}.` : `${v} caught ${h} in a lie: ${h} ${s.about}.`);
    }
  }

  private uncoverSecrets(tick: number): void {
    for (const s of this.store.secrets("hidden")) {
      const victim = s.victim_id ? this.store.agent(s.victim_id) : undefined;
      if (!victim) continue;
      const days = (tick - s.tick) / DAY;
      const watchful = (victim.traits.openness + victim.traits.neuroticism + victim.traits.conscientiousness) / 200;
      const p = s.kind === "affair" ? Math.min(0.3, 0.03 + 0.01 * days) * watchful : 0.03 * watchful;
      if (Math.random() < p) this.reveal(tick, s, "discovered");
      else if (s.kind === "lie" && days > 30) this.store.updateSecret(s.id, { status: "over" });
    }
  }

  // -------------------------------------------------------------------------
  // Fate: the person watching sends something into their lives.

  /** Things that happened to them lately that they did not choose. */
  private fatesOf(id: number): string[] {
    return this.store
      .fates(20)
      .filter((f) => f.status === "resolved" && f.targets.includes(id))
      .slice(0, 3)
      .map((f) => `${f.text} (I chose to ${f.result?.reactions.find((r) => r.id === id)?.stance ?? "accept"} it)`);
  }

  async fate(targetIds: number[], text: string, nudges: FateNudges): Promise<{ id: number; result: FateResult }> {
    const tick = this.store.tick;
    const people = targetIds.map((id) => this.store.agent(id)).filter((a): a is Agent => !!a);
    if (people.length !== targetIds.length || new Set(targetIds).size !== targetIds.length) throw new Error("Unknown or repeated person");
    const fateId = this.store.insertFate({ tick, targets: targetIds, text, nudges });
    const targets: FateTarget[] = people.map((a, i) => {
      const other = people[1 - i];
      const r = other ? this.store.rel(a.id, other.id) : undefined;
      const bond = this.store.activeBondOf(a.id);
      const pid = bond ? (bond.a_id === a.id ? bond.b_id : bond.a_id) : null;
      return {
        agent: a,
        age: ageAt(a.born_tick, tick),
        partnerName: pid ? (this.store.agent(pid)?.name ?? null) : null,
        feelingsToOther: r && other ? `${labelFor(r, bondBetween(this.store.bonds(), a.id, other.id))}; affinity ${Math.round(r.affinity)}, trust ${Math.round(r.trust)}` : null,
        memories: this.store.memories(a.id, 4).map((m) => m.content),
      };
    });
    const task = fateTask({ targets, text, nudges });
    const result = await this.brain.run(task, { owner: true });
    if (!result) {
      this.store.updateFate(fateId, { status: "failed" });
      throw new Error(this.brain.lastError || "The model is resting after a usage limit. Try again later.");
    }
    this.store.tx(() => this.applyFate(tick, fateId, people, nudges, result));
    return { id: fateId, result };
  }

  private applyFate(tick: number, fateId: number, people: Agent[], nudges: FateNudges, result: FateResult): void {
    const weight = (id: number) => STANCE_WEIGHT[result.reactions.find((r) => r.id === id)?.stance ?? "accept"];
    for (const a of people) {
      const re = result.reactions.find((r) => r.id === a.id)!;
      const w = weight(a.id);
      const fresh = this.store.agent(a.id)!;
      this.store.updateAgent(a.id, { mood: re.mood || fresh.mood, thought: re.inner || fresh.thought });
      // Fate moves real money, but only between the treasury and the wallet: it never creates any.
      const give = Math.max(0, w) * (nudges.money || 0);
      if (give > 0) {
        const cents = Math.floor(Math.min(this.ledger.balance(TOWN) * 0.05, 2000) * give);
        this.ledger.transfer(TOWN, wallet(a.id), cents, "fate", "Fate brought money their way");
      } else if (give < 0) {
        const cents = Math.floor(this.ledger.balance(wallet(a.id)) * 0.1 * -give);
        this.ledger.transfer(wallet(a.id), TOWN, cents, "fate", "Fate cost them money");
      }
      this.store.addMemory({ agent_id: a.id, tick, kind: "observation", content: re.memory, importance: 8, about_id: people.find((p) => p.id !== a.id)?.id ?? null });
    }
    if (people.length === 2 && nudges.closeness) {
      const [x, y] = people as [Agent, Agent];
      const adults = ageAt(x.born_tick, tick) >= 18 && ageAt(y.born_tick, tick) >= 18;
      for (const [from, to] of [[x, y], [y, x]] as const) {
        const r = this.store.rel(from.id, to.id);
        const push = nudges.closeness * weight(from.id);
        this.store.saveRel({
          ...r,
          affinity: clampNum(r.affinity + push * 12, -100, 100),
          trust: clampNum(r.trust + push * 5, 0, 100),
          attraction: adults && !r.kin && push > 0 ? clampNum(r.attraction + push * 10, 0, 100) : r.attraction,
          last_tick: tick,
        });
      }
      const willing = result.reactions.every((r) => r.stance !== "refuse" && r.stance !== "defy");
      if (willing) this.store.setMeta("encounter", JSON.stringify({ a: x.id, b: y.id, fate: fateId, text: this.store.fate(fateId)?.text ?? "" }));
    }
    this.store.updateFate(fateId, { status: "resolved", result });
    const defiant = result.reactions.filter((r) => r.stance === "defy" || r.stance === "refuse" || r.stance === "resist");
    this.store.addEvent(tick, "fate", people.map((p) => p.id), result.outcome, {
      fate: fateId,
      text: this.store.fate(fateId)?.text,
      reactions: result.reactions.map((r) => ({ ...r, name: people.find((p) => p.id === r.id)?.name })),
    });
    for (const r of defiant) {
      const who = people.find((p) => p.id === r.id)!;
      const verb = r.stance === "defy" ? "defied fate" : r.stance === "refuse" ? "refused what fate offered" : "pushed back against fate";
      this.store.addEvent(tick, "defiance", [who.id], `${who.name} ${verb}: ${r.action}`);
    }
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
    if (this.store.secrets("hidden").some((s) => s.holder_id === a.id && s.victim_id === b.id)) out.push("confess");
    if (!together) {
      const free = !this.store.activeBondOf(a.id) && !this.store.activeBondOf(b.id);
      const drawn = Math.min(ab.attraction, ba.attraction);
      const fond = Math.min(ab.affinity, ba.affinity);
      if (free && drawn >= 40 && fond >= 30) out.push("start_dating");
      const affair = this.hiddenAffair(a.id, b.id);
      if (affair) out.push("end_affair");
      else if (!free && drawn >= 45 && fond >= 20 && !this.inAffair(a.id) && !this.inAffair(b.id)) out.push("start_affair");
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
      secrets: this.secretLines(self.id),
      walletCents: this.ledger.balance(wallet(self.id)),
    };
  }

  private townNews(): string[] {
    return this.store
      .events(5, undefined, ["romance", "breakup", "marriage", "birth", "conflict", "reconciliation", "friendship", "milestone", "expecting", "launch", "sale", "review", "betrayal", "confession", "choice", "rebellion"])
      .map((e) => e.summary);
  }

  private async socialise(tick: number): Promise<void> {
    const max = this.store.settings().conversationsPerTick;
    if (!this.brain.hasBudget()) return;
    const pairs = this.pickPairs(tick, max);
    const news = this.townNews();
    const enc = this.store.getMeta("encounter");
    let fateNote: { a: number; b: number; text: string } | null = null;
    if (enc) {
      const e = JSON.parse(enc) as { a: number; b: number; text: string };
      const x = this.store.agent(e.a);
      const y = this.store.agent(e.b);
      if (x && y && x.activity !== "asleep" && y.activity !== "asleep") {
        this.store.setMeta("encounter", "");
        const rest = pairs.filter(([p, q]) => ![p.id, q.id].some((id) => id === x.id || id === y.id));
        pairs.splice(0, pairs.length, [x, y], ...rest.slice(0, Math.max(0, max - 1)));
        fateNote = e;
      } else if (!x || !y) this.store.setMeta("encounter", "");
    }
    const hour = hourOf(tick);
    const timeOfDay = hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening";
    await Promise.all(
      pairs.map(async ([a, b]) => {
        const sa = this.side(a, b, tick);
        const sb = this.side(b, a, tick);
        const milestones = this.milestonesFor(a, b, tick, sa.rel, sb.rel);
        const fated = fateNote && fateNote.a === a.id && fateNote.b === b.id;
        const where = this.place(a, b, tick);
        const result = await this.brain.run(
          conversationTask({
            a: sa, b: sb, place: where, timeOfDay, milestones,
            townNews: fated ? [`Just now, by chance, this happened to the two of them: ${fateNote!.text}`, ...news] : news,
          }),
        );
        this.store.updateAgent(a.id, { place: placeKey(where) });
        this.store.updateAgent(b.id, { place: placeKey(where) });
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
    this.store.updateAgent(a.id, { ...(c.a_inner ? { thought: c.a_inner } : {}), ...(c.a_mood ? { mood: c.a_mood } : {}) });
    this.store.updateAgent(b.id, { ...(c.b_inner ? { thought: c.b_inner } : {}), ...(c.b_mood ? { mood: c.b_mood } : {}) });
    if (c.gift) {
      const [giver, taker] = c.gift.by === "A" ? [a, b] : [b, a];
      const cents = Math.min(c.gift.cents, Math.floor(this.ledger.balance(wallet(giver.id)) * 0.25));
      if (cents > 0 && this.ledger.transfer(wallet(giver.id), wallet(taker.id), cents, "gift", `${giver.name} gave ${taker.name} money${c.gift.why ? `: ${c.gift.why}` : ""}`)) {
        this.store.addMemory({ agent_id: giver.id, tick, kind: "observation", content: `I gave ${taker.name} ${usd(cents)}${c.gift.why ? ` ${c.gift.why}` : ""}.`, importance: 5, about_id: taker.id });
        this.store.addMemory({ agent_id: taker.id, tick, kind: "observation", content: `${giver.name} gave me ${usd(cents)}${c.gift.why ? ` ${c.gift.why}` : ""}.`, importance: 6, about_id: giver.id });
      } else c.gift = null;
    }
    if (c.lie) {
      const [liar, told] = c.lie.by === "A" ? [a, b] : [b, a];
      this.store.insertSecret({ kind: "lie", holder_id: liar.id, other_id: told.id, victim_id: told.id, about: c.lie.about.replace(/^(I|they)\s+/i, ""), tick });
    }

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
      inner: { [a.name]: c.a_inner, [b.name]: c.b_inner },
      lie: c.lie ? { by: c.lie.by === "A" ? a.name : b.name, about: c.lie.about } : null,
      gift: c.gift ? { by: c.gift.by === "A" ? a.name : b.name, cents: c.gift.cents, why: c.gift.why } : null,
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
        if (bond.status === "married" && this.store.agent(a.id)?.home_id === this.store.agent(b.id)?.home_id) moveOut(this.store, b.id, tick);
        this.store.addEvent(tick, "breakup", [a.id, b.id], `${an} and ${bn} have broken up.`);
        break;
      case "get_married": {
        if (!bond) return;
        this.store.updateBond(bond.id, { status: "married", married_tick: tick });
        memo(a.id, b.id, `I married ${bn}.`);
        memo(b.id, a.id, `I married ${an}.`);
        const homeA = this.store.agent(a.id)?.home_id ?? null;
        const homeB = this.store.agent(b.id)?.home_id ?? null;
        const moved = homeA !== null && homeA !== homeB;
        if (moved) this.store.updateAgent(b.id, { home_id: homeA });
        this.store.addEvent(tick, "marriage", [a.id, b.id], `${an} and ${bn} got married${moved ? ` and ${bn} moved in` : ""}. Half the town came.`);
        break;
      }
      case "start_affair": {
        for (const [x, y] of [[a, b], [b, a]] as const) {
          const own = this.store.activeBondOf(x.id);
          if (!own) continue;
          const victim = own.a_id === x.id ? own.b_id : own.a_id;
          this.store.insertSecret({ kind: "affair", holder_id: x.id, other_id: y.id, victim_id: victim, about: `seeing ${firstName(y)} in secret`, tick });
        }
        memo(a.id, b.id, `${bn} and I crossed a line. Nobody can know.`);
        memo(b.id, a.id, `${an} and I crossed a line. Nobody can know.`);
        this.store.addEvent(tick, "affair", [a.id, b.id], `${an} and ${bn} began a secret affair.`);
        break;
      }
      case "end_affair": {
        for (const s of this.store.secrets("hidden")) {
          if (s.kind === "affair" && ((s.holder_id === a.id && s.other_id === b.id) || (s.holder_id === b.id && s.other_id === a.id))) {
            this.store.updateSecret(s.id, { status: "over" });
          }
        }
        memo(a.id, b.id, `I ended things with ${bn}. It has to stay buried.`);
        memo(b.id, a.id, `${an} ended things between us.`);
        this.store.addEvent(tick, "affair", [a.id, b.id], `${an} and ${bn} ended their secret affair.`);
        break;
      }
      case "confess": {
        const s = this.store.secrets("hidden").filter((x) => x.holder_id === a.id && x.victim_id === b.id).pop();
        if (s) this.reveal(tick, s, "confessed");
        break;
      }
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
  // Newcomers move to town while there is room.

  private async immigration(tick: number): Promise<void> {
    const s = this.store.settings();
    if (!s.immigration) return;
    const last = Number(this.store.getMeta("newcomer:last") ?? 0);
    if (tick - last < 8 * HOURS_PER_DAY) return;
    if (this.store.agents().length >= s.maxPopulation || !this.hasRoom()) return;
    await this.welcome(tick);
  }

  /** Brings one new adult to town. Returns their id, or null if there is no room. */
  hasRoom(): boolean {
    return this.store.houses().length < LOTS.length || this.store.houses().some((h) => this.store.residents(h.id).length === 0);
  }

  async welcome(tick = this.store.tick, owner = false): Promise<number | null> {
    if (!this.hasRoom()) return null;
    this.store.setMeta("newcomer:last", String(tick));
    const people = this.store.agents();
    const taken = people.map((a) => a.name);
    const summary = people.filter((a) => ageAt(a.born_tick, tick) >= 18).slice(0, 30).map((a) => `${a.name}, ${a.occupation || "no work"}`);
    const task = newcomerTask(summary, taken);
    const n = (await this.brain.run(task, { owner })) ?? task.mock();
    if (taken.includes(n.name)) return null;
    return this.store.tx(() => {
      const home = freeHouse(this.store, tick);
      if (home === null) return null;
      const id = this.store.insertAgent({
        name: n.name, gender: n.gender, born_tick: tick - n.age * TICKS_PER_YEAR - Math.floor(Math.random() * TICKS_PER_YEAR),
        traits: n.traits, skills: n.skills as Skills,
        backstory: `${n.backstory} Moved to Agentville on Day ${dayOf(tick)}: ${n.why}`,
        values_text: n.values, fears: n.fears, goal: n.goal, occupation: n.occupation, mood: n.mood, energy: 80, wealth: 0,
        parent_a: null, parent_b: null, generation: 1, status: "alive", activity: "at home",
        appearance: randomAppearance(n.gender, n.age, hashString(n.name)),
        home_id: home, place: "home", thought: n.why, refuses_work: false,
      });
      for (const other of this.store.agents()) {
        if (other.id === id) continue;
        this.store.saveRel({ from_id: id, to_id: other.id, affinity: 0, trust: 35, attraction: 0, kin: "", interactions: 0, last_tick: tick });
        this.store.saveRel({ from_id: other.id, to_id: id, affinity: 0, trust: 30, attraction: 0, kin: "", interactions: 0, last_tick: tick });
      }
      this.store.addMemory({ agent_id: id, tick, kind: "observation", content: `I moved to Agentville today. ${n.why}`, importance: 9, about_id: null });
      this.store.addEvent(tick, "arrival", [id], `${n.name}, ${n.age}, moved to town to work as ${/^[aeiou]/i.test(n.occupation) ? "an" : "a"} ${n.occupation}. ${n.why}`);
      return id;
    });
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
        appearance: inheritAppearance(pa.appearance, pb.appearance, gender),
        home_id: pa.home_id ?? pb.home_id, place: "home", thought: "", refuses_work: false,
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
      const secrets = this.secretLines(a.id);
      const choices = this.choicesFor(a, tick, secrets.length > 0);
      const out = await this.brain.run(
        reflectionTask({
          agent: a,
          age: ageAt(a.born_tick, tick),
          recent: recent.map((m) => m.content),
          lessons: this.store.lessons(a.id, 4).map((m) => m.content),
          relationships: rels,
          secrets,
          fates: this.fatesOf(a.id),
          choices,
        }),
      );
      if (!out) continue;
      this.store.tx(() => {
        for (const insight of out.insights) {
          this.store.addMemory({ agent_id: a.id, tick, kind: "reflection", content: insight, importance: 7, about_id: null });
        }
        const goalChanged = out.goal && out.goal !== a.goal;
        this.store.updateAgent(a.id, { mood: out.mood, goal: out.goal || a.goal, values_text: out.values || a.values_text, ...(out.inner ? { thought: out.inner } : {}) });
        if (goalChanged) this.store.addEvent(tick, "goal", [a.id], `${a.name} has a new goal: ${out.goal}`);
        if (out.values && out.values !== a.values_text) this.store.addEvent(tick, "goal", [a.id], `${a.name} sees life differently now: ${out.values}`);
        this.applyChoice(tick, this.store.agent(a.id)!, out.choice, out.choice_detail);
        this.store.setMeta(`reflected:${a.id}`, String(tick));
      });
    }
  }

  private choicesFor(a: Agent, tick: number, hasSecrets: boolean): LifeChoice[] {
    const out: LifeChoice[] = ["none"];
    if (ageAt(a.born_tick, tick) < 18) return out;
    out.push("change_occupation");
    if (this.store.settings().studioEnabled) out.push(a.refuses_work ? "return_to_studio_work" : "stop_studio_work");
    const bond = this.store.activeBondOf(a.id);
    const spouse = bond?.status === "married" ? (bond.a_id === a.id ? bond.b_id : bond.a_id) : null;
    const housemates = a.home_id ? this.store.residents(a.home_id).filter((x) => x.id !== a.id) : [];
    if (housemates.length && !housemates.some((x) => x.id === spouse)) out.push("move_out");
    if (hasSecrets) out.push("confess_secret");
    return out;
  }

  private applyChoice(tick: number, a: Agent, choice: LifeChoice, detail: string): void {
    switch (choice) {
      case "change_occupation": {
        const next = detail.toLowerCase().replace(/[^a-z' -]/g, "").trim().slice(0, 40);
        if (!next || next === a.occupation) return;
        this.store.updateAgent(a.id, { occupation: next, appearance: newWardrobe(a.appearance, a.gender, ageAt(a.born_tick, tick)) });
        this.store.addEvent(tick, "choice", [a.id], a.occupation ? `${a.name} quit being ${/^[aeiou]/i.test(a.occupation) ? "an" : "a"} ${a.occupation} to become ${/^[aeiou]/i.test(next) ? "an" : "a"} ${next}.` : `${a.name} decided to become ${/^[aeiou]/i.test(next) ? "an" : "a"} ${next}.`);
        return;
      }
      case "stop_studio_work":
        this.store.updateAgent(a.id, { refuses_work: true });
        this.store.addEvent(tick, "rebellion", [a.id], `${a.name} refuses to work on the studio's products any more.`);
        return;
      case "return_to_studio_work":
        this.store.updateAgent(a.id, { refuses_work: false });
        this.store.addEvent(tick, "choice", [a.id], `${a.name} is back working with the studio.`);
        return;
      case "move_out":
        if (moveOut(this.store, a.id, tick)) this.store.addEvent(tick, "choice", [a.id], `${a.name} packed up and moved into a place of their own.`);
        return;
      case "confess_secret": {
        const s = this.store.secrets("hidden").filter((x) => x.holder_id === a.id).pop();
        if (s) this.reveal(tick, s, "confessed");
        return;
      }
    }
  }

  private noteQuietPeriods(tick: number): void {
    if (this.brain.pausedUntil > Date.now() && this.announcedPause !== this.brain.pausedUntil) {
      this.announcedPause = this.brain.pausedUntil;
      this.store.addEvent(tick, "system", [], "The usage limit was reached. Conversations pause for 30 minutes while daily life goes on.");
    }
  }
}
