# eCasa — pilotage thermique local

## Goal
Self-hosted Python web app (PWA) driving Atlantic/Cozytouch heating + AC, Schneider
Wiser, Daikin/Bosch/Netatmo/Mitsubishi/Frisquet, weekly schedule (weeks A/B), Pronote
import, energy stats, logs and backup. Runs on a Raspberry Pi next to the house.

## Stack
- Backend: Python 3 stdlib only (`python -m ecasa.main`), 2 optional deps (pronotepy, Bosch cert).
- Front-end: vanilla JS PWA in `web/` (service worker, no build step).
- Deploy: systemd unit `systemd/ecasa.service`, install via `install-pi.sh`.
- Remote: GitHub `https://github.com/shervet/ecasa.git`, branch `main`.

## Layout
- `ecasa/` — main.py (HTTP server + API), engine.py (control loop), storage.py (RAM state,
  debounced `data/state.json`, 15-min buckets → `data/history/`), energy/stats/pronote/connectors.
- `web/` — index.html, css/, js/, sw.js.
- `docs/` — installation, configuration, api, depannage, pronote, equipements.
- `tests/` — unittest suite.
- `config.json` — secrets + runtime settings (port 8780, host 0.0.0.0). Never commit.

## Commands
- Local run (Windows): `run.bat` / `stop.bat` — **never run locally**: `config.json` has
  `mock: false`, it would drive the real devices.
- Tests: `python -m unittest discover` / `.venv/Scripts/python.exe -m pytest tests/`
- Syntax gate: `python -m compileall -q ecasa`
- Pi: `sudo systemctl restart ecasa` · `journalctl -u ecasa -n 50 --no-pager`
- Deploy: `git pull` + restart (or `POST /api/update/apply` when the app is up).
- Health: `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8780/api/health`

## Instances
- Live Pi: `http://192.168.8.133:8780` (was 192.168.8.132 — DHCP change), code at
  `/home/admin/ecasa`, systemd user `admin`.
- Active Windows work copy: `C:\HAL\Mes Projets\ecasa`.
- `C:\HAL\ecasa` is a STALE clone (28 Nov 2026) — do not deploy from it.

## Decisions
- 2026-12-01: Reverted commit `b25c1b5` ("OCDevFree: Fix memory graph issue") — it pasted 19
  comment/code lines dedented to class level inside `MemoryStore.add_sample()`, producing
  `IndentationError: expected an indented block after function definition on line 1339`.
  `ecasa.main` imports `storage` at module load → crash loop every 5 s, port 8780 dead.
  The patch was also a semantic no-op. Fix commit `32ee46e` restores blob `cb379e2`.
- Verification rule adopted: an AI-generated patch to `ecasa/` must pass
  `python -m compileall -q ecasa` **before** commit; `git pull` on the Pi makes any syntax
  error a hard outage (no partial start, no web UI to roll back).
- 2026-12-04: Temperature-based color zones for planning. Added `tempColor()` function in
  `web/js/utils.js` to return pastel colors based on temperature thresholds (≤17°C = cool blue,
  >17°C = warm orange, off = faint gray). Updated `planning.js` to use `tempColor(slot.temp)`
  instead of `modeColor(slot.mode)` for slot background colors. Removed unused `modeColor`
  import.
- 2026-12-06: Added the Frisquet connector (`fcutappli.frisquet.com/api/v1`, unofficial mobile
  API): e-mail/password + optional site index, read zones via `/sites/{id}`, orders via
  `/ordres/{id}` (`SELECTEUR_Z*`, `CONS_CONF_Z*`). Connectors are now inactive by default
  (`enabled = "0"`), and `load_config()` merges new connector defaults without overwriting
  stored brands. `ecasa/storage.py` local changes from another session (`energy-*.jsonl`
  per-month files) were discarded in favour of `origin/main` (`2c5ce2b`): they were
  incompatible with the committed `/api/energy/history` reader of `data/history/energy.jsonl`.
- 2026-12-15: Sant? > m?moire eCasa. Regression suivie: refactor lineChart() a casse les labels X stats (`||`) puis un rendu fragile; fix en rendant le chemin indexe par defaut strictement retrocompatible et en isolant le mode temporel (`xs`/`xTicks`) + splitLabel `||`/`|`. sw ecasa-v129. Le graphique lisait `/api/stats/memory-realtime` (60 points m?moire vive = 1 h) donc restait bloqu? sur la derni?re heure malgr? le filtre 7 jours. Fix: la page lit `/api/stats/memory?days=7` (historique persistant, seaux 15 min, 180 j), repli temps r?el si vide. Axe X proportionnel au temps avec graduations auto (30 min -> 1/2/3/6/12/24 h, align?es minuit local). eCasa en Mo (axe gauche), RAM syst?me en % (axe droit). `/api/stats/memory?days=N` = vraie fen?tre glissante N x 24 h (plus N dates calendaires). sw `ecasa-v127`. Tests: `test_memory_days_window_is_rolling_not_calendar`, `test_memory_days_defaults_to_seven_and_clamps`.
- 2026-12-06: Room settings now expose a **single** toggle ("Courbe de chauffe & préchauffage
  intelligent") that writes both room flags (`heating_curve` and `preheat`) in one `PUT
  /api/rooms/{id}`. Legacy rooms with only one flag set display the toggle as on; the next
  change aligns both. Backend API still accepts the two flags separately (engine/tests rely on
  `preheat` alone).
- 2026-12-08: Fixed "Non attribué" in Wiser heating consumption graph. Root causes:
  - **Legacy records** in `energy.jsonl` predate the `"r"` (room_id) field; the attribution logic used the actuator id `d` as a room id — wrong because actuator 3 → room 2, 6 → room 3.
  - **Missing `wiser_room_id` refresh**: existing devices not updated when the Hub's room mapping changed.
  - **No persistent actuator map**: the runtime `wiser_actuator_rooms` was lost on restart.
  Fix: new `Engine.wiser_actuator_rooms` (runtime) + `Device["wiser_actuator_ids"]` (persistent) enable correct backfill of legacy records via actuator→room lookup. Tests added for legacy attribution (actuator `d` → room) and device sync on poll.
- 2026-12-08: Fixed themed button hover colors. Added `--primary-strong` and `--primary-soft` values for each predefined theme color (slate, ocean, sunrise, forest, pink) so buttons maintain visual consistency on hover instead of using default dark theme colors.

- 2026-12-18: Wiser heating consumption missing for the Salon — diagnosed and
  signalised, not a code bug. Live check (Pi + hub `192.168.8.240`): all 730
  lines of `data/history/energy.jsonl` come from actuator **6** (Chambre Hugo);
  actuators **1 (Salon)**, **3 (Chambre)** and **7 (Bureau)** have published a
  `CurrentSummationDelivered` that never moves (Salon stuck at 13 409 227 for
  11 days while the hub reported 79–83 % demand and output `On`). eCasa only
  records positive deltas, so those rooms could never appear. Actuator→room
  mapping and `/api/energy/history` attribution verified correct. Added:
  `pieces_status` in `/api/energy/history` (`ok`/`stale`/`no_meter`/`idle`),
  `wiser_status.stale_actuators` in `/api/state`, and per-room badges under the
  Wiser chart. `get_rooms()` now exposes `output_on`/`demand_percent` so a
  frost-protection room (counter legitimately still) is not reported. Salon
  heating is mostly carried by the Atlantic clim, which no Wiser actuator
  meters. Hardware follow-up remains on the user side (relay/app Wiser).

## Known issues
- Frisquet connector is **beta**: the cloud API is unofficial and was not validated against a
  real Frisquet Connect account. Keep it disabled until tested; `Synchroniser`/`Tester` only
  run when the brand switch is on.
- Memory graph samples go through `add_sample(0, mem%, rssMB)` and still honour the 15 s
  `min_interval`; `d32940a6` did not actually remove that limit.
- Pi IP is DHCP-assigned (`.132` → `.133`). Android source is already correct:
  `ecasa-app/app/build.gradle.kts` `ECASA_LAN_URL` defaults to `http://192.168.8.133:8780`
  (overridable with `-PecasaLanUrl=…`), and the 28/11 build (versionCode 12, v0.4.7) embeds
  `.133` (verified by dex scan; `.132` absent). **But** the delivered copy
  `C:\HAL\workspace\ecasa-app-0.4.7.apk` is the 23/11 build and still embeds `.132` — it was
  never refreshed from `ecasa-app/app/build/outputs/apk/debug/`. `ecasa-app-apk\` also holds
  stale artifacts (20/11, 14/11).
- `C:\HAL\Mes Projets\ecasa-app` is owned by user `Seb`, so git refuses to operate as `Admin`
  ("dubious ownership"): needs `git config --global --add safe.directory 'C:/HAL/Mes Projets/ecasa-app'`.

## Incident log
- 2026-12-01 13:05 — Outage closed. Pi pulled `32ee46e`; service auto-restarted
  (`Restart=always`). Verified from the dev machine: `/api/health` 200, `/api/system/health`
  `ok:true` pid 2752 `mock:false`, `engine_enabled=1` presence=present week=A,
  `status.last_poll=13:05:07` no error, 5 devices reporting real temperatures,
  `sw.js` VERSION `ecasa-v120`. Downtime ≈ 12:48 → 13:05 (crash loop, restart counter 153+).

## Next steps
- Consider moving the memory-graph fix into `_record_memory` (engine.py) instead of
  loosening `add_sample()` semantics.
- Add a pre-commit/CI gate running `compileall` + unittest on push.
