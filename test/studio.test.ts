import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/db.ts";
import { Brain } from "../src/engine/brain.ts";
import { World } from "../src/sim/world.ts";
import { seedTown } from "../src/seed.ts";
import { Studio } from "../src/studio/studio.ts";
import { Stripe } from "../src/studio/stripe.ts";
import { renderPdf, parseMarkdown } from "../src/studio/pdf.ts";
import { renderCover, normaliseCover } from "../src/studio/cover.ts";
import { ESCROW } from "../src/studio/studio.ts";
import { renderTown, snapshot } from "../src/studio/art.ts";
import { Ledger, OWNER, STRIPE, TOWN, wallet } from "../src/econ/ledger.ts";
import { Withdrawals } from "../src/econ/withdraw.ts";
import { ageAt } from "../src/clock.ts";

test("PDF is well-formed with a correct xref offset", () => {
  const pdf = renderPdf({
    title: "A “Quoted” Title — with dashes",
    subtitle: "Subtitle",
    credit: "Made by AI",
    markdown: "# Heading\n\nSome **bold** text and a [link](http://x).\n\n## Steps\n\n1. One\n2. Two\n\n- bullet (with parens) and back\\slash\n\n" + "Long paragraph. ".repeat(600),
  }).toString("latin1");
  assert.ok(pdf.startsWith("%PDF-1.4"));
  assert.ok(pdf.trimEnd().endsWith("%%EOF"));
  const xref = Number(pdf.match(/startxref\n(\d+)/)![1]);
  assert.equal(pdf.slice(xref, xref + 4), "xref");
  const pages = Number(pdf.match(/\/Count (\d+)/)![1]);
  assert.ok(pages >= 3, `expected several pages, got ${pages}`);
  assert.ok(pdf.includes("\\(with parens\\)"));
});

test("markdown parsing", () => {
  const blocks = parseMarkdown("# T\n\npara\nline\n\n- a\n1. b\n---\n### c");
  assert.deepEqual(blocks.map((b) => b.kind), ["h1", "p", "li", "li", "h3"]);
  assert.equal(blocks[1]!.text, "para line");
});

test("cover rejects bad colours and escapes text", () => {
  const c = normaliseCover({ background: "red", headline: "<script>" }, "Fallback");
  assert.equal(c.background, "#f4efe6");
  assert.ok(!renderCover(c).includes("<script>"));
});

type FakeSession = {
  id: string; payment_status: string; amount_total: number; currency: string; created: number;
  payment_link: string; payment_intent: string; custom_fields?: { key: string; text: { value: string } }[];
};

/** A small in-memory Stripe: payment links, paid sessions, settled fees, balance, payouts and refunds. */
function fakeStripe() {
  const calls: string[] = [];
  const sessions: FakeSession[] = [];
  const links: string[] = [];
  const settled = new Set<string>();
  const state = { available: 0, pending: 0, payoutError: "" };
  let n = 0;
  const pay = (link: string, cents: number, request?: string) => {
    const id = `cs_test_${++n}`;
    sessions.push({
      id, payment_status: "paid", amount_total: cents, currency: "usd", created: 1700000000 + n, payment_link: link, payment_intent: `pi_${n}`,
      ...(request ? { custom_fields: [{ key: "request", text: { value: request } }] } : {}),
    });
    settled.add(`pi_${n}`);
    return id;
  };
  const fee = (cents: number) => Math.round(cents * 0.029) + 30;
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const path = url.replace("https://api.stripe.com/v1/", "");
    calls.push(`${init?.method} ${path}`);
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (path === "products") return json({ id: `prod_${links.length + 1}` });
    if (path === "prices") return json({ id: `price_${links.length + 1}` });
    if (path === "payment_links") {
      const id = `plink_${links.length + 1}`;
      links.push(id);
      return json({ id, url: `https://buy.stripe.com/test_${id}` });
    }
    if (path.startsWith("checkout/sessions?")) {
      const link = new URLSearchParams(path.split("?")[1]).get("payment_link");
      return json({ data: sessions.filter((s) => s.payment_link === link), has_more: false });
    }
    if (path.startsWith("checkout/sessions/")) return json(sessions.find((s) => path.endsWith(s.id)) ?? {}, sessions.some((s) => path.endsWith(s.id)) ? 200 : 404);
    if (path.startsWith("payment_intents/")) {
      const pi = decodeURIComponent(path.split("/")[1]!.split("?")[0]!);
      const s = sessions.find((x) => x.payment_intent === pi)!;
      return json({ latest_charge: { balance_transaction: settled.has(pi) ? { net: s.amount_total - fee(s.amount_total), currency: "usd" } : null } });
    }
    if (path === "balance") return json({ available: [{ amount: state.available, currency: "usd" }], pending: [{ amount: state.pending, currency: "usd" }] });
    if (path === "payouts") {
      if (state.payoutError) return json({ error: { message: state.payoutError } }, 400);
      return json({ id: "po_1", status: "pending", arrival_date: 1700100000 });
    }
    if (path === "refunds") return json({ id: "re_1", status: "succeeded" });
    return json({ error: { message: "not found" } }, 404);
  }) as typeof fetch;
  return { stripe: new Stripe("sk_test_x", impl), calls, sessions, settled, state, pay, fee };
}

/** Money in the town always equals what came in from Stripe minus what the owner took out. */
function assertBalanced(ledger: Ledger) {
  const b = ledger.balances();
  let held = 0;
  for (const [w, v] of b) {
    if (w !== STRIPE && w !== OWNER) held += v;
    if (w !== STRIPE) assert.ok(v >= 0, `${w} went negative: ${v}`);
  }
  const s = ledger.summary();
  assert.equal(held, s.earned - s.withdrawn, "no money was created or lost");
}

test("the studio makes, reviews, publishes and sells products", async () => {
  const store = new Store(":memory:");
  store.saveSettings({ engine: "mock", conversationsPerTick: 1 });
  seedTown(store);
  const brain = new Brain(store);
  const world = new World(store, brain);

  // Without Stripe: products are made and approved, but nothing is published.
  const studio = new Studio(store, brain, null, null);
  world.jobs.push((t) => studio.tick(t));
  for (let i = 0; i < 24 * 12; i++) await world.step();
  const made = studio.products();
  assert.ok(made.length >= 2, `expected products, got ${made.length}`);
  assert.ok(made.some((p) => p.stage === "ready"), "something was approved");
  assert.ok(!made.some((p) => p.stage === "published"));
  assert.ok(store.countEvents("pitch") >= 2);
  const ready = made.find((p) => p.stage === "ready" && p.format === "guide")!;
  assert.ok(ready.content.length > 400 && ready.cover && ready.listing && ready.team.reviewer);
  assert.ok(made.some((p) => p.format === "wallpaper" && p.art), "a wallpaper was painted");
  assert.equal(world.ledger.summary().earned, 0, "no sales, no money");

  // With Stripe: approved products go on sale, and sales are recorded once, after fees.
  const fake = fakeStripe();
  studio.stripe = fake.stripe;
  studio.publicUrl = "https://town.example";
  await studio.publishReady();
  const published = studio.products().filter((p) => p.stage === "published" && p.format === "guide");
  assert.ok(published.length >= 1);
  assert.match(published[0]!.link_url!, /^https:\/\/buy\.stripe\.com\//);

  const p = published[0]!;
  const sid = fake.pay(p.link_id!, 900);
  fake.settled.delete("pi_1");
  await studio.syncSales();
  assert.equal(studio.totals().sales, 0, "an unsettled payment waits");
  fake.settled.add("pi_1");
  await studio.syncSales();
  await studio.syncSales();
  assert.equal(studio.totals().sales, 1, "a sale is counted once");
  assert.equal(studio.totals().revenueCents, 900);
  const net = 900 - fake.fee(900);
  assert.equal(world.ledger.summary().earned, net, "only what reached the account counts");
  const team = [...new Set(Object.values(p.team) as number[])];
  const paid = team.reduce((s, id) => s + world.ledger.balance(wallet(id)), 0);
  assert.ok(paid >= Math.floor(net * 0.7) - team.length && paid <= Math.floor(net * 0.7), `team got 70%: ${paid}`);
  assert.equal(world.ledger.balance(TOWN), net - paid);
  assert.equal(store.countEvents("sale"), 1);
  assertBalanced(world.ledger);

  assert.equal(await fake.stripe.verifyPurchase(sid, p.link_id!), true);
  assert.equal(await fake.stripe.verifyPurchase(sid, "plink_other"), false);
  assert.equal(await fake.stripe.verifyPurchase("../../evil", p.link_id!), false);

  // Commissions and gifts.
  await studio.ensureOffers();
  const commission = studio.offer("commission")!;
  const support = studio.offer("support")!;
  assert.ok(commission && support && commission.link_id !== support.link_id);
  assert.ok(fake.calls.some((c) => c.startsWith("POST payment_links")));
  const good = fake.pay(commission.link_id, 900, "A short poem about rain for my mum");
  const bad = fake.pay(commission.link_id, 900, "Write something nude about my neighbour");
  fake.pay(support.link_id, 500);
  await studio.syncSales();
  assert.equal(studio.commissions().length, 2);
  await studio.workCommissions();
  await studio.workCommissions();
  const done = studio.commissionBySession(good)!;
  const refused = studio.commissionBySession(bad)!;
  assert.equal(done.status, "done");
  assert.ok(done.content.length > 50 && done.writer_id);
  assert.equal(refused.status, "refunded");
  assert.ok(fake.calls.includes("POST refunds"), "the refused customer was refunded");
  assert.equal(world.ledger.balance(ESCROW), 0, "nothing is left held");
  assert.ok(world.ledger.balance(wallet(done.writer_id!)) >= Math.floor((900 - fake.fee(900)) * 0.7));
  assert.ok(world.ledger.incomeByKind().some((k) => k.kind === "support"));
  assert.equal(studio.totals().sales, 4);
  assertBalanced(world.ledger);
  const sources = studio.bySource().map((x) => x.source).sort();
  assert.deepEqual(sources, ["commission", "guide", "support"]);

  // The economy moves money around without creating any.
  for (let i = 0; i < 24 * 4; i++) await world.step();
  assertBalanced(world.ledger);
  assert.ok(store.countEvents("economy") >= 1, "dividends were paid");

  // The owner takes money out.
  const w = new Withdrawals(store, world.ledger, fake.stripe);
  const rich = [...world.ledger.balances()].filter(([k, v]) => k.startsWith("agent:") && v > 100).sort((a, b) => b[1] - a[1])[0]!;
  const before = world.ledger.balance(rich[0]);
  await w.withdraw(rich[0] as `agent:${number}`, 100, false);
  assert.equal(world.ledger.balance(rich[0]), before - 100);
  assert.equal(world.ledger.summary().withdrawn, 100);
  await assert.rejects(w.withdraw("town", 1e9, false), /Only/);
  fake.state.available = 0;
  const town = world.ledger.balance(TOWN);
  await assert.rejects(w.withdraw("town", 50, true), /available to pay out/);
  assert.equal(world.ledger.balance(TOWN), town, "a refused payout moves nothing");
  fake.state.available = 100_000;
  fake.state.payoutError = "You cannot create manual payouts when automatic payouts are enabled.";
  await assert.rejects(w.withdraw("town", 50, true), /manual/);
  fake.state.payoutError = "";
  const out = await w.withdraw("everyone", "all", true);
  assert.equal(out.payout.stripe_id, "po_1");
  assert.ok(fake.calls.includes("POST payouts"));
  assert.equal(world.ledger.summary().inTown, 0, "everything was taken out");
  assertBalanced(world.ledger);
});

test("wallpapers are valid PNGs and newcomers move in", async () => {
  const store = new Store(":memory:");
  store.saveSettings({ engine: "mock" });
  seedTown(store);
  store.tick = 20;
  const png = renderTown(snapshot(store), 1);
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.readUInt32BE(16), 1024);
  assert.equal(png.readUInt32BE(20), 640);
  assert.ok(png.includes(Buffer.from("IEND")));

  const world = new World(store, new Brain(store));
  const before = store.agents().length;
  const id = await world.welcome(store.tick);
  assert.ok(id);
  const n = store.agent(id!)!;
  assert.ok(n.home_id && ageAt(n.born_tick, store.tick) >= 18 && n.appearance && "skin" in n.appearance);
  assert.equal(store.agents().length, before + 1);
  assert.equal(store.relsFrom(id!).length, before);
  assert.equal(store.countEvents("arrival"), 1);
});
