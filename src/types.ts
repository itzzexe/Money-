export type TraitName = "openness" | "conscientiousness" | "extraversion" | "agreeableness" | "neuroticism";
export type Traits = Record<TraitName, number>;

export const SKILLS = ["research", "writing", "design", "sales", "analysis", "empathy"] as const;
export type SkillName = (typeof SKILLS)[number];
export type Skills = Record<SkillName, number>;

export type Gender = "female" | "male" | "nonbinary";

export interface Agent {
  id: number;
  name: string;
  gender: Gender;
  born_tick: number;
  traits: Traits;
  skills: Skills;
  backstory: string;
  values_text: string;
  fears: string;
  goal: string;
  occupation: string;
  mood: string;
  energy: number;
  wealth: number;
  parent_a: number | null;
  parent_b: number | null;
  generation: number;
  status: "alive";
  activity: string;
}

export interface Relationship {
  from_id: number;
  to_id: number;
  affinity: number; // -100..100
  trust: number; // 0..100
  attraction: number; // 0..100
  kin: "" | "parent" | "child" | "sibling";
  interactions: number;
  last_tick: number;
}

export interface Bond {
  id: number;
  a_id: number;
  b_id: number;
  status: "dating" | "married" | "ended";
  since_tick: number;
  married_tick: number | null;
  ended_tick: number | null;
  expecting_until: number | null;
}

export interface Memory {
  id: number;
  agent_id: number;
  tick: number;
  kind: "observation" | "reflection" | "lesson";
  content: string;
  importance: number;
  about_id: number | null;
}

export interface TownEvent {
  id: number;
  tick: number;
  type: string;
  actors: number[];
  summary: string;
  detail: unknown;
}

export type Milestone =
  | "none"
  | "start_dating"
  | "break_up"
  | "get_married"
  | "decide_to_have_child";

export interface Feelings {
  affinity: number;
  trust: number;
  attraction: number;
  memory: string;
  importance: number;
  lesson: string;
}

export interface ConversationResult {
  setting: string;
  dialogue: { speaker: "A" | "B"; line: string }[];
  summary: string;
  a_feels: Feelings;
  b_feels: Feelings;
  milestone: Milestone;
  skill_shared: SkillName | "none";
}

export interface ReflectionResult {
  insights: string[];
  mood: string;
  goal: string;
}

export interface ChildProfile {
  name: string;
}

export interface Settings {
  engine: "claude-cli" | "api" | "mock";
  tickSeconds: number;
  conversationsPerTick: number;
  reflectionsPerDay: number;
  maxCallsPerHour: number;
  cliChatModel: string;
  cliDeepModel: string;
  apiChatModel: string;
  apiDeepModel: string;
  studioEnabled: boolean;
  studioMaxActive: number;
}
