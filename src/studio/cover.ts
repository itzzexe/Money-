export interface CoverSpec {
  layout: "band" | "frame" | "stack";
  background: string;
  foreground: string;
  accent: string;
  headline: string;
  subline: string;
}

const HEX = /^#[0-9a-fA-F]{6}$/;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function normaliseCover(raw: unknown, fallbackTitle: string): CoverSpec {
  const r = (raw ?? {}) as Record<string, unknown>;
  const col = (v: unknown, d: string) => (typeof v === "string" && HEX.test(v) ? v : d);
  const layout = ["band", "frame", "stack"].includes(r.layout as string) ? (r.layout as CoverSpec["layout"]) : "band";
  return {
    layout,
    background: col(r.background, "#f4efe6"),
    foreground: col(r.foreground, "#1d1d1b"),
    accent: col(r.accent, "#2f5d50"),
    headline: (typeof r.headline === "string" && r.headline.trim() ? r.headline : fallbackTitle).slice(0, 70),
    subline: typeof r.subline === "string" ? r.subline.slice(0, 110) : "",
  };
}

function lines(text: string, maxChars: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const w of text.split(/\s+/)) {
    if ((line + " " + w).trim().length > maxChars && line) {
      out.push(line);
      line = w;
    } else line = (line + " " + w).trim();
  }
  if (line) out.push(line);
  return out.slice(0, 4);
}

/** Renders a 1200x1500 book-style cover as SVG. */
export function renderCover(c: CoverSpec): string {
  const W = 1200;
  const H = 1500;
  const head = lines(c.headline, c.layout === "stack" ? 14 : 18);
  const sub = lines(c.subline, 38);
  const size = head.length > 3 ? 92 : 108;
  const text = (x: number, y: number, anchor = "start") =>
    head.map((l, i) => `<text x="${x}" y="${y + i * size * 1.08}" font-size="${size}" font-weight="700" text-anchor="${anchor}" fill="${c.foreground}" letter-spacing="-2">${esc(l)}</text>`).join("") +
    sub.map((l, i) => `<text x="${x}" y="${y + head.length * size * 1.08 + 50 + i * 48}" font-size="38" text-anchor="${anchor}" fill="${c.foreground}" opacity="0.75">${esc(l)}</text>`).join("");
  let art = "";
  if (c.layout === "band") {
    art = `<rect x="0" y="0" width="${W}" height="420" fill="${c.accent}"/>` + text(100, 620);
  } else if (c.layout === "frame") {
    art = `<rect x="60" y="60" width="${W - 120}" height="${H - 120}" fill="none" stroke="${c.accent}" stroke-width="14"/>` +
      `<circle cx="${W / 2}" cy="380" r="120" fill="${c.accent}"/>` + text(W / 2, 700, "middle");
  } else {
    art = [0, 1, 2, 3, 4].map((i) => `<rect x="100" y="${140 + i * 46}" width="${700 - i * 120}" height="22" fill="${c.accent}" opacity="${1 - i * 0.17}"/>`).join("") + text(100, 640);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Inter, Helvetica, Arial, sans-serif">
<rect width="${W}" height="${H}" fill="${c.background}"/>${art}
<text x="100" y="${H - 100}" font-size="30" fill="${c.foreground}" opacity="0.55">Agentville Studio</text>
</svg>`;
}
