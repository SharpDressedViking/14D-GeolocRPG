# Failures Matrix (DES-70)

Every failure declared in D1, D3, and D5 mapped to its automated test file and test name.

| Service | Failure case | Level 2/3 test | Level 5 test (`tests/ui/failures.spec.ts`) |
| :--- | :--- | :--- | :--- |
| Luoghi e strade | HTTP 429 | `tests/services/overpass.test.ts` — `backs off 1, 2, 5, 10, 15 min for places and 5 min for roads separately` | — |
| Luoghi e strade | HTTP 504 | `tests/services/overpass.test.ts` — `rejects HTTP 504 with reason failed and advances backoff` | — |
| Luoghi e strade | No response for 20 s (timeout) | `tests/services/overpass.test.ts` — `aborts a hung server after 20 s and tries the next server` | — |
| Luoghi e strade | HTML with HTTP 200 | `tests/services/overpass.test.ts` — `treats HTML response with HTTP 200 as failed` | — |
| Luoghi e strade | `remark` error | `tests/services/overpass.test.ts` — `rejects with each of the four reasons: offline, waiting, failed, stopped` | — |
| Luoghi e strade | Offline / no network | `tests/services/retry.test.ts` — `rejects with offline when navigator.onLine is false without hitting fetch` | `Overpass offline shows offline/no-places state cleanly` |
| Luoghi e strade | Response after moving > 300 m | `tests/services/late.test.ts` — `roads response for a centre > 300 m away enters cache but does not replace live road index` | — |
| Riquadri | HTTP 403 | `tests/ui/failures.spec.ts` — `Map tile HTTP 403 does not crash the app` | `Map tile HTTP 403 does not crash the app` |
| Posizione | Permission denied | `tests/services/gps.test.ts` — `reports denied when permission is refused` | `GPS permission denied shows denied status on HUD` |
| Posizione | Location turned off / unavailable | `tests/services/gps.test.ts` — `reports unavailable on location-off or timeout and retries after 30 s` | — |
| Posizione | Timeout | `tests/services/gps.test.ts` — `reports unavailable on location-off or timeout and retries after 30 s` | — |
| Posizione | Accuracy 200 m | `tests/services/gps.test.ts` — `passes DES-28 options including interval and minimumUpdateInterval of 2000` | — |
| Posizione | Position after `stop()` | `tests/services/gps.test.ts` — `delivers no position from an active watch callback after stop()` | — |
| Aggiornamento | Offline / no network | `tests/services/update.test.ts` — `reports offline error when navigator.onLine is false during checkForUpdate` | — |
| Aggiornamento | Invalid response | `tests/services/update.test.ts` — `sets error status when update.json response is invalid` | — |
| Aggiornamento | Different `sha256` | `tests/services/update.test.ts` — `discards zip when sha256 is missing or rejected by updater` | — |
| Aggiornamento | `release` <= local | `tests/services/update.test.ts` — `row 1: release <= local.release does nothing (equal and smaller)` | — |
| Aggiornamento | Different `native` | `tests/services/update.test.ts` — `row 2: different native proposes APK without downloading` | `Update with different native version proposes APK` |
| Aggiornamento | Version tried and did not start | `tests/services/update.test.ts` — `does not re-download a version that was already tried and did not start` | — |
| File esterno | `permission` | `tests/services/backup.test.ts` — `maps each DES-30 error code: permission, space, io` | `Backup permission denied is handled cleanly without crashing` |
| File esterno | `space` | `tests/services/backup.test.ts` — `maps each DES-30 error code: permission, space, io` | — |
| File esterno | `io` | `tests/services/backup.test.ts` — `maps each DES-30 error code: permission, space, io` | — |
| File esterno | Second request during the first | `tests/services/backup.test.ts` — `calls BackupFile.write with DES-10 name, external envelope, install, and keep 3` | — |
| Archivio | Write refused once and always | `tests/services/saves.test.ts` — `writeCurrent updates savedAt and returns false on write failure` | `Storage write refused sets save warning indicator without crashing` |
| Archivio | Read refused | `tests/services/storage.test.ts` — `behaves as absent and does not write when localStorage is unreadable` | — |
| Archivio | Copy read back different | `tests/services/copies.test.ts` — `DES-6/INV-2: rejects copy when read-back text differs from written text (R2/R-6)` | — |
| Testi importati | Every DES-50 row | `tests/services/read-save.test.ts` — `DES-50: drops unknown/invalid inventory entries`, `DES-50: drops invalid spawns and zones`, `DES-50: sets invalid lastPos to null and rejects invalid Base coordinates` | — |
| Testi importati | Name `<img src=x onerror=…>` | `tests/services/read-save.test.ts` — `returns unreadable for missing/invalid DES-7 required fields` | `INV-21: XSS payload in imported player name and place name is rendered as plain text` |
| Orologio | 1 hour and 1 day backward (every DES-49 row) | `tests/rules/clock.test.ts` — `clamps every DES-49 field when clock moves 1 hour back`, `clamps every DES-49 field when clock moves 1 day back` | — |
