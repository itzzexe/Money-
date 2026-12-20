import type { Bond, Relationship, SkillName } from "../types.ts";

export function bondBetween(bonds: Bond[], a: number, b: number): Bond | undefined {
  return bonds.find((x) => x.status !== "ended" && ((x.a_id === a && x.b_id === b) || (x.a_id === b && x.b_id === a)));
}

/** How `from` sees `to`, in words. */
export function labelFor(rel: Relationship, bond?: Bond): string {
  if (bond) return bond.status === "married" ? "spouse" : "partner";
  if (rel.kin) return rel.kin;
  const a = rel.affinity;
  if (a <= -40) return "enemy";
  if (a <= -15) return "rival";
  if (a >= 60) return "close friend";
  if (a >= 30) return "friend";
  if (rel.interactions === 0 && a < 5) return "stranger";
  return "acquaintance";
}

/** Mutual standing used to detect turning points between two people. */
export type Standing = "enemies" | "rivals" | "neutral" | "friends" | "close friends";

export function standing(ab: Relationship, ba: Relationship): Standing {
  const lo = Math.min(ab.affinity, ba.affinity);
  const avg = (ab.affinity + ba.affinity) / 2;
  if (avg <= -40) return "enemies";
  if (avg <= -15) return "rivals";
  if (lo >= 60) return "close friends";
  if (lo >= 30) return "friends";
  return "neutral";
}

const RANK: Record<Standing, number> = { enemies: -2, rivals: -1, neutral: 0, friends: 1, "close friends": 2 };

export function turningPoint(before: Standing, after: Standing): { type: string; verb: string } | null {
  if (before === after) return null;
  const b = RANK[before];
  const a = RANK[after];
  if (b < 0 && a >= 0) return { type: "reconciliation", verb: "made peace" };
  if (a === 1 && b < 1) return { type: "friendship", verb: "have become friends" };
  if (a === 2) return { type: "friendship", verb: "have become close friends" };
  if (a === -1 && b > -1) return { type: "conflict", verb: "have fallen out" };
  if (a === -2) return { type: "conflict", verb: "now openly dislike each other" };
  if (a < b && b >= 1) return { type: "drift", verb: "have drifted apart" };
  return null;
}

const OCCUPATION_SKILL: Record<string, SkillName> = {
  writer: "writing", editor: "writing", poet: "writing",
  designer: "design",
  accountant: "analysis", analyst: "analysis",
  salesperson: "sales", marketer: "sales",
  researcher: "research", teacher: "research",
  "community organiser": "empathy",
};

export function skillForOccupation(occupation: string): SkillName | null {
  return OCCUPATION_SKILL[occupation.toLowerCase()] ?? null;
}

export const OCCUPATION_FOR_SKILL: Record<SkillName, string> = {
  research: "researcher",
  writing: "writer",
  design: "designer",
  sales: "salesperson",
  analysis: "analyst",
  empathy: "community organiser",
};

export const clampNum = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
