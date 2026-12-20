// A small dependency-free PDF writer for text documents written in a Markdown subset.
// Supports headings (#, ##, ###), paragraphs, bullet and numbered lists, and a title page.

const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = 72;
const TEXT_W = PAGE_W - MARGIN * 2;

// Characters outside Latin-1 that WinAnsiEncoding still has a slot for.
const WIN_ANSI: Record<string, number> = {
  "\u2018": 0x91, "\u2019": 0x92, "\u201c": 0x93, "\u201d": 0x94, "\u2022": 0x95,
  "\u2013": 0x96, "\u2014": 0x97, "\u2026": 0x85, "\u20ac": 0x80, "\u2122": 0x99,
};

function encode(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    let byte: number;
    if (WIN_ANSI[ch] !== undefined) byte = WIN_ANSI[ch]!;
    else if (code >= 32 && code <= 126) byte = code;
    else if (code >= 160 && code <= 255) byte = code;
    else if (ch === "\t") byte = 32;
    else byte = 63; // '?'
    const c = String.fromCharCode(byte);
    out += c === "\\" || c === "(" || c === ")" ? "\\" + c : c;
  }
  return out;
}

/** Approximate Helvetica advance width, in units of the font size. */
function charWidth(ch: string): number {
  if (ch === " ") return 0.278;
  if ("iljI.,;:!|'".includes(ch)) return 0.25;
  if ("frt()[]-".includes(ch)) return 0.34;
  if ("MWmw".includes(ch)) return 0.84;
  if (/[A-Z]/.test(ch)) return 0.68;
  if (/[0-9]/.test(ch)) return 0.556;
  return 0.54;
}

function width(text: string, size: number, bold: boolean): number {
  let w = 0;
  for (const ch of text) w += charWidth(ch);
  return w * size * (bold ? 1.07 : 1);
}

function wrap(text: string, size: number, bold: boolean, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (width(next, size, bold) <= maxWidth || !line) line = next;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function inline(md: string): string {
  return md
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/(^|\W)\*([^*]+)\*(?=\W|$)/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1")
    .trim();
}

interface Block {
  kind: "h1" | "h2" | "h3" | "p" | "li";
  text: string;
  marker?: string;
}

export function parseMarkdown(md: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ kind: "p", text: inline(para.join(" ")) });
    para = [];
  };
  for (const raw of md.replace(/\r/g, "").split("\n")) {
    const line = raw.trimEnd();
    let m: RegExpMatchArray | null;
    if (!line.trim() || /^(-{3,}|\*{3,})$/.test(line.trim())) flush();
    else if ((m = line.match(/^(#{1,3})\s+(.*)$/))) {
      flush();
      blocks.push({ kind: (["h1", "h2", "h3"] as const)[m[1]!.length - 1]!, text: inline(m[2]!) });
    } else if ((m = line.match(/^\s*[-*+]\s+(?:\[[ xX]\]\s+)?(.*)$/))) {
      flush();
      blocks.push({ kind: "li", text: inline(m[1]!), marker: "\u2022" });
    } else if ((m = line.match(/^\s*(\d+)[.)]\s+(.*)$/))) {
      flush();
      blocks.push({ kind: "li", text: inline(m[2]!), marker: `${m[1]}.` });
    } else para.push(line.trim());
  }
  flush();
  return blocks.filter((b) => b.text);
}

interface Line {
  text: string;
  x: number;
  size: number;
  bold: boolean;
}

export function renderPdf(opts: { title: string; subtitle: string; credit: string; markdown: string }): Buffer {
  const pages: Line[][] = [];
  let page: Line[] = [];
  let y = PAGE_H - MARGIN;
  const newPage = () => {
    if (page.length) pages.push(page);
    page = [];
    y = PAGE_H - MARGIN;
  };
  const put = (text: string, x: number, size: number, bold: boolean, lead: number) => {
    if (y - lead < MARGIN + 20) newPage();
    y -= lead;
    page.push({ text, x, size, bold, y } as Line & { y: number });
  };

  // Title page
  y = PAGE_H - 260;
  for (const l of wrap(opts.title, 30, true, TEXT_W)) put(l, MARGIN, 30, true, 38);
  y -= 10;
  for (const l of wrap(opts.subtitle, 14, false, TEXT_W)) put(l, MARGIN, 14, false, 20);
  y = MARGIN + 60;
  for (const l of wrap(opts.credit, 10, false, TEXT_W)) put(l, MARGIN, 10, false, 14);
  newPage();

  const styles = { h1: [20, true, 34, 10], h2: [15, true, 28, 6], h3: [12.5, true, 22, 4], p: [11, false, 16, 8], li: [11, false, 16, 3] } as const;
  for (const b of parseMarkdown(opts.markdown)) {
    const [size, bold, lead, after] = styles[b.kind];
    if (b.kind === "h1" || b.kind === "h2") {
      if (y < MARGIN + 120) newPage();
    }
    const indent = b.kind === "li" ? 18 : 0;
    const lines = wrap(b.text, size, bold, TEXT_W - indent);
    lines.forEach((l, i) => {
      put(l, MARGIN + indent, size, bold, i === 0 ? lead : Math.max(16, size * 1.25));
      if (i === 0 && b.marker) page.push({ text: b.marker, x: MARGIN + 2, size, bold: false, y } as Line & { y: number });
    });
    y -= after;
  }
  newPage();

  // Serialise
  const objects: string[] = [];
  const add = (body: string) => objects.push(body) ; // object number = index + 1
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add(""); // pages, filled below
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const kids: number[] = [];
  pages.forEach((lines, i) => {
    let stream = "";
    for (const l of lines as (Line & { y: number })[]) {
      stream += `BT /${l.bold ? "F2" : "F1"} ${l.size} Tf ${l.x.toFixed(1)} ${l.y.toFixed(1)} Td (${encode(l.text)}) Tj ET\n`;
    }
    if (i > 0) stream += `BT /F1 9 Tf ${PAGE_W / 2 - 4} ${MARGIN / 2} Td (${i}) Tj ET\n`;
    add(`<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}endstream`);
    const contentRef = objects.length;
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentRef} 0 R >>`);
    kids.push(objects.length);
  });
  objects[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;

  let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
