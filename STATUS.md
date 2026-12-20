# STATUS.md — Las Piñas 3D Sandbox Live Scoreboard & Gate Ledger

| Field | Value |
|---|---|
| Current pass | Pass 1 COMPLETE |
| Next pass | Pass 2 NOT STARTED (`127.0.0.1:3002`) |
| Package manager | `npm` (viewer) + `.venv` pip (baker) |
| Repository root | `C:\Projects\las-pinas-3d-sandbox` |
| Last updated | 2026-12-20 |

## Section 1 — Roadmap and Port Allocation

| Pass | Port | Theme | Primary deliverables | Exit gates |
|---|---|---|---|---|
| Pass 0 | — | Documentation, coordinate contract, schemas, roadmap | `.gitattributes`, `.gitignore`, `ARCHITECTHANDOFF.md`, `HANDOFF.md`, `STATUS.md`, `PRD.md` | Zero app scaffold; Sections A–E present; zero placeholders; LF endings; 14 skills unchanged; port `3001` `http=000`; baseline commit |
| Pass 1 | `3001` | Scaffold, reversible projection, baseline viewer | Vite + strict TS + Three.js `r186+` + Vitest + Playwright + ESLint; `projection.ts`; `theme.ts`; `world.ts`; `src/types/world.ts`; `/public/world/fixture-dev/`; baseline terrain mesh + corner HUD | `tsc`, `vitest`, `eslint --max-warnings=0`, `build`, Playwright smoke green; zero console errors; port teardown `http=000` |
| Pass 2 | `3002` | Local Python Geospatial Baker | `baker/` in `.venv`; injectable offline HTTP adapter; offline `pytest`; live bake of `3 × 3` Las Piñas pilot slice into `/public/world/pilot/` | Offline `pytest` green; pilot bake green; manifest + 9 chunk folders present; port teardown `http=000` |
| Pass 3 | `3003` | Procedural building engine & facade atlas | Chunk-merged `BufferGeometry` (`<= 3` draws/chunk); concave polygons with holes; 4 archetypes; pitched + flat satellite roofs; facade atlas; AO; foundation skirts | All 4 archetypes render; building draw calls within budget; `tsc`/`vitest`/`eslint`/`build` green; port teardown `http=000` |
| Pass 4 | `3004` | Vegetation instancing, water & atmosphere | 3 tree `InstancedMesh` kinds; animated water shader; sky dome; sun + shadows; Time-of-Day slider and presets; `FogExp2`; `ACESFilmicToneMapping` | Trees instanced; water animates; presets change lighting; total draw calls `<= 65`; checks green; port teardown `http=000` |
| Pass 5 | `3005` | Dual camera controls, complete HUD & visual alignment | Orbit `MapControls` + `FreeFlyController`; 4 landmark presets; layer toggles; telemetry drawer; `start-las-pinas-sandbox.bat`; Playwright top-down + 45° screenshots | Visual alignment confirmed by Xavi; zero console errors; telemetry live; `.bat` works; all checks green; port teardown `http=000` |
| Pass 6 | `3006` | Full Las Piñas City streaming (unlocked after Pass 5 sign-off) | ~33 km² dynamic chunk streamer with LRU GPU disposal; CAVITEX/river bridges; streetlamps; rooftop HVAC/water tanks; night glowing windows | Draw calls and GPU memory bounded; LRU disposal verified; checks green; port teardown `http=000` |

## Section 2 — Pass Log

| Pass | Status | Date | Port | Evidence / notes |
|---|---|---|---|---|
| Pre-Pass 0 | COMPLETE | 2026-12-20 | — | Workspace created, Git `main` with LF, 14 skills installed and verified in both `.agents/skills` and `.claude/skills` |
| Pass 0 | COMPLETE | 2026-12-20 | — | Six docs/config files created; Gates 1–6 passed; baseline commit on `main` |
| Pass 1 | COMPLETE | 2026-12-20 | `3001` | Vite + Three.js 0.186.1 scaffold, projection, fixture chunk, baseline terrain + HUD; all gates green; port torn down |
| Pass 2 | NOT STARTED | — | `3002` | Pending Xavi sign-off on Pass 1 |
| Pass 3 | NOT STARTED | — | `3003` | Pending Pass 2 sign-off |
| Pass 4 | NOT STARTED | — | `3004` | Pending Pass 3 sign-off |
| Pass 5 | NOT STARTED | — | `3005` | Pending Pass 4 sign-off |
| Pass 6 | NOT STARTED | — | `3006` | Pending Pass 5 sign-off |

## Section 3 — Pass 0 Verification Evidence

Recorded from verifier runs on 2026-12-20 in `/c/Projects/las-pinas-3d-sandbox`.

| Gate | Check | Result |
|---|---|---|
| Gate 1 | Zero application files: `package.json`, `tsconfig.json`, `vite.config.ts`, `src`, `baker`, `public`, `tests` | All `CLEAN_ABSENT` (none exist) |
| Gate 2 | Sections A–E headings in `ARCHITECTHANDOFF.md` | `## Section A` through `## Section E` all present |
| Gate 3 | Placeholder marker scan (unfinished-work keywords and fill markers) in the 4 `.md` files | `ZERO_PLACEHOLDERS_CONFIRMED` |
| Gate 4 | LF line endings (zero `\r` bytes) in all 6 created files | `BAD_CRLF: []` |
| Gate 5 | `.agents/skills` count 14; zero `.tmp-*` or `*.tmp.*` artifacts | `SKILLS_COUNT=14`; no temp artifacts |
| Gate 6 | Port `127.0.0.1:3001` free | `http=000` |
| Commit | Baseline commit on `main`, message `chore(pass-0): lock architecture docs, schemas, and verified skill inventory` | Created; baseline commit SHA `d3cf748` |
| Scope | `.agents/**`, `.claude/**`, `skills-lock.json` untouched by Pass 0 edits | Confirmed |

Pass 0 is signed off for commit. Pass 1 is locked until Xavi signs off.

## Section 4 — Pass 1 Verification Evidence

Recorded from verifier runs on 2026-12-20 in `/c/Projects/las-pinas-3d-sandbox`.

| Gate | Check | Result |
|---|---|---|
| Gate 1 | Three.js version `>= 0.186.0`; npm lockfile hygiene | `0.186.1`; `package-lock.json` present; `LOCKFILE_HYGIENE_OK` |
| Gate 2 | `npx tsc --noEmit` | exit 0 |
| Gate 2 | `npm run lint` (`eslint --max-warnings=0`) | exit 0 |
| Gate 2 | `npm test` (`vitest run`) | 3 files, 25/25 tests passed, exit 0 |
| Gate 2 | `npm run build` (`tsc --noEmit && vite build`) | exit 0; `dist/index.html` + CSS + JS emitted (Vite 8.4.4) |
| Gate 3 | `npm run test:e2e` (Playwright Chromium, `127.0.0.1:3001`) | 1/1 passed, exit 0; zero console errors; zero page errors; `drawCalls=1`, `triangles=2048`, `activeChunks=["c_0_0"]`, `threeRevision="186"`; screenshot `test-results/pass1-fixture-terrain.png` decoded and confirmed non-uniform rendered pixels |
| Gate 4 | Raw hex sweep in `src/` outside `theme.ts` | `HEX_SWEEP_CLEAN` |
| Gate 4 | Lowercase `public/**` | `BAD_PUBLIC_CASE: []`, exit 0 |
| Gate 4 | Temp artifacts `.tmp-*` / `*.tmp.*` | none found |
| Gate 5 | Port `127.0.0.1:3001` teardown | `http=000` |
| Commit | Baseline commit on `main`, message `feat(pass-1): scaffold vite threejs viewer, geo projection, and fixture terrain` | Created; see `git log -n 2 --oneline` |

Pass 1 is complete and ready for Xavi sign-off. Pass 2 is locked until sign-off.

### Pass 1 fixes during verification

- Added `src/vite-env.d.ts` (`vite/client` reference) so the CSS side-effect import typechecks.
- Added `/* global document */` to `scripts/generate-fixture.mjs` because `drawSatelliteTile` runs inside the browser page.
- Normalized `-0` to `+0` in `latLonToLocal` for canonical on-axis results.
- Projection scale test now checks the `cos(lat)` formula (`107,806.81 m/deg`) and stays within 1 m of the approximated document value.
