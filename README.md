# Urban Quest

A satirical, GPS-based, turn-based urban RPG for the mobile browser. Your neighbourhood is the dungeon;
real places from OpenStreetMap become Taverns, Alchemists and Guilds. Enemies wander the map (walk close and
tap one to fight), and every day new Hostile Zones appear: mini-dungeons of 3 waves ending with a boss and a chest.

## Run

```sh
npm install
npm run dev      # dev server (use --host to reach it from a phone on the same network)
npm test         # game-logic tests (+ a balance report)
npm run build    # static build in dist/
```

The browser only gives GPS on HTTPS (or localhost). Elsewhere, use **Menu → Debug mode**: tap the map to
teleport, hold the arrows to walk (1×/5×/20×), and use the debug buttons (force fight, fake places, +coins, +XP…).

## Layout

- `src/data/` – classes, abilities, enemies, items, places, travel events, quest texts
- `src/character.ts`, `combat.ts`, `walk.ts`, `quests.ts`, `state.ts`, `pois.ts` – game logic, no DOM
- `src/app.ts` – controller (GPS → walk → encounters/places → UI)
- `src/ui/` – map (Leaflet), HUD, combat screen, panels, debug pad
- `src/i18n/` – translations (Menu → Language). The code stays in English; `src/i18n/it/*.txt` maps each English text
  (`< English`) to Italian (`> Italiano`), with `{0}` placeholders for the parts that change. Text is translated when it
  reaches the screen (`h()`, `toast()`), so saved quests and logs switch language too.
- `tests/` – Vitest

## Offline

The production build registers a service worker (`sw/sw.js`, filled in by the plugin in `vite.config.ts`):
the game shell is precached, map tiles you have seen are cached (up to ~2500, refreshed after 7 days, a grey
tile when offline and missing), and places fall back to the last Overpass result (`src/pois.ts`). Without a
connection the game keeps running on cached data and shows a small 📴 banner. Not used inside Capacitor.

Map data © OpenStreetMap contributors. Places via the Overpass API.
