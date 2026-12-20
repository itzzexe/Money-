import type { Store } from "../db.ts";
import type { Stripe } from "../studio/stripe.ts";
import { Ledger, OWNER, TOWN, usd } from "./ledger.ts";

// The owner taking money out of the town. In the ledger the money moves to OWNER.
// With `payout`, Stripe also sends that amount from its balance to the bank account
// on file in the Stripe dashboard. Nothing here touches any other account.

export type Source = "town" | "everyone" | `agent:${number}`;

export interface Payout {
  id: number;
  at: number;
  tick: number;
  source: string;
  cents: number;
  stripe_id: string | null;
  status: string;
  error: string | null;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS payouts (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  tick INTEGER NOT NULL,
  source TEXT NOT NULL,
  cents INTEGER NOT NULL,
  stripe_id TEXT,
  status TEXT NOT NULL,
  error TEXT
);`;

export class WithdrawError extends Error {}

export class Withdrawals {
  private store: Store;
  private ledger: Ledger;
  private stripe: Stripe | null;
  constructor(store: Store, ledger: Ledger, stripe: Stripe | null) {
    this.store = store;
    this.ledger = ledger;
    this.stripe = stripe;
    store.db.exec(SCHEMA);
  }

  list(limit = 50): Payout[] {
    return this.store.db.prepare("SELECT * FROM payouts ORDER BY id DESC LIMIT ?").all(limit) as unknown as Payout[];
  }

  /** The wallets a withdrawal draws from, with their balances. */
  sources(from: Source): [string, number][] {
    if (from === "town") return [[TOWN, this.ledger.balance(TOWN)]];
    if (from === "everyone") return [...this.ledger.balances()].filter(([w, b]) => (w === TOWN || w.startsWith("agent:")) && b > 0);
    if (/^agent:\d+$/.test(from)) return [[from, this.ledger.balance(from)]];
    throw new WithdrawError("Unknown wallet");
  }

  /** How much each wallet gives, proportional to what it holds. */
  plan(from: Source, cents: number): [string, number][] {
    const src = this.sources(from).filter(([, b]) => b > 0);
    const total = src.reduce((s, [, b]) => s + b, 0);
    if (cents > total) throw new WithdrawError(`Only ${usd(total)} is there to withdraw`);
    const parts: [string, number][] = src.map(([w, b]) => [w, Math.floor((cents * b) / total)]);
    let rest = cents - parts.reduce((s, [, c]) => s + c, 0);
    parts.sort((x, y) => (this.ledger.balance(y[0]) - y[1]) - (this.ledger.balance(x[0]) - x[1]));
    for (const p of parts) {
      if (rest <= 0) break;
      if (this.ledger.balance(p[0]) > p[1]) {
        p[1]++;
        rest--;
      }
    }
    return parts.filter(([, c]) => c > 0);
  }

  /**
   * Takes `cents` from a wallet (or `all` of it). With `payout`, Stripe sends the
   * same amount to the owner's bank first; if Stripe refuses, nothing moves.
   */
  async withdraw(from: Source, cents: number | "all", payout: boolean): Promise<{ payout: Payout; parts: [string, number][] }> {
    const amount = cents === "all" ? this.sources(from).reduce((s, [, b]) => s + Math.max(0, b), 0) : Math.floor(cents);
    if (!Number.isFinite(amount) || amount < 1) throw new WithdrawError("Nothing to withdraw");
    const parts = this.plan(from, amount);
    const tick = this.store.tick;
    const id = Number(
      this.store.db.prepare("INSERT INTO payouts(at, tick, source, cents, status) VALUES(?,?,?,?,?)").run(Date.now(), tick, from, amount, payout ? "pending" : "ledger").lastInsertRowid,
    );
    const set = (patch: Partial<Payout>) => {
      const keys = Object.keys(patch) as (keyof Payout)[];
      this.store.db.prepare(`UPDATE payouts SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...keys.map((k) => patch[k] as string | number | null), id);
    };
    if (payout) {
      if (!this.stripe) {
        set({ status: "failed", error: "Stripe is not configured" });
        throw new WithdrawError("Stripe is not configured, so there is no bank to pay out to");
      }
      try {
        const bal = await this.stripe.balance();
        if (bal.available < amount) {
          throw new WithdrawError(`Stripe has ${usd(bal.available)} available to pay out right now (${usd(bal.pending)} still pending). New sales take a few days to become available.`);
        }
        const p = await this.stripe.payout(amount, `agentville-payout-${id}`);
        set({ stripe_id: p.id, status: p.status });
      } catch (e) {
        let msg = e instanceof Error ? e.message : String(e);
        if (/manual|schedule|automatic/i.test(msg)) msg += " (Your Stripe account pays out automatically. Either let it, and use a ledger-only withdrawal, or set payouts to manual in the Stripe dashboard.)";
        set({ status: "failed", error: msg });
        throw new WithdrawError(msg);
      }
    }
    const moved = this.store.tx(() => parts.filter(([w, c]) => this.ledger.transfer(w, OWNER, c, "withdrawal", `Owner withdrew ${usd(c)}`, `withdraw:${id}:${w}`)));
    return { payout: this.store.db.prepare("SELECT * FROM payouts WHERE id = ?").get(id) as unknown as Payout, parts: moved };
  }
}
