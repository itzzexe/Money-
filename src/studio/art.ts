import { deflateSync } from "node:zlib";
import type { Store } from "../db.ts";
import { ageAt, hourOf, lifeStage } from "../clock.ts";
import { LOTS, MAP_H, MAP_W, PLACES, ROADS } from "../sim/looks.ts";
import { darkness, drawBackground, drawNight, drawPerson, spot, type Ctx2D } from "../../public/world.js";

// The browser's pixel-art code, drawn into a plain pixel buffer on the server.

class Raster implements Ctx2D {
  w: number;
  h: number;
  data: Uint8Array;
  private rgba: [number, number, number, number] = [0, 0, 0, 1];
  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.data = new Uint8Array(w * h * 4);
  }
  set fillStyle(v: string) {
    const s = v.trim();
    if (s.startsWith("#")) {
      const n = parseInt(s.slice(1), 16);
      this.rgba = [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
    } else {
      const m = s.match(/rgba?\(([^)]+)\)/);
      const p = (m?.[1] ?? "0,0,0").split(",").map((x) => Number(x.trim()));
      this.rgba = [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0, p[3] ?? 1];
    }
  }
  get fillStyle(): string {
    return "";
  }
  fillRect(x: number, y: number, w: number, h: number): void {
    const [r, g, b, a] = this.rgba;
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(this.w, Math.round(x) + Math.round(w));
    const y1 = Math.min(this.h, Math.round(y) + Math.round(h));
    for (let yy = y0; yy < y1; yy++) {
      for (let xx = x0; xx < x1; xx++) {
        const i = (yy * this.w + xx) * 4;
        const d = this.data;
        d[i] = Math.round(d[i]! * (1 - a) + r * a);
        d[i + 1] = Math.round(d[i + 1]! * (1 - a) + g * a);
        d[i + 2] = Math.round(d[i + 2]! * (1 - a) + b * a);
        d[i + 3] = 255;
      }
    }
  }
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** Encodes RGBA pixels as a PNG, scaled up by a whole number so pixels stay crisp. */
export function encodePng(src: Raster, scale = 1): Buffer {
  const w = src.w * scale;
  const h = src.h * scale;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1);
    raw[row] = 0;
    const sy = Math.floor(y / scale);
    for (let x = 0; x < w; x++) {
      const i = (sy * src.w + Math.floor(x / scale)) * 4;
      const o = row + 1 + x * 3;
      raw[o] = src.data[i]!;
      raw[o + 1] = src.data[i + 1]!;
      raw[o + 2] = src.data[i + 2]!;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export interface Snapshot {
  tick: number;
  houses: { id: number; lot: number; style: unknown }[];
  people: { id: number; home_id: number | null; place: string; activity: string; stage: string; appearance: unknown }[];
}

/** Captures the town as it is right now, so it can be drawn later exactly the same. */
export function snapshot(store: Store): Snapshot {
  const tick = store.tick;
  return {
    tick,
    houses: store.houses().map((h) => ({ id: h.id, lot: h.lot, style: h.style })),
    people: store.agents().map((a) => ({
      id: a.id, home_id: a.home_id, place: a.place || "home", activity: a.activity,
      stage: lifeStage(ageAt(a.born_tick, tick)), appearance: a.appearance,
    })),
  };
}

export const MAP = { w: MAP_W, h: MAP_H, places: PLACES, lots: LOTS, roads: ROADS };

/** Draws a snapshot of the town. 1024×640 pixels before scaling. */
export function renderTown(snap: Snapshot, scale = 3): Buffer {
  const r = new Raster(MAP_W * 16, MAP_H * 16);
  drawBackground(r, MAP, snap.houses);
  const placed = snap.people
    .filter((p) => !(p.activity === "asleep" && p.place === "home"))
    .map((p) => ({ p, at: spot(MAP, snap.houses, p, p.place) }))
    .sort((a, b) => a.at.y - b.at.y);
  for (const { p, at } of placed) drawPerson(r, p.appearance, p.stage, at.x, at.y, { facing: p.id % 2 ? 1 : -1 });
  drawNight(r, MAP, snap.houses, snap.people, darkness(hourOf(snap.tick)));
  return encodePng(r, scale);
}
