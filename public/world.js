// The town seen from above, in pixel art. Everything is drawn with rectangles:
// no image files, so every person, outfit and house is generated from data.

const T = 16; // tile size in base pixels

// ---------------------------------------------------------------------------
// Small helpers

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash = (...xs) => xs.reduce((h, x) => Math.imul(h ^ (x | 0), 16777619) >>> 0, 2166136261);

function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => Math.max(0, Math.min(255, Math.round(v + amt * (amt > 0 ? 255 - v : v))));
  return "#" + [f((n >> 16) & 255), f((n >> 8) & 255), f(n & 255)].map((v) => v.toString(16).padStart(2, "0")).join("");
}

function px(ctx, color, x, y, w = 1, h = 1) {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), w, h);
}

// ---------------------------------------------------------------------------
// People

/** Draws a person standing with their feet at (x, y). */
export function drawPerson(ctx, look, stage, x, y, opts = {}) {
  const { step = 0, facing = 1 } = opts;
  x = Math.round(x);
  y = Math.round(y);
  const skin = look.skin || "#e0b48f";
  const hair = look.hair || "#3b2a20";
  const top = look.top || "#3f6e8c";
  const bottom = look.bottom || "#2b2d42";
  const shoes = look.shoes || "#1d1d1b";
  px(ctx, "rgba(0,0,0,0.22)", x - 4, y - 1, 8, 2);

  if (stage === "baby") {
    px(ctx, shade(top, 0.35), x - 3, y - 5, 6, 4);
    px(ctx, skin, x - 2, y - 8, 4, 3);
    px(ctx, hair, x - 2, y - 8, 4, 1);
    return;
  }
  const legH = stage === "child" ? 3 : stage === "teen" ? 4 : 5;
  const bodyH = stage === "child" ? 3 : stage === "teen" ? 4 : 5;
  const bodyW = stage === "adult" ? 5 + (look.build ?? 1) : 5;
  const bx = x - Math.floor(bodyW / 2);
  const legTop = y - legH;
  const bodyTop = legTop - bodyH;
  const headTop = bodyTop - 5;
  // legs and shoes
  const lift = step % 2 ? 1 : 0;
  px(ctx, bottom, x - 2, legTop, 2, legH - 1 - lift);
  px(ctx, bottom, x, legTop, 2, legH - 1 - (1 - lift) * (step ? 1 : 0));
  px(ctx, shoes, x - 2, y - 1 - lift, 2, 1);
  px(ctx, shoes, x, y - 1 - (step ? 1 - lift : 0), 2, 1);
  // body and arms
  px(ctx, top, bx, bodyTop, bodyW, bodyH);
  px(ctx, shade(top, -0.2), bx, bodyTop + bodyH - 1, bodyW, 1);
  px(ctx, top, bx - 1, bodyTop, 1, 2);
  px(ctx, top, bx + bodyW, bodyTop, 1, 2);
  px(ctx, skin, bx - 1, bodyTop + 2, 1, bodyH - 2);
  px(ctx, skin, bx + bodyW, bodyTop + 2, 1, bodyH - 2);
  if (look.accessory === "scarf") px(ctx, "#c4553b", bx, bodyTop, bodyW, 1);
  // head
  px(ctx, skin, x - 3, headTop, 6, 5);
  const eye = facing > 0 ? 0 : -1;
  px(ctx, "#2a211c", x - 2 + eye + 1, headTop + 2, 1, 1);
  px(ctx, "#2a211c", x + 1 + eye, headTop + 2, 1, 1);
  // hair
  switch (look.hairStyle ?? 0) {
    case 0: // short
      px(ctx, hair, x - 3, headTop - 1, 6, 2);
      px(ctx, hair, x - 3, headTop + 1, 1, 1);
      px(ctx, hair, x + 2, headTop + 1, 1, 1);
      break;
    case 1: // cropped
      px(ctx, hair, x - 3, headTop - 1, 6, 1);
      px(ctx, shade(hair, 0.15), x - 2, headTop, 4, 1);
      break;
    case 2: // medium
      px(ctx, hair, x - 4, headTop - 1, 8, 2);
      px(ctx, hair, x - 4, headTop + 1, 1, 3);
      px(ctx, hair, x + 3, headTop + 1, 1, 3);
      break;
    case 3: // long
      px(ctx, hair, x - 4, headTop - 1, 8, 2);
      px(ctx, hair, x - 4, headTop + 1, 1, 6);
      px(ctx, hair, x + 3, headTop + 1, 1, 6);
      break;
    case 4: // bun
      px(ctx, hair, x - 3, headTop - 1, 6, 2);
      px(ctx, hair, x - 1, headTop - 3, 3, 2);
      break;
    default: // curls
      px(ctx, hair, x - 4, headTop - 2, 8, 3);
      px(ctx, hair, x - 4, headTop + 1, 1, 2);
      px(ctx, hair, x + 3, headTop + 1, 1, 2);
      px(ctx, shade(hair, 0.18), x - 2, headTop - 2, 1, 1);
      px(ctx, shade(hair, 0.18), x + 1, headTop - 1, 1, 1);
  }
  switch (look.accessory) {
    case "glasses":
      px(ctx, "#1d1d1b", x - 3, headTop + 2, 6, 1);
      break;
    case "hat":
      px(ctx, shade(top, -0.35), x - 4, headTop - 1, 8, 1);
      px(ctx, shade(top, -0.35), x - 3, headTop - 3, 6, 2);
      break;
    case "beard":
      px(ctx, hair, x - 2, headTop + 3, 4, 2);
      break;
    case "earrings":
      px(ctx, "#e2c25b", x - 4, headTop + 3, 1, 1);
      px(ctx, "#e2c25b", x + 3, headTop + 3, 1, 1);
      break;
    case "bow":
      px(ctx, "#c4553b", x + 1, headTop - 2, 3, 1);
      break;
  }
}

// ---------------------------------------------------------------------------
// The ground, roads, river, trees and buildings. Drawn once into an image.

export function inRect(tx, ty, r) {
  return tx >= r.x && tx < r.x + r.w && ty >= r.y && ty < r.y + r.h;
}

export function tileKind(map, tx, ty) {
  const R = map.roads;
  if (ty >= R.river) return "water";
  if (ty === R.path) return "path";
  if ((tx === R.avenue || tx === R.avenue + 1) && ty < R.river) return "road";
  if (ty === R.main || ty === R.main + 1) return "road";
  if (R.lanes.includes(ty)) return "lane";
  for (const p of map.places) if (inRect(tx, ty, p)) return "place";
  for (const l of map.lots) if (inRect(tx, ty, { x: l.x, y: l.y, w: 5, h: 5 })) return "lot";
  return "grass";
}

function drawTree(ctx, x, y, r) {
  const g = ["#3f7a3a", "#4b8a40", "#356b33"][Math.floor(r() * 3)];
  px(ctx, "rgba(0,0,0,0.18)", x - 5, y + 6, 11, 3);
  px(ctx, "#6b4a2e", x - 1, y + 2, 2, 6);
  px(ctx, g, x - 5, y - 6, 10, 9);
  px(ctx, g, x - 4, y - 8, 8, 2);
  px(ctx, g, x - 6, y - 4, 12, 5);
  px(ctx, shade(g, 0.18), x - 3, y - 6, 3, 2);
  px(ctx, shade(g, -0.2), x - 5, y + 1, 10, 1);
}

function drawGround(ctx, map) {
  const r = rng(7);
  for (let ty = 0; ty < map.h; ty++) {
    for (let tx = 0; tx < map.w; tx++) {
      const k = tileKind(map, tx, ty);
      const X = tx * T;
      const Y = ty * T;
      if (k === "water") {
        px(ctx, ty === map.roads.river ? "#4f86a8" : "#5b8fb0", X, Y, T, T);
        if (r() < 0.5) px(ctx, "#7fb0cc", X + Math.floor(r() * 12), Y + Math.floor(r() * 14), 4, 1);
        continue;
      }
      if (k === "road") {
        px(ctx, "#b9ab92", X, Y, T, T);
        if (r() < 0.4) px(ctx, "#a99b82", X + Math.floor(r() * 14), Y + Math.floor(r() * 14), 2, 1);
        continue;
      }
      if (k === "lane" || k === "path") {
        px(ctx, k === "path" ? "#c7b48d" : "#cdbf9f", X, Y, T, T);
        if (r() < 0.3) px(ctx, "#b8a985", X + Math.floor(r() * 14), Y + Math.floor(r() * 14), 2, 1);
        continue;
      }
      px(ctx, "#8fbf6a", X, Y, T, T);
      for (let i = 0; i < 3; i++) px(ctx, r() < 0.5 ? "#86b562" : "#9bc977", X + Math.floor(r() * 15), Y + Math.floor(r() * 15), 1, 2);
      if (k === "grass" && r() < 0.05) px(ctx, ["#f1ede4", "#e2c25b", "#c4553b"][Math.floor(r() * 3)], X + Math.floor(r() * 14), Y + Math.floor(r() * 14), 1, 1);
    }
  }
  // bridge over the river
  const bx = map.roads.avenue * T;
  for (let ty = map.roads.river; ty < map.h; ty++) {
    px(ctx, "#8a6d4b", bx - 2, ty * T, 2 * T + 4, T);
    for (let i = 0; i < T; i += 4) px(ctx, "#6b5238", bx - 2, ty * T + i, 2 * T + 4, 1);
  }
  px(ctx, "#5b4532", bx - 3, map.roads.river * T, 1, (map.h - map.roads.river) * T);
  px(ctx, "#5b4532", bx + 2 * T + 2, map.roads.river * T, 1, (map.h - map.roads.river) * T);
  // centre lines on the main road
  for (let x = 0; x < map.w * T; x += 12) px(ctx, "#d8ceb9", x, (map.roads.main + 1) * T - 1, 6, 1);
}

function drawPlace(ctx, p) {
  const X = p.x * T;
  const Y = p.y * T;
  const W = p.w * T;
  const H = p.h * T;
  const r = rng(hash(p.x, p.y));
  if (p.kind === "open") {
    if (p.key === "square") {
      for (let y = 0; y < H; y += 8) for (let x = 0; x < W; x += 8) px(ctx, (x + y) % 16 ? "#cfc8ba" : "#c4bcac", X + x, Y + y, 8, 8);
      const cx = X + W / 2;
      const cy = Y + H / 2;
      px(ctx, "#9a948a", cx - 14, cy - 10, 28, 20);
      px(ctx, "#6fa3c4", cx - 11, cy - 7, 22, 14);
      px(ctx, "#a9cde0", cx - 2, cy - 12, 4, 10);
      px(ctx, "#8a6d4b", X + 10, Y + H - 10, 18, 4);
      px(ctx, "#8a6d4b", X + W - 28, Y + 6, 18, 4);
    } else if (p.key === "garden") {
      px(ctx, "#8a6d4b", X, Y, W, H);
      for (let y = 4; y < H - 2; y += 10) {
        px(ctx, "#6f5639", X + 4, Y + y + 5, W - 8, 2);
        for (let x = 6; x < W - 6; x += 6) px(ctx, r() < 0.5 ? "#5f9a45" : "#7cb35a", X + x, Y + y, 3, 4);
      }
      px(ctx, "#cdbf9f", X, Y, W, 1);
    } else if (p.key === "park") {
      px(ctx, "#86b862", X, Y, W, H);
      px(ctx, "#5b8fb0", X + W - 70, Y + 22, 40, 18);
      px(ctx, "#7fb0cc", X + W - 64, Y + 26, 10, 2);
      for (let i = 0; i < 9; i++) drawTree(ctx, X + 12 + r() * (W - 100), Y + 12 + r() * (H - 26), r);
      px(ctx, "#8a6d4b", X + 40, Y + H - 14, 18, 4);
    }
    return;
  }
  // A building on the top part of its plot, a paved yard below.
  const BH = H - 2 * T;
  px(ctx, "#d6cdbb", X, Y + BH, W, 2 * T);
  for (let x = 0; x < W; x += 8) px(ctx, "#cbc1ad", X + x, Y + BH + ((x / 8) % 2) * 8, 8, 1);
  px(ctx, "rgba(0,0,0,0.15)", X + 4, Y + BH, W - 4, 4);
  px(ctx, p.colour, X + 2, Y + 18, W - 4, BH - 18);
  px(ctx, shade(p.colour, -0.15), X + 2, Y + BH - 3, W - 4, 3);
  // roof
  px(ctx, p.roof, X, Y + 6, W, 14);
  for (let y = 8; y < 20; y += 4) px(ctx, shade(p.roof, -0.15), X, Y + y, W, 1);
  px(ctx, shade(p.roof, 0.15), X, Y + 6, W, 2);
  // door
  const dx = X + W / 2 - 6;
  px(ctx, shade(p.roof, -0.2), dx, Y + BH - 18, 12, 18);
  px(ctx, "#e2c25b", dx + 9, Y + BH - 10, 1, 1);
  // details by kind
  if (p.key === "studio") {
    for (let x = X + 8; x < X + W - 16; x += 22) if (Math.abs(x + 7 - (X + W / 2)) > 14) px(ctx, "#8fb3c9", x, Y + 26, 14, 18);
  } else if (p.key === "school") {
    px(ctx, p.roof, X + W / 2 - 8, Y - 6, 16, 14);
    px(ctx, "#e2c25b", X + W / 2 - 3, Y - 2, 6, 6);
  } else if (p.key === "library") {
    for (let x = X + 8; x < X + W - 6; x += 12) if (Math.abs(x - (X + W / 2)) > 10) px(ctx, "#efe6d2", x, Y + 22, 4, BH - 25);
  } else if (p.key === "cafe" || p.key === "bakery") {
    for (let x = X + 2; x < X + W - 2; x += 6) px(ctx, (x / 6) % 2 ? "#f1ede4" : p.key === "cafe" ? "#a2456b" : "#c4553b", x, Y + 20, 6, 6);
  } else if (p.key === "pub") {
    px(ctx, "#5b3a29", X + W - 18, Y + 24, 2, 10);
    px(ctx, "#d08b3e", X + W - 24, Y + 26, 10, 7);
  }
  if (p.key !== "studio" && p.key !== "library") {
    for (const wx of [X + 10, X + W - 22]) px(ctx, "#8fb3c9", wx, Y + 28, 12, 10);
  }
}

function drawHouseBody(ctx, lot, style) {
  const X = lot.x * T;
  const Y = lot.y * T;
  const r = rng(hash(lot.x, lot.y, 3));
  // yard
  px(ctx, "#cdbf9f", X + 38, Y + 50, 4, 30);
  if (style.garden) {
    for (let i = 0; i < 10; i++) px(ctx, ["#c4553b", "#e2c25b", "#f1ede4", "#a2456b"][Math.floor(r() * 4)], X + 6 + r() * 26, Y + 56 + r() * 18, 2, 2);
    px(ctx, "#6b8f4a", X + 46, Y + 56, 26, 2);
  }
  px(ctx, "rgba(0,0,0,0.15)", X + 10, Y + 50, 62, 4);
  // walls
  px(ctx, style.wall, X + 8, Y + 22, 64, 28);
  px(ctx, shade(style.wall, -0.15), X + 8, Y + 47, 64, 3);
  // roof
  if (style.roofShape === "flat") {
    px(ctx, style.roof, X + 6, Y + 14, 68, 9);
    px(ctx, shade(style.roof, 0.18), X + 6, Y + 14, 68, 2);
  } else {
    const rows = 16;
    for (let i = 0; i < rows; i++) {
      const inset = style.roofShape === "hip" ? Math.max(0, 14 - i) : Math.max(0, 30 - i * 2);
      px(ctx, i % 4 === 0 ? shade(style.roof, -0.12) : style.roof, X + 4 + inset, Y + 6 + i, 72 - inset * 2, 1);
    }
  }
  if (style.chimney) px(ctx, shade(style.wall, -0.35), X + 56, Y + 4, 6, 12);
  // door
  px(ctx, style.door, X + 35, Y + 34, 10, 16);
  px(ctx, "#e2c25b", X + 42, Y + 42, 1, 1);
}

/** Window positions for a house, so they can be lit at night. */
function houseWindows(lot, style) {
  const X = lot.x * T;
  const Y = lot.y * T;
  const w = [[X + 14, Y + 28], [X + 56, Y + 28]].slice(0, Math.min(2, style.windows));
  if (style.windows >= 3 && style.roofShape !== "flat") w.push([X + 37, Y + 12]);
  return w;
}

/** Everything that doesn't move: ground, trees, public places and houses. */
export function drawBackground(ctx, map, houses) {
  drawGround(ctx, map);
  const r = rng(11);
  for (let ty = 1; ty < map.h - 1; ty++) {
    for (let tx = 0; tx < map.w; tx++) {
      if (tileKind(map, tx, ty) !== "grass" || tileKind(map, tx, ty + 1) !== "grass") continue;
      if (r() < 0.16) drawTree(ctx, tx * T + 8, ty * T + 6, r);
    }
  }
  for (const p of map.places) drawPlace(ctx, p);
  for (const h of houses) {
    const lot = map.lots[h.lot];
    if (lot) drawHouseBody(ctx, lot, h.style);
  }
}

/** How dark it is at an hour of the day, 0 to 0.5. */
export function darkness(hour) {
  const t = hour;
  if (t >= 22 || t < 5) return 0.5;
  if (t < 7) return 0.5 - ((t - 5) / 2) * 0.45;
  if (t >= 19) return 0.05 + ((t - 19) / 3) * 0.45;
  return 0.05 * Math.max(0, 1 - Math.abs(t - 13) / 6);
}

/** The night sky over the town, and windows lit where someone is home and awake. */
export function drawNight(ctx, map, houses, people, dark) {
  if (dark > 0.02) {
    ctx.fillStyle = `rgba(16, 24, 56, ${dark})`;
    ctx.fillRect(0, 0, map.w * T, map.h * T);
  }
  for (const h of houses) {
    const lot = map.lots[h.lot];
    if (!lot) continue;
    const lit = dark > 0.15 && people.some((p) => p.home_id === h.id && p.place === "home" && p.activity !== "asleep");
    for (const [x, y] of houseWindows(lot, h.style)) {
      px(ctx, lit ? "#ffd97a" : dark > 0.15 ? "#2c3550" : "#8fb3c9", x, y, 10, 9);
      px(ctx, lit ? "#f5c55a" : "#6d8ea3", x + 4, y, 1, 9);
      if (lit) {
        ctx.fillStyle = "rgba(255, 217, 122, 0.18)";
        ctx.fillRect(x - 4, y - 3, 18, 15);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Where people stand

const ROW_Y = (map) => [map.roads.lanes[0] + 0.5, map.roads.main + 1, map.roads.lanes[1] + 0.5, map.roads.path + 0.5].map((y) => y * T);

export function spot(map, houses, person, place) {
  const h = hash(person.id, place.length, place.charCodeAt(0));
  const r = rng(h);
  if (place === "home" || !place) {
    const house = houses.find((x) => x.id === person.home_id);
    const lot = house ? map.lots[house.lot] : null;
    if (!lot) return { x: map.roads.avenue * T + 16, y: (map.roads.main + 1) * T };
    return { x: lot.x * T + 10 + r() * 60, y: lot.y * T + 60 + r() * 16 };
  }
  const p = map.places.find((x) => x.key === place) ?? map.places.find((x) => x.key === "square");
  if (p.kind === "building") return { x: p.x * T + 10 + r() * (p.w * T - 20), y: (p.y + p.h - 2) * T + 10 + r() * 18 };
  return { x: p.x * T + 8 + r() * (p.w * T - 16), y: p.y * T + 10 + r() * Math.max(4, p.h * T - 14) };
}

function route(map, from, to) {
  const rows = ROW_Y(map);
  const near = (y) => rows.reduce((best, r) => (Math.abs(r - y) < Math.abs(best - y) ? r : best), rows[0]);
  const ra = near(from.y);
  const rb = near(to.y);
  const ax = map.roads.avenue * T + 16;
  if (Math.abs(from.x - to.x) < 24 && Math.abs(from.y - to.y) < 40) return [to];
  if (ra === rb) return [{ x: from.x, y: ra }, { x: to.x, y: ra }, to];
  return [{ x: from.x, y: ra }, { x: ax, y: ra }, { x: ax, y: rb }, { x: to.x, y: rb }, to];
}

// ---------------------------------------------------------------------------
// The live view

export class TownView {
  constructor(canvas, map, onPick) {
    this.canvas = canvas;
    this.map = map;
    this.onPick = onPick;
    this.state = null;
    this.walkers = new Map(); // id -> {x, y, path, step, facing, target}
    this.selected = null;
    this.hover = null;
    this.showNames = true;
    this.bg = null;
    this.bgKey = "";
    this.running = true;
    this.base = { w: map.w * T, h: map.h * T };
    this.zoom = 2;
    this.cam = { x: this.base.w / 2, y: this.base.h * 0.42 };
    this.follow = false;
    this.frame = this.frame.bind(this);
    let drag = null;
    canvas.addEventListener("pointerdown", (e) => {
      drag = { x: e.clientX, y: e.clientY, cam: { ...this.cam }, moved: false };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (drag) {
        const k = this.viewW() / canvas.clientWidth;
        const dx = e.clientX - drag.x;
        const dy = e.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
        if (drag.moved) {
          this.follow = false;
          this.cam = { x: drag.cam.x - dx * k, y: drag.cam.y - dy * k };
          this.clampCam();
        }
        return;
      }
      this.hover = this.personAt(e);
      canvas.style.cursor = this.hover ? "pointer" : "grab";
    });
    canvas.addEventListener("pointerup", (e) => {
      const wasDrag = drag?.moved;
      drag = null;
      if (wasDrag) return;
      const p = this.personAt(e);
      const h = p ? null : this.houseAt(e);
      if (p) {
        this.selected = p.id;
        this.follow = this.zoom > 1;
      }
      this.onPick?.(p ?? null, h);
    });
    canvas.addEventListener("pointerleave", () => (this.hover = null));
    canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.setZoom(this.zoom * (e.deltaY < 0 ? 1.25 : 0.8), this.toBase(e));
    }, { passive: false });
    requestAnimationFrame(this.frame);
  }

  stop() {
    this.running = false;
  }

  viewW() {
    return this.base.w / this.zoom;
  }
  viewH() {
    return this.base.h / this.zoom;
  }
  clampCam() {
    const hw = this.viewW() / 2;
    const hh = this.viewH() / 2;
    this.cam.x = Math.max(hw, Math.min(this.base.w - hw, this.cam.x));
    this.cam.y = Math.max(hh, Math.min(this.base.h - hh, this.cam.y));
  }
  setZoom(z, at) {
    const before = at ?? { ...this.cam };
    const old = this.zoom;
    this.zoom = Math.max(1, Math.min(4, z));
    // keep the point under the cursor where it was
    this.cam.x = before.x + (this.cam.x - before.x) * (old / this.zoom);
    this.cam.y = before.y + (this.cam.y - before.y) * (old / this.zoom);
    this.clampCam();
  }
  origin() {
    return { x: this.cam.x - this.viewW() / 2, y: this.cam.y - this.viewH() / 2 };
  }

  toBase(e) {
    const rect = this.canvas.getBoundingClientRect();
    const o = this.origin();
    return { x: o.x + ((e.clientX - rect.left) / rect.width) * this.viewW(), y: o.y + ((e.clientY - rect.top) / rect.height) * this.viewH() };
  }

  personAt(e) {
    if (!this.state) return null;
    const m = this.toBase(e);
    let best = null;
    let bestD = 6 + 8 / this.zoom;
    for (const p of this.state.people) {
      const w = this.walkers.get(p.id);
      if (!w || w.hidden) continue;
      const d = Math.hypot(w.x - m.x, w.y - 6 - m.y);
      if (d < bestD) (best = p), (bestD = d);
    }
    return best;
  }

  houseAt(e) {
    if (!this.state) return null;
    const m = this.toBase(e);
    return this.state.houses.find((h) => {
      const lot = this.map.lots[h.lot];
      return lot && inRect(m.x / T, m.y / T, { x: lot.x, y: lot.y, w: 5, h: 5 });
    }) ?? null;
  }

  update(state) {
    this.state = state;
    const talking = new Map();
    for (const t of state.talk) {
      if (t.actors.length === 2 && state.tick - t.tick <= 0) talking.set(t.actors[1], t.actors[0]);
    }
    for (const p of state.people) {
      const asleep = p.activity === "asleep";
      let target = spot(this.map, state.houses, p, p.place);
      let w = this.walkers.get(p.id);
      if (!w) {
        w = { x: target.x, y: target.y, path: [], step: 0, facing: 1, key: "" };
        this.walkers.set(p.id, w);
      }
      const partner = talking.get(p.id);
      if (partner && this.walkers.get(partner)) {
        const pw = this.walkers.get(partner);
        const t = pw.path.length ? pw.path[pw.path.length - 1] : pw;
        target = { x: t.x + 11, y: t.y };
      }
      w.hidden = asleep && p.place === "home";
      w.stage = p.stage;
      const key = `${Math.round(target.x)},${Math.round(target.y)}`;
      if (key !== w.key) {
        w.key = key;
        const far = Math.hypot(target.x - w.x, target.y - w.y) > 1400;
        w.path = far || w.hidden ? [] : route(this.map, w, target);
        if (far || w.hidden) Object.assign(w, target);
      }
    }
    for (const id of [...this.walkers.keys()]) if (!state.people.some((p) => p.id === id)) this.walkers.delete(id);
  }

  background() {
    const key = this.state ? this.state.houses.map((h) => h.id).join(",") : "";
    if (this.bg && key === this.bgKey) return this.bg;
    const c = document.createElement("canvas");
    c.width = this.base.w;
    c.height = this.base.h;
    drawBackground(c.getContext("2d"), this.map, this.state?.houses ?? []);
    this.bg = c;
    this.bgKey = key;
    return c;
  }

  darkness(hour) {
    return darkness(hour);
  }

  frame(now) {
    if (!this.running) return;
    requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, (now - (this.last ?? now)) / 1000);
    this.last = now;
    const canvas = this.canvas;
    const dpr = window.devicePixelRatio || 1;
    const cssW = canvas.clientWidth;
    const cssH = (cssW * this.base.h) / this.base.w;
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      canvas.style.height = `${cssH}px`;
    }
    if (!this.state) return;
    const scene = this.scene ?? (this.scene = document.createElement("canvas"));
    scene.width = this.base.w;
    scene.height = this.base.h;
    const ctx = scene.getContext("2d");
    ctx.drawImage(this.background(), 0, 0);

    // move people along their paths
    for (const w of this.walkers.values()) {
      if (!w.path.length) {
        w.step = 0;
        continue;
      }
      const goal = w.path[0];
      const dx = goal.x - w.x;
      const dy = goal.y - w.y;
      const d = Math.hypot(dx, dy);
      const speed = 48 * dt;
      if (d <= speed) {
        w.x = goal.x;
        w.y = goal.y;
        w.path.shift();
      } else {
        w.x += (dx / d) * speed;
        w.y += (dy / d) * speed;
        if (Math.abs(dx) > 0.5) w.facing = dx > 0 ? 1 : -1;
      }
      w.step = Math.floor(now / 160) % 2 ? 1 : 2;
    }

    // people, back to front
    const list = this.state.people
      .map((p) => ({ p, w: this.walkers.get(p.id) }))
      .filter((x) => x.w && !x.w.hidden)
      .sort((a, b) => a.w.y - b.w.y);
    for (const { p, w } of list) {
      if (p.id === this.selected) {
        px(ctx, "rgba(255,255,255,0.75)", w.x - 6, w.y - 1, 12, 2);
        px(ctx, "rgba(255,255,255,0.75)", w.x - 7, w.y, 1, 1);
        px(ctx, "rgba(255,255,255,0.75)", w.x + 6, w.y, 1, 1);
      }
      drawPerson(ctx, p.appearance, p.stage, w.x, w.y, { step: w.step, facing: w.facing });
    }

    const dark = darkness(this.state.hour);
    drawNight(ctx, this.map, this.state.houses, this.state.people, dark);

    // camera
    if (this.follow && this.selected) {
      const w = this.walkers.get(this.selected);
      if (w && !w.hidden) {
        this.cam.x += (w.x - this.cam.x) * Math.min(1, dt * 3);
        this.cam.y += (w.y - 20 - this.cam.y) * Math.min(1, dt * 3);
      }
    }
    this.clampCam();
    const o = this.origin();

    // to screen
    const out = canvas.getContext("2d");
    out.imageSmoothingEnabled = false;
    out.drawImage(scene, o.x, o.y, this.viewW(), this.viewH(), 0, 0, canvas.width, canvas.height);
    const s = canvas.width / this.viewW();
    const sx = (x) => (x - o.x) * s;
    const sy = (y) => (y - o.y) * s;
    out.textAlign = "center";
    out.textBaseline = "bottom";

    // building names
    out.font = `${Math.round(10 * dpr)}px ui-sans-serif, system-ui, sans-serif`;
    for (const p of this.map.places) {
      if (p.key === "riverside") continue;
      const x = sx((p.x + p.w / 2) * T);
      const y = sy(p.kind === "building" ? p.y * T + 6 : p.y * T + 2);
      out.fillStyle = "rgba(29,29,27,0.6)";
      const w = out.measureText(p.name).width + 8 * dpr;
      out.fillRect(x - w / 2, y - 13 * dpr, w, 13 * dpr);
      out.fillStyle = "#fbfaf8";
      out.fillText(p.name, x, y - 1 * dpr);
    }

    // names
    if (this.showNames || this.hover) {
      out.font = `${Math.round(9.5 * dpr)}px ui-sans-serif, system-ui, sans-serif`;
      for (const { p, w } of list) {
        if (!this.showNames && this.hover?.id !== p.id) continue;
        const first = p.name.split(" ")[0];
        const x = sx(w.x);
        const y = sy(w.y) + 11 * dpr;
        out.fillStyle = "rgba(0,0,0,0.45)";
        out.fillText(first, x + dpr, y + dpr);
        out.fillStyle = p.id === this.selected || p.id === this.hover?.id ? "#ffd97a" : "#fbfaf8";
        out.fillText(first, x, y);
      }
    }

    // speech bubbles
    out.font = `${Math.round(11 * dpr)}px ui-sans-serif, system-ui, sans-serif`;
    for (const t of this.state.talk) {
      if (this.state.tick - t.tick > 0 || !t.lines.length) continue;
      const i = Math.floor(now / 3200) % t.lines.length;
      const line = t.lines[i];
      const speaker = this.state.people.find((p) => p.name === line.who) ?? this.state.people.find((p) => p.id === t.actors[0]);
      const w = speaker && this.walkers.get(speaker.id);
      if (!w || w.hidden || w.path.length) continue;
      const text = line.line.length > 64 ? line.line.slice(0, 62) + "…" : line.line;
      const tw = Math.min(out.measureText(text).width, 220 * dpr) + 14 * dpr;
      const bx = Math.max(4, Math.min(canvas.width - tw - 4, sx(w.x) - tw / 2));
      const by = sy(w.y - 18) - 26 * dpr;
      out.fillStyle = "rgba(255,255,255,0.95)";
      out.fillRect(bx, by, tw, 20 * dpr);
      out.fillRect(sx(w.x) - 3 * dpr, by + 20 * dpr, 6 * dpr, 4 * dpr);
      out.strokeStyle = "rgba(29,29,27,0.25)";
      out.lineWidth = dpr;
      out.strokeRect(bx + 0.5, by + 0.5, tw - 1, 20 * dpr - 1);
      out.fillStyle = "#1d1d1b";
      out.textAlign = "left";
      out.save();
      out.beginPath();
      out.rect(bx, by, tw - 7 * dpr, 20 * dpr);
      out.clip();
      out.fillText(text, bx + 7 * dpr, by + 15 * dpr);
      out.restore();
      out.textAlign = "center";
    }
  }
}

/** A large portrait of one person, for profile pages. */
export function portrait(canvas, person, scale = 6) {
  const w = 20;
  const h = 22;
  canvas.width = w * scale;
  canvas.height = h * scale;
  const small = document.createElement("canvas");
  small.width = w;
  small.height = h;
  const ctx = small.getContext("2d");
  ctx.fillStyle = "#e9eee4";
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "#d7e2cc";
  ctx.fillRect(0, h - 4, w, 4);
  drawPerson(ctx, person.appearance, person.stage, w / 2, h - 3);
  const out = canvas.getContext("2d");
  out.imageSmoothingEnabled = false;
  out.drawImage(small, 0, 0, canvas.width, canvas.height);
}
