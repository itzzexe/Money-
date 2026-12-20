import type { Store } from "../db.ts";

// Real US dollars, in cents. Every cent inside the town came in through Stripe,
// so the money held by residents and the treasury always equals what was earned
// minus what the owner has taken out. Moving money never creates any.

export const STRIPE = "stripe"; // where earned money comes from (its balance is minus all income)
export const OWNER = "owner"; // what the owner has taken out of the town
export const TOWN = "town"; // the town treasury
export const wallet = (agentId: number) => `agent:${agentId}`;

export interface Entry {
  id: number;
  at: number;
  tick: number;
  from_w: string;
  to_w: string;
  cents: number;
  kind: string;
  memo: string;
  ref: string | null;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS ledger (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  tick INTEGER NOT NULL,
  from_w TEXT NOT NULL,
  to_w TEXT NOT NULL,
  cents INTEGER NOT NULL CHECK (cents > 0),
  kind TEXT NOT NULL,
  memo TEXT NOT NULL DEFAULT '',
  ref TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS ledger_from ON ledger(from_w);
CREATE INDEX IF NOT EXISTS ledger_to ON ledger(to_w);
`;

export const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;

export class Ledger {
  private store: Store;
  constructor(store: Store) {
    this.store = store;
    store.db.exec(SCHEMA);
  }

  balance(w: string): number {
    const r = this.store.db
      .prepare("SELECT COALESCE((SELECT SUM(cents) FROM ledger WHERE to_w = ?), 0) - COALESCE((SELECT SUM(cents) FROM ledger WHERE from_w = ?), 0) AS b")
      .get(w, w) as { b: number };
    return Number(r.b);
  }

  balances(): Map<string, number> {
    const rows = this.store.db
      .prepare("SELECT w, SUM(d) AS b FROM (SELECT to_w AS w, cents AS d FROM ledger UNION ALL SELECT from_w AS w, -cents AS d FROM ledger) GROUP BY w")
      .all() as { w: string; b: number }[];
    return new Map(rows.map((r) => [r.w, Number(r.b)]));
  }

  /**
   * Moves money. Only Stripe may go below zero (it is the outside world).
   * A `ref` makes the transfer happen at most once. Returns false if it could not happen.
   */
  transfer(from: string, to: string, cents: number, kind: string, memo = "", ref: string | null = null): boolean {
    cents = Math.floor(cents);
    if (cents <= 0 || from === to) return false;
    if (from !== STRIPE && this.balance(from) < cents) return false;
    const r = this.store.db
      .prepare("INSERT OR IGNORE INTO ledger(at, tick, from_w, to_w, cents, kind, memo, ref) VALUES(?,?,?,?,?,?,?,?)")
      .run(Date.now(), this.store.tick, from, to, cents, kind, memo.slice(0, 200), ref);
    return r.changes > 0;
  }

  /** Splits `cents` from one wallet across several, as evenly as cents allow. */
  split(from: string, to: string[], cents: number, kind: string, memo: string, ref?: string): number {
    if (!to.length) return 0;
    const each = Math.floor(cents / to.length);
    let rest = cents - each * to.length;
    let moved = 0;
    to.forEach((w, i) => {
      const amount = each + (rest > 0 ? 1 : 0);
      if (rest > 0) rest--;
      if (this.transfer(from, w, amount, kind, memo, ref ? `${ref}:${i}` : null)) moved += amount;
    });
    return moved;
  }

  hasRef(ref: string): boolean {
    return !!this.store.db.prepare("SELECT 1 FROM ledger WHERE ref = ? OR ref LIKE ?").get(ref, `${ref}:%`);
  }

  entries(w?: string, limit = 50): Entry[] {
    const rows = w
      ? this.store.db.prepare("SELECT * FROM ledger WHERE from_w = ? OR to_w = ? ORDER BY id DESC LIMIT ?").all(w, w, limit)
      : this.store.db.prepare("SELECT * FROM ledger ORDER BY id DESC LIMIT ?").all(limit);
    return rows as unknown as Entry[];
  }

  /** Income by kind (money that came in from Stripe). */
  incomeByKind(): { kind: string; cents: number }[] {
    return (this.store.db
      .prepare("SELECT kind, SUM(cents) AS cents FROM ledger WHERE from_w = ? GROUP BY kind ORDER BY cents DESC")
      .all(STRIPE) as { kind: string; cents: number }[]).map((r) => ({ kind: r.kind, cents: Number(r.cents) }));
  }

  summary() {
    const b = this.balances();
    const earned = 0 - (b.get(STRIPE) ?? 0) || 0;
    const withdrawn = b.get(OWNER) ?? 0;
    let residents = 0;
    for (const [w, v] of b) if (w.startsWith("agent:")) residents += v;
    const treasury = b.get(TOWN) ?? 0;
    return { earned, withdrawn, residents, treasury, inTown: residents + treasury };
  }
}
