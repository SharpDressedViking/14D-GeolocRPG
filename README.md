# Urban Quest

A satirical, GPS-based, turn-based urban RPG for the mobile browser. Your neighbourhood is the dungeon;
real places from OpenStreetMap become Taverns, Alchemists and Guilds. Enemies wander the map (walk close and
tap one to fight), and every day new Hostile Zones appear: mini-dungeons of 3 waves ending with a boss and a chest.

## Run

```sh
npm ci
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

## Release chain (DES-51, DES-52, DES-58)

A single GitHub Actions workflow (`.github/workflows/release.yml`) builds and verifies everything:

1. `regole`: `npm run check`, `npm test`
2. `simulazioni`: downloads the previous `balance.json` (`balance-report`) from `main` when available, runs `npm run test:balance`, uploads `balance.json` as `balance-report`, and writes the DES-65 report summary to `$GITHUB_STEP_SUMMARY` (never blocks `pubblica`)
3. `web`: `npm run build`, `npm run test:tools`, `npm run check:dist`, `npm run test:ui` (produces the single `dist` artifact)
4. `apk` (depends on `web`): syncs that `dist` into Android, builds the release APK (or the side-by-side `.prova` debug APK on pull requests / non-`main` runs without reading the signing key), and runs `npm run check:apk` on both (`--prova` for the `.prova` APK)
5. `nativo` (depends on `web`): downloads the `dist` artifact, runs `npx cap sync android`, and executes instrumented `BackupFilePlugin` tests on API 26 and 29 emulators (always on PRs; on `main` only when `native` hash changed or the published `update.json` cannot be read)
6. `pubblica` (depends on all except `simulazioni`, `main` only): runs `scripts/publish.mjs` (`pre-site` and `verify-site`, sharing the same DES-52 code path as `runPublish`) — validates its own `update.json`, reads the published `update.json` (HTTP 200 valid → its numbers, HTTP 404 → `0`, any other status, timeout > 20 s, non-JSON, or missing/invalid field → retried 2 more times at 10 s intervals, then fails), checks `release`/`save` monotonicity and rejects `native: "dev"`, uploads and re-downloads the APK to verify its SHA-256, deploys the site (`dist` + `web-bundle.zip` + `update.json`), and polls `update.json` for up to 10 minutes without aborting on transient network or read errors.

All CI jobs use Node 24, `npm ci`, and `CAP_TELEMETRY_DISABLED=1`; `apk` and `nativo` also use Java 21 Temurin.

## Rollback (DES-56)

Rollback always moves forward: commit a revert of the faulty change, let it pass the full `.github/workflows/release.yml` chain, and publish with a higher `release` number. If the faulty release bumped `SAVE_VERSION`, the revert must keep that `SAVE_VERSION` and its migration — `scripts/publish.mjs` rejects any publish where `save` decreases (INV-25).

While a faulty version is out:
- if the web bundle fails to boot, the updater rolls back automatically after 15 s (DES-29, DES-34);
- if it boots and corrupts a save, internal copies and the external backup file protect the player (DES-8, DES-10);
- if the native shell itself is faulty, there is no automatic rollback and a new APK must be installed manually.

Map data © OpenStreetMap contributors. Places via the Overpass API.
