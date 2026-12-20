import type { Appearance, Gender, HouseStyle } from "../types.ts";

// ---------------------------------------------------------------------------
// Randomness that can be seeded, so a founder always looks the same.

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

const pickR = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;

// ---------------------------------------------------------------------------
// People

export const SKIN = ["#f6d7bf", "#eec19d", "#d9a27a", "#b97d55", "#8d5a3b", "#5f3b26"] as const;
export const HAIR = ["#1f1a17", "#3b2a20", "#6b4a2e", "#a8743f", "#d9b36c", "#b2442c"] as const;
const GREY = ["#9b9893", "#c9c6bf", "#e6e2da"] as const;
const TOPS = ["#3f6e8c", "#a2456b", "#2f5d50", "#d08b3e", "#6a4c93", "#c4553b", "#e2c25b", "#4f7d3a", "#7c8b99", "#f1ede4", "#2b2d42", "#b5838d"] as const;
const BOTTOMS = ["#2b2d42", "#3d405b", "#5c4a3d", "#6b705c", "#1d3557", "#7a5c58", "#4a4e69"] as const;
const SHOES = ["#1d1d1b", "#4a3426", "#7a6a5a", "#e9e4da"] as const;

function hexToRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbToHex([r, g, b]: [number, number, number]): string {
  return "#" + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
}
export function mixHex(a: string, b: string, t = 0.5): string {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  return rgbToHex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
}

function accessoryFor(r: () => number, gender: Gender): Appearance["accessory"] {
  const options: Appearance["accessory"][] =
    gender === "male" ? ["none", "none", "glasses", "hat", "beard", "beard", "scarf"]
    : gender === "female" ? ["none", "none", "glasses", "earrings", "scarf", "bow", "hat"]
    : ["none", "glasses", "hat", "scarf", "earrings"];
  return pickR(r, options);
}

export function randomAppearance(gender: Gender, age: number, seed = Math.floor(Math.random() * 2 ** 31)): Appearance {
  const r = rng(seed);
  const hairStyle = gender === "male" ? pickR(r, [0, 1, 2, 5]) : gender === "female" ? pickR(r, [2, 3, 4, 5]) : Math.floor(r() * 6);
  return {
    skin: pickR(r, SKIN),
    hair: age >= 55 ? pickR(r, GREY) : pickR(r, HAIR),
    hairStyle,
    top: pickR(r, TOPS),
    bottom: pickR(r, BOTTOMS),
    shoes: pickR(r, SHOES),
    accessory: age < 16 ? "none" : accessoryFor(r, gender),
    build: Math.floor(r() * 3),
  };
}

/** A child's looks come from both parents, with a little chance. */
export function inheritAppearance(a: Appearance, b: Appearance, gender: Gender): Appearance {
  const r = rng(Math.floor(Math.random() * 2 ** 31));
  const fresh = randomAppearance(gender, 0, Math.floor(r() * 2 ** 31));
  const hairParent = r() < 0.5 ? a.hair : b.hair;
  const naturalHair = (GREY as readonly string[]).includes(hairParent) ? pickR(r, HAIR) : hairParent;
  return {
    ...fresh,
    skin: mixHex(a.skin, b.skin, 0.3 + r() * 0.4),
    hair: r() < 0.8 ? naturalHair : fresh.hair,
    build: r() < 0.5 ? a.build : b.build,
    accessory: "none",
  };
}

/** Grown-ups update their wardrobe now and then: new job, new start. */
export function newWardrobe(look: Appearance, gender: Gender, age: number): Appearance {
  const r = rng(Math.floor(Math.random() * 2 ** 31));
  return {
    ...look,
    top: pickR(r, TOPS),
    bottom: pickR(r, BOTTOMS),
    shoes: pickR(r, SHOES),
    accessory: age >= 16 && r() < 0.6 ? accessoryFor(r, gender) : look.accessory,
    hair: age >= 55 && !(GREY as readonly string[]).includes(look.hair) && r() < 0.5 ? pickR(r, GREY) : look.hair,
  };
}

// ---------------------------------------------------------------------------
// Houses

const WALLS = ["#e9dcc3", "#d8c3a5", "#c9d6cf", "#e6c9b8", "#bfcbd8", "#efe6d2", "#d6b89a", "#cfc2d6"] as const;
const ROOFS = ["#8c3b2e", "#5b4a3f", "#3f5a6b", "#6b3f4f", "#4e6b3f", "#7a5230", "#40414a"] as const;
const DOORS = ["#5b3a29", "#2f5d50", "#8c3b2e", "#3f5a6b", "#d08b3e"] as const;

export function randomHouseStyle(seed = Math.floor(Math.random() * 2 ** 31)): HouseStyle {
  const r = rng(seed);
  return {
    wall: pickR(r, WALLS),
    roof: pickR(r, ROOFS),
    door: pickR(r, DOORS),
    roofShape: pickR(r, ["gable", "gable", "hip", "flat"] as const),
    windows: 1 + Math.floor(r() * 3),
    chimney: r() < 0.5,
    garden: r() < 0.6,
  };
}

// ---------------------------------------------------------------------------
// The town map, in 16-pixel tiles. Shared with the browser through /api/map.

export const MAP_W = 64;
export const MAP_H = 40;

export interface PlaceDef {
  key: string;
  name: string;
  kind: "building" | "open";
  x: number;
  y: number;
  w: number;
  h: number;
  colour: string; // wall or ground
  roof?: string;
}

export const PLACES: PlaceDef[] = [
  { key: "school", name: "School", kind: "building", x: 20, y: 10, w: 10, h: 7, colour: "#e6d3a8", roof: "#7a5230" },
  { key: "studio", name: "Studio", kind: "building", x: 34, y: 10, w: 10, h: 7, colour: "#d9dee2", roof: "#40414a" },
  { key: "library", name: "Library", kind: "building", x: 46, y: 10, w: 7, h: 7, colour: "#d8c3a5", roof: "#3f5a6b" },
  { key: "bakery", name: "Bakery", kind: "building", x: 20, y: 21, w: 6, h: 5, colour: "#efe6d2", roof: "#8c3b2e" },
  { key: "square", name: "Town square", kind: "open", x: 27, y: 21, w: 10, h: 5, colour: "#cfc8ba" },
  { key: "cafe", name: "Café", kind: "building", x: 38, y: 21, w: 6, h: 5, colour: "#e6c9b8", roof: "#6b3f4f" },
  { key: "pub", name: "Pub", kind: "building", x: 45, y: 21, w: 6, h: 5, colour: "#c9b08f", roof: "#5b4a3f" },
  { key: "garden", name: "Community garden", kind: "open", x: 11, y: 21, w: 8, h: 5, colour: "#8a6d4b" },
  { key: "park", name: "Park", kind: "open", x: 22, y: 29, w: 18, h: 5, colour: "#7fae5f" },
  { key: "riverside", name: "Riverside path", kind: "open", x: 42, y: 34, w: 20, h: 1, colour: "#c7b48d" },
];

/** House lots: each is a 5×5 tile plot; the house sits at the top, the yard below. */
export const LOTS: { x: number; y: number }[] = [
  ...[2, 8, 14, 20, 26, 35, 41, 47, 53, 58].map((x) => ({ x, y: 2 })),
  ...[2, 8, 14].map((x) => ({ x, y: 10 })),
  ...[54, 59].map((x) => ({ x, y: 10 })),
  ...[2, 53, 58].map((x) => ({ x, y: 21 })),
  ...[2, 8, 14, 43, 49, 55].map((x) => ({ x, y: 28 })),
];

export const ROADS = {
  lanes: [8, 27], // thin horizontal lanes (1 tile)
  main: 18, // main street, 2 tiles: 18-19
  avenue: 31, // the north-south avenue, 2 tiles: 31-32
  river: 36, // river rows 36..39
  path: 34, // riverside path row
};

/** Converts a place name used in conversations into a map key. */
export function placeKey(name: string): string {
  const n = name.toLowerCase();
  if (n.includes("school")) return "school";
  if (n.includes("park")) return "park";
  if (n.includes("studio")) return "studio";
  if (n.includes("café") || n.includes("cafe")) return "cafe";
  if (n.includes("square")) return "square";
  if (n.includes("river")) return "riverside";
  if (n.includes("bakery")) return "bakery";
  if (n.includes("library")) return "library";
  if (n.includes("pub")) return "pub";
  if (n.includes("garden")) return "garden";
  return "square";
}

/** Where people do their job. Writers and poets prefer the library; teachers teach. */
export function workplaceFor(occupation: string): string {
  const o = occupation.toLowerCase();
  if (/teach|tutor|school/.test(o)) return "school";
  if (/writer|poet|research|librar|editor|histor/.test(o)) return "library";
  if (/bak|cook|chef/.test(o)) return "bakery";
  if (/barista|café|cafe/.test(o)) return "cafe";
  if (/bar|pub|brew/.test(o)) return "pub";
  if (/garden|farm|grow/.test(o)) return "garden";
  if (/organis|organiz|community|mayor/.test(o)) return "square";
  return "studio";
}

export const LEISURE = ["cafe", "square", "garden", "park", "riverside", "bakery", "library", "pub"] as const;
