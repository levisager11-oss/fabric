// Layout planner for the recording mode (see record.ts): works out, without touching the game, where
// drills, belts and machines go so that whole production lines run into the hub. The plan is a list of
// build steps that record.ts then carries out, all at once or one after the other.
import { B, BUILDINGS, DEPOSIT_ITEM, DEP_VENT, DX, DY, RECIPES, opp } from "./defs";
import type { Game } from "./sim";
import { HUB_X, HUB_Y } from "./world";

export interface Act {
  b: number; x: number; y: number; dir: number;
  recipe?: number;
  grp: number;       // steps of one line belong together
  w: number;         // how long the step takes when played as a time-lapse (relative)
}

/** Where a line of belts may end: tiles with the direction they face (-1: any way in, a belt or machine cannot be entered from the front). */
interface Sink { tiles: Map<number, number>; box: [number, number, number, number] }
interface Patch { type: number; tiles: [number, number][]; cx: number; cy: number; uses: number }

const key = (x: number, y: number) => (x + 4096) * 8192 + (y + 4096);
const HUB_C: [number, number] = [HUB_X + 1.5, HUB_Y + 1.5];

class Heap {
  private a: [number, number][] = [];
  get size() { return this.a.length; }
  push(c: number, v: number): void {
    const a = this.a;
    a.push([c, v]);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop(): [number, number] {
    const a = this.a, top = a[0], last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

export class Lay {
  acts: Act[] = [];
  occ = new Set<number>();
  private beltAt = new Map<number, number>();   // belts that were laid, and the way they run
  patches: Patch[] = [];
  demand = 0;
  solars = 0;
  private grp = 0;
  private hub: Sink = { tiles: new Map(), box: [HUB_X, HUB_Y, HUB_X + 2, HUB_Y + 2] };

  constructor(private g: Game, private rnd: () => number) {
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) this.occ.add(key(HUB_X + i, HUB_Y + j));
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) this.hub.tiles.set(key(HUB_X + i, HUB_Y + j), -1);
    this.scan();
  }

  // ---------- Map ----------
  /** Finds the patches of ore in the land the player owns. */
  private scan(): void {
    const g = this.g, seen = new Set<number>();
    for (let y = -70; y < 90; y++) for (let x = -70; x < 90; x++) {
      const d = g.world.deposit(x, y);
      if (d <= 0 || d === DEP_VENT || !g.isClaimed(x, y) || seen.has(key(x, y))) continue;
      const tiles: [number, number][] = [];
      const stack: [number, number][] = [[x, y]];
      seen.add(key(x, y));
      while (stack.length) {
        const [px, py] = stack.pop()!;
        tiles.push([px, py]);
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
          const qx = px + i, qy = py + j;
          if (seen.has(key(qx, qy)) || g.world.deposit(qx, qy) !== d || !g.isClaimed(qx, qy)) continue;
          seen.add(key(qx, qy));
          stack.push([qx, qy]);
        }
      }
      if (tiles.length < 6) continue;
      let sx = 0, sy = 0;
      for (const [a, b] of tiles) { sx += a; sy += b; }
      this.patches.push({ type: DEPOSIT_ITEM[d], tiles, cx: sx / tiles.length, cy: sy / tiles.length, uses: 0 });
    }
  }

  free(x: number, y: number): boolean { return this.g.owned(x, y) && !this.occ.has(key(x, y)); }
  private bridge(x: number, y: number): boolean { return this.g.isClaimed(x, y) && !this.g.isGround(x, y) && !this.occ.has(key(x, y)); }

  // ---------- Plan steps ----------
  private put(b: number, x: number, y: number, dir: number, w: number, recipe?: number): void {
    const size = BUILDINGS[b].size;
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) this.occ.add(key(x + i, y + j));
    if (b === B.belt) this.beltAt.set(key(x, y), dir); else this.beltAt.delete(key(x, y));
    this.acts.push({ b, x, y, dir, recipe, grp: this.grp, w });
    if (BUILDINGS[b].cat !== "power") this.demand += BUILDINGS[b].power;
  }

  private snap() { return { n: this.acts.length, occ: new Set(this.occ), belts: new Map(this.beltAt), dem: this.demand, uses: this.patches.map((p) => p.uses), grp: this.grp }; }
  private restore(s: ReturnType<Lay["snap"]>): void {
    this.acts.length = s.n; this.occ = s.occ; this.beltAt = s.belts; this.demand = s.dem; this.grp = s.grp;
    this.patches.forEach((p, i) => { p.uses = s.uses[i]; });
  }

  // ---------- Belt routing ----------
  /** Can a new line cross the belt at x,y going in direction d? Only straight stretches that nothing feeds from the side. */
  private crossable(x: number, y: number, d: number): boolean {
    const bd = this.beltAt.get(key(x, y));
    if (bd === undefined || ((bd ^ d) & 1) === 0) return false;
    const px = x - DX[bd], py = y - DY[bd], nx = x + DX[bd], ny = y + DY[bd];
    const before = this.beltAt.get(key(px, py));
    if (before === undefined ? !this.occ.has(key(px, py)) : before !== bd) return false;
    const after = this.beltAt.get(key(nx, ny));
    if (after === undefined ? !this.occ.has(key(nx, ny)) : after === opp(bd)) return false;
    for (const e of [(bd + 1) & 3, (bd + 3) & 3]) {
      const side = this.beltAt.get(key(x + DX[e], y + DY[e]));
      if (side !== undefined && side === opp(e)) return false;
    }
    return true;
  }

  /** The cheapest run of belts from a free tile to the sink: few turns, short, scaffolds only where there is no rock. */
  route(sx: number, sy: number, inDir: number, sink: Sink): [number, number, number][] | null {
    if (!this.free(sx, sy) && !this.bridge(sx, sy)) return null;
    const heap = new Heap();
    const best = new Map<number, number>(), prev = new Map<number, number>(), jump = new Map<number, [number, number][]>();
    const id = (x: number, y: number, d: number) => (key(x, y) * 5) + d + 1;
    const unpack = (v: number): [number, number, number] => {
      const d = (v % 5) - 1, k = Math.floor(v / 5);
      return [Math.floor(k / 8192) - 4096, (k % 8192) - 4096, d];
    };
    const [bx0, by0, bx1, by1] = sink.box;
    const h = (x: number, y: number) => Math.max(0, Math.max(bx0 - x, x - bx1, 0) + Math.max(by0 - y, y - by1, 0) - 1);
    const s0 = id(sx, sy, inDir);
    best.set(s0, 0);
    heap.push(h(sx, sy), s0);
    let goal = -1, goalDir = -1, goalCost = Infinity, steps = 0;
    while (heap.size && steps++ < 6000) {
      const [f, v] = heap.pop();
      if (f >= goalCost) break;
      const [x, y, dIn] = unpack(v);
      const c = best.get(v)!;
      if (f > c + h(x, y) + 1e-9) continue;
      for (let d = 0; d < 4; d++) {
        if (dIn >= 0 && d === opp(dIn)) continue;
        const qx = x + DX[d], qy = y + DY[d];
        const turn = dIn >= 0 && d !== dIn ? 0.7 : 0;
        const front = sink.tiles.get(key(qx, qy));
        if (front !== undefined) {
          if (front >= 0 && d === opp(front)) continue;
          if (c + turn < goalCost) { goalCost = c + turn; goal = v; goalDir = d; }
          continue;
        }
        if (Math.abs(qx - HUB_C[0]) > 75 || Math.abs(qy - HUB_C[1]) > 75) continue;
        let step = 1 + turn;
        if (!this.free(qx, qy)) {
          if (this.bridge(qx, qy)) step += 2.2;
          else if (this.beltAt.has(key(qx, qy))) {
            // Cross over the belts in the way.
            const over: [number, number][] = [];
            let tx = qx, ty = qy;
            while (over.length < 3 && this.crossable(tx, ty, d)) { over.push([tx, ty]); tx += DX[d]; ty += DY[d]; }
            if (!over.length || !this.free(tx, ty)) continue;
            const nid = id(tx, ty, d), nc = c + turn + 1 + over.length * 3;
            if (nc < (best.get(nid) ?? Infinity)) { best.set(nid, nc); prev.set(nid, v); jump.set(nid, over); heap.push(nc + h(tx, ty), nid); }
            continue;
          } else continue;
        }
        const nid = id(qx, qy, d), nc = c + step;
        if (nc < (best.get(nid) ?? Infinity)) { best.set(nid, nc); prev.set(nid, v); jump.delete(nid); heap.push(nc + h(qx, qy), nid); }
      }
    }
    if (goal < 0 || goalCost > 120) return null;
    const nodes: number[] = [];
    for (let v = goal; v !== undefined; v = prev.get(v)!) { nodes.push(v); if (v === s0) break; }
    nodes.reverse();
    const out: [number, number, number][] = [];
    for (let i = 0; i < nodes.length; i++) {
      const [x, y] = unpack(nodes[i]);
      const d = i + 1 < nodes.length ? unpack(nodes[i + 1])[2] : goalDir;
      out.push([x, y, d]);
      // A crossing is marked with direction -2.
      if (i + 1 < nodes.length) for (const [cx, cy] of jump.get(nodes[i + 1]) ?? []) out.push([cx, cy, -2]);
    }
    return out;
  }

  private lay(path: [number, number, number][], sink: Sink): void {
    for (const [x, y, d] of path) {
      if (d === -2) { this.put(B.cross, x, y, 0, 1); continue; }
      if (this.bridge(x, y)) this.put(B.scaffold, x, y, 0, 0.5);
      this.put(B.belt, x, y, d, 1);
      // Later lines may run into this one from the side.
      if (sink === this.hub) sink.tiles.set(key(x, y), d);
    }
  }

  // ---------- Mines ----------
  private mine(p: Patch, toward: [number, number]): { start: [number, number]; dir: number } | null {
    const g = this.g, want = p.type;
    const has = (x: number, y: number) => g.world.deposit(x, y) > 0 && DEPOSIT_ITEM[g.world.deposit(x, y)] === want && this.free(x, y);
    let best: { score: number; horiz: boolean; line: number; lo: number; hi: number } | null = null;
    const xs = p.tiles.map((t) => t[0]), ys = p.tiles.map((t) => t[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    for (const horiz of [true, false]) {
      const a0 = horiz ? y0 : x0, a1 = horiz ? y1 : x1, b0 = horiz ? x0 : y0, b1 = horiz ? x1 : y1;
      for (let line = a0 - 1; line <= a1 + 1; line++) {
        // The drills sit on both sides of the belt line; keep the longest run of free belt tiles that has drills beside it.
        let run: { lo: number; hi: number; n: number } | null = null, bestRun: { lo: number; hi: number; n: number } | null = null;
        for (let t = b0; t <= b1; t++) {
          const lx = horiz ? t : line, ly = horiz ? line : t;
          if (!this.free(lx, ly) || this.occ.has(key(lx, ly))) { run = null; continue; }
          if (!run) run = { lo: t, hi: t, n: 0 };
          run.hi = t;
          if (has(horiz ? t : line - 1, horiz ? line - 1 : t)) run.n++;
          if (has(horiz ? t : line + 1, horiz ? line + 1 : t)) run.n++;
          if (!bestRun || run.n > bestRun.n) bestRun = { ...run };
        }
        if (bestRun && bestRun.n >= 4 && (!best || bestRun.n > best.score)) best = { score: bestRun.n, horiz, line, lo: bestRun.lo, hi: bestRun.hi };
      }
    }
    if (!best) return null;
    const { horiz, line } = best;
    let { lo, hi } = best;
    // Cut the run down to the part that has drills, at most 9 drills per mine.
    const drillAt = (t: number, side: number): [number, number] | null => {
      const x = horiz ? t : line + side, y = horiz ? line + side : t;
      return has(x, y) ? [x, y] : null;
    };
    while (lo < hi && !drillAt(lo, -1) && !drillAt(lo, 1)) lo++;
    while (hi > lo && !drillAt(hi, -1) && !drillAt(hi, 1)) hi--;
    const flowPos = (horiz ? toward[0] - p.cx : toward[1] - p.cy) >= 0;
    const flow = horiz ? (flowPos ? 1 : 3) : (flowPos ? 2 : 0);
    const endT = flowPos ? hi : lo;
    const nextX = (horiz ? endT + (flowPos ? 1 : -1) : line), nextY = (horiz ? line : endT + (flowPos ? 1 : -1));
    if (!this.free(nextX, nextY) && !this.bridge(nextX, nextY)) return null;
    const startT = flowPos ? lo : hi, stepT = flowPos ? 1 : -1;
    let drills = 0;
    for (let t = startT; flowPos ? t <= hi : t >= lo; t += stepT) {
      const bx = horiz ? t : line, by = horiz ? line : t;
      this.put(B.belt, bx, by, flow, 0.6);
      for (const side of [-1, 1]) {
        const d = drillAt(t, side);
        if (!d || drills >= 9) continue;
        drills++;
        // The drill faces the belt line.
        const dir = horiz ? (side < 0 ? 2 : 0) : (side < 0 ? 1 : 3);
        this.put(B.drill, d[0], d[1], dir, 2);
      }
    }
    p.uses++;
    return { start: [nextX, nextY], dir: flow };
  }

  private patchFor(item: number, near: [number, number]): Patch[] {
    return this.patches
      .filter((p) => p.type === item && p.uses < (p.tiles.length > 30 ? 3 : 2))
      .map((p) => ({ p, d: Math.hypot(p.cx - near[0], p.cy - near[1]) + p.uses * 14 }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 5)
      .map((o) => o.p);
  }

  // ---------- Production lines ----------
  private machineFor(item: number): number {
    return RECIPES.findIndex((r) => r.out && r.out[0] === item && r.fin.length === 0 && BUILDINGS[r.machine].size === 1);
  }

  private spot(c: [number, number], sinkC: [number, number], maxR: number): { x: number; y: number; d: number } | null {
    for (let tries = 0; tries < 160; tries++) {
      const r = (tries / 160) * maxR;
      const a = this.rnd() * Math.PI * 2;
      const x = Math.round(c[0] + Math.cos(a) * r), y = Math.round(c[1] + Math.sin(a) * r);
      if (!this.free(x, y) || Math.hypot(x - HUB_C[0], y - HUB_C[1]) < 5) continue;
      const dx = sinkC[0] - x, dy = sinkC[1] - y;
      const horizontal = Math.abs(dx) + this.rnd() * 3 > Math.abs(dy);
      const d = horizontal ? (dx >= 0 ? 1 : 3) : (dy >= 0 ? 2 : 0);
      const ox = x + DX[d], oy = y + DY[d];
      if (!this.free(ox, oy)) continue;
      let open = 0;
      for (const e of [(d + 2) & 3, (d + 1) & 3, (d + 3) & 3]) if (this.free(x + DX[e], y + DY[e])) open++;
      if (open < 2) continue;
      return { x, y, d };
    }
    return null;
  }

  /** Brings `item` to the sink, mining it or making it from what it is made of. */
  private supply(item: number, sink: Sink, sinkC: [number, number], anchor: [number, number], ang: number, depth: number): boolean {
    if (depth > 5) return false;
    if (DEPOSIT_ITEM.includes(item)) {
      for (const p of this.patchFor(item, anchor)) {
        const s = this.snap();
        this.grp++;
        const m = this.mine(p, sinkC);
        if (m) {
          const path = this.route(m.start[0], m.start[1], m.dir, sink);
          if (path) { this.lay(path, sink); return true; }
        }
        this.restore(s);
      }
      return false;
    }
    const ri = this.machineFor(item);
    if (ri < 0) return false;
    const r = RECIPES[ri];
    for (let attempt = 0; attempt < 5; attempt++) {
      const s = this.snap();
      this.grp++;
      const spot = this.spot(anchor, sinkC, 6 + attempt * 2);
      if (!spot) { this.restore(s); continue; }
      this.put(r.machine, spot.x, spot.y, spot.d, 3, ri);
      // The ways into the machine stay free while its own output finds a way out.
      const keep: number[] = [];
      for (const e of [(spot.d + 2) & 3, (spot.d + 1) & 3, (spot.d + 3) & 3]) {
        const k = key(spot.x + DX[e], spot.y + DY[e]);
        if (this.free(spot.x + DX[e], spot.y + DY[e])) { this.occ.add(k); keep.push(k); }
      }
      const out = this.route(spot.x + DX[spot.d], spot.y + DY[spot.d], -1, sink);
      for (const k of keep) this.occ.delete(k);
      if (!out) { this.restore(s); continue; }
      this.lay(out, sink);
      const me: Sink = { tiles: new Map([[key(spot.x, spot.y), spot.d]]), box: [spot.x, spot.y, spot.x, spot.y] };
      const c: [number, number] = [spot.x, spot.y];
      let ok = true;
      r.inp.forEach(([inItem], i) => {
        if (!ok) return;
        const a2 = ang + (i - (r.inp.length - 1) / 2) * 0.9 + (this.rnd() - 0.5) * 0.4;
        const dist = 3 + this.rnd() * 3;
        const child: [number, number] = [c[0] + Math.cos(a2) * dist, c[1] + Math.sin(a2) * dist];
        ok = this.supply(inItem, me, c, child, a2, depth + 1);
      });
      if (ok) return true;
      this.restore(s);
    }
    return false;
  }

  /** One finished good delivered to the hub; `ang` is the direction (radians) the line grows out of the hub. */
  product(item: number, ang: number, radius = 11): boolean {
    const hub = this.hub;
    const anchor: [number, number] = [HUB_C[0] + Math.cos(ang) * radius, HUB_C[1] + Math.sin(ang) * radius];
    const first = this.acts.length;
    const ok = this.supply(item, hub, HUB_C, anchor, ang, 0);
    if (!ok) return false;
    // Played back in time-lapse the ingredients come first, and the line towards the hub last.
    const part = this.acts.splice(first);
    const groups = new Map<number, Act[]>();
    for (const a of part) { if (!groups.has(a.grp)) groups.set(a.grp, []); groups.get(a.grp)!.push(a); }
    const order = [...groups.keys()].sort((a, b) => b - a);
    for (const k of order) this.acts.push(...groups.get(k)!);
    // A crossing replaces a belt, so it comes after every belt of the line.
    const tail = this.acts.splice(first).sort((a, b) => (a.b === B.cross ? 1 : 0) - (b.b === B.cross ? 1 : 0));
    this.acts.push(...tail);
    return true;
  }

  /** Solar panels, enough for the demand so far, around the hub. */
  power(mul: number, margin = 1.15): void {
    while ((100 + this.solars * BUILDINGS[B.solar].power) * mul < this.demand * margin) {
      let placed = false;
      for (let tries = 0; tries < 400 && !placed; tries++) {
        const a = this.rnd() * Math.PI * 2, r = 6 + this.rnd() * 16 + this.solars * 0.15;
        const x = Math.round(HUB_C[0] + Math.cos(a) * r), y = Math.round(HUB_C[1] + Math.sin(a) * r);
        if (Math.max(Math.abs(x - HUB_C[0]), Math.abs(y - HUB_C[1])) < 5) continue;
        let ok = true;
        for (let j = -1; j <= 2 && ok; j++) for (let i = -1; i <= 2; i++) {
          const inner = i >= 0 && i <= 1 && j >= 0 && j <= 1;
          if (inner ? !this.free(x + i, y + j) : this.occ.has(key(x + i, y + j))) { ok = false; break; }
        }
        if (!ok) continue;
        this.grp++;
        this.put(B.solar, x, y, 0, 1.5);
        this.solars++;
        placed = true;
      }
      if (!placed) break;
    }
  }
}
