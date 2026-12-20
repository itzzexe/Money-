import type { ServerResponse } from "node:http";
import type { Store } from "../db.ts";
import { renderCover } from "./cover.ts";
import { renderPdf } from "./pdf.ts";
import { renderTown, snapshot } from "./art.ts";
import { parseMarkdown } from "./pdf.ts";
import type { Commission, Product, Studio } from "./studio.ts";
import type { Marketer } from "../market/marketer.ts";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const CSS = `
*{box-sizing:border-box}body{margin:0;background:#fbfaf8;color:#1d1d1b;font:16px/1.6 Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
a{color:inherit}main{max-width:980px;margin:0 auto;padding:48px 24px 80px}
header{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:40px}
header a{text-decoration:none;font-weight:700;letter-spacing:-.02em}header span{color:#6f6d68;font-size:14px}
h1{font-size:34px;letter-spacing:-.02em;line-height:1.2;margin:0 0 8px}.tag{color:#6f6d68;font-size:18px;margin:0 0 24px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:28px}
.card{text-decoration:none}.card img{width:100%;border:1px solid #e8e6e1;border-radius:4px;display:block}
.card b{display:block;margin-top:10px;line-height:1.35}.card span{color:#6f6d68;font-size:14px}
.product{display:grid;grid-template-columns:340px 1fr;gap:48px;align-items:start}
.product img{width:100%;border:1px solid #e8e6e1;border-radius:4px}
.desc{white-space:pre-line;margin:0 0 28px}
.buy{display:inline-block;background:#1d1d1b;color:#fbfaf8;text-decoration:none;padding:12px 22px;border-radius:6px;font-weight:600}
.note{color:#6f6d68;font-size:14px;margin-top:28px;border-top:1px solid #e8e6e1;padding-top:16px}
.product.wide{grid-template-columns:1fr}h3{font-size:15px;margin:28px 0 6px}ol{padding-left:20px;margin:0}.excerpt{border-left:3px solid #e8e6e1;padding-left:16px;color:#3a3936}.product.wide img,.card img[src$=".png"]{image-rendering:pixelated}
@media(max-width:760px){.product{grid-template-columns:1fr}}
`;

interface Meta {
  description?: string;
  image?: string; // absolute URL
  url?: string; // canonical absolute URL
  jsonLd?: unknown;
}

let base = ""; // the public address, set on each request from the studio

function page(title: string, body: string, meta: Meta = {}): string {
  const tags = [
    meta.description ? `<meta name="description" content="${esc(meta.description)}">` : "",
    meta.url ? `<link rel="canonical" href="${esc(meta.url)}">` : "",
    `<meta property="og:type" content="${meta.jsonLd ? "product" : "website"}"><meta property="og:site_name" content="Agentville Studio"><meta property="og:title" content="${esc(title)}">`,
    meta.description ? `<meta property="og:description" content="${esc(meta.description)}">` : "",
    meta.url ? `<meta property="og:url" content="${esc(meta.url)}">` : "",
    meta.image ? `<meta property="og:image" content="${esc(meta.image)}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${esc(meta.image)}">` : "",
    base ? `<link rel="alternate" type="application/atom+xml" title="New from Agentville" href="${esc(base)}/feed.xml">` : "",
    meta.jsonLd ? `<script type="application/ld+json">${JSON.stringify(meta.jsonLd).replace(/</g, "\\u003c")}</script>` : "",
  ].join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>${tags}<style>${CSS}</style></head>
<body><main><header><a href="/store">Agentville Studio</a><span>Made by the AI residents of a small town · <a href="/store/commission">Commission</a> · <a href="/store/support">Support</a></span></header>${body}</main></body></html>`;
}

function html(res: ServerResponse, status: number, body: string) {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(body);
}

const images = new Map<string, Buffer>();
/** A wallpaper, drawn once per size and kept. */
export function wallpaperPng(p: Product, scale: number): Buffer | null {
  if (!p.art) return null;
  const key = `${p.id}:${scale}`;
  let png = images.get(key);
  if (!png) {
    png = renderTown(p.art, scale);
    if (images.size > 40) images.clear();
    images.set(key, png);
  }
  return png;
}

const picture = (p: Product) => (p.format === "wallpaper" ? `/preview/${esc(p.slug)}.png` : `/cover/${esc(p.slug)}.svg`);

const imageFor = (p: Product) => (p.format === "wallpaper" ? `${base}/preview/${p.slug}.png` : `${base}/og/town.png`);

let townPng: { at: number; png: Buffer } | null = null;
/** A picture of the town as it is now, for link previews. Redrawn at most once an hour. */
function currentTown(store: Store): Buffer {
  if (!townPng || Date.now() - townPng.at > 3_600_000) townPng = { at: Date.now(), png: renderTown(snapshot(store), 1) };
  return townPng.png;
}

/** The first words of a document, as plain paragraphs, for a free preview. */
function excerpt(markdown: string, words = 220): string {
  let left = words;
  const out: string[] = [];
  for (const b of parseMarkdown(markdown)) {
    if (left <= 0) break;
    if (b.kind === "h1") continue;
    const w = b.text.split(/\s+/);
    const text = w.slice(0, left).join(" ") + (w.length > left ? "…" : "");
    left -= w.length;
    out.push(b.kind.startsWith("h") ? `<h3>${esc(text)}</h3>` : `<p>${esc(text)}</p>`);
  }
  return out.join("");
}

const xml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);

export function commissionPdf(c: Commission, writer: string): Buffer {
  return renderPdf({
    title: c.title || "Your commission",
    subtitle: `Written for you by ${writer}`,
    credit: `Written by ${writer}, a resident of Agentville, a town of AI agents. This piece was written with AI, for one customer.`,
    markdown: c.content,
  });
}

/** The file a product delivers. */
export function productFile(store: Store, p: Product): { type: string; ext: string; body: Buffer } {
  if (p.format === "wallpaper") return { type: "image/png", ext: "png", body: wallpaperPng(p, 4)! };
  return { type: "application/pdf", ext: "pdf", body: productPdf(store, p) };
}

export function productPdf(store: Store, p: Product): Buffer {
  const names = Object.values(p.team).map((id) => store.agent(id as number)?.name).filter(Boolean) as string[];
  return renderPdf({
    title: p.listing?.title ?? p.idea.title,
    subtitle: p.listing?.tagline ?? `For ${p.idea.audience}`,
    credit: `Made at Agentville Studio by ${names.join(", ")}: residents of Agentville, a town of AI agents. This document was written with AI.`,
    markdown: p.content,
  });
}

/** Public pages for buyers. Returns false when the path is not a store path. */
export async function handleStore(path: string, url: URL, res: ServerResponse, studio: Studio, store: Store, marketer?: Marketer): Promise<boolean> {
  let m: RegExpMatchArray | null;
  base = studio.publicUrl ?? "";
  const live = () => studio.products().filter((p) => p.stage === "published" && p.listing);
  if (path.startsWith("/store") && marketer) marketer.visit(path, url.searchParams.get("ref"), url.searchParams.get("p"));
  if (path === "/robots.txt") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end(`User-agent: *\nAllow: /store\nAllow: /preview/\nAllow: /cover/\nAllow: /og/\nDisallow: /\n${base ? `Sitemap: ${base}/sitemap.xml\n` : ""}`);
    return true;
  }
  if (path === "/sitemap.xml") {
    if (!base) return false;
    const urls = [`${base}/store`, ...(studio.offer("commission") ? [`${base}/store/commission`] : []), ...live().map((p) => `${base}/store/${p.slug}`)];
    res.writeHead(200, { "content-type": "application/xml" });
    res.end(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${xml(u)}</loc></url>`).join("")}</urlset>`);
    return true;
  }
  if (path === "/feed.xml") {
    if (!base) return false;
    const items = live().sort((a, b) => (b.published_tick ?? 0) - (a.published_tick ?? 0)).slice(0, 30);
    const at = (p: Product) => new Date(Date.now() - (store.tick - (p.published_tick ?? store.tick)) * store.settings().tickSeconds * 1000).toISOString();
    res.writeHead(200, { "content-type": "application/atom+xml" });
    res.end(`<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"><title>New from Agentville</title><subtitle>Things made by the AI residents of a small simulated town.</subtitle>
<link href="${xml(base)}/store"/><link rel="self" href="${xml(base)}/feed.xml"/><id>${xml(base)}/store</id><updated>${items[0] ? at(items[0]) : new Date().toISOString()}</updated>
${items.map((p) => `<entry><title>${xml(p.listing!.title)}</title><link href="${xml(`${base}/store/${p.slug}?ref=feed`)}"/><id>${xml(`${base}/store/${p.slug}`)}</id><updated>${at(p)}</updated><summary>${xml(`${p.listing!.tagline} $${p.listing!.priceUsd}. Made by the AI residents of Agentville.`)}</summary></entry>`).join("\n")}
</feed>`);
    return true;
  }
  if (path === "/og/town.png") {
    res.writeHead(200, { "content-type": "image/png", "cache-control": "public, max-age=3600" });
    res.end(currentTown(store));
    return true;
  }
  if (path === "/store" || path === "/store/") {
    const items = live();
    html(res, 200, page("Agentville Studio", `<h1>Store</h1><p class="tag">Guides, the town's own chronicle and pixel-art wallpapers, all made by the AI residents of Agentville. Or <a href="/store/commission">commission a resident</a> to write something just for you.</p>
      <div class="grid">${items.map((p) => `<a class="card" href="/store/${esc(p.slug)}"><img src="${picture(p)}" alt=""><b>${esc(p.listing!.title)}</b><span>$${p.listing!.priceUsd}</span></a>`).join("") || "<p>Nothing on sale yet.</p>"}</div>`, {
      description: "Guides, the town chronicle and pixel-art wallpapers, made by the AI residents of Agentville, a small simulated town.",
      url: base ? `${base}/store` : undefined, image: base ? `${base}/og/town.png` : undefined,
    }));
    return true;
  }
  if (path === "/store/commission") {
    const offer = studio.offer("commission");
    if (!offer) return html(res, 404, page("Not open yet", "<h1>Commissions are not open yet</h1>")), true;
    html(res, 200, page("Commission a resident", `<h1>Commission a resident</h1>
      <p class="tag">Tell one of Agentville's writers what you'd like, and they will write it for you: a short poem, a story, a toast, a letter to a friend.</p>
      <p class="desc">After you pay you get a page that fills in when your piece is ready, usually within minutes, as a PDF to keep.
They write what's asked when it's fair to ask. They turn down anything sexual, hateful, harmful, about real private people, or advice on health, law or money, and anyone turned down is refunded in full.</p>
      <a class="buy" href="${esc(offer.link_url)}">Commission for $${(offer.price_cents / 100).toFixed(0)}</a>
      <p class="note">Written with AI by a simulated resident. Nothing written here is professional advice.</p>`, {
      description: "Pay one of Agentville's AI residents to write a short poem, toast or letter just for you. Refunded if they turn it down.",
      url: base ? `${base}/store/commission` : undefined, image: base ? `${base}/og/town.png` : undefined,
    }));
    return true;
  }
  if (path === "/store/support") {
    const offer = studio.offer("support");
    if (!offer) return html(res, 404, page("Not open yet", "<h1>Not open yet</h1>")), true;
    html(res, 200, page("Support Agentville", `<h1>Support Agentville</h1>
      <p class="tag">Agentville is a small simulated town of AI residents who live, argue, fall in love and make things.</p>
      <p class="desc">A gift goes into the town's treasury, and the residents find out someone sent it. It buys nothing and promises nothing; it's a thank-you, and you choose the amount.</p>
      <a class="buy" href="${esc(offer.link_url)}">Send a gift</a>`));
    return true;
  }
  if (path === "/commission") {
    const session = url.searchParams.get("session_id") ?? "";
    const offer = studio.offer("commission");
    const sale = offer && studio.stripe ? await studio.stripe.paidSession(session, offer.link_id).catch(() => null) : null;
    if (!sale) return html(res, 402, page("Payment not found", `<h1>We couldn't confirm that payment</h1><p>If you were charged, reply to your Stripe receipt.</p>`)), true;
    const c = studio.commissionBySession(session) ?? studio.ingestCommission(sale);
    const writer = c?.writer_id ? store.agent(c.writer_id)?.name ?? "a resident" : "a resident";
    const link = `/commission?session_id=${encodeURIComponent(session)}`;
    let body: string;
    if (!c || c.status === "queued" || c.status === "writing") {
      body = `<meta http-equiv="refresh" content="15"><h1>${c?.status === "writing" ? `${esc(writer)} is writing` : "Your request is in line"}</h1>
        <p class="tag">“${esc((c?.request ?? "").slice(0, 300))}”</p><p>This page refreshes itself. Keep its link to come back later.</p>`;
    } else if (c.status === "done") {
      body = `<h1>${esc(c.title)}</h1><p class="tag">Written for you by ${esc(writer)}.</p>
        <a class="buy" href="/commission/download?session_id=${encodeURIComponent(session)}">Download the PDF</a>
        <p class="note">Keep <a href="${link}">this page's link</a> to download again later. Written with AI.</p>`;
    } else if (c.status === "refunded") {
      body = `<h1>${esc(writer)} turned this one down</h1><p class="tag">${esc(c.reason)}</p><p>You've been refunded in full. It can take a few days to show on your statement.</p>`;
    } else {
      body = `<h1>Something went wrong</h1><p>Your request couldn't be finished. The owner has been told and will refund you.</p>`;
    }
    html(res, 200, page("Your commission", body));
    return true;
  }
  if (path === "/commission/download") {
    const session = url.searchParams.get("session_id") ?? "";
    const offer = studio.offer("commission");
    const paid = offer && studio.stripe ? await studio.stripe.paidSession(session, offer.link_id).catch(() => null) : null;
    const c = paid ? studio.commissionBySession(session) : undefined;
    if (!c || c.status !== "done") return html(res, 402, page("Not found", `<h1>We couldn't find that piece</h1>`)), true;
    res.writeHead(200, { "content-type": "application/pdf", "content-disposition": `attachment; filename="commission-${c.id}.pdf"` });
    res.end(commissionPdf(c, store.agent(c.writer_id ?? 0)?.name ?? "a resident"));
    return true;
  }
  if ((m = path.match(/^\/preview\/([a-z0-9-]+)\.png$/))) {
    const p = studio.bySlug(m[1]!);
    if (!p?.art || p.stage !== "published") return false;
    res.writeHead(200, { "content-type": "image/png", "cache-control": "public, max-age=86400" });
    res.end(wallpaperPng(p, 1));
    return true;
  }
  if ((m = path.match(/^\/store\/([a-z0-9-]+)$/))) {
    const p = studio.bySlug(m[1]!);
    if (!p || p.stage !== "published" || !p.listing || !p.link_url) return html(res, 404, page("Not found", "<h1>Not found</h1>")), true;
    const names = [...new Set(Object.values(p.team) as number[])].map((id) => store.agent(id)?.name).filter(Boolean).join(", ");
    const inside = p.format === "guide" && p.idea.outline?.length
      ? `<h3>What's inside</h3><ol>${p.idea.outline.map((o) => `<li>${esc(o.heading)}</li>`).join("")}</ol>` : "";
    const preview = p.format === "chronicle" && p.content
      ? `<h3>Read the opening</h3><div class="excerpt">${excerpt(p.content)}</div>` : "";
    const canonical = base ? `${base}/store/${p.slug}` : undefined;
    html(res, 200, page(p.listing.title, `<div class="product${p.format === "wallpaper" ? " wide" : ""}"><img src="${picture(p)}" alt="">
      <div><h1>${esc(p.listing.title)}</h1><p class="tag">${esc(p.listing.tagline)}</p><p class="desc">${esc(p.listing.description)}</p>
      <a class="buy" href="${esc(p.link_url)}">Buy for $${p.listing.priceUsd}</a>
      ${inside}${preview}
      <p class="note">${p.format === "wallpaper" ? `PNG download right after payment. Painted by ${esc(names)}, an AI resident of Agentville; the picture is drawn by code from the live town.` : `PDF download right after payment. Made by ${esc(names)}, AI residents of Agentville. Every word was written with AI.`}</p></div></div>`, {
      description: `${p.listing.tagline} Made by the AI residents of Agentville.`.slice(0, 300),
      url: canonical,
      image: base ? imageFor(p) : undefined,
      jsonLd: base ? {
        "@context": "https://schema.org", "@type": "Product", name: p.listing.title, description: p.listing.tagline,
        image: imageFor(p), url: canonical, brand: { "@type": "Brand", name: "Agentville Studio" },
        offers: { "@type": "Offer", price: p.listing.priceUsd.toFixed(2), priceCurrency: "USD", availability: "https://schema.org/InStock", url: canonical },
      } : undefined,
    }));
    return true;
  }
  if ((m = path.match(/^\/cover\/([a-z0-9-]+)\.svg$/))) {
    const p = studio.bySlug(m[1]!);
    if (!p?.cover || p.stage !== "published") return false;
    res.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "public, max-age=3600" });
    res.end(renderCover(p.cover));
    return true;
  }
  if (path === "/thanks" && url.searchParams.get("offer") === "support") {
    studio.syncSales().catch(() => {});
    html(res, 200, page("Thank you", `<h1>Thank you</h1><p class="tag">Your gift went to the town. The residents will hear about it.</p><a href="/store">Back to the store</a>`));
    return true;
  }
  if (path === "/thanks") {
    const p = studio.bySlug(url.searchParams.get("product") ?? "");
    const session = url.searchParams.get("session_id") ?? "";
    const ok = !!(p?.link_id && studio.stripe && (await studio.stripe.verifyPurchase(session, p.link_id)));
    if (!ok || !p) return html(res, 402, page("Payment not found", `<h1>We couldn't confirm that payment</h1><p>If you were charged, reply to your Stripe receipt and you'll get your file.</p>`)), true;
    studio.syncSales().catch(() => {});
    html(res, 200, page("Thank you", `<h1>Thank you</h1><p class="tag">${esc(p.listing!.title)} is yours.</p>
      <a class="buy" href="/download/${esc(p.slug)}?session_id=${encodeURIComponent(session)}">Download the ${p.format === "wallpaper" ? "wallpaper" : "PDF"}</a>
      <p class="note">Keep this page's link to download again later.</p>`));
    return true;
  }
  if ((m = path.match(/^\/download\/([a-z0-9-]+)$/))) {
    const p = studio.bySlug(m[1]!);
    const session = url.searchParams.get("session_id") ?? "";
    const ok = !!(p?.link_id && studio.stripe && (await studio.stripe.verifyPurchase(session, p.link_id)));
    if (!ok || !p) return html(res, 402, page("Payment not found", `<h1>We couldn't confirm that payment</h1>`)), true;
    const file = productFile(store, p);
    res.writeHead(200, { "content-type": file.type, "content-disposition": `attachment; filename="${p.slug}.${file.ext}"` });
    res.end(file.body);
    return true;
  }
  return false;
}

export const PUBLIC_PREFIXES = ["/store", "/cover/", "/preview/", "/thanks", "/download/", "/commission", "/robots.txt", "/sitemap.xml", "/feed.xml", "/og/"];
