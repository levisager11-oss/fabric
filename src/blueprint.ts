// Blueprints: part of a factory written down as text, to build again elsewhere or to share on Toki.
// The data parts have no DOM, so they are tested; picture() draws one with the game's sprites.
import { B, BUILDINGS, ITEM_COUNT, RECIPES } from "./defs";
import type { Atlas } from "./sprites";
import { Game } from "./sim";

/**
 * w, h: size in tiles. e: buildings as [building, x, y, direction, recipe or sorter filter (-1 for none)].
 * p: pipes and tanks as [building, x, y]. f: floor tiles (scaffold or deck) as [x, y].
 */
export interface Blueprint { v: 1; w: number; h: number; e: number[][]; p: number[][]; f: number[][] }

export const BP_MAX = 40;            // at most this many tiles on a side
const NOT_COPIED = new Set(["hub", "mega"]);

/** Everything that lies wholly inside the rectangle between two corners, or null if there is nothing. */
export function capture(g: Game, ax: number, ay: number, bx: number, by: number): Blueprint | null {
  let x0 = Math.min(ax, bx), y0 = Math.min(ay, by);
  const x1 = Math.min(Math.max(ax, bx), x0 + BP_MAX - 1), y1 = Math.min(Math.max(ay, by), y0 + BP_MAX - 1);
  const inside = (x: number, y: number, s = 1) => x >= x0 && y >= y0 && x + s - 1 <= x1 && y + s - 1 <= y1;
  const e: number[][] = [], p: number[][] = [], f: number[][] = [];
  const seen = new Set<object>();
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const ent = g.at(x, y);
    if (ent && !seen.has(ent) && !NOT_COPIED.has(ent.kind) && BUILDINGS[ent.t].cat && inside(ent.x, ent.y, ent.size)) {
      seen.add(ent);
      const extra = ent.kind === "crafter" ? ent.recipe : ent.kind === "sorter" ? ent.filter : -1;
      e.push([ent.t, ent.x, ent.y, ent.dir, extra]);
    }
    const pipe = g.pipeAt(x, y);
    if (pipe) p.push([pipe.t, x, y]);
    if (g.hasFloor(x, y)) f.push([x, y]);
  }
  if (!e.length && !p.length) return null;
  // Trim to what was found.
  let mx = Infinity, my = Infinity, Mx = -Infinity, My = -Infinity;
  const grow = (x: number, y: number, s: number) => { mx = Math.min(mx, x); my = Math.min(my, y); Mx = Math.max(Mx, x + s - 1); My = Math.max(My, y + s - 1); };
  for (const r of e) grow(r[1], r[2], BUILDINGS[r[0]].size);
  for (const r of p) grow(r[1], r[2], 1);
  for (const r of f) grow(r[0], r[1], 1);
  x0 = mx; y0 = my;
  return {
    v: 1, w: Mx - mx + 1, h: My - my + 1,
    e: e.map(([t, x, y, d, k]) => [t, x - x0, y - y0, d, k]),
    p: p.map(([t, x, y]) => [t, x - x0, y - y0]),
    f: f.map(([x, y]) => [x - x0, y - y0]),
  };
}

/** The blueprint turned k quarter turns clockwise. */
export function rotate(bp: Blueprint, k: number): Blueprint {
  let r = bp;
  for (let n = 0; n < (k & 3); n++) {
    const h = r.h;
    r = {
      v: 1, w: r.h, h: r.w,
      e: r.e.map(([t, x, y, d, extra]) => { const s = BUILDINGS[t].size; return [t, h - y - s, x, (d + 1) & 3, extra]; }),
      p: r.p.map(([t, x, y]) => [t, h - y - 1, x]),
      f: r.f.map(([x, y]) => [h - y - 1, x]),
    };
  }
  return r;
}

export const encode = (bp: Blueprint): string => JSON.stringify(bp);

/** Reads a blueprint from text, keeping only what makes sense; null if nothing does. */
export function decode(text: string): Blueprint | null {
  let d: unknown;
  try { d = JSON.parse(text); } catch { return null; }
  if (!d || typeof d !== "object") return null;
  const o = d as Record<string, unknown>;
  const int = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;
  const w = o.w, h = o.h;
  if (!int(w, 1, BP_MAX) || !int(h, 1, BP_MAX)) return null;
  const W = w as number, H = h as number;
  const rows = (v: unknown) => (Array.isArray(v) ? v.filter((r) => Array.isArray(r)).slice(0, W * H * 2) as unknown[][] : []);
  const e = rows(o.e).filter((r) => {
    if (!int(r[0], 0, BUILDINGS.length - 1)) return false;
    const def = BUILDINGS[r[0] as number];
    if (!def.cat || NOT_COPIED.has(def.kind) || def.kind === "pipe" || def.kind === "tank" || def.kind === "floor") return false;
    return int(r[1], 0, W - def.size) && int(r[2], 0, H - def.size) && int(r[3], 0, 3) && int(r[4] ?? -1, -1, Math.max(RECIPES.length, ITEM_COUNT));
  }).map((r) => [r[0], r[1], r[2], r[3], r[4] ?? -1] as number[]);
  const p = rows(o.p).filter((r) => (r[0] === B.pipe || r[0] === B.tank) && int(r[1], 0, W - 1) && int(r[2], 0, H - 1)).map((r) => r.slice(0, 3) as number[]);
  const f = rows(o.f).filter((r) => int(r[0], 0, W - 1) && int(r[1], 0, H - 1)).map((r) => r.slice(0, 2) as number[]);
  if (!e.length && !p.length) return null;
  return { v: 1, w: W, h: H, e, p, f };
}

/** Builds a blueprint with its top-left corner at ox, oy. Whatever does not fit or is not cleared yet is left out. */
export function paste(g: Game, bp: Blueprint, ox: number, oy: number): { placed: number; total: number } {
  let placed = 0;
  const total = bp.e.length + bp.p.length;
  for (const [x, y] of bp.f) if (!g.isGround(ox + x, oy + y)) g.place(g.floorType, ox + x, oy + y, 0);
  for (const [t, x, y] of bp.p) {
    const have = g.pipeAt(ox + x, oy + y);
    if ((have && have.t === t) || g.place(t, ox + x, oy + y, 0)) placed++;
  }
  for (const [t, x, y, d, extra] of bp.e) {
    const X = ox + x, Y = oy + y, have = g.at(X, Y);
    if (have && have.t === t && have.x === X && have.y === Y && (have.kind !== "belt" || have.dir === d)) { placed++; continue; }
    const e = g.place(t, X, Y, d);
    if (!e) continue;
    placed++;
    if (typeof e !== "object") continue;
    if (e.kind === "crafter" && RECIPES[extra] && RECIPES[extra].machine === t && g.recipeUnlocked(extra)) g.setRecipe(e, extra, false);
    else if (e.kind === "sorter" && extra >= -1 && extra < ITEM_COUNT) e.filter = extra;
  }
  return { placed, total };
}

/** Buildings by kind, for the summary under a blueprint. */
export const countOf = (bp: Blueprint) => bp.e.length + bp.p.length;

/** A picture of the blueprint drawn with the game's sprites, scaled to fit w x h pixels. */
export function picture(bp: Blueprint, a: Atlas, w: number, h: number): HTMLCanvasElement {
  const T = 16, IT = 8;
  const W = bp.w * T, H = bp.h * T;
  const art = document.createElement("canvas");
  art.width = W; art.height = H;
  const c = art.getContext("2d")!;
  c.fillStyle = "#1a1c2c";
  c.fillRect(0, 0, W, H);
  c.fillStyle = "#262b44";
  for (let y = 0; y < bp.h; y++) for (let x = 0; x < bp.w; x++) if ((x + y) & 1) c.fillRect(x * T, y * T, T, T);
  for (const [x, y] of bp.f) c.drawImage(a.floor, x * T, y * T);
  const pipeAt = new Set(bp.p.map(([, x, y]) => x * 64 + y));
  for (const [t, x, y] of bp.p) {
    let mask = 0;
    [[0, -1], [1, 0], [0, 1], [-1, 0]].forEach(([dx, dy], d) => { if (pipeAt.has((x + dx) * 64 + y + dy)) mask |= 1 << d; });
    c.drawImage(a.pipes, mask * T, 0, T, T, x * T, y * T, T, T);
    if (t === B.tank) c.drawImage(a.build[B.tank], 0, 0, T, T, x * T, y * T, T, T);
  }
  for (const [t, x, y, d, extra] of bp.e) {
    const def = BUILDINGS[t], n = def.size * T;
    if (t === B.belt) { c.drawImage(a.belts, d * T, 0, T, T, x * T, y * T, T, T); continue; }
    const dirless = ["hub", "pad", "solar", "reactor", "fusion", "lamp", "tank", "trash", "cross", "well", "burner", "turbine", "harvester", "wind"].includes(def.kind);
    c.drawImage(a.build[t], (dirless ? 0 : d) * n, 0, n, n, x * T, y * T, n, n);
    if (def.kind === "crafter" && RECIPES[extra]?.out) {
      const [sx, sy, sc] = def.size > 1 ? [8, 5, 2] : [4, 2, 1];
      c.drawImage(a.items, RECIPES[extra].out![0] * IT, 0, IT, IT, x * T + sx, y * T + sy, IT * sc, IT * sc);
    }
  }
  const out = document.createElement("canvas");
  out.width = w; out.height = h;
  const o = out.getContext("2d")!;
  o.fillStyle = "#0b0c14";
  o.fillRect(0, 0, w, h);
  o.imageSmoothingEnabled = W > w || H > h;
  const k = Math.min(w / W, h / H, 3);
  const dw = Math.round(W * k), dh = Math.round(H * k);
  o.drawImage(art, Math.round((w - dw) / 2), Math.round((h - dh) / 2), dw, dh);
  return out;
}
