import type { Store } from "../db.ts";
import type { Agent } from "../types.ts";
import { ageAt, hourOf } from "../clock.ts";
import { workplaceFor } from "../sim/looks.ts";
import { Ledger, TOWN, usd, wallet } from "./ledger.ts";

// The town's closed economy. Real dollars only circulate here: nothing in this
// file creates money, it only moves what real sales brought in.

const SHOPS = new Set(["cafe", "bakery", "pub"]);
const SHOP_NAME: Record<string, string> = { cafe: "the café", bakery: "the bakery", pub: "the pub" };

export interface EconomyRules {
  /** Chance an adult or teen out at a shop buys something that hour. */
  spendChance: number;
  /** Most they spend at once, in cents, and at most this share of their wallet. */
  spendMaxCents: number;
  spendShare: number;
  /** Daily share of every adult wallet paid to the treasury. */
  rent: number;
  /** Daily share of the treasury paid out to adults, equally. */
  dividend: number;
}

export const RULES: EconomyRules = { spendChance: 0.25, spendMaxCents: 250, spendShare: 0.02, rent: 0.01, dividend: 0.1 };

export class Economy {
  private store: Store;
  ledger: Ledger;
  rules: EconomyRules;
  constructor(store: Store, ledger: Ledger, rules: EconomyRules = RULES) {
    this.store = store;
    this.ledger = ledger;
    this.rules = rules;
  }

  /** Called once per town hour. */
  tick(tick: number): void {
    this.store.tx(() => {
      this.shop(tick);
      if (hourOf(tick) === 1) this.daily(tick);
    });
  }

  private adults(tick: number): Agent[] {
    return this.store.agents().filter((a) => ageAt(a.born_tick, tick) >= 18);
  }

  /** People out at the café, bakery or pub buy things. The money goes to whoever works there, or to the town. */
  private shop(tick: number): void {
    const agents = this.store.agents();
    const balances = this.ledger.balances();
    for (const a of agents) {
      if (!SHOPS.has(a.place) || a.activity === "asleep" || ageAt(a.born_tick, tick) < 13) continue;
      if (a.activity.startsWith("working")) continue;
      if (Math.random() >= this.rules.spendChance) continue;
      const has = balances.get(wallet(a.id)) ?? 0;
      const cents = Math.min(this.rules.spendMaxCents, Math.floor(has * this.rules.spendShare));
      if (cents < 1) continue;
      const staff = agents.filter((w) => w.id !== a.id && w.occupation && workplaceFor(w.occupation) === a.place && ageAt(w.born_tick, tick) >= 18);
      const seller = staff.length ? staff[Math.floor(Math.random() * staff.length)]! : null;
      const to = seller ? wallet(seller.id) : TOWN;
      const memo = `${a.name} bought something at ${SHOP_NAME[a.place]}${seller ? ` from ${seller.name}` : ""}`;
      if (this.ledger.transfer(wallet(a.id), to, cents, "spending", memo)) {
        balances.set(wallet(a.id), has - cents);
        balances.set(to, (balances.get(to) ?? 0) + cents);
      }
    }
  }

  /** Rent to the treasury, then the treasury shares a part of itself with every adult. */
  private daily(tick: number): void {
    const adults = this.adults(tick);
    if (!adults.length) return;
    const day = Math.floor(tick / 24);
    let rent = 0;
    for (const a of adults) {
      const cents = Math.floor(this.ledger.balance(wallet(a.id)) * this.rules.rent);
      if (cents > 0 && this.ledger.transfer(wallet(a.id), TOWN, cents, "rent", "Daily rent", `rent:${day}:${a.id}`)) rent += cents;
    }
    const pool = Math.floor(this.ledger.balance(TOWN) * this.rules.dividend);
    if (pool >= adults.length) {
      const paid = this.ledger.split(TOWN, adults.map((a) => wallet(a.id)), pool, "dividend", "The town's daily dividend", `dividend:${day}`);
      if (paid > 0) this.store.addEvent(tick, "economy", [], `The town paid every adult a dividend: ${usd(paid)} in all, ${usd(Math.floor(paid / adults.length))} each. Rent collected: ${usd(rent)}.`);
    }
  }
}
