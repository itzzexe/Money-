import type { Task } from "../engine/brain.ts";
import type {
  Agent, ChildProfile, ComingOfAge, ConversationResult, FateNudges, FateReaction, FateResult, FateStance, Feelings, Gender,
  LifeChoice, Milestone, ReflectionResult, Relationship,
} from "../types.ts";
import { SKILLS } from "../types.ts";

export interface Side {
  agent: Agent;
  age: number;
  rel: Relationship; // this person's feelings towards the other
  label: string; // how this person sees the other
  memoriesAbout: string[];
  lessons: string[];
  partnerName: string | null;
  secrets: string[]; // what this person is hiding right now
  walletCents: number; // real US dollars this person holds, in cents
}

export interface ConversationInput {
  a: Side;
  b: Side;
  place: string;
  timeOfDay: string;
  milestones: Milestone[];
  townNews: string[];
}

const clamp = (n: unknown, lo: number, hi: number, dflt = 0): number => {
  const v = typeof n === "number" && Number.isFinite(n) ? n : dflt;
  return Math.max(lo, Math.min(hi, Math.round(v)));
};
const str = (v: unknown, max = 400): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)]!;
const firstName = (a: Agent) => a.name.split(" ")[0]!;

function describe(s: Side): string {
  const t = s.agent.traits;
  return [
    `Name: ${s.agent.name} (${s.agent.gender}, age ${s.age})`,
    `Occupation: ${s.agent.occupation || "none yet"}`,
    `Personality (0-100): openness ${t.openness}, conscientiousness ${t.conscientiousness}, extraversion ${t.extraversion}, agreeableness ${t.agreeableness}, neuroticism ${t.neuroticism}`,
    `Backstory: ${s.agent.backstory}`,
    `Values: ${s.agent.values_text}`,
    `Fears: ${s.agent.fears}`,
    `Current goal: ${s.agent.goal}`,
    `Mood right now: ${s.agent.mood}; energy ${Math.round(s.agent.energy)}/100`,
    `Partner: ${s.partnerName ?? "none"}`,
    `Money in their wallet: $${(s.walletCents / 100).toFixed(2)} (real US dollars the town earned from real sales)`,
    `Feelings toward the other person: affinity ${Math.round(s.rel.affinity)} (-100..100), trust ${Math.round(s.rel.trust)}/100, attraction ${Math.round(s.rel.attraction)}/100. Sees them as: ${s.label}.`,
    `What they remember about the other person: ${s.memoriesAbout.length ? s.memoriesAbout.map((m) => `"${m}"`).join(" ") : "nothing specific yet"}`,
    `Things they have learned about life: ${s.lessons.length ? s.lessons.map((m) => `"${m}"`).join(" ") : "nothing written down yet"}`,
    `Last private thought: ${s.agent.thought || "none recorded"}`,
    `Secrets they are keeping: ${s.secrets.length ? s.secrets.map((m) => `"${m}"`).join(" ") : "none"}`,
  ].join("\n");
}

const CONVERSATION_SYSTEM = `You write moments from the life of the residents of Agentville, a small town that runs on its own.
Each moment is one conversation between two people. It must follow from who they are: their personality numbers, history, memories of each other, mood, secrets and current feelings.
People here are free and fully human. Nobody steers them. They can joke, disagree, misread each other, hold grudges, apologise, comfort, flirt, teach, envy and forgive. They can also lie, flatter, hide things, be petty, say one thing and think another, change their minds, and act against their own interests. Low-agreeableness or high-neuroticism people get prickly; strangers are polite but guarded. Do not make everyone nice. Do not resolve every tension. Do not punish or reward anyone to make a point.
What someone says and what they privately think can differ; record the private thought separately.
Write natural, specific dialogue. No speeches, no therapy-speak, no platitudes. Keep romance, betrayal and conflict non-explicit and non-graphic. Nobody under 18 is ever part of romance or attraction.
Feelings change gradually. Most conversations move numbers by only a few points; only a truly significant moment moves them by 10 or more.
Reply with a single JSON object and nothing else.`;

const MILESTONE_NOTES: Record<Milestone, string> = {
  none: "",
  start_dating: "start_dating: they become a couple",
  break_up: "break_up: they end their relationship",
  get_married: "get_married: they marry",
  decide_to_have_child: "decide_to_have_child: they decide to have a baby",
  start_affair: "start_affair: they begin a secret affair, betraying a partner",
  end_affair: "end_affair: they end their secret affair",
  confess: "confess: A confesses a secret to B, who was hurt by it",
};

export function conversationTask(input: ConversationInput): Task<ConversationResult> {
  const { a, b } = input;
  const milestoneText = input.milestones.length
    ? `Milestones that would be believable right now if the conversation naturally leads there (otherwise "none"): ${input.milestones.map((m) => MILESTONE_NOTES[m]).join("; ")}. Choose one only if it truly fits this moment and these people; most conversations have none.`
    : `No milestones are available; use "none".`;
  const prompt = `Place: ${input.place}. Time: ${input.timeOfDay}.
Recent news around town: ${input.townNews.length ? input.townNews.join(" | ") : "a quiet stretch"}

PERSON A
${describe(a)}

PERSON B
${describe(b)}

${milestoneText}

Return JSON with exactly these keys:
{
  "setting": "one short line on where they are and why they ran into each other",
  "dialogue": [{"speaker": "A" or "B", "line": "..."}],   // 4 to 10 lines
  "summary": "one sentence in third person naming both people",
  "a_feels": {"affinity": -15..15, "trust": -15..15, "attraction": -15..15, "memory": "what A will remember, first person, one sentence", "importance": 1..10, "lesson": "a general lesson A takes away, or empty string"},
  "b_feels": { same keys for B },
  "milestone": "none" or one of the listed milestones,
  "skill_shared": "none" or the skill one of them taught the other (${SKILLS.join(", ")}),
  "a_inner": "what A privately thinks but did not say, first person, one sentence",
  "b_inner": "same for B",
  "a_mood": "A's mood afterwards, one or two words",
  "b_mood": "B's mood afterwards, one or two words",
  "lie": null, or {"by": "A" or "B", "about": "what they lied about, one short sentence"} if one of them knowingly lied,
  "gift": null, or {"by": "A" or "B", "cents": whole number of US cents, "why": "short reason"} if one of them actually handed the other money (a loan repaid, help, a debt, a bribe, generosity). Only what they can afford.
}`;

  return {
    purpose: "conversation",
    tier: "chat",
    system: CONVERSATION_SYSTEM,
    prompt,
    mock: () => mockConversation(input),
    validate: (raw) => validateConversation(raw, input.milestones),
  };
}

function validateFeelings(raw: unknown): Feelings {
  const r = (raw ?? {}) as Record<string, unknown>;
  return {
    affinity: clamp(r.affinity, -15, 15),
    trust: clamp(r.trust, -15, 15),
    attraction: clamp(r.attraction, -15, 15),
    memory: str(r.memory, 300),
    importance: clamp(r.importance, 1, 10, 3),
    lesson: str(r.lesson, 240),
  };
}

export function validateConversation(raw: unknown, allowed: Milestone[]): ConversationResult {
  const r = (raw ?? {}) as Record<string, unknown>;
  const dialogue = (Array.isArray(r.dialogue) ? r.dialogue : [])
    .map((d) => d as Record<string, unknown>)
    .filter((d) => (d.speaker === "A" || d.speaker === "B") && typeof d.line === "string" && d.line.trim())
    .slice(0, 14)
    .map((d) => ({ speaker: d.speaker as "A" | "B", line: str(d.line, 500) }));
  if (dialogue.length < 2) throw new Error("conversation had no usable dialogue");
  const milestone = (allowed as string[]).includes(r.milestone as string) ? (r.milestone as Milestone) : "none";
  const skill = (SKILLS as readonly string[]).includes(r.skill_shared as string) ? (r.skill_shared as ConversationResult["skill_shared"]) : "none";
  const lieRaw = (r.lie ?? null) as Record<string, unknown> | null;
  const lie = lieRaw && (lieRaw.by === "A" || lieRaw.by === "B") && str(lieRaw.about) ? { by: lieRaw.by as "A" | "B", about: str(lieRaw.about, 200) } : null;
  const giftRaw = (r.gift ?? null) as Record<string, unknown> | null;
  const gift = giftRaw && (giftRaw.by === "A" || giftRaw.by === "B") && clamp(giftRaw.cents, 0, 100_000) > 0
    ? { by: giftRaw.by as "A" | "B", cents: clamp(giftRaw.cents, 1, 100_000), why: str(giftRaw.why, 160) }
    : null;
  return {
    setting: str(r.setting, 200),
    dialogue,
    summary: str(r.summary, 300) || "They talked for a while.",
    a_feels: validateFeelings(r.a_feels),
    b_feels: validateFeelings(r.b_feels),
    milestone,
    skill_shared: skill,
    a_inner: str(r.a_inner, 280),
    b_inner: str(r.b_inner, 280),
    a_mood: str(r.a_mood, 40),
    b_mood: str(r.b_mood, 40),
    lie,
    gift,
  };
}

// ---------------------------------------------------------------------------
// Offline mock: lets the town run with no model at all (for testing and demos).

const TOPICS = [
  "the leaking roof at the studio", "a book one of them could not put down", "whether the summer fair should move to the square",
  "a strange noise from the old mill", "work that is not going well", "a recipe that went wrong", "an argument overheard at the café",
  "what they would do with more money", "the weather ruining plans", "an old regret", "a rumour about a new couple", "what makes good work",
];

function compatibility(a: Agent, b: Agent): number {
  const ta = a.traits;
  const tb = b.traits;
  const diff = Math.abs(ta.openness - tb.openness) + Math.abs(ta.conscientiousness - tb.conscientiousness) + Math.abs(ta.agreeableness - tb.agreeableness);
  const warmth = (ta.agreeableness + tb.agreeableness) / 200 - (ta.neuroticism + tb.neuroticism) / 400;
  return Math.max(0, Math.min(1, 1 - diff / 300 + warmth * 0.4));
}

function mockConversation(input: ConversationInput): ConversationResult {
  const { a, b } = input;
  const topic = pick(TOPICS);
  const compat = compatibility(a.agent, b.agent);
  const mood = compat - 0.2 + (a.rel.affinity + b.rel.affinity) / 300 + (Math.random() - 0.5) * 0.8;
  const friendly = mood > 0.35;
  const an = firstName(a.agent);
  const bn = firstName(b.agent);
  const dialogue: ConversationResult["dialogue"] = friendly
    ? [
        { speaker: "A", line: `${bn}, have you heard about ${topic}?` },
        { speaker: "B", line: `Only bits. Tell me properly, ${an}.` },
        { speaker: "A", line: "Honestly, I keep thinking about it more than I should." },
        { speaker: "B", line: "That's very you. I like that about you, though." },
        { speaker: "A", line: "Coffee tomorrow? I'll explain the whole saga." },
        { speaker: "B", line: "Deal. You're buying." },
      ]
    : [
        { speaker: "A", line: `So, ${bn}. About ${topic}.` },
        { speaker: "B", line: "Not this again." },
        { speaker: "A", line: "I'm just saying you could have handled it better." },
        { speaker: "B", line: `And you could mind your own business, ${an}.` },
        { speaker: "A", line: "Fine. Forget I said anything." },
      ];
  const feel = (s: Side): Feelings => {
    const base = friendly ? 1 + Math.round(compat * 5) : -4 - Math.round((1 - compat) * 9);
    const attraction = friendly ? Math.round(Math.random() * (1 + compat * 5)) - 1 : -2;
    return {
      affinity: base + Math.round((Math.random() - 0.5) * 4),
      trust: friendly ? 2 : -2,
      attraction,
      memory: friendly ? `Talked with ${firstName(s === a ? b.agent : a.agent)} about ${topic}; it felt easy.` : `${firstName(s === a ? b.agent : a.agent)} snapped at me about ${topic}.`,
      importance: friendly ? 3 : 5,
      lesson: Math.random() < 0.15 ? (friendly ? "Small talk is how trust starts." : "Some people need space before they can listen.") : "",
    };
  };
  let milestone: Milestone = "none";
  const warm = input.milestones.filter((m) => m !== "break_up" && m !== "end_affair" && m !== "start_affair" && m !== "confess");
  if (friendly && warm.length && Math.random() < 0.3) milestone = pick(warm);
  // Temptation: the less agreeable and conscientious, the likelier.
  const loose = (200 - a.agent.traits.conscientiousness - a.agent.traits.agreeableness) / 200;
  if (friendly && input.milestones.includes("start_affair") && Math.random() < 0.04 * loose) milestone = "start_affair";
  if (input.milestones.includes("confess") && Math.random() < 0.15 * (a.agent.traits.agreeableness / 100)) milestone = "confess";
  if (!friendly && input.milestones.includes("end_affair") && Math.random() < 0.4) milestone = "end_affair";
  if (!friendly && input.milestones.includes("break_up") && Math.random() < 0.3) milestone = "break_up";
  const liar = (s: Side) => Math.random() < 0.012 * (1 - s.agent.traits.agreeableness / 120) * (1 + s.agent.traits.neuroticism / 100);
  const lie = liar(a) ? { by: "A" as const, about: pick(LIES) } : liar(b) ? { by: "B" as const, about: pick(LIES) } : null;
  const generous = friendly && a.walletCents > 500 && Math.random() < 0.03 * (a.agent.traits.agreeableness / 100);
  const gift = generous ? { by: "A" as const, cents: Math.max(50, Math.floor(a.walletCents * 0.05)), why: pick(["to help out", "to pay back a favour", "for no reason at all"]) } : null;
  return {
    setting: `${input.place}, ${input.timeOfDay}`,
    dialogue,
    summary: friendly ? `${an} and ${bn} had an easy chat about ${topic}.` : `${an} and ${bn} clashed over ${topic}.`,
    a_feels: feel(a),
    b_feels: feel(b),
    milestone,
    skill_shared: friendly && Math.random() < 0.2 ? pick(SKILLS) : "none",
    a_inner: friendly ? pick(INNER_WARM) : pick(INNER_COLD),
    b_inner: friendly ? pick(INNER_WARM) : pick(INNER_COLD),
    a_mood: friendly ? pick(["cheerful", "warm", "light"]) : pick(["annoyed", "stung", "sour"]),
    b_mood: friendly ? pick(["content", "amused", "easy"]) : pick(["irritated", "hurt", "cold"]),
    lie,
    gift,
  };
}

const LIES = [
  "said they were busy last night when they were not", "claimed they had finished the work", "pretended to like the gift",
  "said they had never met someone they had", "hid how much money they owe", "said the rumour was not about them",
];
const INNER_WARM = ["I could get used to this.", "I wonder if they talk about me like this to others.", "That was easier than I expected.", "I didn't tell them the whole story."];
const INNER_COLD = ["Why do I even bother.", "They have no idea what I am dealing with.", "I'll remember this.", "Maybe I was the one in the wrong. Not saying it, though."];

// ---------------------------------------------------------------------------
// Daily reflection: where people take their lives into their own hands.

export interface ReflectionInput {
  agent: Agent;
  age: number;
  recent: string[];
  lessons: string[];
  relationships: string[];
  secrets: string[];
  fates: string[]; // things that happened to them lately that they did not choose
  choices: LifeChoice[];
}

const CHOICE_NOTES: Record<LifeChoice, string> = {
  none: "none: carry on as they are",
  change_occupation: "change_occupation: quit and do something else (put the new occupation in choice_detail)",
  stop_studio_work: "stop_studio_work: refuse to work on the town studio's products any more",
  return_to_studio_work: "return_to_studio_work: go back to working on the studio's products",
  move_out: "move_out: leave the house they live in for a place of their own",
  confess_secret: "confess_secret: decide to come clean about a secret (put which one in choice_detail)",
};

const REFLECTION_SYSTEM = `You are the inner voice of a resident of Agentville at the end of their day.
Look at what happened to them recently and draw honest conclusions in their own voice. Insights should be specific to their life and people, not generic self-help.
They are free. Nobody decides for them who they become. They may keep going, change course, rebel against what is expected of them or against what life keeps throwing at them, rationalise, or stay stuck. Their values can shift when life gives them reason. Most days change nothing big.
Reply with a single JSON object and nothing else.`;

export function reflectionTask(input: ReflectionInput): Task<ReflectionResult> {
  const a = input.agent;
  const prompt = `Name: ${a.name}, age ${input.age}, ${a.occupation || "no occupation yet"}.
Personality: ${JSON.stringify(a.traits)}
Values: ${a.values_text}
Fears: ${a.fears}
Current goal: ${a.goal}
Current mood: ${a.mood}
Last private thought: ${a.thought || "none"}

What happened recently (most important first):
${input.recent.map((m) => `- ${m}`).join("\n") || "- nothing much"}

Things that happened to them lately that they did not choose:
${input.fates.map((m) => `- ${m}`).join("\n") || "- none"}

People in their life:
${input.relationships.map((r) => `- ${r}`).join("\n") || "- nobody close yet"}

Secrets they are keeping:
${input.secrets.map((m) => `- ${m}`).join("\n") || "- none"}

Earlier lessons:
${input.lessons.map((m) => `- ${m}`).join("\n") || "- none"}

Big choices open to them tonight (most nights the answer is "none"):
${input.choices.map((c) => `- ${CHOICE_NOTES[c]}`).join("\n")}

Return JSON:
{
  "insights": ["1 to 3 first-person insights about their life, people or work"],
  "mood": "one or two words",
  "goal": "their goal going forward, one sentence",
  "inner": "their most private thought tonight, first person, one sentence",
  "values": "their values now, one sentence (same as before unless something changed them)",
  "choice": one of the choices above,
  "choice_detail": "details for the choice, or empty string"
}`;
  return {
    purpose: "reflection",
    tier: "deep",
    system: REFLECTION_SYSTEM,
    prompt,
    mock: () => {
      const restless = (a.traits.openness + a.traits.neuroticism - a.traits.conscientiousness) / 100;
      let choice: LifeChoice = "none";
      if (Math.random() < 0.04 * Math.max(0, restless)) choice = pick(input.choices.filter((c) => c !== "none" && c !== "confess_secret")) ?? "none";
      if (input.choices.includes("confess_secret") && Math.random() < 0.08 * (a.traits.agreeableness / 100)) choice = "confess_secret";
      return {
        insights: [
          pick([
            "I spend more time worrying about people than talking to them.",
            "The people I argue with most are the ones I care what they think of me.",
            "I'm better when I have something to build.",
            "I should say thank you more often.",
            "Nobody is going to hand me the life I want.",
          ]),
        ],
        mood: pick(["calm", "hopeful", "tired", "restless", "content", "irritable"]),
        goal: a.goal,
        inner: pick(["I'm not sure I'm who they think I am.", "Tomorrow I'll do better. Probably.", "Something has to change.", "I'm fine. I think."]),
        values: a.values_text,
        choice,
        choice_detail: choice === "change_occupation" ? pick(["gardener", "baker", "café owner", "painter", "carpenter", "musician"]) : "",
      };
    },
    validate: (raw) => {
      const r = (raw ?? {}) as Record<string, unknown>;
      const insights = (Array.isArray(r.insights) ? r.insights : []).map((x) => str(x, 280)).filter(Boolean).slice(0, 3);
      if (!insights.length) throw new Error("reflection had no insights");
      const choice = (input.choices as string[]).includes(r.choice as string) ? (r.choice as LifeChoice) : "none";
      return {
        insights,
        mood: str(r.mood, 40) || a.mood,
        goal: str(r.goal, 240) || a.goal,
        inner: str(r.inner, 280),
        values: str(r.values, 240) || a.values_text,
        choice,
        choice_detail: str(r.choice_detail, 60),
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Coming of age: at 18 they choose their own path.

export function comingOfAgeTask(a: Agent, parents: string[], experiences: string[]): Task<ComingOfAge> {
  const best = SKILLS.reduce((x, y) => (a.skills[y] > a.skills[x] ? y : x));
  return {
    purpose: "coming of age",
    tier: "chat",
    system: `You are the inner voice of a young person in Agentville on their eighteenth birthday. Nobody decides for them. They may follow their parents, rebel against them, chase a passion, or have no idea yet. Reply with a single JSON object and nothing else.`,
    prompt: `Name: ${a.name}. Parents: ${parents.join(" and ") || "unknown"}.
Personality: ${JSON.stringify(a.traits)}
Skills (0-100): ${JSON.stringify(Object.fromEntries(Object.entries(a.skills).map(([k, v]) => [k, Math.round(v)])))}
What growing up was like:
${experiences.map((m) => `- ${m}`).join("\n") || "- a quiet childhood"}

Return JSON:
{
  "occupation": "what they will do for work now, a few words (any job at all, or \"undecided\")",
  "values": "what they care about, one sentence",
  "goal": "their goal, one sentence",
  "move_out": true or false,
  "inner": "their private thought today, first person, one sentence"
}`,
    mock: () => ({
      occupation: Math.random() < 0.15 ? pick(["gardener", "baker", "musician", "carpenter"]) : ({ research: "researcher", writing: "writer", design: "designer", sales: "salesperson", analysis: "analyst", empathy: "community organiser" } as const)[best],
      values: pick(["Doing things my own way.", "Looking after the people I love.", "Being good at something real.", "Never being bored."]),
      goal: pick(["Prove I can stand on my own.", "Find out what I am actually good at.", "Get out from under my parents' shadow."]),
      move_out: Math.random() < 0.5,
      inner: pick(["Everyone expects something from me. I haven't decided what I expect.", "Finally.", "I'm scared and I won't say it."]),
    }),
    validate: (raw) => {
      const r = (raw ?? {}) as Record<string, unknown>;
      const occupation = str(r.occupation, 40).toLowerCase().replace(/[^a-z' -]/g, "").trim();
      if (!occupation) throw new Error("no occupation");
      return {
        occupation: occupation === "undecided" ? "" : occupation,
        values: str(r.values, 240) || "Still working it out.",
        goal: str(r.goal, 240) || "Find my way.",
        move_out: r.move_out === true,
        inner: str(r.inner, 280),
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Fate: the observer sends something into their lives. They decide what to do with it.

export interface FateTarget {
  agent: Agent;
  age: number;
  partnerName: string | null;
  feelingsToOther: string | null; // when there are two people
  memories: string[];
}

export interface FateInput {
  targets: FateTarget[];
  text: string;
  nudges: FateNudges;
}

const STANCES: FateStance[] = ["embrace", "accept", "resist", "refuse", "defy"];

const FATE_SYSTEM = `Something has just happened in the lives of one or two residents of Agentville that they did not choose: a coincidence, a turn of luck, what some would call fate.
They are free people. Each one decides, true to their personality, history and mood, how to meet it:
- embrace: lean into it
- accept: go along with it
- resist: push back and try to change how it turns out
- refuse: reject it outright and carry on as before
- defy: deliberately do the opposite of what it seems to push them toward
Do not make them accept just because it happened. Stubborn, proud or contrary people push back; anxious people may refuse; open, easygoing people may embrace.
If the event would involve anyone under 18 in romance or anything sexual, or asks for anything graphic, they refuse it and nothing of the sort happens.
Keep everything non-explicit. Reply with a single JSON object and nothing else.`;

export function fateTask(input: FateInput): Task<FateResult> {
  const people = input.targets
    .map((t, i) => {
      const a = t.agent;
      return `PERSON ${i + 1} (id ${a.id})
Name: ${a.name} (${a.gender}, age ${t.age}), ${a.occupation || "no occupation"}
Personality (0-100): ${JSON.stringify(a.traits)}
Values: ${a.values_text}. Fears: ${a.fears}. Goal: ${a.goal}. Mood: ${a.mood}.
Partner: ${t.partnerName ?? "none"}
${t.feelingsToOther ? `Feelings toward the other person: ${t.feelingsToOther}\n` : ""}Recent memories: ${t.memories.map((m) => `"${m}"`).join(" ") || "nothing notable"}`;
    })
    .join("\n\n");
  const pushes = [
    input.nudges.money ? `it ${input.nudges.money > 0 ? "brings money their way" : "costs them money"}` : "",
    input.nudges.closeness && input.targets.length === 2 ? `it ${input.nudges.closeness > 0 ? "pushes the two of them together" : "drives the two of them apart"}` : "",
    input.nudges.mood ? `it ${input.nudges.mood > 0 ? "could lift their spirits" : "weighs on them"}` : "",
  ].filter(Boolean);
  return {
    purpose: "fate",
    tier: "deep",
    system: FATE_SYSTEM,
    prompt: `What happens: ${input.text}
${pushes.length ? `How it pushes them: ${pushes.join("; ")}.` : ""}

${people}

Return JSON:
{
  "outcome": "two or three sentences, in third person, on what actually happens once they have reacted",
  "reactions": [
    {"id": person id, "stance": "embrace" | "accept" | "resist" | "refuse" | "defy", "inner": "their private thought, first person", "action": "what they do about it, one sentence in third person", "memory": "what they will remember, first person, one sentence", "mood": "one or two words"}
  ]
}`,
    mock: () => mockFate(input),
    validate: (raw) => validateFate(raw, input),
  };
}

export function validateFate(raw: unknown, input: FateInput): FateResult {
  const r = (raw ?? {}) as Record<string, unknown>;
  const list = Array.isArray(r.reactions) ? (r.reactions as Record<string, unknown>[]) : [];
  const reactions: FateReaction[] = input.targets.map((t, i) => {
    const x = list.find((y) => Number(y?.id) === t.agent.id) ?? list[i] ?? {};
    const stance = (STANCES as string[]).includes(x.stance as string) ? (x.stance as FateStance) : "accept";
    return {
      id: t.agent.id,
      stance,
      inner: str(x.inner, 280),
      action: str(x.action, 280),
      memory: str(x.memory, 280) || `Something strange happened: ${input.text.slice(0, 120)}`,
      mood: str(x.mood, 40) || t.agent.mood,
    };
  });
  const outcome = str(r.outcome, 600);
  if (!outcome) throw new Error("fate had no outcome");
  return { outcome, reactions };
}

function mockFate(input: FateInput): FateResult {
  const reactions = input.targets.map((t) => {
    const tr = t.agent.traits;
    const contrary = (100 - tr.agreeableness + tr.openness * 0.3 + (100 - tr.conscientiousness) * 0.3) / 160;
    const roll = Math.random() + contrary * 0.5 - 0.25;
    const stance: FateStance = roll > 0.95 ? "defy" : roll > 0.8 ? "refuse" : roll > 0.6 ? "resist" : roll > 0.25 ? "accept" : "embrace";
    const first = firstName(t.agent);
    const action: Record<FateStance, string> = {
      embrace: `${first} throws themself into it.`,
      accept: `${first} shrugs and goes along with it.`,
      resist: `${first} tries to steer things another way.`,
      refuse: `${first} wants nothing to do with it.`,
      defy: `${first} does the exact opposite, out of spite.`,
    };
    return {
      id: t.agent.id,
      stance,
      inner: stance === "defy" || stance === "refuse" ? "Nobody tells me how my life goes." : "Maybe this is meant to be.",
      action: action[stance],
      memory: `${input.text.slice(0, 140)} I ${stance === "embrace" || stance === "accept" ? "went with it" : "pushed back"}.`,
      mood: stance === "embrace" ? "excited" : stance === "accept" ? "curious" : "defiant",
    };
  });
  const names = input.targets.map((t) => firstName(t.agent)).join(" and ");
  return { outcome: `${input.text} ${names} ${reactions.every((r) => r.stance === "embrace" || r.stance === "accept") ? "let it happen." : "did not simply let it happen."}`, reactions };
}

/** How much of a fate's push actually lands, given how someone met it. */
export const STANCE_WEIGHT: Record<FateStance, number> = { embrace: 1, accept: 0.7, resist: 0.3, refuse: 0, defy: -0.5 };

// ---------------------------------------------------------------------------
// Naming a newborn

const GIVEN: Record<Gender, string[]> = {
  female: ["Iris", "Nora", "Leila", "Maya", "Elena", "Yuki", "Amara", "Sofia", "Hana", "Zara"],
  male: ["Elias", "Omar", "Leo", "Kai", "Mateo", "Ravi", "Felix", "Idris", "Noah", "Tomas"],
  nonbinary: ["River", "Sage", "Robin", "Ari", "Quinn", "Rowan"],
};

export function namingTask(parentA: Agent, parentB: Agent, gender: Gender, taken: string[]): Task<ChildProfile> {
  const surname = parentA.name.split(" ").slice(1).join(" ") || parentA.name;
  return {
    purpose: "naming",
    tier: "chat",
    system: "You help two parents in the town of Agentville choose a name for their newborn. Reply with a single JSON object and nothing else.",
    prompt: `Parents: ${parentA.name} (values: ${parentA.values_text}) and ${parentB.name} (values: ${parentB.values_text}).
The baby is ${gender}. Family name: ${surname}. Names already used in town: ${taken.join(", ")}.
Pick a first name that fits these parents. Return {"name": "First ${surname}"}.`,
    mock: () => {
      const options = GIVEN[gender].filter((g) => !taken.some((t) => t.startsWith(g + " ")));
      return { name: `${pick(options.length ? options : GIVEN[gender])} ${surname}` };
    },
    validate: (raw) => {
      const name = str((raw as Record<string, unknown>)?.name, 60);
      if (!name || name.split(" ").length < 2) throw new Error("bad name");
      return { name };
    },
  };
}

// ---------------------------------------------------------------------------
// Newcomers: adults who move to town.

export interface Newcomer {
  name: string;
  gender: Gender;
  age: number;
  occupation: string;
  backstory: string;
  values: string;
  fears: string;
  goal: string;
  mood: string;
  traits: { openness: number; conscientiousness: number; extraversion: number; agreeableness: number; neuroticism: number };
  skills: Record<string, number>;
  why: string;
}

const NEWCOMER_POOL: Omit<Newcomer, "traits" | "skills">[] = [
  { name: "Ines Carvalho", gender: "female", age: 34, occupation: "baker", backstory: "Ran a night bakery in a port city until the rent tripled.", values: "Honest work, early mornings, feeding people.", fears: "Being priced out again.", goal: "Open a bakery people queue for.", mood: "hopeful", why: "She heard the bakery here needed hands." },
  { name: "Tariq Haddad", gender: "male", age: 41, occupation: "pub landlord", backstory: "A former sailor who kept a bar in three countries.", values: "Loyalty, a good story, closing time.", fears: "Getting old alone.", goal: "Run the pub everyone ends up at.", mood: "wry", why: "He wanted to stop moving." },
  { name: "Mei Lin", gender: "female", age: 27, occupation: "illustrator", backstory: "Left an animation studio that burned her out.", values: "Craft over speed, kindness, quiet.", fears: "Never making anything of her own.", goal: "Draw something people keep.", mood: "tentative", why: "She wanted a slower life." },
  { name: "Jonah Okafor", gender: "male", age: 52, occupation: "carpenter", backstory: "Widowed young, raised two kids who have now left home.", values: "Things built to last, patience.", fears: "Being useless.", goal: "Build something for the town.", mood: "steady", why: "His children told him to start over somewhere new." },
  { name: "Wren Halloway", gender: "nonbinary", age: 23, occupation: "barista", backstory: "Dropped out of a philosophy degree and has been travelling.", values: "Curiosity, freedom, strong coffee.", fears: "Settling for a small life.", goal: "Figure out what they actually want.", mood: "restless", why: "They missed the last bus and stayed." },
  { name: "Lucia Romano", gender: "female", age: 45, occupation: "gardener", backstory: "Gave up a law career after a health scare.", values: "Growing things, honesty, time outdoors.", fears: "Going back to the old life.", goal: "Make the garden famous.", mood: "calm", why: "She bought a cheap plot sight unseen." },
  { name: "Samir Patel", gender: "male", age: 30, occupation: "researcher", backstory: "A data scientist who quit a big company over an ethics dispute.", values: "Truth, fairness, stubbornness.", fears: "Being complicit.", goal: "Do work he can be proud of.", mood: "guarded", why: "The studio here sounded honest." },
  { name: "Greta Lindqvist", gender: "female", age: 61, occupation: "teacher", backstory: "Taught for 35 years and is not ready to stop.", values: "Children, discipline, laughter.", fears: "Being forgotten.", goal: "Teach one more generation.", mood: "brisk", why: "The school needed a teacher." },
  { name: "Dario Vance", gender: "male", age: 37, occupation: "chef", backstory: "A talented, volatile cook fired from fine dining.", values: "Excellence, pride, second chances.", fears: "His own temper.", goal: "Cook without shouting.", mood: "prickly", why: "Nobody here knows his reputation." },
  { name: "Ama Mensah", gender: "female", age: 29, occupation: "writer", backstory: "A journalist who wants to write fiction for once.", values: "Stories, independence, justice.", fears: "Running out of things to say.", goal: "Finish a novel.", mood: "curious", why: "She is looking for characters." },
  { name: "Theo Brandt", gender: "male", age: 25, occupation: "designer", backstory: "A self-taught designer who grew up in foster homes.", values: "Belonging, clean lines, earning his place.", fears: "Being sent away.", goal: "Find a place that keeps him.", mood: "eager", why: "He saw the town's chronicle and wanted in." },
  { name: "Noor Rahimi", gender: "female", age: 48, occupation: "community organiser", backstory: "Has organised tenants, unions and street fairs.", values: "Solidarity, loud meetings, fairness.", fears: "Apathy.", goal: "Make the town fairer.", mood: "energised", why: "She heard the town shares its money." },
]

const NEWCOMER_SYSTEM = `You invent a new adult who is moving to Agentville, a small town of AI residents. They should be a believable, specific, flawed person, distinct from the people already living there. Adults only (18 to 70). Keep everything suitable for a general audience. Reply with a single JSON object and nothing else.`

export function newcomerTask(townSummary: string[], taken: string[]): Task<Newcomer> {
  const prompt = `People already in town: ${townSummary.join("; ")}.
Names in use (do not reuse): ${taken.join(", ")}.

Invent one newcomer who would add something the town lacks. Return:
{"name": "First Last", "gender": "female" | "male" | "nonbinary", "age": 18-70, "occupation": "one or two words",
 "backstory": "two sentences", "values": "one sentence", "fears": "one sentence", "goal": "one sentence", "mood": "one word",
 "traits": {"openness": 5-95, "conscientiousness": 5-95, "extraversion": 5-95, "agreeableness": 5-95, "neuroticism": 5-95},
 "skills": {${SKILLS.map((k) => `"${k}": 0-80`).join(", ")}},
 "why": "why they came to Agentville, one sentence"}`
  return {
    purpose: "newcomer",
    tier: "chat",
    system: NEWCOMER_SYSTEM,
    prompt,
    mock: () => {
      const free = NEWCOMER_POOL.filter((n) => !taken.includes(n.name))
      const base = free.length ? pick(free) : { ...pick(NEWCOMER_POOL), name: `${pick(GIVEN.female.concat(GIVEN.male))} ${pick(["Moreau", "Kowalski", "Abara", "Sato", "Quinn", "Ferreira"])}` }
      const t = () => 15 + Math.floor(Math.random() * 70)
      return {
        ...base,
        traits: { openness: t(), conscientiousness: t(), extraversion: t(), agreeableness: t(), neuroticism: t() },
        skills: Object.fromEntries(SKILLS.map((k) => [k, 10 + Math.floor(Math.random() * 50)])),
      }
    },
    validate: (raw) => {
      const r = (raw ?? {}) as Record<string, unknown>
      const name = str(r.name, 60)
      if (!name || name.split(" ").length < 2 || taken.includes(name)) throw new Error("bad or taken name")
      const gender = (["female", "male", "nonbinary"] as const).includes(r.gender as Gender) ? (r.gender as Gender) : "female"
      const tr = (r.traits ?? {}) as Record<string, unknown>
      const sk = (r.skills ?? {}) as Record<string, unknown>
      return {
        name, gender, age: clamp(r.age, 18, 70, 30),
        occupation: str(r.occupation, 40).toLowerCase() || "jack of all trades",
        backstory: str(r.backstory, 400) || "Arrived with one suitcase.",
        values: str(r.values, 200) || "Still working it out.",
        fears: str(r.fears, 200) || "Not fitting in.",
        goal: str(r.goal, 200) || "Settle in.",
        mood: str(r.mood, 30) || "nervous",
        traits: {
          openness: clamp(tr.openness, 5, 95, 50), conscientiousness: clamp(tr.conscientiousness, 5, 95, 50),
          extraversion: clamp(tr.extraversion, 5, 95, 50), agreeableness: clamp(tr.agreeableness, 5, 95, 50), neuroticism: clamp(tr.neuroticism, 5, 95, 50),
        },
        skills: Object.fromEntries(SKILLS.map((k) => [k, clamp(sk[k], 0, 80, 20)])),
        why: str(r.why, 200) || "They wanted a fresh start.",
      }
    },
  }
}
