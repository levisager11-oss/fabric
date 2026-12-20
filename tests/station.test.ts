import { describe, expect, it } from "vitest";
import {
  BAND_CH4, BAND_H, BAND_HE, BAND_NH3, B, DAILY_TIME, DECK0, DECK1, F, I, ITEM_VALUE, MEGAS, RECIPES, START_DECKS,
  START_PLATES, STATION_REACH, dailyBonus, utcDay,
} from "../src/defs";
import { Ent, Game } from "../src/sim";
import { capture, decode, encode, paste, rotate } from "../src/blueprint";
import { bandAt } from "../src/world";

const DT = 1 / 60;
function run(g: Game, seconds: number) {
  for (let i = 0; i < seconds * 60; i++) g.tick(DT);
}
const recipe = (id: string) => RECIPES.findIndex((r) => r.id === id);
const put = (g: Game, t: number, x: number, y: number, d = 1) => g.place(t, x, y, d) as Ent;
const feed = (g: Game, belt: Ent, item: number) => (g as any).beltInsert(belt, item, belt.dir, 0) as boolean;
/** Hands items straight to a building, as a belt would. */
const give = (g: Game, e: Ent, item: number, n: number) => { let k = 0; for (let i = 0; i < n; i++) if ((g as any).give(e, item, 1)) k++; return k; };
const station = (rock = 15) => { const g = new Game(0, "giant"); g.rockMax = rock; return g; };

describe("gas giant station", () => {
  it("starts on one deck over methane, hydrogen and ammonia, with plates to grow", () => {
    const g = station();
    expect(g.counts[B.deck]).toBe(START_DECKS);
    expect(g.stock[I.deck_plate]).toBe(START_PLATES);
    const bands = new Set<number>();
    for (let y = DECK0; y <= DECK1; y++) for (let x = DECK0; x <= DECK1; x++) {
      expect(g.isGround(x, y)).toBe(true);
      bands.add(g.world.deposit(x, y));
    }
    expect([...bands].sort()).toEqual([BAND_H, BAND_CH4, BAND_NH3].sort());
    expect(g.isGround(DECK1 + 1, 8)).toBe(false);
    // Helium-3 only far out, but within reach both north and south, all along the station.
    for (let x = -70; x <= 90; x += 5) {
      let north = 0, south = 0;
      for (let y = -STATION_REACH * 16; y < 0; y++) if (bandAt(x, y, 0) === BAND_HE) north++;
      for (let y = 16; y < (STATION_REACH + 1) * 16; y++) if (bandAt(x, y, 0) === BAND_HE) south++;
      expect(north).toBeGreaterThan(3);
      expect(south).toBeGreaterThan(3);
      for (let y = -20; y < 30; y++) expect(bandAt(x, y, 0)).not.toBe(BAND_HE);
    }
  });

  it("keeps asteroid buildings off the station and station buildings off asteroids", () => {
    const g = station(30), rock = new Game();
    rock.maxLevel = 30;
    expect(g.unlocked(B.drill)).toBe(false);
    expect(g.unlocked(B.scaffold)).toBe(false);
    expect(g.unlocked(B.elevator)).toBe(false);
    expect(g.unlocked(B.smelter)).toBe(true);
    expect(g.unlocked(B.harvester)).toBe(true);
    expect(g.unlocked(B.compressor)).toBe(false); // station order 6
    expect(rock.unlocked(B.harvester)).toBe(false);
    expect(rock.unlocked(B.deck)).toBe(false);
    expect(rock.recipeUnlocked(recipe("polymer"))).toBe(false);
    // A smelter on the station starts on dust.
    expect(put(g, B.smelter, 4, 4).recipe).toBe(recipe("dust_iron"));
  });

  it("grows by decks that cost a plate each and must join the station", () => {
    const g = station();
    expect(g.place(B.deck, DECK1 + 2, 8, 0)).toBe(false);   // not next to the station
    expect(g.place(B.deck, DECK1 + 1, 8, 0)).toBe(true);
    expect(g.place(B.deck, DECK1 + 2, 8, 0)).toBe(true);
    expect(g.stock[I.deck_plate]).toBe(START_PLATES - 2);
    expect(g.counts[B.deck]).toBe(START_DECKS + 2);
    expect(g.place(B.belt, DECK1 + 2, 8, 1)).toBeTruthy();
    expect(g.place(B.belt, DECK1 + 3, 8, 1)).toBeFalsy();   // open sky
    g.removeAt(DECK1 + 2, 8);                                  // the belt
    g.removeAt(DECK1 + 2, 8);                                  // the deck, and its plate comes back
    expect(g.stock[I.deck_plate]).toBe(START_PLATES - 1);
    g.stock[I.deck_plate] = 0;
    expect(g.place(B.deck, DECK1 + 2, 8, 0)).toBe(false);
  });

  it("harvests methane, cracks it into carbon and completes the first order", () => {
    const g = station();
    const hub = g.hubEnt();
    let hx = -1, hy = -1;
    for (let x = DECK0; x <= DECK1 && hx < 0; x++) for (let y = DECK0; y < hub.y - 2 && hx < 0; y++) {
      if (g.world.deposit(x, y) === BAND_CH4 && g.world.deposit(x, y + 1) === BAND_CH4 && x < hub.x - 3) { hx = x; hy = y; }
    }
    expect(hx).toBeGreaterThanOrEqual(0);
    const harv = put(g, B.harvester, hx, hy);
    expect(harv.item).toBe(F.methane);
    put(g, B.pipe, hx + 1, hy);
    const cr = put(g, B.cracker, hx + 2, hy, 2);
    expect(cr.recipe).toBe(recipe("carbon_gas"));
    // From the cracker's output (below it) a belt down to the hub's row and across into it.
    const [ox, oy] = g.outTile(cr);
    let x = ox, y = oy;
    while (y < hub.y + 1) put(g, B.belt, x, y++, 2);
    while (x < hub.x - 1) put(g, B.belt, x++, y, 1);
    put(g, B.belt, x, y, 1);
    let levels = 0;
    g.on = (ev) => { if (ev === "level") levels++; };
    run(g, 150);
    expect(g.total[I.carbon]).toBeGreaterThan(0);
    expect(levels).toBe(1);
    expect(g.level).toBe(2);
    expect(g.unlocked(B.synth)).toBe(true);
  });

  it("pays a beacon every fifth station order", () => {
    const g = station();
    for (let lvl = 1; lvl <= 5; lvl++) {
      g.stock.fill(1e6);
      run(g, DT);
    }
    expect(g.level).toBe(6);
    expect(g.beacons).toBe(1);
    expect(g.ach.has("level-10")).toBe(false); // station orders are not asteroid levels
  });

  it("saves and loads the station without doubling its deck", () => {
    const g = station(17);
    g.place(B.deck, DECK1 + 1, 8, 0);
    put(g, B.harvester, 4, 9);
    put(g, B.wind, 10, 12);
    const data = JSON.parse(JSON.stringify(g.serialize(1000)));
    const h = Game.load(data, 1000);
    expect(h.giant).toBe(true);
    expect(h.rockMax).toBe(17);
    expect(h.counts[B.deck]).toBe(START_DECKS + 1);
    expect(h.stock[I.deck_plate]).toBe(START_PLATES - 1);
    expect(h.ents.length).toBe(g.ents.length);
    expect(h.at(4, 9)!.item).toBe(g.at(4, 9)!.item);
    run(h, 1);
    expect(h.supply).toBeGreaterThan(200); // the storm turbine
  });

  it("loads saves from before the station as asteroid sites", () => {
    const g = new Game();
    const data = JSON.parse(JSON.stringify(g.serialize(0)));
    delete data.site; delete data.rockMax; delete data.mega;
    const h = Game.load(data, 0);
    expect(h.giant).toBe(false);
    expect(h.mega).toEqual({});
  });

  it("shares achievements, beacons and progress between the sites", () => {
    const rock = new Game();
    rock.maxLevel = 18; rock.beacons = 4; rock.ach.add("level-10");
    const st = station(1);
    st.ach.add("station");
    st.shareFrom(rock);
    expect(st.rockMax).toBe(18);
    expect(st.beacons).toBe(4);
    expect(st.ach.has("level-10") && st.ach.has("station")).toBe(true);
    rock.shareFrom(st);
    expect(rock.maxLevel).toBe(18);
    expect(rock.ach.has("station")).toBe(true);
  });
});

describe("megaprojects", () => {
  it("builds the space elevator stage by stage, then launches without fuel", () => {
    const g = new Game();
    g.maxLevel = 30;
    const hub = g.hubEnt();
    expect(g.place(B.elevator, hub.x - 6, hub.y - 6, 0)).toBeTruthy();
    expect(g.canPlace(B.elevator, hub.x + 4, hub.y - 6)).toBe(false); // one per site
    const el = g.at(hub.x - 6, hub.y - 6)!;
    const def = MEGAS[0];
    const events: string[] = [];
    g.on = (ev) => events.push(ev);
    expect(give(g, el, I.gear, 5)).toBe(0); // not wanted
    def.stages.forEach((st, k) => {
      const cores = g.cores;
      for (const [item, n] of st.need) expect(give(g, el, item, n + 3)).toBe(n);
      expect(g.mega.elevator.stage).toBe(k + 1);
      expect(g.cores).toBe(cores + st.cores);
    });
    expect(g.done("elevator")).toBe(true);
    expect(g.beacons).toBe(def.beacons);
    expect(g.ach.has("elevator") && g.ach.has("mega-stage")).toBe(true);
    expect(events.filter((e) => e === "mega").length).toBe(def.stages.length);
    const pad = put(g, B.pad, hub.x + 5, hub.y + 5, 0);
    pad.a = I.satellite;
    run(g, 3);
    expect(g.launches).toBe(1);
    expect(g.launchPts).toBe(8); // double, and no canisters needed
  });

  it("keeps a megaproject's progress through removal, saving and relocation", () => {
    const g = new Game();
    g.maxLevel = 30; g.level = 20;
    const hub = g.hubEnt();
    const ring = put(g, B.ring, hub.x + 4, hub.y + 4, 0);
    give(g, ring, I.frame, 100);
    g.remove(ring);
    expect(g.mega.ring.got[0]).toBe(100);
    const h = Game.load(JSON.parse(JSON.stringify(g.serialize(0))), 0);
    expect(h.mega.ring.got[0]).toBe(100);
    const k = h.relocate();
    expect(k.mega.ring.got[0]).toBe(100);
    k.mega.ring.stage = 4;
    (k as any).applyUpgrades();
    const belt = put(k, B.belt, hub.x - 1, hub.y + 1);
    feed(k, belt, I.gear);
    run(k, 1);
    expect(k.stock[I.gear]).toBeCloseTo(1.5);
  });
});

describe("daily rush", () => {
  it("gives everyone the same site each day and a new one the next", () => {
    const day = utcDay(Date.UTC(2026, 11, 20, 13));
    expect(day).toBe(utcDay(Date.UTC(2026, 11, 20, 0, 0, 1)));
    expect(day + 1).toBe(utcDay(Date.UTC(2026, 11, 21, 0, 0, 1)));
    const a = Game.dailyRun(day), b = Game.dailyRun(day), c = Game.dailyRun(day + 1);
    expect(a.world.seed).toBe(b.world.seed);
    expect(a.dayBonus).toBe(b.dayBonus);
    expect(a.dayBonus).toBe(dailyBonus(day));
    expect(c.world.seed).not.toBe(a.world.seed);
    let same = true;
    for (let y = -20; y < 30; y++) for (let x = -20; x < 30; x++) if (a.world.deposit(x, y) !== c.world.deposit(x, y)) same = false;
    expect(same).toBe(false);
  });

  it("counts the worth delivered, triples the bonus good and stops after ten minutes", () => {
    const g = Game.dailyRun(20000);
    const hub = g.hubEnt();
    const belt = put(g, B.belt, hub.x - 1, hub.y + 1);
    feed(g, belt, I.iron_ingot);
    run(g, 1);
    feed(g, belt, g.dayBonus);
    run(g, 1);
    expect(g.dayScore).toBeCloseTo(ITEM_VALUE[I.iron_ingot] + ITEM_VALUE[g.dayBonus] * 3);
    expect(g.level).toBe(1);
    let over = -1;
    g.on = (ev, d) => { if (ev === "over") over = d as number; };
    g.time = DAILY_TIME - 0.5;
    run(g, 1);
    expect(g.over).toBe(true);
    expect(over).toBe(Math.round(g.dayScore));
    expect(g.ach.has("daily")).toBe(true);
    const t = g.time;
    run(g, 1);
    expect(g.time).toBe(t);
    // A run saved halfway resumes as a rush, without offline progress.
    const h = Game.load(JSON.parse(JSON.stringify(Game.dailyRun(20000).serialize(0))), 3600e3);
    expect(h.daily).toBe(20000);
    expect(h.away).toBeNull();
  });
});

describe("blueprints", () => {
  function factory(): Game {
    const g = new Game();
    g.maxLevel = 30;
    const hub = g.hubEnt();
    const x = hub.x - 8, y = hub.y + 4;
    put(g, B.belt, x, y, 1);
    put(g, B.belt, x + 1, y, 1);
    const sm = put(g, B.smelter, x + 2, y, 1);
    g.setRecipe(sm, recipe("copper_ingot"));
    const so = put(g, B.sorter, x + 3, y, 1);
    so.filter = I.gear;
    put(g, B.pipe, x, y + 1);
    put(g, B.tank, x + 1, y + 1);
    put(g, B.solar, x + 2, y + 1);
    return g;
  }

  it("copies an area, turns it and writes it as text", () => {
    const g = factory(), hub = g.hubEnt();
    const bp = capture(g, hub.x - 12, hub.y + 2, hub.x - 4, hub.y + 8)!;
    expect(bp.w).toBe(4);
    expect(bp.h).toBe(3);
    expect(bp.e.length).toBe(5);
    expect(bp.p.length).toBe(2);
    expect(JSON.stringify(rotate(bp, 4))).toBe(JSON.stringify(bp));
    const r = rotate(bp, 1);
    expect([r.w, r.h]).toEqual([3, 4]);
    expect(decode(encode(bp))).toEqual(bp);
    expect(capture(g, hub.x - 30, hub.y - 30, hub.x - 25, hub.y - 25)).toBeNull();
    // The hub itself is never copied.
    expect(capture(g, hub.x, hub.y, hub.x + 2, hub.y + 2)).toBeNull();
  });

  it("refuses broken or hostile text", () => {
    expect(decode("nonsense")).toBeNull();
    expect(decode(JSON.stringify({ w: 500, h: 1, e: [[0, 0, 0, 0, -1]] }))).toBeNull();
    expect(decode(JSON.stringify({ w: 2, h: 2, e: [[B.hub, 0, 0, 0, -1]] }))).toBeNull();
    const d = decode(JSON.stringify({ w: 2, h: 2, e: [[B.belt, 0, 0, 1, -1], [B.belt, 5, 5, 1, -1], [999, 0, 1, 0, 0], ["x"]], p: [[B.pipe, 1, 1]], f: [[0, 0], [9, 9]] }))!;
    expect(d.e).toEqual([[B.belt, 0, 0, 1, -1]]);
    expect(d.f).toEqual([[0, 0]]);
  });

  it("builds a copy elsewhere, turned, with recipes and filters", () => {
    const g = factory(), hub = g.hubEnt();
    const bp = rotate(capture(g, hub.x - 12, hub.y + 2, hub.x - 4, hub.y + 8)!, 1);
    const ox = hub.x + 5, oy = hub.y - 10;
    const r = paste(g, bp, ox, oy);
    expect(r).toEqual({ placed: 7, total: 7 });
    // Turned a quarter clockwise: the row of belts now runs down a column, facing down.
    const sm = g.ents.find((e) => e.t === B.smelter && e.x >= ox)!;
    expect(sm.recipe).toBe(recipe("copper_ingot"));
    expect(sm.dir).toBe(2);
    expect(g.ents.find((e) => e.t === B.sorter && e.x >= ox)!.filter).toBe(I.gear);
    expect(g.at(sm.x, sm.y - 2)!.dir).toBe(2);
    // Building it again on the same spot finds it all there.
    expect(paste(g, bp, ox, oy)).toEqual({ placed: 7, total: 7 });
    expect(g.ents.filter((e) => e.t === B.smelter).length).toBe(2);
  });
});
