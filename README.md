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
- `tests/` – Vitest

Map data © OpenStreetMap contributors. Places via the Overpass API.
