// Recording mode for promo videos (?record=1&scene=<n>&seed=<number>).
// Only loaded with ?record=1: the normal game never runs this. It shows the factory with no interface:
// a scripted builder lays whole production lines (record-lay.ts), the simulation runs as usual, and a
// camera frames the action in a portrait window. toki-clips drives time and reads `window.__record`.
import { B, BUILDINGS, I, ITEM_IDS, trackValue } from "./defs";
import type { Track } from "./defs";
import { Ent, Game } from "./sim";
import { Renderer, TOOL_NONE, View } from "./render";
import { Act, Lay } from "./record-lay";
import { T } from "./sprites";
import { chunkKey } from "./world";

interface SceneInfo { id: number; name: string; about: string }
interface Moment { t: number; kind: string; text: string }

const SCENES: SceneInfo[] = [
  { id: 0, name: "build-up", about: "Time-lapse: a bare asteroid grows a factory from nothing, drills, belts and machines appear one after another, ore turns into gears, wires and motors on its way to the hub, and the camera pulls back as it spreads." },
  { id: 1, name: "sprawl", about: "A huge running factory seen from above: belts full of glowing goods cross each other, smelters and assemblers light up, and the camera drifts over the whole asteroid." },
  { id: 2, name: "launch", about: "A rocket yard: shipyards build probes, three launch pads fire rockets one after another with smoke, light and screen shake." },
  { id: 3, name: "relocate", about: "A finished factory is left behind in a flash of light; on a fresh asteroid the player starts again and builds much faster with the permanent bonuses." },
  { id: 4, name: "zoom-out", about: "The camera starts on the hub and pulls back in pixel steps, revealing a factory that goes on and on across the asteroid." },
];

/** A small seeded random number generator, so a seed always gives the same video. */
function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ease = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t * t * (3 - 2 * t));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const STEP = 1 / 60;

/** What each scene builds and in which order (items of the hand-made levels, no fluids). */
const LINES = [I.iron_ingot, I.gear, I.copper_ingot, I.wire, I.plate, I.motor, I.steel, I.circuit, I.lens, I.frame, I.sensor, I.cell, I.laser, I.beam, I.coil];

function tiers(g: Game, t: Partial<Record<Track, number>>): void {
  Object.assign(g.tiers, t);
  (g as unknown as { applyUpgrades(): void }).applyUpgrades();
}

function newSite(site: number, claim: number): Game {
  const g = new Game(site);
  g.maxLevel = 40;       // everything is unlocked: the film is about the factory, not the tutorial
  g.level = 12;
  for (let cy = -claim; cy <= claim + 1; cy++) for (let cx = -claim; cx <= claim + 1; cx++) g.claimed.add(chunkKey(cx, cy));
  return g;
}

function apply(g: Game, a: Act): void {
  const e = g.place(a.b, a.x, a.y, a.dir);
  if (a.recipe !== undefined && typeof e === "object") g.setRecipe(e as Ent, a.recipe, false);
}

export function startRecording(): void {
  const q = new URLSearchParams(location.search);
  const sceneId = Math.max(0, Math.min(SCENES.length - 1, Number(q.get("scene") ?? 0) || 0));
  const seed = Math.floor(Number(q.get("seed") ?? 1)) || 1;
  const rnd = mulberry32(seed * 2654435 + sceneId * 97 + 5);
  // The renderer's sparks and smoke use Math.random: make it follow the seed too.
  Math.random = mulberry32(seed * 7919 + 13 + sceneId);
  const scene = SCENES[sceneId];
  const moments: Moment[] = [];
  const rec = { ready: false, canvas: null as HTMLCanvasElement | null, scene, scenes: SCENES, seed, moments, stats: {} as Record<string, number> };
  (window as unknown as { __record: typeof rec }).__record = rec;
  for (const id of ["hud", "banner", "modal", "title"]) document.getElementById(id)?.remove();
  document.body.style.cssText = "margin:0;overflow:hidden;background:#07070d";

  // The game draws at art resolution; every picture is copied up to the full window in whole pixel steps.
  const src = document.getElementById("c") as HTMLCanvasElement;
  src.style.display = "none";
  const dpr = window.devicePixelRatio || 1;
  const out = document.createElement("canvas");
  out.width = Math.round(innerWidth * dpr);
  out.height = Math.round(innerHeight * dpr);
  out.style.cssText = "position:fixed;left:0;top:0;width:100%;height:100%;display:block";
  document.body.appendChild(out);
  const octx = out.getContext("2d", { alpha: false })!;
  rec.canvas = out;

  const r = new Renderer(src);
  const view: View = { tool: TOOL_NONE, dir: 1, hover: null, sel: null, guide: null, paste: null, area: null };
  let g = new Game(0);
  let warm = true;            // while the factory is run ahead, nothing is shown
  let sceneT = 0;
  let lastMoment = -99;
  const note = (kind: string, text: string, gap = 0) => {
    if (warm || sceneT - lastMoment < gap) return;
    if (gap) lastMoment = sceneT;
    moments.push({ t: Math.round(sceneT * 10) / 10, kind, text });
  };

  function hook(game: Game): void {
    game.on = (ev, data) => {
      if (warm) return;
      switch (ev) {
        case "place": { const e = data as { x: number; y: number; size: number }; r.burst(e.x + e.size / 2, e.y + e.size / 2, "BCDa", 4 + e.size * 4, 30 + e.size * 8); break; }
        case "craft": { const e = data as Ent; const [ox, oy] = game.outTile(e); r.burst((e.x + e.size / 2 + ox + 0.5) / 2, (e.y + e.size / 2 + oy + 0.5) / 2, "fg7", 2, 16); break; }
        case "deliver": { const hub = game.hubEnt(); if (Math.random() < 0.35) r.burst(hub.x + 1.5 + (Math.random() - 0.5) * 2.4, hub.y + 0.6, "o7n", 1, 10, 24); break; }
        case "land": { const e = data as Ent; r.burst(e.x + 0.5, e.y + 0.5, "o7", 3, 22); break; }
        case "level": {
          const hub = game.hubEnt();
          r.shakeBy(3); r.flashBy(0.22);
          r.ring(hub.x + 1.5, hub.y + 1.5, 90, "g"); r.ring(hub.x + 1.5, hub.y + 1.5, 50, "f");
          r.burst(hub.x + 1.5, hub.y + 1.5, "fgo7e", 60, 90, 60);
          note("level", `level ${(data as { level: number }).level - 1} complete`, 2);
          break;
        }
        case "launch": { r.addRocket(data as Ent); r.shakeBy(3); note("launch", "rocket launch", 3); break; }
        case "claim": r.flashBy(0.25); r.shakeBy(2); break;
      }
    };
  }

  // ---------- Camera ----------
  const cam = { x: 8.5, y: 8.5 };
  const setScale = (s: number): void => {
    s = Math.max(1, Math.min(r.maxScale(), Math.round(s)));
    if (s === r.scale) return;
    (r as unknown as { zf: number }).zf = s;
    r.scale = s;
    r.resize();
  };
  /** The largest zoom at which a box of tiles still fits the window. */
  const fit = (w: number, h: number, max = 6, min = 2): number => {
    for (let s = max; s > min; s--) if (w * T * s <= out.width && h * T * s <= out.height) return s;
    return min;
  };
  const follow = (x: number, y: number, dt: number, rate = 2): void => {
    const k = 1 - Math.exp(-dt * rate);
    cam.x = mix(cam.x, x, k);
    cam.y = mix(cam.y, y, k);
  };

  // ---------- Scene scripts ----------
  type Script = (dt: number) => void;
  let script: Script = () => {};
  const pending: { t: number; fn: () => void }[] = [];
  const later = (t: number, fn: () => void) => { pending.push({ t, fn }); pending.sort((a, b) => a.t - b.t); };

  /** Plays a list of build steps as a time-lapse: step i happens at times[i]. */
  function timeLapse(game: () => Game, acts: Act[], total: number, start: number, marks: { at: number; text: string }[]): { times: number[]; box: (ahead: number) => [number, number, number, number] } {
    const W = acts.reduce((s, a) => s + a.w, 0);
    const unit = Math.max(0.035, Math.min(0.2, total / W));
    const times: number[] = [];
    let t = start;
    for (const a of acts) { times.push(t); t += a.w * unit; }
    // Box round the hub and the first i steps, so the camera can look a little ahead.
    const pre: [number, number, number, number][] = [];
    let bb: [number, number, number, number] = [7, 7, 10, 10];
    pre.push(bb);
    for (const a of acts) {
      const sz = BUILDINGS[a.b].size;
      bb = [Math.min(bb[0], a.x), Math.min(bb[1], a.y), Math.max(bb[2], a.x + sz), Math.max(bb[3], a.y + sz)];
      pre.push(bb);
    }
    let n = 0, mk = 0;
    later(0, function tick() {
      // Re-arm: this runs every frame until the last step is done.
      while (n < acts.length && times[n] <= sceneT) {
        const a = acts[n++];
        apply(game(), a);
        while (mk < marks.length && marks[mk].at <= n) note("build", marks[mk++].text);
      }
      if (n < acts.length) later(sceneT + 0.02, tick);
    });
    return { times, box: (ahead) => pre[Math.min(acts.length, n + ahead)] };
  }

  const stats = () => {
    rec.stats.level = g.level;
    rec.stats.machines = g.ents.length;
    rec.stats.output = Math.round(g.output());
  };

  // 0: the factory is built from nothing.
  function buildUp(total: number, tierSet: Partial<Record<Track, number>>, game: () => Game, start = 0.3) {
    const gg = game();
    tiers(gg, tierSet);
    const mul = trackValue("power", tierSet.power ?? 0);
    const lay = new Lay(gg, rnd);
    const marks: { at: number; text: string }[] = [];
    const a0 = rnd() * Math.PI * 2;
    let n = 0;
    for (const item of LINES) {
      if (n >= 13) break;
      const before = lay.acts.length;
      if (!lay.product(item, a0 + n * 2.4 + (rnd() - 0.5) * 0.6, 7 + rnd() * 3)) continue;
      lay.power(mul);
      n++;
      marks.push({ at: lay.acts.length, text: `new production line: ${ITEM_IDS[item].replace("_", " ")}` });
      if (before === lay.acts.length) break;
    }
    const tl = timeLapse(game, lay.acts, total, start, marks);
    let zoomAt = start;
    script = (dt) => {
      const [x0, y0, x1, y1] = tl.box(30);
      const w = x1 - x0 + 8, h = y1 - y0 + 12;
      const want = fit(w, h, 6, 3);
      // Pull back whenever the factory has outgrown the picture, but not more often than every few seconds.
      if (want < r.scale && sceneT - zoomAt > 2) { zoomAt = sceneT; setScale(r.scale - 1); }
      follow((x0 + x1) / 2, (y0 + y1) / 2 + 0.5, dt, 1.6);
    };
    // Start already framed on what is about to be built.
    { const [x0, y0, x1, y1] = tl.box(30); setScale(fit(x1 - x0 + 8, y1 - y0 + 12, 6, 3)); cam.x = (x0 + x1) / 2; cam.y = (y0 + y1) / 2; }
    return tl;
  }

  // The finished factory the other scenes look at.
  function prebuilt(game: Game, count: number, tierSet: Partial<Record<Track, number>>, seconds: number, from = 0): Lay {
    tiers(game, tierSet);
    const lay = new Lay(game, rnd);
    const a0 = rnd() * Math.PI * 2;
    let n = 0;
    for (let i = from; i < LINES.length && n < count; i++) {
      if (lay.product(LINES[i], a0 + n * 2.4 + (rnd() - 0.5) * 0.7, 9 + rnd() * 4)) n++;
    }
    lay.power(trackValue("power", tierSet.power ?? 0));
    for (const a of lay.acts) apply(game, a);
    for (let i = 0; i < seconds * 60; i++) game.tick(STEP);
    return lay;
  }

  const BIG = { belt: 6, drill: 12, craft: 12, power: 24 };

  switch (sceneId) {
    case 0: {
      g = newSite(seed, 3);
      hook(g);
      buildUp(92, { belt: 3, drill: 8, craft: 8, power: 10 }, () => g);
      break;
    }
    case 1: {
      g = newSite(seed, 4);
      hook(g);
      prebuilt(g, 14, BIG, 160);
      // A slow spiral out from the hub, closing in on the busy parts first and zooming out in steps.
      const a0 = rnd() * Math.PI * 2, dir = rnd() < 0.5 ? 1 : -1;
      setScale(5);
      script = (dt) => {
        const t = sceneT;
        const a = a0 + dir * t * 0.06, rad = 4 + ease(t / 110) * 26;
        follow(8.5 + Math.cos(a) * rad, 8.5 + Math.sin(a) * rad, dt, 1.2);
        setScale(t < 35 ? 5 : t < 75 ? 4 : 3);
      };
      cam.x = 8.5; cam.y = 8.5;
      break;
    }
    case 2: {
      g = newSite(seed, 2);
      hook(g);
      tiers(g, { belt: 6, drill: 8, craft: 14, power: 24 });
      const ox = 11 + Math.floor(rnd() * 3), oy = 14;
      const pads: Ent[] = [];
      const stock = (e: Ent, item: number) => { e.a = item; e.n = 200; };
      const rows = 3;
      for (let k = 0; k < rows; k++) {
        const y = oy + k * 8;
        const sy = g.place(B.shipyard, ox + 4, y, 1) as Ent;
        const pad = g.place(B.pad, ox + 8, y, 0) as Ent;
        pads.push(pad);
        g.place(B.belt, ox + 6, y, 1); g.place(B.belt, ox + 7, y, 1);
        stock(g.place(B.crate, ox + 4, y - 1, 2) as Ent, I.thruster);
        stock(g.place(B.crate, ox + 5, y - 1, 2) as Ent, I.nav);
        stock(g.place(B.crate, ox + 4, y + 2, 0) as Ent, I.cell);
        stock(g.place(B.crate, ox + 7, y + 1, 1) as Ent, I.canister);
        // A second crate of cells on the other side, and lamps along the yard.
        g.place(B.lamp, ox + 3, y + 1, 0);
        g.place(B.lamp, ox + 11, y + 1, 0);
        void sy;
      }
      // A little solar field beside the yard.
      for (let j = 0; j < 4; j++) for (let i = 0; i < 2; i++) g.place(B.solar, ox + 14 + i * 2, oy + j * 5, 0);
      g.place(B.solar, ox - 4, oy, 0); g.place(B.solar, ox - 4, oy + 8, 0); g.place(B.solar, ox - 4, oy + 16, 0);
      for (let i = 0; i < 4 * 60; i++) g.tick(STEP);
      setScale(5);
      const cx = ox + 9;
      cam.x = cx; cam.y = oy + 2;
      script = (dt) => {
        // Hold on the yard, drifting up and down it so every pad gets its moment.
        const k = Math.sin(sceneT * 0.2 - 1.2) * 0.5 + 0.5;
        follow(cx + Math.sin(sceneT * 0.13) * 1.2, mix(oy + 2, oy + 12, k), dt, 1.5);
      };
      void pads;
      break;
    }
    case 3: {
      // First a finished factory, then the flash and a fresh site.
      g = newSite(seed, 3);
      hook(g);
      prebuilt(g, 9, { belt: 5, drill: 10, craft: 10, power: 20 }, 120);
      g.level = 22;
      setScale(3);
      cam.x = 8.5; cam.y = 8.5;
      const a0 = rnd() * Math.PI * 2;
      script = (dt) => {
        follow(8.5 + Math.cos(a0) * 6 * Math.sin(sceneT * 0.2), 8.5 + Math.sin(a0) * 6 * Math.sin(sceneT * 0.2), dt, 1.4);
        if (sceneT < 9) return;
        const next = g.relocate();
        // The new site starts from nothing, but the permanent beacons already speed everything up.
        next.maxLevel = 40; next.level = 12;
        for (let cy = -3; cy <= 4; cy++) for (let cx = -3; cx <= 4; cx++) next.claimed.add(chunkKey(cx, cy));
        g = next;
        hook(g);
        r.flashBy(0.95);
        note("relocate", "relocated to a fresh site with permanent beacons");
        buildUp(40, { belt: 5, drill: 8, craft: 8, power: 10 }, () => g, sceneT + 0.8);
      };
      break;
    }
    default: {
      g = newSite(seed, 4);
      hook(g);
      prebuilt(g, 14, BIG, 160);
      const stepsAt = [0, 3.5, 7, 10.5, 14, 17.5, 21, 24.5, 28];
      const sizes = [9, 8, 7, 6, 5, 4, 3, 2, 2];
      setScale(9);
      const a0 = rnd() * Math.PI * 2;
      script = (dt) => {
        let s = sizes[0];
        stepsAt.forEach((t, i) => { if (sceneT >= t) s = sizes[i]; });
        setScale(s);
        const t = sceneT;
        follow(8.5 + Math.cos(a0) * ease((t - 20) / 30) * 14, 8.5 + Math.sin(a0) * ease((t - 20) / 30) * 14, dt, 1.5);
      };
      cam.x = 8.5; cam.y = 8.5;
    }
  }

  // ---------- Loop ----------
  let last = -1, acc = 0;
  const frame = (now: number): void => {
    requestAnimationFrame(frame);
    const dt = last < 0 ? STEP : Math.max(0, Math.min(0.5, (now - last) / 1000));
    last = now;
    if (warm) { warm = false; }
    sceneT += rec.ready ? dt : 0;
    while (pending.length && pending[0].t <= sceneT) pending.shift()!.fn();
    script(dt);
    r.cam.x = cam.x;
    r.cam.y = cam.y;
    acc += dt;
    let n = 0;
    while (acc >= STEP && n < 60) { g.tick(STEP); acc -= STEP; n++; }
    if (n === 60) acc = 0;
    r.draw(g, view, now / 1000, dt);
    // Copy up in whole pixel steps, centred.
    const s = r.scale * (dpr / r.dpr);
    const w = src.width * s, h = src.height * s;
    octx.imageSmoothingEnabled = false;
    octx.fillStyle = "#07070d";
    octx.fillRect(0, 0, out.width, out.height);
    octx.drawImage(src, 0, 0, src.width, src.height, Math.round((out.width - w) / 2), Math.round((out.height - h) / 2), w, h);
    if (!rec.ready) rec.ready = true;
    stats();
  };
  requestAnimationFrame(frame);
}
