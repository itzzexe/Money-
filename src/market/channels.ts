// Posting to the owner's own social accounts through each platform's official API.
// Credentials come only from environment variables and are never stored.

export interface Post {
  text: string; // the post, without the link
  link: string; // where it points (the store page)
  title: string; // the link card's title
  description: string; // the link card's description
  image: Buffer | null; // a PNG to attach
  alt: string; // the image's description, for screen readers
}

export interface Sent {
  channel: string;
  ok: boolean;
  url: string | null;
  error: string | null;
}

export interface Channel {
  name: string;
  /** Most characters a post may have, link included. */
  limit: number;
  send(post: Post, key: string): Promise<{ url: string | null }>;
}

type Fetch = typeof fetch;

/** Counts what a person sees as characters (emoji and accents count once). */
export function graphemes(s: string): number {
  return [...new Intl.Segmenter("en", { granularity: "grapheme" }).segment(s)].length;
}

async function ok<T>(res: Response, what: string): Promise<T> {
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const b = (body ?? {}) as { message?: string; error?: string; description?: string };
    throw new Error(`${what}: ${b.message ?? b.error ?? b.description ?? res.status}`);
  }
  return body as T;
}

// ---------------------------------------------------------------------------

/** Bluesky, with an app password (Settings → Privacy and security → App passwords). */
export class Bluesky implements Channel {
  name = "bluesky";
  limit = 300;
  private service: string;
  private handle: string;
  private password: string;
  private fetch: Fetch;
  constructor(handle: string, password: string, service = "https://bsky.social", fetchImpl: Fetch = fetch) {
    this.handle = handle.replace(/^@/, "");
    this.password = password;
    this.service = service.replace(/\/$/, "");
    this.fetch = fetchImpl;
  }

  private async xrpc<T>(method: string, token: string | null, body: unknown, contentType = "application/json"): Promise<T> {
    const headers: Record<string, string> = { "content-type": contentType };
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await this.fetch(`${this.service}/xrpc/${method}`, {
      method: "POST",
      headers,
      body: contentType === "application/json" ? JSON.stringify(body) : (body as BodyInit),
    });
    return ok<T>(res, `Bluesky ${method}`);
  }

  async send(post: Post): Promise<{ url: string | null }> {
    const session = await this.xrpc<{ accessJwt: string; did: string; handle: string }>(
      "com.atproto.server.createSession", null, { identifier: this.handle, password: this.password },
    );
    let thumb: unknown;
    if (post.image) {
      const up = await this.xrpc<{ blob: unknown }>("com.atproto.repo.uploadBlob", session.accessJwt, new Uint8Array(post.image), "image/png");
      thumb = up.blob;
    }
    const text = `${post.text}\n\n${post.link}`;
    const enc = new TextEncoder();
    const byteStart = enc.encode(`${post.text}\n\n`).length;
    const record = {
      $type: "app.bsky.feed.post",
      text,
      createdAt: new Date().toISOString(),
      langs: ["en"],
      facets: [{ index: { byteStart, byteEnd: byteStart + enc.encode(post.link).length }, features: [{ $type: "app.bsky.richtext.facet#link", uri: post.link }] }],
      embed: {
        $type: "app.bsky.embed.external",
        external: { uri: post.link, title: post.title.slice(0, 300), description: post.description.slice(0, 1000), ...(thumb ? { thumb } : {}) },
      },
    };
    const out = await this.xrpc<{ uri: string }>("com.atproto.repo.createRecord", session.accessJwt, {
      repo: session.did, collection: "app.bsky.feed.post", record,
    });
    const rkey = out.uri.split("/").pop();
    return { url: `https://bsky.app/profile/${session.handle || this.handle}/post/${rkey}` };
  }
}

/** Mastodon (any server), with an access token that has the write:statuses and write:media scopes. */
export class Mastodon implements Channel {
  name = "mastodon";
  limit = 500;
  private base: string;
  private token: string;
  private fetch: Fetch;
  constructor(base: string, token: string, fetchImpl: Fetch = fetch) {
    this.base = base.replace(/\/$/, "");
    this.token = token;
    this.fetch = fetchImpl;
  }

  async send(post: Post, key: string): Promise<{ url: string | null }> {
    const auth = { authorization: `Bearer ${this.token}` };
    const mediaIds: string[] = [];
    if (post.image) {
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(post.image)], { type: "image/png" }), "agentville.png");
      form.append("description", post.alt.slice(0, 1500));
      const m = await ok<{ id: string }>(await this.fetch(`${this.base}/api/v2/media`, { method: "POST", headers: auth, body: form }), "Mastodon media");
      mediaIds.push(m.id);
    }
    const body = new URLSearchParams({ status: `${post.text}\n\n${post.link}`, visibility: "public", language: "en" });
    for (const id of mediaIds) body.append("media_ids[]", id);
    const s = await ok<{ url: string }>(
      await this.fetch(`${this.base}/api/v1/statuses`, { method: "POST", headers: { ...auth, "idempotency-key": key }, body }),
      "Mastodon post",
    );
    return { url: s.url ?? null };
  }
}

/** A Telegram channel the owner runs, through a bot that is an admin of it. */
export class Telegram implements Channel {
  name = "telegram";
  limit = 1000;
  private token: string;
  private chat: string;
  private fetch: Fetch;
  constructor(token: string, chat: string, fetchImpl: Fetch = fetch) {
    this.token = token;
    this.chat = chat;
    this.fetch = fetchImpl;
  }

  async send(post: Post): Promise<{ url: string | null }> {
    const caption = `${post.text}\n\n${post.link}`;
    const api = `https://api.telegram.org/bot${this.token}`;
    let res: Response;
    if (post.image) {
      const form = new FormData();
      form.append("chat_id", this.chat);
      form.append("caption", caption.slice(0, 1024));
      form.append("photo", new Blob([new Uint8Array(post.image)], { type: "image/png" }), "agentville.png");
      res = await this.fetch(`${api}/sendPhoto`, { method: "POST", body: form });
    } else {
      res = await this.fetch(`${api}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: this.chat, text: caption }) });
    }
    let out: { result: { message_id: number; chat: { username?: string } } };
    try {
      out = await ok(res, "Telegram");
    } catch (e) {
      // Never let the bot token appear in an error message.
      throw new Error(String(e instanceof Error ? e.message : e).split(this.token).join("…"));
    }
    const user = out.result?.chat?.username;
    return { url: user ? `https://t.me/${user}/${out.result.message_id}` : null };
  }
}

/** The channels the owner has connected through environment variables. */
export function channelsFromEnv(env: NodeJS.ProcessEnv = process.env): Channel[] {
  const out: Channel[] = [];
  if (env.BLUESKY_HANDLE && env.BLUESKY_APP_PASSWORD) out.push(new Bluesky(env.BLUESKY_HANDLE, env.BLUESKY_APP_PASSWORD, env.BLUESKY_SERVICE || undefined));
  if (env.MASTODON_URL && env.MASTODON_TOKEN) out.push(new Mastodon(env.MASTODON_URL, env.MASTODON_TOKEN));
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) out.push(new Telegram(env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_CHAT_ID));
  return out;
}
