import type { Store } from "../db.ts";
import type { Agent } from "../types.ts";
import { ageAt } from "../clock.ts";
import { LOTS, hashString, randomAppearance, randomHouseStyle } from "./looks.ts";

/** Builds a house on the first empty lot. Returns its id, or null when the town is full. */
export function buildHouse(store: Store, tick: number): number | null {
  const used = new Set(store.houses().map((h) => h.lot));
  const lot = LOTS.findIndex((_, i) => !used.has(i));
  if (lot < 0) return null;
  return store.insertHouse(lot, randomHouseStyle(), tick);
}

/** An empty house, if one stands empty; otherwise a new one. */
export function freeHouse(store: Store, tick: number): number | null {
  const empty = store.houses().find((h) => store.residents(h.id).length === 0);
  return empty ? empty.id : buildHouse(store, tick);
}

/** Moves someone into a place of their own. Returns false when there is nowhere to go. */
export function moveOut(store: Store, agentId: number, tick: number): boolean {
  const id = freeHouse(store, tick);
  if (id === null) return false;
  store.updateAgent(agentId, { home_id: id });
  return true;
}

/** Gives every resident a look and a home. Safe to run on every start, and on older towns. */
export function furnishTown(store: Store): void {
  const tick = store.tick;
  store.tx(() => {
    const agents = store.agents();
    const byId = new Map(agents.map((a) => [a.id, a]));
    for (const a of agents) {
      if (!a.appearance || !("skin" in a.appearance)) {
        const look = randomAppearance(a.gender, ageAt(a.born_tick, tick), hashString(a.name));
        store.updateAgent(a.id, { appearance: look });
        a.appearance = look;
      }
    }
    const homeOf = (a: Agent | undefined) => (a ? (store.agent(a.id)?.home_id ?? null) : null);
    // Adults first, so children can follow their parents.
    const ordered = [...agents].sort((x, y) => ageAt(y.born_tick, tick) - ageAt(x.born_tick, tick));
    for (const a of ordered) {
      if (store.agent(a.id)?.home_id) continue;
      const age = ageAt(a.born_tick, tick);
      const parentHome = homeOf(byId.get(a.parent_a ?? -1)) ?? homeOf(byId.get(a.parent_b ?? -1));
      const bond = store.activeBondOf(a.id);
      const partner = bond?.status === "married" ? byId.get(bond.a_id === a.id ? bond.b_id : bond.a_id) : undefined;
      const home = (age < 18 ? parentHome : null) ?? homeOf(partner) ?? freeHouse(store, tick) ?? parentHome ?? store.houses()[0]?.id ?? null;
      store.updateAgent(a.id, { home_id: home });
    }
  });
}
