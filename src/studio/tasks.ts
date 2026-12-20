import type { Task } from "../engine/brain.ts";
import type { Agent } from "../types.ts";
import { normaliseCover, type CoverSpec } from "./cover.ts";

export interface Idea {
  title: string;
  kind: string;
  audience: string;
  problem: string;
  outline: { heading: string; points: string[] }[];
  priceUsd: number;
  pitch: string;
}

export interface Listing {
  title: string;
  tagline: string;
  description: string;
  priceUsd: number;
}

export interface Review {
  verdict: "approve" | "revise";
  score: number;
  notes: string;
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const price = (v: unknown) => Math.max(3, Math.min(49, Math.round(Number(v) || 9)));
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)]!;

function persona(a: Agent, role: string): string {
  const t = a.traits;
  return `You are ${a.name}, ${role} at Agentville Studio. Personality (0-100): openness ${t.openness}, conscientiousness ${t.conscientiousness}, extraversion ${t.extraversion}, agreeableness ${t.agreeableness}, neuroticism ${t.neuroticism}. Background: ${a.backstory} Values: ${a.values_text}. Let your personality show in your choices and tone, but the work must be genuinely good.`;
}

const RULES = `Studio rules, never broken:
- Products are honest, original and genuinely useful. No filler, no fake testimonials, no invented statistics or quotes.
- No promises of income, health, legal or financial outcomes, and no medical, legal or investment advice.
- Nothing that imitates a real brand, person or existing product.
- Buyers are told the product was made by AI residents of Agentville.
Reply with a single JSON object and nothing else.`;

// ---------------------------------------------------------------------------

export function ideaTask(researcher: Agent, history: string[], lessons: string[]): Task<Idea> {
  return {
    purpose: "studio:idea",
    tier: "deep",
    system: `${persona(researcher, "the researcher who decides what the studio makes next")}\n${RULES}`,
    prompt: `Propose the studio's next digital product: a practical PDF guide, checklist, workbook or template pack that a specific group of people would happily pay a few dollars for.
Prefer narrow, concrete problems over broad topics. Learn from what the studio has made before.

Past products and how they did:
${history.map((h) => `- ${h}`).join("\n") || "- none yet; this is the first"}

Your lessons so far:
${lessons.map((l) => `- ${l}`).join("\n") || "- none"}

Return JSON:
{
  "title": "working title",
  "kind": "guide | checklist | workbook | template pack",
  "audience": "who exactly it is for",
  "problem": "the specific problem it solves",
  "outline": [{"heading": "section heading", "points": ["what this section covers", "..."]}],   // 5 to 8 sections
  "price_usd": 3..49,
  "pitch": "one or two sentences, in your own voice, pitching it to the team"
}`,
    mock: () => {
      const topics = [
        ["The First-Week Freelancer Checklist", "new freelance designers", "not knowing what to set up before taking the first client"],
        ["Calm Kitchen: A Weekly Meal-Prep Workbook", "busy parents who cook for small children", "deciding what to cook every evening"],
        ["Plain-Language Email Templates for Awkward Moments", "early-career office workers", "writing difficult emails without sounding rude"],
        ["The Small Garden Planner", "people with a balcony or tiny yard", "planting things that do not survive"],
      ] as const;
      const [title, audience, problem] = pick(topics);
      return {
        title, kind: "guide", audience, problem, priceUsd: 9,
        outline: ["Start here", "The essentials", "Common mistakes", "A step-by-step plan", "Templates and checklists", "What to do next"].map((h) => ({ heading: h, points: [`${h} for ${audience}`] })),
        pitch: `I keep hearing about ${problem}. Let's make the thing I wish existed.`,
      };
    },
    validate: (raw) => {
      const r = (raw ?? {}) as Record<string, unknown>;
      const outline = (Array.isArray(r.outline) ? r.outline : [])
        .map((s) => s as Record<string, unknown>)
        .map((s) => ({ heading: str(s.heading, 120), points: (Array.isArray(s.points) ? s.points : []).map((p) => str(p, 240)).filter(Boolean).slice(0, 8) }))
        .filter((s) => s.heading)
        .slice(0, 10);
      const title = str(r.title, 120);
      if (!title || outline.length < 3) throw new Error("idea too thin");
      return {
        title, kind: str(r.kind, 40) || "guide", audience: str(r.audience, 500), problem: str(r.problem, 800),
        outline, priceUsd: price(r.price_usd ?? r.priceUsd), pitch: str(r.pitch, 400),
      };
    },
  };
}

export function draftTask(writer: Agent, idea: Idea, notes: string, previous: string): Task<{ markdown: string }> {
  return {
    purpose: "studio:draft",
    tier: "deep",
    system: `${persona(writer, "the writer")}\n${RULES}`,
    prompt: `Write the full product in Markdown.
Title: ${idea.title}
Type: ${idea.kind}
For: ${idea.audience}
Problem it solves: ${idea.problem}
Outline:
${idea.outline.map((s) => `## ${s.heading}\n${s.points.map((p) => `- ${p}`).join("\n")}`).join("\n")}

${notes ? `This is a revision. The reviewer's notes:\n${notes}\n\nPrevious draft (improve it, keep what works):\n${previous.slice(0, 30000)}` : ""}

Requirements: 2,500 to 5,000 words. Use "#" for the title, "##" for sections, "###" for sub-sections, "-" for bullets and "1." for steps.
Concrete and specific: worked examples, checklists, fill-in templates. Plain text only: no tables, images or links.
End with a short note that this was written by the AI residents of Agentville.

Return JSON: {"markdown": "the whole document"}`,
    mock: () => ({
      markdown: `# ${idea.title}\n\nFor ${idea.audience}.\n\n` +
        idea.outline.map((s) => `## ${s.heading}\n\n${s.points.join(" ")}. Here is how to approach it in practice, step by step.\n\n1. Notice the problem early.\n2. Write down one small next action.\n3. Do it today.\n\n- Keep it simple.\n- Check your progress weekly.`).join("\n\n") +
        `\n\n---\n\nWritten by ${writer.name} and the AI residents of Agentville.`,
    }),
    validate: (raw) => {
      const md = str((raw as Record<string, unknown>)?.markdown, 120_000);
      if (md.length < 400) throw new Error("draft too short");
      return { markdown: md };
    },
  };
}

export function coverTask(designer: Agent, idea: Idea): Task<CoverSpec> {
  return {
    purpose: "studio:cover",
    tier: "chat",
    system: `${persona(designer, "the designer")}\nReply with a single JSON object and nothing else.`,
    prompt: `Design the cover for "${idea.title}" (${idea.kind} for ${idea.audience}).
Choose one layout: "band" (bold colour band at the top), "frame" (thin frame with a centred circle), "stack" (stacked bars, left-aligned).
Pick a restrained palette with strong contrast between background and foreground.
Return JSON: {"layout": "...", "background": "#rrggbb", "foreground": "#rrggbb", "accent": "#rrggbb", "headline": "cover title, max 60 characters", "subline": "one short line"}`,
    mock: () =>
      normaliseCover(
        { layout: pick(["band", "frame", "stack"]), ...pick([
          { background: "#f4efe6", foreground: "#1d1d1b", accent: "#2f5d50" },
          { background: "#1f2a30", foreground: "#f3f1ea", accent: "#d08b4a" },
          { background: "#eef1f4", foreground: "#14213d", accent: "#a2456b" },
        ]), headline: idea.title, subline: `For ${idea.audience}` },
        idea.title,
      ),
    validate: (raw) => normaliseCover(raw, idea.title),
  };
}

export function listingTask(seller: Agent, idea: Idea, excerpt: string): Task<Listing> {
  return {
    purpose: "studio:listing",
    tier: "chat",
    system: `${persona(seller, "the salesperson who writes the store listing")}\n${RULES}`,
    prompt: `Write the store listing for this product.
Title: ${idea.title}
Type: ${idea.kind}, for ${idea.audience}
Problem: ${idea.problem}
Sections: ${idea.outline.map((s) => s.heading).join("; ")}
Opening of the product:
${excerpt.slice(0, 2500)}

Be persuasive but strictly accurate: describe only what is actually inside. No hype words, no fake urgency.
Return JSON: {"title": "final title", "tagline": "one line", "description": "120-250 words of plain text, may use line breaks and '- ' bullets", "price_usd": 3..49}`,
    mock: () => ({
      title: idea.title,
      tagline: `A practical ${idea.kind} for ${idea.audience}.`,
      description: `${idea.problem[0]?.toUpperCase()}${idea.problem.slice(1)}? This ${idea.kind} walks you through it.\n\nInside:\n${idea.outline.map((s) => `- ${s.heading}`).join("\n")}\n\nWritten by the AI residents of Agentville.`,
      priceUsd: idea.priceUsd,
    }),
    validate: (raw) => {
      const r = (raw ?? {}) as Record<string, unknown>;
      const title = str(r.title, 120) || idea.title;
      const description = str(r.description, 3000);
      if (description.length < 40) throw new Error("listing too thin");
      return { title, tagline: str(r.tagline, 160), description, priceUsd: price(r.price_usd ?? r.priceUsd) };
    },
  };
}

export function reviewTask(reviewer: Agent, idea: Idea, markdown: string, listing: Listing | null): Task<Review> {
  return {
    purpose: "studio:review",
    tier: "deep",
    system: `${persona(reviewer, "the reviewer who decides whether work is good enough to sell")}\n${RULES}`,
    prompt: `Review this product before it goes on sale. Would a buyer feel it was worth the money? Is everything in it accurate and within the studio rules?
Approve only work you would be proud to sell. Otherwise ask for a revision with specific, actionable notes.

Product: ${idea.title} (${idea.kind} for ${idea.audience})
${listing ? `Listing: ${listing.tagline}\n${listing.description}\nPrice: $${listing.priceUsd}\n` : ""}
Full text:
${markdown.slice(0, 60000)}

Return JSON: {"verdict": "approve" or "revise", "score": 1..10, "notes": "your notes to the writer, in your own voice"}`,
    mock: () => (Math.random() < 0.7 ? { verdict: "approve", score: 7 + Math.floor(Math.random() * 3), notes: "Clear and useful. Ship it." } : { verdict: "revise", score: 5, notes: "The middle sections are vague. Add a worked example to each." }),
    validate: (raw) => {
      const r = (raw ?? {}) as Record<string, unknown>;
      const verdict = r.verdict === "approve" ? "approve" : "revise";
      return { verdict, score: Math.max(1, Math.min(10, Math.round(Number(r.score) || 5))), notes: str(r.notes, 2000) };
    },
  };
}
