# Las Piñas 3D Sandbox

An offline Three.js viewer for a baked 3D Las Piñas City pilot slice (SM Southmall, Alabang-Zapote Road, SMDC South Residences, BF Resort and Talon Creek). A local Python baker turns free open geospatial data into static chunk files, and the browser app renders them on `127.0.0.1` with zero runtime internet calls.

## Quick Start

**Windows one-click launcher:** double-click `start-las-pinas-sandbox.bat` in the repository root. It checks `node` and `npm`, runs `npm install` only if `node_modules` is missing, opens `http://127.0.0.1:3012/` in your browser, and keeps the dev server in the foreground. Close the window or press `Ctrl + C` to stop it cleanly.

**Manual start (Git Bash or any terminal):**

```bash
npm install
npm run dev
```

Then open `http://127.0.0.1:3012/`. Append `?world=fixture-dev` for the deterministic one-chunk dev fixture.

## Controls

| Input | Action |
|---|---|
| Left-drag | Orbit mode: pan the map |
| Right-drag | Orbit mode: rotate the camera |
| Mouse wheel | Orbit mode: zoom |
| `F` or the `Orbit` / `Free-Fly` toggle | Switch between orbit and free-fly camera |
| `W` `A` `S` `D` or arrow keys | Free-Fly: move along the camera look direction |
| `Space` / `E` | Free-Fly: ascend |
| `C` / `Q` | Free-Fly: descend (clamped above the terrain) |
| `Shift` | Free-Fly: boost speed |
| Left-click drag on the canvas | Free-Fly: look around (no pointer lock) |
| `1` – `6` or the landmark pills | Fly smoothly to a Las Piñas landmark preset |
| `T` or the `Telemetry` button | Expand or collapse the technical telemetry drawer |
| Time of Day slider and presets | Morning, Midday, Golden Hour, Twilight (`05:30` – `19:30` PHT) |
| Layers toggles | Show or hide Buildings, Roads, Trees, Water, Props, Traffic, Clouds, Shadows |

### Landmark Presets

1. **Overview** — wide scenic oblique over SM Southmall, SMDC South Residences, Pilar Village and rain-tree groves.
2. **SM Southmall** — solar roof, HVAC boxes, entrance arcade and marked parking apron.
3. **South Residences** — mid-level view of the SMDC condo towers and dusk window glow.
4. **Alabang-Zapote** — street-corridor view down the 4-lane arterial with live traffic.
5. **BF Resort** — pastel houses, mixed roofs and subdivision street groves.
6. **Creek & Groves** — carved creek corridor with reflective water and dense banks.

Any manual drag, wheel scroll, or movement key cancels an in-progress fly-to so you stay in control.

## Re-baking the World

The baker runs in the project-local `.venv` (Python 3.14 with `Pillow`, `numpy`, `shapely`, `requests`, optional `duckdb`). It writes static chunk files into `public/world/pilot/` and accepts any bounding box, so new barangays can be baked without changing the viewer contract.

```bash
# Re-bake the Las Piñas pilot slice (3 x 3 chunks, 1.5 km x 1.5 km)
./.venv/Scripts/python.exe -m baker.bake --region pilot --min-lat 14.42606 --min-lon 121.00154 --max-lat 14.43954 --max-lon 121.01546 --out public/world/pilot

# Offline deterministic fixture bake (no network)
./.venv/Scripts/python.exe -m baker.bake --region fixture-dev --min-lat 14.4320 --min-lon 121.0077 --max-lat 14.4336 --max-lon 121.0093 --out public/world/fixture-dev --offline-fixture baker/tests/fixtures/offline_world
```

## Tests and Checks

```bash
npx tsc --noEmit
npm run lint
npm test                       # Vitest unit suite
./.venv/Scripts/python.exe -m pytest baker/tests -q
npm run build
npm run test:e2e               # Playwright WebGL smoke + visual QA on 127.0.0.1:3012
```

All servers bind to `127.0.0.1` only. Playwright runs against the production preview on port `3012` with SwiftShader WebGL.
