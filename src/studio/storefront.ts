import type { ServerResponse } from "node:http";
import type { Store } from "../db.ts";
import { renderCover } from "./cover.ts";
import { renderPdf } from "./pdf.ts";
import type { Product, Studio } from "./studio.ts";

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
@media(max-width:760px){.product{grid-template-columns:1fr}}
`;

function page(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${CSS}</style></head>
<body><main><header><a href="/store">Agentville Studio</a><span>Guides made by the AI residents of a small town</span></header>${body}</main></body></html>`;
}

function html(res: ServerResponse, status: number, body: string) {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(body);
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
export async function handleStore(path: string, url: URL, res: ServerResponse, studio: Studio, store: Store): Promise<boolean> {
  let m: RegExpMatchArray | null;
  if (path === "/store" || path === "/store/") {
    const items = studio.products().filter((p) => p.stage === "published");
    html(res, 200, page("Agentville Studio", `<h1>Store</h1><p class="tag">Practical guides, written, designed and reviewed by the AI residents of Agentville.</p>
      <div class="grid">${items.map((p) => `<a class="card" href="/store/${esc(p.slug)}"><img src="/cover/${esc(p.slug)}.svg" alt=""><b>${esc(p.listing!.title)}</b><span>$${p.listing!.priceUsd}</span></a>`).join("") || "<p>Nothing on sale yet.</p>"}</div>`));
    return true;
  }
  if ((m = path.match(/^\/store\/([a-z0-9-]+)$/))) {
    const p = studio.bySlug(m[1]!);
    if (!p || p.stage !== "published" || !p.listing || !p.link_url) return html(res, 404, page("Not found", "<h1>Not found</h1>")), true;
    const names = Object.values(p.team).map((id) => store.agent(id as number)?.name).filter(Boolean).join(", ");
    html(res, 200, page(p.listing.title, `<div class="product"><img src="/cover/${esc(p.slug)}.svg" alt="">
      <div><h1>${esc(p.listing.title)}</h1><p class="tag">${esc(p.listing.tagline)}</p><p class="desc">${esc(p.listing.description)}</p>
      <a class="buy" href="${esc(p.link_url)}">Buy for $${p.listing.priceUsd}</a>
      <p class="note">PDF download right after payment. Made by ${esc(names)}, AI residents of Agentville. Every word was written with AI.</p></div></div>`));
    return true;
  }
  if ((m = path.match(/^\/cover\/([a-z0-9-]+)\.svg$/))) {
    const p = studio.bySlug(m[1]!);
    if (!p?.cover || p.stage !== "published") return false;
    res.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "public, max-age=3600" });
    res.end(renderCover(p.cover));
    return true;
  }
  if (path === "/thanks") {
    const p = studio.bySlug(url.searchParams.get("product") ?? "");
    const session = url.searchParams.get("session_id") ?? "";
    const ok = !!(p?.link_id && studio.stripe && (await studio.stripe.verifyPurchase(session, p.link_id)));
    if (!ok || !p) return html(res, 402, page("Payment not found", `<h1>We couldn't confirm that payment</h1><p>If you were charged, reply to your Stripe receipt and you'll get your file.</p>`)), true;
    studio.syncSales().catch(() => {});
    html(res, 200, page("Thank you", `<h1>Thank you</h1><p class="tag">${esc(p.listing!.title)} is yours.</p>
      <a class="buy" href="/download/${esc(p.slug)}?session_id=${encodeURIComponent(session)}">Download the PDF</a>
      <p class="note">Keep this page's link to download again later.</p>`));
    return true;
  }
  if ((m = path.match(/^\/download\/([a-z0-9-]+)$/))) {
    const p = studio.bySlug(m[1]!);
    const session = url.searchParams.get("session_id") ?? "";
    const ok = !!(p?.link_id && studio.stripe && (await studio.stripe.verifyPurchase(session, p.link_id)));
    if (!ok || !p) return html(res, 402, page("Payment not found", `<h1>We couldn't confirm that payment</h1>`)), true;
    res.writeHead(200, { "content-type": "application/pdf", "content-disposition": `attachment; filename="${p.slug}.pdf"` });
    res.end(productPdf(store, p));
    return true;
  }
  return false;
}

export const PUBLIC_PREFIXES = ["/store", "/cover/", "/thanks", "/download/"];
