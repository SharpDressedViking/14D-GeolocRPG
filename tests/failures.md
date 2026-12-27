# Failures Matrix (DES-70)

Every failure declared in D1, D3, and D5 mapped to its automated test file and test name.

| Service | Failure case | Level 2/3 test | Level 5 test (`tests/ui/failures.spec.ts`) |
| :--- | :--- | :--- | :--- |
| Luoghi e strade | HTTP 429 | `tests/services/overpass.test.ts` — `backs off 1, 2, 5, 10, 15 min for places` | — |
| Luoghi e strade | HTTP 504 | `tests/services/overpass.test.ts` — `backs off 1, 2, 5, 10, 15 min for places` | — |
| Luoghi e strade | No response for 20 s (timeout) | `tests/services/overpass.test.ts` — `rejects with each of the four reasons` | — |
| Luoghi e strade | HTML with HTTP 200 | `tests/services/overpass.test.ts` — `rejects with each of the four reasons` | — |
| Luoghi e strade | `remark` error | `tests/services/overpass.test.ts` — `rejects with each of the four reasons` | — |
| Luoghi e strade | Offline / no network | `tests/services/retry.test.ts` — `rejects with offline when navigator.onLine is false` | `Overpass offline shows offline/no-places state cleanly` |
| Luoghi e strade | Response after moving > 300 m | `tests/services/late.test.ts` — `roads response for a centre > 300 m away enters cache only` | — |
| Riquadri | HTTP 403 | `tests/ui/failures.spec.ts` — `Map tile HTTP 403 does not crash the app` | `Map tile HTTP 403 does not crash the app` |
| Posizione | Permission denied | `tests/services/gps.test.ts` — `reports denied when permission is refused` | `GPS permission denied shows denied status on HUD` |
| Posizione | Location turned off / unavailable | `tests/services/gps.test.ts` — `reports unavailable on location-off or timeout` | — |
| Posizione | Timeout | `tests/services/gps.test.ts` — `reports unavailable on location-off or timeout` | — |
| Posizione | Accuracy 200 m | `tests/services/gps.test.ts` — `passes DES-28 options including interval` | — |
| Posizione | Position after `stop()` | `tests/services/gps.test.ts` — `delivers no position after stop(), even if watch fires` | — |
| Aggiornamento | Offline / no network | `tests/services/update.test.ts` — `row 1: release <= local.release does nothing` | — |
| Aggiornamento | Invalid response | `tests/services/update.test.ts` — `localBuild returns web from version.json or dev` | — |
| Aggiornamento | Different `sha256` | `tests/services/update.test.ts` — `discards zip when sha256 is missing or invalid` | — |
| Aggiornamento | `release` <= local | `tests/services/update.test.ts` — `row 1: release <= local.release does nothing` | — |
| Aggiornamento | Different `native` | `tests/services/update.test.ts` — `row 2: different native proposes APK without downloading` | `Update with different native version proposes APK` |
| Aggiornamento | Version tried and did not start | `tests/services/update.test.ts` — `does not re-download a version that was already tried` | — |
| File esterno | `permission` | `tests/services/backup.test.ts` — `maps each DES-30 error code: permission, space, io` | `Backup permission denied is handled cleanly without crashing` |
| File esterno | `space` | `tests/services/backup.test.ts` — `maps each DES-30 error code: permission, space, io` | — |
| File esterno | `io` | `tests/services/backup.test.ts` — `maps each DES-30 error code: permission, space, io` | — |
| File esterno | Second request during the first | `tests/services/backup.test.ts` — `calls BackupFile.write with DES-10 name and rejects concurrent` | — |
| Archivio | Write refused once and always | `tests/services/saves.test.ts` — `replaceCurrent returns false for invalid or locked save` | `Storage write refused sets save warning indicator without crashing` |
| Archivio | Read refused | `tests/services/storage.test.ts` — `behaves as absent and does not write when storage is unreadable` | — |
| Archivio | Copy read back different | `tests/services/copies.test.ts` — `INV-5: copy text is character-for-character identical` | — |
| Testi importati | Every DES-50 row | `tests/services/read-save.test.ts` — `DES-50: drops unknown/invalid inventory`, `DES-50: drops invalid spawns and zones`, `DES-50: sets invalid lastPos to null` | — |
| Testi importati | Name `<img src=x onerror=…>` | `tests/services/read-save.test.ts` — `returns unreadable for missing/invalid JSON` | `INV-21: XSS payload in imported player name and place name is rendered as plain text` |
| Orologio | 1 hour and 1 day backward (every DES-49 row) | `tests/rules/clock.test.ts` — `clamps every DES-49 field when clock moves backward` | — |
