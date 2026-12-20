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
  appearance: Appearance;
  home_id: number | null;
  place: string;
  thought: string; // latest private thought, never said aloud
  refuses_work: boolean; // has walked away from the studio
}

export interface Appearance {
  skin: string;
  hair: string;
  hairStyle: number; // 0..5
  top: string;
  bottom: string;
  shoes: string;
  accessory: "none" | "glasses" | "hat" | "scarf" | "beard" | "earrings" | "bow";
  build: number; // 0 slim, 1 average, 2 broad
}

export interface HouseStyle {
  wall: string;
  roof: string;
  door: string;
  roofShape: "gable" | "flat" | "hip";
  windows: number; // 1..3
  chimney: boolean;
  garden: boolean;
}

export interface House {
  id: number;
  lot: number;
  style: HouseStyle;
  built_tick: number;
}

export interface Secret {
  id: number;
  kind: "affair" | "lie";
  holder_id: number; // who keeps it
  other_id: number; // affair partner, or the person who was lied to
  victim_id: number | null; // who would be hurt if it came out
  about: string;
  tick: number;
  status: "hidden" | "confessed" | "discovered" | "over";
  revealed_tick: number | null;
}

export type FateStance = "embrace" | "accept" | "resist" | "refuse" | "defy";

export interface FateNudges {
  money: -1 | 0 | 1;
  closeness: -1 | 0 | 1; // between the two people, if there are two
  mood: -1 | 0 | 1;
}

export interface FateReaction {
  id: number;
  stance: FateStance;
  inner: string;
  action: string;
  memory: string;
  mood: string;
}

export interface FateResult {
  outcome: string;
  reactions: FateReaction[];
}

export interface Fate {
  id: number;
  tick: number;
  targets: number[];
  text: string;
  nudges: FateNudges;
  status: "pending" | "resolved" | "failed";
  result: FateResult | null;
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
  | "decide_to_have_child"
  | "start_affair"
  | "end_affair"
  | "confess";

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
  a_inner: string;
  b_inner: string;
  a_mood: string;
  b_mood: string;
  lie: { by: "A" | "B"; about: string } | null;
  gift: { by: "A" | "B"; cents: number; why: string } | null;
}

export type LifeChoice = "none" | "change_occupation" | "stop_studio_work" | "return_to_studio_work" | "move_out" | "confess_secret";

export interface ReflectionResult {
  insights: string[];
  mood: string;
  goal: string;
  inner: string;
  values: string;
  choice: LifeChoice;
  choice_detail: string;
}

export interface ComingOfAge {
  occupation: string;
  values: string;
  goal: string;
  move_out: boolean;
  inner: string;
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
  /** New adults move to town now and then, while there is room. */
  immigration: boolean;
  maxPopulation: number;
  /** A resident posts about the town's products on the owner's connected accounts. */
  marketingEnabled: boolean;
  postsPerDay: number;
}
