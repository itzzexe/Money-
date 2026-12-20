import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/db.ts";
import { Brain } from "../src/engine/brain.ts";
import { seedTown } from "../src/seed.ts";
import { Studio } from "../src/studio/studio.ts";
import { handleStore } from "../src/studio/storefront.ts";
import { Bluesky, Mastodon, Telegram, graphemes, type Channel, type Post } from "../src/market/channels.ts";
import { Marketer, cleanPost } from "../src/market/marketer.ts";

test("posts are cleaned: no mentions, links or hashtag spam, AI disclosed, within the limit", () => {
  const t = cleanPost("Hey @someone look https://x.y #a #b #c #d at our new guide for busy cooks", 300);
  assert.ok(!t.includes("@someone") && !t.includes("https://"));
  assert.equal((t.match(/#\w+/g) ?? []).length, 2);
  assert.match(t, /AI residents of Agentville/);
  assert.throws(() => cleanPost("A guaranteed passive income plan made by AI", 300));
  const long = cleanPost("word ".repeat(200) + "made by AI", 120);
  assert.ok(graphemes(long) <= 120);
});

function recorder(reply: (url: string, init?: RequestInit) => unknown, status = 200) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return new Response(JSON.stringify(reply(url, init)), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { impl, calls };
}

const POST: Post = { text: "Café notes ☕ from the town", link: "https://town.example/store/x?ref=bluesky&p=1", title: "X", description: "d", image: Buffer.from([137, 80, 78, 71]), alt: "a" };

test("Bluesky: session, image, link facet at the right byte offsets", async () => {
  const { impl, calls } = recorder((url) =>
    url.endsWith("createSession") ? { accessJwt: "jwt", did: "did:plc:abc", handle: "town.bsky.social" }
    : url.endsWith("uploadBlob") ? { blob: { ref: "b" } }
    : { uri: "at://did:plc:abc/app.bsky.feed.post/3kxyz" });
  const out = await new Bluesky("@town.bsky.social", "app-pass", undefined, impl).send(POST);
  assert.equal(out.url, "https://bsky.app/profile/town.bsky.social/post/3kxyz");
  assert.equal(calls.length, 3);
  const body = JSON.parse(String(calls[2]!.init!.body));
  const bytes = new TextEncoder().encode(body.record.text);
  const f = body.record.facets[0];
  assert.equal(new TextDecoder().decode(bytes.slice(f.index.byteStart, f.index.byteEnd)), POST.link);
  assert.deepEqual(body.record.embed.external.thumb, { ref: "b" });
  assert.equal((calls[2]!.init!.headers as Record<string, string>).authorization, "Bearer jwt");
});

test("Mastodon posts with media and an idempotency key; Telegram hides its token", async () => {
  const m = recorder((url) => (url.endsWith("/media") ? { id: "m1" } : { url: "https://masto.example/@town/1" }));
  const out = await new Mastodon("https://masto.example/", "tok", m.impl).send(POST, "k1");
  assert.equal(out.url, "https://masto.example/@town/1");
  const status = m.calls[1]!.init!;
  assert.equal((status.headers as Record<string, string>)["idempotency-key"], "k1");
  assert.equal(new URLSearchParams(String(status.body)).get("media_ids[]"), "m1");

  const t = recorder(() => ({ ok: false, description: "chat not found" }), 400);
  await assert.rejects(new Telegram("123:SECRET", "@chan", t.impl).send(POST), (e: Error) => !e.message.includes("SECRET") && /chat not found/.test(e.message));
});

function publish(store: Store, slug: string, format = "guide") {
  const idea = { title: slug, kind: "guide", audience: "cooks", problem: "", outline: [{ heading: "Plan the week" }, { heading: "Shop once" }], priceUsd: 9, pitch: "" };
  const listing = { title: `The ${slug} guide`, tagline: "Cook calmly on weeknights.", description: "A short, practical guide.", priceUsd: 9 };
  store.db.prepare(`INSERT INTO products(slug, stage, idea, listing, team, created_tick, published_tick, link_id, link_url, format, content)
    VALUES(?, 'published', ?, ?, ?, 0, 0, 'plink', 'https://buy.stripe.com/x', ?, ?)`)
    .run(slug, JSON.stringify(idea), JSON.stringify(listing), JSON.stringify({ writer: 1 }), format, "# T\n\nOnce upon a time in Agentville, the baker lied.");
}

test("the marketer posts each new product once, keeps to the daily limit and counts clicks", async () => {
  const store = new Store(":memory:");
  store.saveSettings({ engine: "mock", postsPerDay: 2 });
  seedTown(store);
  const brain = new Brain(store);
  const studio = new Studio(store, brain, null, "https://town.example");
  publish(store, "calm-kitchen");
  publish(store, "chronicle-1", "chronicle");
  const sent: Post[] = [];
  const fake: Channel = { name: "bluesky", limit: 300, send: async (p) => (sent.push(p), { url: "https://bsky.app/x" }) };
  const m = new Marketer(store, brain, studio, [fake]);
  let now = 1_800_000_000_000;
  m.now = () => now;

  await m.tick();
  assert.equal(sent.length, 1);
  assert.match(sent[0]!.link, /^https:\/\/town\.example\/store\/calm-kitchen\?ref=bluesky&p=\d+$/);
  assert.ok(graphemes(`${sent[0]!.text}\n\n${sent[0]!.link}`) <= 300);
  assert.ok(sent[0]!.image && sent[0]!.image.subarray(1, 4).toString() === "PNG");
  await m.tick();
  assert.equal(sent.length, 1, "the daily limit holds");
  now += 13 * 3_600_000;
  await m.tick();
  assert.equal(sent.length, 2);
  assert.equal(m.posts()[0]!.kind, "chronicle");
  now += 13 * 3_600_000;
  await m.tick();
  assert.equal(sent.length, 2, "nothing new to say, so nothing is posted");
  assert.equal(store.countEvents("marketing"), 2);

  const id = m.posts()[1]!.id;
  m.visit("/store/calm-kitchen", "bluesky", String(id));
  m.visit("/store/calm-kitchen", "bluesky", String(id));
  m.visit("/store", null, null);
  assert.equal(m.posts().find((p) => p.id === id)!.clicks, 2);
  assert.deepEqual(m.visitsBySource(30), [{ ref: "bluesky", n: 2 }, { ref: "direct", n: 1 }]);

  // Without accounts, posts are kept as drafts, one a day.
  const drafts = new Marketer(store, brain, studio, []);
  publish(store, "new-one");
  drafts.now = () => now + 99 * 3_600_000;
  await drafts.tick();
  assert.equal(drafts.posts()[0]!.status, "draft");
});

test("the store is findable: robots, sitemap, feed, link previews and product data", async () => {
  const store = new Store(":memory:");
  store.saveSettings({ engine: "mock" });
  seedTown(store);
  const studio = new Studio(store, new Brain(store), null, "https://town.example");
  publish(store, "calm-kitchen");
  publish(store, "chronicle-1", "chronicle");
  const get = async (path: string) => {
    let status = 0, body = "", type = "";
    const res = { writeHead: (s: number, h: Record<string, string>) => ((status = s), (type = h["content-type"] ?? "")), end: (b: string | Buffer) => (body = String(b)) } as never;
    await handleStore(path, new URL(`https://town.example${path}`), res, studio, store);
    return { status, body, type };
  };
  assert.match((await get("/robots.txt")).body, /Sitemap: https:\/\/town\.example\/sitemap\.xml/);
  assert.match((await get("/sitemap.xml")).body, /<loc>https:\/\/town\.example\/store\/calm-kitchen<\/loc>/);
  const feed = await get("/feed.xml");
  assert.match(feed.body, /<entry><title>The calm-kitchen guide<\/title>/);
  const page = await get("/store/calm-kitchen");
  assert.match(page.body, /property="og:image" content="https:\/\/town\.example\/og\/town\.png"/);
  assert.match(page.body, /"@type":"Product"/);
  assert.match(page.body, /What's inside.*Plan the week/s);
  assert.match((await get("/store/chronicle-1")).body, /Read the opening.*the baker lied/s);
  const og = await get("/og/town.png");
  assert.equal(og.type, "image/png");
});
