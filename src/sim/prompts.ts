import type { Task } from "../engine/brain.ts";
import type { Agent, ChildProfile, ConversationResult, Feelings, Gender, Milestone, ReflectionResult, Relationship } from "../types.ts";
import { SKILLS } from "../types.ts";

export interface Side {
  agent: Agent;
  age: number;
  rel: Relationship; // this person's feelings towards the other
  label: string; // how this person sees the other
  memoriesAbout: string[];
  lessons: string[];
  partnerName: string | null;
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
    `Feelings toward the other person: affinity ${Math.round(s.rel.affinity)} (-100..100), trust ${Math.round(s.rel.trust)}/100, attraction ${Math.round(s.rel.attraction)}/100. Sees them as: ${s.label}.`,
    `What they remember about the other person: ${s.memoriesAbout.length ? s.memoriesAbout.map((m) => `"${m}"`).join(" ") : "nothing specific yet"}`,
    `Things they have learned about life: ${s.lessons.length ? s.lessons.map((m) => `"${m}"`).join(" ") : "nothing written down yet"}`,
  ].join("\n");
}

const CONVERSATION_SYSTEM = `You write moments from the life of the residents of Agentville, a small town that runs on its own.
Each moment is one conversation between two people. It must follow from who they are: their personality numbers, history, memories of each other, mood and current feelings.
People here are real and varied. They can joke, disagree, misread each other, hold grudges, apologise, comfort, flirt, teach, envy and forgive. Low-agreeableness or high-neuroticism people get prickly; strangers are polite but guarded. Do not make everyone nice. Do not resolve every tension.
Write natural, specific dialogue. No speeches, no therapy-speak, no platitudes. Keep romance and conflict non-explicit and non-graphic.
Feelings change gradually. Most conversations move numbers by only a few points; only a truly significant moment moves them by 10 or more.
Reply with a single JSON object and nothing else.`;

export function conversationTask(input: ConversationInput): Task<ConversationResult> {
  const { a, b } = input;
  const milestoneText = input.milestones.length
    ? `Milestones that would be believable right now if the conversation naturally leads there (otherwise "none"): ${input.milestones.join(", ")}. Choose one only if it truly fits this moment; most conversations have none.`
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
  "skill_shared": "none" or the skill one of them taught the other (${SKILLS.join(", ")})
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
  return {
    setting: str(r.setting, 200),
    dialogue,
    summary: str(r.summary, 300) || "They talked for a while.",
    a_feels: validateFeelings(r.a_feels),
    b_feels: validateFeelings(r.b_feels),
    milestone,
    skill_shared: skill,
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
  if (friendly && input.milestones.length && Math.random() < 0.3) milestone = pick(input.milestones.filter((m) => m !== "break_up")) ?? "none";
  if (!friendly && input.milestones.includes("break_up") && Math.random() < 0.3) milestone = "break_up";
  return {
    setting: `${input.place}, ${input.timeOfDay}`,
    dialogue,
    summary: friendly ? `${an} and ${bn} had an easy chat about ${topic}.` : `${an} and ${bn} clashed over ${topic}.`,
    a_feels: feel(a),
    b_feels: feel(b),
    milestone,
    skill_shared: friendly && Math.random() < 0.2 ? pick(SKILLS) : "none",
  };
}

// ---------------------------------------------------------------------------
// Daily reflection

export interface ReflectionInput {
  agent: Agent;
  age: number;
  recent: string[];
  lessons: string[];
  relationships: string[];
}

const REFLECTION_SYSTEM = `You are the inner voice of a resident of Agentville at the end of their day.
Look at what happened to them recently and draw honest conclusions in their own voice. Insights should be specific to their life and people, not generic self-help.
People change slowly. Keep their goal unless something they lived through gives them a real reason to change it.
Reply with a single JSON object and nothing else.`;

export function reflectionTask(input: ReflectionInput): Task<ReflectionResult> {
  const a = input.agent;
  const prompt = `Name: ${a.name}, age ${input.age}, ${a.occupation || "no occupation yet"}.
Personality: ${JSON.stringify(a.traits)}
Values: ${a.values_text}
Fears: ${a.fears}
Current goal: ${a.goal}
Current mood: ${a.mood}

What happened recently (most important first):
${input.recent.map((m) => `- ${m}`).join("\n") || "- nothing much"}

People in their life:
${input.relationships.map((r) => `- ${r}`).join("\n") || "- nobody close yet"}

Earlier lessons:
${input.lessons.map((m) => `- ${m}`).join("\n") || "- none"}

Return JSON:
{
  "insights": ["1 to 3 first-person insights about their life, people or work"],
  "mood": "one or two words",
  "goal": "their goal going forward, one sentence"
}`;
  return {
    purpose: "reflection",
    tier: "deep",
    system: REFLECTION_SYSTEM,
    prompt,
    mock: () => ({
      insights: [
        pick([
          "I spend more time worrying about people than talking to them.",
          "The people I argue with most are the ones I care what they think of me.",
          "I'm better when I have something to build.",
          "I should say thank you more often.",
        ]),
      ],
      mood: pick(["calm", "hopeful", "tired", "restless", "content", "irritable"]),
      goal: a.goal,
    }),
    validate: (raw) => {
      const r = (raw ?? {}) as Record<string, unknown>;
      const insights = (Array.isArray(r.insights) ? r.insights : []).map((x) => str(x, 280)).filter(Boolean).slice(0, 3);
      if (!insights.length) throw new Error("reflection had no insights");
      return { insights, mood: str(r.mood, 40) || a.mood, goal: str(r.goal, 240) || a.goal };
    },
  };
}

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
