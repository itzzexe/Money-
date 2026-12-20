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

function fakeStripe() {
  const calls: string[] = [];
  const sessions = [{ id: "cs_test_1", payment_status: "paid", amount_total: 900, currency: "usd", created: 1700000000, payment_link: "plink_1" }];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push(`${init?.method} ${url.replace("https://api.stripe.com/v1/", "")}`);
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
    if (url.endsWith("/products")) return json({ id: "prod_1" });
    if (url.endsWith("/prices")) return json({ id: "price_1" });
    if (url.endsWith("/payment_links")) return json({ id: "plink_1", url: "https://buy.stripe.com/test_1" });
    if (url.includes("/checkout/sessions?")) return json({ data: sessions, has_more: false });
    if (url.includes("/checkout/sessions/")) return json(sessions.find((s) => url.endsWith(s.id)) ?? {});
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  return { stripe: new Stripe("sk_test_x", impl), calls, sessions };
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
  const ready = made.find((p) => p.stage === "ready")!;
  assert.ok(ready.content.length > 400 && ready.cover && ready.listing && ready.team.reviewer);

  // With Stripe: approved products go on sale, and sales are recorded once.
  const { stripe, calls } = fakeStripe();
  studio.stripe = stripe;
  studio.publicUrl = "https://town.example";
  await studio.publishReady();
  const published = studio.products().filter((p) => p.stage === "published");
  assert.ok(published.length >= 1);
  assert.equal(published[0]!.link_url, "https://buy.stripe.com/test_1");
  const linkCall = calls.find((c) => c.startsWith("POST payment_links"));
  assert.ok(linkCall);

  const team = Object.values(published[0]!.team).map((id) => store.agent(id as number)!);
  const before = team.map((a) => a.wealth);
  await studio.syncSales();
  await studio.syncSales();
  assert.equal(studio.totals().sales, 1, "a sale is counted once");
  assert.equal(studio.totals().revenueCents, 900);
  const after = team.map((a) => store.agent(a.id)!.wealth);
  assert.ok(after.every((w, i) => w > before[i]!), "the team was paid");
  assert.equal(store.countEvents("sale"), 1);

  assert.equal(await stripe.verifyPurchase("cs_test_1", "plink_1"), true);
  assert.equal(await stripe.verifyPurchase("cs_test_1", "plink_other"), false);
  assert.equal(await stripe.verifyPurchase("../../evil", "plink_1"), false);
});
