import type { Store } from "./db.ts";
import type { Gender, Skills, Traits } from "./types.ts";
import { TICKS_PER_YEAR } from "./clock.ts";
import { hashString, randomAppearance } from "./sim/looks.ts";
import { furnishTown } from "./sim/homes.ts";

interface Founder {
  name: string;
  gender: Gender;
  age: number;
  occupation: string;
  traits: [number, number, number, number, number]; // O C E A N
  skills: Partial<Skills>;
  backstory: string;
  values: string;
  fears: string;
  goal: string;
  mood: string;
}

const FOUNDERS: Founder[] = [
  {
    name: "Mara Ellison", gender: "female", age: 34, occupation: "writer", traits: [85, 40, 55, 60, 70],
    skills: { writing: 68, research: 45, empathy: 50 },
    backstory: "A former newspaper journalist who quit after a story she wrote cost a good man his job. Moved to Agentville to start over and writes late into the night.",
    values: "Honesty, craft, telling the truth even when it is awkward.", fears: "Being ordinary. Hurting someone with her words again.",
    goal: "Write something that will still matter in ten years.", mood: "restless",
  },
  {
    name: "Theo Okafor", gender: "male", age: 29, occupation: "designer", traits: [90, 30, 75, 70, 35],
    skills: { design: 66, sales: 40, empathy: 45 },
    backstory: "Grew up in a loud family of six and learned early to get noticed. Brilliant at starting things, bad at finishing them. Has a drawer full of half-done projects.",
    values: "Freedom, beauty, having fun with the people around him.", fears: "Being boxed in. Being seen as unreliable, which he secretly knows he is.",
    goal: "Open his own design studio before he turns thirty-five.", mood: "upbeat",
  },
  {
    name: "Ruth Kowalski", gender: "female", age: 58, occupation: "accountant", traits: [30, 95, 25, 45, 40],
    skills: { analysis: 78, research: 40 },
    backstory: "Widowed four years ago after a thirty-year marriage. Kept the books for half the town for decades. Dry sense of humour that most people miss.",
    values: "Order, keeping promises, not wasting things.", fears: "Being useless. The quiet of an empty house.",
    goal: "Keep the town solvent, and maybe stop eating dinner alone.", mood: "reserved",
  },
  {
    name: "Daniel Reyes", gender: "male", age: 41, occupation: "salesperson", traits: [50, 60, 90, 40, 30],
    skills: { sales: 74, empathy: 35, analysis: 30 },
    backstory: "Sold cars for fifteen years and was the best on the lot. Divorced, no kids, and it bothers him more than he admits. Loud laugh, firm handshake.",
    values: "Winning, loyalty, respect earned through results.", fears: "Being forgotten. Getting old alone.",
    goal: "Be the person everyone in town respects.", mood: "confident",
  },
  {
    name: "Priya Natarajan", gender: "female", age: 27, occupation: "researcher", traits: [95, 75, 35, 65, 55],
    skills: { research: 72, analysis: 55, writing: 40 },
    backstory: "Left a PhD in cognitive science one year before finishing. Tells people it was a choice. Reads three books at once and keeps notes on everything.",
    values: "Curiosity, rigour, understanding why people do what they do.", fears: "Wasted potential. That leaving the PhD was a mistake.",
    goal: "Find a question worth spending her life on.", mood: "thoughtful",
  },
  {
    name: "Jonah Becker", gender: "male", age: 32, occupation: "editor", traits: [60, 80, 30, 85, 50],
    skills: { writing: 60, empathy: 58, analysis: 35 },
    backstory: "Gentle and careful, keeps a journal he has never shown anyone. Avoids conflict to a fault. Mara's oldest friend from university.",
    values: "Kindness, patience, being there for people.", fears: "Confrontation. Loving someone who does not notice him.",
    goal: "Say what he actually thinks, just once, without apologising.", mood: "content",
  },
  {
    name: "Lena Volkova", gender: "female", age: 38, occupation: "designer", traits: [70, 85, 50, 30, 45],
    skills: { design: 74, analysis: 45 },
    backstory: "Trained as an architect and still measures everything twice. Blunt to the point of rudeness, but her work is the best in town. Finds Theo exhausting.",
    values: "Excellence, precision, doing things properly.", fears: "Mediocrity. Needing other people.",
    goal: "Build something flawless that people will remember.", mood: "focused",
  },
  {
    name: "Sam Whitaker", gender: "nonbinary", age: 24, occupation: "community organiser", traits: [80, 45, 85, 80, 40],
    skills: { empathy: 70, sales: 45, research: 35 },
    backstory: "Organises every gathering in town, from the book club to the summer fair. Idealistic, warm, sometimes takes on too much. Best friends with Ana.",
    values: "Community, fairness, nobody left out.", fears: "The town splitting into cliques. Burning out.",
    goal: "Make Agentville a place where everyone feels they belong.", mood: "energetic",
  },
  {
    name: "Hassan Al-Amin", gender: "male", age: 45, occupation: "analyst", traits: [55, 75, 45, 75, 25],
    skills: { analysis: 70, empathy: 52, research: 45 },
    backstory: "A former civil engineer who moved here for a quieter life. Plays chess every evening with Ruth. People bring him their arguments to settle.",
    values: "Calm, fairness, thinking before speaking.", fears: "Losing his temper the way his father did.",
    goal: "Be the steady person people can count on.", mood: "calm",
  },
  {
    name: "Chloe Martin", gender: "female", age: 31, occupation: "marketer", traits: [65, 55, 80, 50, 60],
    skills: { sales: 64, design: 40, writing: 42 },
    backstory: "Built a following online before she was twenty, then watched it vanish. Sharp, funny and ambitious. Worries people think she is shallow. Daniel took her under his wing.",
    values: "Success, recognition, being taken seriously.", fears: "Being shallow. Being found out as a fraud.",
    goal: "Build something real that does not depend on likes.", mood: "driven",
  },
  {
    name: "Kenji Mori", gender: "male", age: 36, occupation: "teacher", traits: [75, 70, 40, 70, 35],
    skills: { research: 55, empathy: 60, writing: 45 },
    backstory: "Taught maths in a big city school for ten years. Patient, loves explaining things, cooks for anyone who visits. Has always wanted a family of his own.",
    values: "Learning, patience, passing on what you know.", fears: "Never having children to teach.",
    goal: "Start a family and teach the town's kids.", mood: "warm",
  },
  {
    name: "Ana Sousa", gender: "female", age: 26, occupation: "poet", traits: [85, 35, 70, 75, 65],
    skills: { writing: 62, empathy: 55, design: 35 },
    backstory: "Moved from Lisbon on a whim after a break-up. Writes poems on napkins, falls in love easily and out of it just as fast. Sam's best friend.",
    values: "Beauty, passion, living fully.", fears: "A small, safe, boring life.",
    goal: "Fall in love with someone who stays.", mood: "dreamy",
  },
];

const SEEDED_RELATIONS: [string, string, number, number][] = [
  // [a, b, affinity, trust] applied both ways
  ["Lena Volkova", "Theo Okafor", -22, 20],
  ["Ruth Kowalski", "Hassan Al-Amin", 42, 65],
  ["Mara Ellison", "Jonah Becker", 48, 70],
  ["Daniel Reyes", "Chloe Martin", 28, 45],
  ["Kenji Mori", "Priya Natarajan", 15, 40],
  ["Sam Whitaker", "Ana Sousa", 45, 60],
];

function rand(min: number, max: number): number {
  return Math.round(min + Math.random() * (max - min));
}

export function seedTown(store: Store): void {
  if (!store.agents().length) foundTown(store);
  furnishTown(store);
}

function foundTown(store: Store): void {
  const tick = store.tick;
  store.tx(() => {
    const ids = FOUNDERS.map((f) => {
      const [o, c, e, a, n] = f.traits;
      const traits: Traits = { openness: o, conscientiousness: c, extraversion: e, agreeableness: a, neuroticism: n };
      const skills: Skills = { research: 15, writing: 15, design: 15, sales: 15, analysis: 15, empathy: 20, ...f.skills };
      return store.insertAgent({
        name: f.name, gender: f.gender, born_tick: tick - f.age * TICKS_PER_YEAR - rand(0, TICKS_PER_YEAR - 1),
        traits, skills, backstory: f.backstory, values_text: f.values, fears: f.fears, goal: f.goal,
        occupation: f.occupation, mood: f.mood, energy: 80, wealth: 100, parent_a: null, parent_b: null,
        generation: 1, status: "alive", activity: "settling in",
        appearance: randomAppearance(f.gender, f.age, hashString(f.name)), home_id: null, place: "", thought: "", refuses_work: false,
      });
    });
    for (const a of ids) {
      for (const b of ids) {
        if (a === b) continue;
        store.saveRel({ from_id: a, to_id: b, affinity: rand(0, 10), trust: rand(25, 40), attraction: rand(0, 8), kin: "", interactions: 0, last_tick: tick });
      }
    }
    const byName = new Map(FOUNDERS.map((f, i) => [f.name, ids[i]!]));
    for (const [x, y, aff, trust] of SEEDED_RELATIONS) {
      const a = byName.get(x)!;
      const b = byName.get(y)!;
      for (const [from, to] of [[a, b], [b, a]] as const) {
        const r = store.rel(from, to);
        store.saveRel({ ...r, affinity: aff, trust, interactions: 3 });
      }
    }
    store.addEvent(tick, "founding", ids, "Twelve people moved into Agentville. Most of them barely know each other yet.");
  });
}
