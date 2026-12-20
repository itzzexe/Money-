// One tick is one simulated hour.
export const HOURS_PER_DAY = 24;
export const DAYS_PER_YEAR = 12;
export const TICKS_PER_YEAR = HOURS_PER_DAY * DAYS_PER_YEAR;

export function hourOf(tick: number): number {
  return ((tick % HOURS_PER_DAY) + HOURS_PER_DAY) % HOURS_PER_DAY;
}

export function dayOf(tick: number): number {
  return Math.floor(tick / HOURS_PER_DAY) + 1;
}

export function yearOf(tick: number): number {
  return Math.floor(tick / TICKS_PER_YEAR) + 1;
}

export function ageAt(bornTick: number, tick: number): number {
  return Math.max(0, Math.floor((tick - bornTick) / TICKS_PER_YEAR));
}

export function stamp(tick: number): string {
  const h = String(hourOf(tick)).padStart(2, "0");
  return `Day ${dayOf(tick)}, ${h}:00`;
}

export type LifeStage = "baby" | "child" | "teen" | "adult";

export function lifeStage(age: number): LifeStage {
  if (age < 4) return "baby";
  if (age < 13) return "child";
  if (age < 18) return "teen";
  return "adult";
}
