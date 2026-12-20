# Fabric

An endless pixel-art factory game for [Toki](https://www.playtoki.app/): mine an asteroid field, lay belts,
smelt, assemble, pipe fluids, launch payloads. Touch-first, also plays with mouse and keyboard. English and German.

- **Endless:** 20 hand-made levels, then generated ones forever; six upgrade tracks; an infinite generated map;
  relocation to a fresh site with permanent beacons; offline progress.
- **The gas giant station** (cleared at level 15): a second site with no rock. Decks cost deck plates and must join
  the station; gas harvesters pump the band of gas under their deck (methane, hydrogen, ammonia, helium-3 far out);
  sky nets, crackers, synthesizers, compressors and storm turbines. Ten station orders, then generated ones; every
  fifth pays a beacon. Travel between the sites from the menu: the site left behind keeps delivering like an
  offline factory. Buildings with nothing to work on above the giant are left out of its build menus.
- **Megaprojects:** the space elevator (level 16) and the orbital ring (level 20) on asteroids, the star lifter
  (station order 10) on the station. 4×4 buildings fed by belts stage by stage; each stage pays cores, a finished one
  beacons and a lasting bonus. Their progress belongs to the player: it survives removal, saving and relocation.
- **Blueprints:** copy an area (Plans, or C), keep up to 24 in a library (they come along when relocating), build them
  again turned any way, publish them on Toki and build, report or take down published ones.
- **Daily rush:** ten minutes of play on a fresh site that is the same for everyone each UTC day (everything up to
  level 10 cleared, no upgrades), scored by the worth delivered; one good counts triple.
- **Content:** 48 buildings, 49 goods, 8 fluids.
- **No engine:** TypeScript and Canvas 2D. All art is drawn in code from one palette; sounds are synthesised.

## Run

```bash
npm install
```

```bash
npm run dev
```

```bash
npm test
```

```bash
npm run build
```

The build lands in `dist/` with relative paths, so it runs from any folder.

## Publish on Toki

`toki.json` at the root fills in the game's page (title, texts, cover, screenshots, achievements, lists, creations)
and points Toki at the built `dist/` folder. Every push to `main` is built and uploaded by `.github/workflows/toki.yml`
(`toki-upload.mjs --build`). Bump `version` and rewrite `update_title` and `notes` when there is something new.

What the game sends to Toki, through `window.toki` when it exists (`src/toki.ts`):

| Call | When |
| --- | --- |
| `toki.score(level)` | An asteroid level is completed: the highest level ever reached (main list). |
| `toki.score(output, "output")` | A new best output per minute: the worth of everything delivered to the hub in a minute. |
| `toki.score(order, "station")` | A station order is completed: the highest station order. |
| `toki.score(worth, "daily")` | A daily rush ends: the worth delivered (a daily list, today's best per player). |
| `toki.score(beacons, "beacons")` | Beacons change (relocating, every fifth station order, a finished megaproject) and at start. |
| `toki.achievement(id)` | An achievement from `toki.json` is earned (ids in `ACHIEVEMENTS` in `src/defs.ts`). |
| `toki.event(name)` | A stats moment, see below. |
| `toki.share` / `creations` / `creation` / `unshare` / `report` | Blueprints: publish, browse, open, take down, report. |
| `toki.onShare` / `onCreation` | "Publish" shows only when sharing is ready; a blueprint opened from Toki's page is taken in hand. |

Stats moments (`toki.event`):

| Name | Moment |
| --- | --- |
| `game-started` | A new player starts a fresh factory. |
| `tut-drill`, `tut-belt`, `tut-smelter` | Steps of the level 1 walkthrough done. |
| `first-delivery` | The first item reaches the hub. |
| `level-2`, `level-5`, `level-10`, `level-15`, `level-20` | An asteroid level reached for the first time. |
| `relocated` | The player relocated to a fresh site. |
| `station-reached`, `station-5` | First arrival at the gas giant station; station order 5 reached. |
| `mega-stage`, `mega-done` | A megaproject stage built; a megaproject finished. |
| `blueprint-saved`, `blueprint-published`, `blueprint-used` | A blueprint saved; published on Toki; one by another player built. |
| `daily-played`, `daily-finished` | A daily rush started; played to the end. |

Saves live in `localStorage` (`fabric-save` the asteroid site, `fabric-station` the station, `fabric-daily` today's
rush, `fabric-blueprints` the library, `fabric-settings`), which Toki's script syncs by itself. Saves from 1.0 have no
`site` field and load as asteroid sites.

## Where things are

| File | What |
| --- | --- |
| `src/defs.ts` | Items, buildings, recipes, levels, station orders, megaprojects, upgrades, the daily rush: the content tables. |
| `src/world.ts` | The generated asteroid field, and the gas giant's bands. |
| `src/sim.ts` | The simulation: belts, machines, pipes, power, levels, megaprojects, the daily rush, saving. No DOM, covered by `tests/`. |
| `src/blueprint.ts` | Blueprints: copy an area, turn it, read and write it as text, build it, draw its picture. |
| `src/plans.ts` | The blueprint library in `localStorage` and publishing on Toki. |
| `src/guide.ts` | Walkthroughs: level 1, hints for level 2 and the station's first order (buttons, markers, belt path). |
| `src/sprites.ts` | The pixel art. |
| `src/render.ts` | The canvas renderer: lighting, particles, effects. |
| `src/ui.ts`, `src/style.css` | The HUD. |
| `src/main.ts` | Loop, input, feedback, saving, travelling between sites, the daily rush, calls to Toki. |
| `src/i18n.ts` | English and German texts. |
