# STATUS.md — Las Piñas 3D Sandbox Live Scoreboard & Gate Ledger

| Field | Value |
|---|---|
| Current pass | Pass 4.4 COMPLETE |
| Next pass | Pass 5 NOT STARTED (`127.0.0.1:3012`) |
| Package manager | `npm` (viewer) + `.venv` pip (baker) |
| Repository root | `C:\Projects\las-pinas-3d-sandbox` |
| Last updated | 2026-12-24 |

## Section 1 — Roadmap and Port Allocation

| Pass | Port | Theme | Primary deliverables | Exit gates |
|---|---|---|---|---|
| Pass 0 | — | Documentation, coordinate contract, schemas, roadmap | `.gitattributes`, `.gitignore`, `ARCHITECTHANDOFF.md`, `HANDOFF.md`, `STATUS.md`, `PRD.md` | Zero app scaffold; Sections A–E present; zero placeholders; LF endings; 14 skills unchanged; port `3001` `http=000`; baseline commit |
| Pass 1 | `3001` | Scaffold, reversible projection, baseline viewer | Vite + strict TS + Three.js `r186+` + Vitest + Playwright + ESLint; `projection.ts`; `theme.ts`; `world.ts`; `src/types/world.ts`; `/public/world/fixture-dev/`; baseline terrain mesh + corner HUD | `tsc`, `vitest`, `eslint --max-warnings=0`, `build`, Playwright smoke green; zero console errors; port teardown `http=000` |
| Pass 2 | `3002` | Local Python Geospatial Baker | `baker/` in `.venv`; injectable offline HTTP adapter; offline `pytest`; live bake of `3 × 3` Las Piñas pilot slice into `/public/world/pilot/` | Offline `pytest` green; pilot bake green; manifest + 9 chunk folders present; port teardown `http=000` |
| Pass 2.1 | `3003` | Decimal patch: direct Overture Maps GeoParquet S3/Azure fetch via DuckDB + pilot re-bake | Direct anonymous S3/Azure GeoParquet fetch through DuckDB `httpfs`/`spatial` with `bbox` pushdown and `.bake-cache/` per-bbox cache; WKB concave/hole footprint parsing; OSM-primary IoU merge; re-baked pilot world | Red-before-green offline test; offline `pytest` green; pilot re-bake merged Overture + OSM with `maxSeamDiffM = 0.0` and compact size; all viewer checks green; port teardown `http=000` |
| Pass 3 | `3004` | Procedural building engine & facade atlas | Chunk-merged `BufferGeometry` (`<= 3` draws/chunk); concave polygons with holes; 4 archetypes; pitched + flat satellite roofs; facade atlas; AO; foundation skirts | All 4 archetypes render; building draw calls within budget; `tsc`/`vitest`/`eslint`/`build` green; port teardown `http=000` |
| Pass 3.1 | `3005` | Decimal patch: urban bare-earth terrain smoothing, seamless world-UV mall roofs & large-building polish | `smooth_urban_dem` + merged flat pad leveling on the continuous region DEM; OSM outline/part relation dedupe; large non-residential reclassification; mall height `16–22 m`; crisp light condo palette; world-composite satellite atlas for flat roofs; rooftop HVAC boxes at zero extra draw calls; HUD contrast | Red-before-green tests; `pytest` green; pilot re-bake with `maxSeamDiffM = 0.0` and SM Southmall pad relief `<= 0.5 m`; `tsc`/`vitest`/`eslint`/`build` green; port `3005` torn down (`http=000`) |
| Pass 3.2 | `3006` | PBR building realism: facade/roof maps, eaves, awnings, penthouses | 2048 px facade PBR set (map/bump/roughness) with Band 4 trim swatches; 1024 px pitched-roof PBR set; overhanging pitched roofs with fascia, soffit, gable stucco and ridge caps; parapet coping; commercial strip awnings; condo penthouses and water tanks; mall rooftop HVAC clusters; ±5% house tint | Zero raw hex; tests green; pilot `drawCalls <= 36`, `triangles <= 650000` and `> 199215`; 5 close-up screenshots reviewed; port `3006` torn down (`http=000`) |
| Pass 4 | `3007` | Vegetation instancing, water & atmosphere | 3 tree `InstancedMesh` kinds; animated water shader; sky dome; sun + shadows; Time-of-Day slider and presets; `FogExp2`; `ACESFilmicToneMapping` | Trees instanced; water animates; presets change lighting; total draw calls `<= 65`; checks green; port teardown `http=000` |
| Pass 4.1 | `3008` | Decimal patch: natural dense tropical canopy groves, fuller lean tree meshes & visible carved creeks | Textured canopy vs. flat-grass rejection; density-clumped grove Poisson placement; carved continuous-DEM creek channels with visible water levels; fuller lean `<= 84` tri tree templates; deeper tropical palette | Red-before-green tests; `pytest`/`vitest`/`tsc`/`lint`/`build` green; pilot `treesTotal >= 6000`, `20` water polygons visible above carved beds, `drawCalls <= 65`, `triangles <= 1450000`; 4 screenshots reviewed; port `3008` torn down (`http=000`) |
| Pass 4.2 | `3009` | Citywide Baker Standard V2: OSM roads, intersections, street props, parked cars, signage & traffic anchors, weathered building metadata, flame trees & avenue trees | `baker/roads.py` (OSM road classes/widths/lanes/sidewalks/medians, chunk clipping, intersections, signals, crosswalks, RHT lane splines, parking lots) and `baker/props.py` (collision-free streetlights, traffic lights, utility poles, parked cars, billboards, storefront signs, court/canopy markers); additive `buildings.json` metadata (`roofVariant`, `roofCondition`, `wallTone`, flags) and `vegetation.json` `species` (sparse `flame_tree` in mature groves, avenue `rain_tree`); re-baked pilot with `roads.json` + `props.json` and additive `manifest.bakerV2` stats | Red-before-green tests; `pytest`/`vitest`/`tsc`/`lint`/`build` green; pilot zero prop collisions, `20/20` water visible, `maxSeamDiffM = 0.0`, total `<= 18 MB`; E2E Pass 4.1 backwards compatible on `3009`; port `3009` torn down (`http=000`) |
| Pass 4.3 | `3010` | Visual Overhaul A: Roads + Overhauled Buildings + Trees | `roads.ts` (6-batch draped asphalt/markings/sidewalks/medians/crosswalks/parking aprons from `roads.json`), `landmarks-v2.ts` (2-batch gas canopies and vaulted covered courts from `props.json`), V2 building `roofVariant`/`roofCondition`/`wallTone`/rooftop hardware, 5-species swaying `InstancedMesh` trees (`rain_tree`, `mango_narra`, `palm`, `mangrove`, `flame_tree`) | Visual review by Xavi; pilot draw calls `<= 72`, triangles `<= 2200000`; all checks green; port `3010` torn down (`http=000`) |
| Pass 4.4 | `3011` | Visual Overhaul B: Props + Parked Cars + Traffic + Signages + Clouds | Instanced `props.json` streetlights, traffic lights, utility poles, parked cars, billboards, storefront signs, covered courts and gas canopies; live moving traffic along `trafficLanes[]`; procedural clouds | Visual review by Xavi; draw calls and GPU budget bounded; all checks green; port `3011` torn down (`http=000`) |
| Pass 5 | `3012` | Dual camera controls, complete HUD & visual alignment | Orbit `MapControls` + `FreeFlyController`; 4 landmark presets; layer toggles; telemetry drawer; `start-las-pinas-sandbox.bat`; Playwright top-down + 45° screenshots | Visual alignment confirmed by Xavi; zero console errors; telemetry live; `.bat` works; all checks green; port teardown `http=000` |
| Pass 6 | `3013` | Full Las Piñas City streaming (unlocked after Pass 5 sign-off) | ~33 km² dynamic chunk streamer with LRU GPU disposal; CAVITEX/river bridges; streetlamps; rooftop HVAC/water tanks; night glowing windows | Draw calls and GPU memory bounded; LRU disposal verified; checks green; port teardown `http=000` |

## Section 2 — Pass Log

| Pass | Status | Date | Port | Evidence / notes |
|---|---|---|---|---|
| Pre-Pass 0 | COMPLETE | 2026-12-20 | — | Workspace created, Git `main` with LF, 14 skills installed and verified in both `.agents/skills` and `.claude/skills` |
| Pass 0 | COMPLETE | 2026-12-20 | — | Six docs/config files created; Gates 1–6 passed; baseline commit on `main` |
| Pass 1 | COMPLETE | 2026-12-20 | `3001` | Vite + Three.js 0.186.1 scaffold, projection, fixture chunk, baseline terrain + HUD; all gates green; port torn down |
| Pass 2 | COMPLETE | 2026-12-20 | `3002` | Python baker in `.venv`, offline pytest 35/35, live 9-chunk pilot bake, multi-chunk viewer; all gates green; port torn down |
| Pass 2.1 | COMPLETE | 2026-12-20 | `3003` | Decimal patch: direct Overture GeoParquet S3 fetch via DuckDB; offline pytest 40/40; pilot re-bake `1687 -> 5342` buildings (`overture(2026-12-16.0)+osm-overpass`, `7.26 MB`, `maxSeamDiffM = 0.0`); port torn down |
| Pass 3 | COMPLETE | 2026-12-21 | `3004` | MSFS procedural building engine, Las Piñas facade atlas, chunk batching; vitest 37/37; pilot `5342` buildings, `drawCalls = 36`, `triangles = 194028`; port torn down |
| Pass 3.1 | COMPLETE | 2026-12-21 | `3005` | Urban bare-earth smoothing + merged pad leveling; OSM outline/part dedupe; mall height `18 m` (`flat_satellite`); world-UV flat roofs; HUD contrast; pytest `45/45`; vitest `38/38`; pilot `5340` buildings, `drawCalls = 36`, `triangles = 199215`; port torn down |
| Pass 3.2 | COMPLETE | 2026-12-21 | `3006` | PBR facade/roof sets, overhanging eaves/soffits/ridge caps, parapet coping, strip awnings, condo penthouses/tanks, mall rooftop HVAC; pytest `45/45`; vitest `43/43`; pilot `5340` buildings, `drawCalls = 36`, `triangles = 371063`; port torn down |
| Pass 4 | COMPLETE | 2026-12-21 | `3007` | Instanced tropical vegetation (`3` `InstancedMesh` kinds, `2594` trees), animated reflective water GLSL shader, Philippine solar-arc atmosphere, procedural sky dome, texel-snapped PCF shadows, `FogExp2`, Time-of-Day slider and `4` presets; pytest `45/45`; vitest `58/58`; pilot `5340` buildings, `2594` trees, `20` water polygons, `drawCalls = 47`, `triangles = 606130`; port torn down |
| Pass 4.1 | COMPLETE | 2026-12-22 | `3008` | Decimal patch: textured canopy vs. flat-grass mask, density-clumped grove placement, carved continuous-DEM creeks; pilot re-bake `13996` trees (`11925 / 1259 / 812`), `5340` buildings, `20` water polygons (`20/20` visible above carved terrain beds), `maxSeamDiffM = 0.0`, `10.39 MB`; tree templates `72 / 58 / 74` tris (`<= 84`); pytest `47/47`; vitest `59/59`; pilot `drawCalls = 47`, `triangles = 1365242` (`<= 1450000`); 4 screenshots reviewed; port torn down |
| Pass 4.2 | COMPLETE | 2026-12-23 | `3009` | Citywide Baker Standard V2: `baker/roads.py` (676 clipped roads, `52.47 km`, 42 intersections, 23 signals, 196 crosswalks, 45 parking areas, RHT lane splines) and `baker/props.py` (2,803 collision-free props: 1,725 parked cars, 656 storefront signs, 275 streetlights, 67 traffic lights, 62 utility poles, 9 billboards, 2 courts, 7 gas canopies); additive building metadata (`roofVariant`, `roofCondition`, `wallTone`, flags) and tree `species` (181 flame trees, 3,453 rain trees, 14,138 total trees); pilot re-bake `5340` buildings, `20/20` water visible, `maxSeamDiffM = 0.0`, `13.47 MB`; pytest `52/52`, vitest `59/59`, E2E `2/2` on `3009`; port torn down |
| Pass 4.3 | COMPLETE | 2026-12-23 | `3010` | Visual Overhaul A: 6-batch draped road network (`676` roads, `52.47 km`, `196` crosswalks, `45` parking aprons, sidewalks/medians), 2-batch landmark v2 (`7` gas canopies, `2` vaulted covered courts), V2 building roofs (multi-bay warehouses, flat decks + tanks/solar, shed, rusted/weathered) and 5-species GLSL swaying trees; pytest `52/52`, vitest `80/80`, E2E `2/2` on `3010`; pilot `drawCalls = 57` (`<= 72`), `triangles = 1649625` (`<= 2200000`), `treesBySpecies` exact, zero shader/console errors; port torn down |
| Pass 4.4 | COMPLETE | 2026-12-24 | `3011` | Visual Overhaul B: `street-props.ts` (`14` draws: streetlights, traffic lights with signal shader, utility poles + cables, parked cars, merged storefront signs, billboards), `traffic.ts` (`6` draws: `5` body `InstancedMesh` + `1` light `InstancedMesh`, `240` live vehicles on `[x, z, elevationMeters]` lane triples), `clouds.ts` (`1` draw cloud dome), facade `emissiveMap` (`0` extra draws) with dusk window glow; pytest `52/52`, vitest `91/91` (12 files), E2E `2/2` on `3011`; pilot `drawCalls = 76` (`<= 90`), `triangles = 1973815` (`<= 2250000`), `propsTotal = 2803`, `trafficVehiclesTotal = 240`, live traffic delta `3.537 m`; fixture `drawCalls = 10` (`<= 14`), zero shader/404/console errors; port torn down |
| Pass 5 | NOT STARTED | — | `3012` | Pending Pass 4.4 sign-off |
| Pass 6 | NOT STARTED | — | `3013` | Pending Pass 5 sign-off |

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

## Section 5 — Pass 2 Verification Evidence

Recorded from verifier runs on 2026-12-20 in `/c/Projects/las-pinas-3d-sandbox`.

| Gate | Check | Result |
|---|---|---|
| Gate 1 | `./.venv/Scripts/python.exe -m pytest baker/tests -v` (100% offline, injected fixtures) | 35/35 passed, exit 0 |
| Gate 2 | Pilot audit (`public/world/pilot/` manifest, chunk files, size, elevation range, seam diff, counts) | 9 chunks, `4.88 MB`, elevation `-7.23..23.75 m`, `maxSeamDiffM = 0.0`, `1687` buildings (`residential_house 1291`, `commercial_strip 372`, `commercial_large 14`, `midrise_condo 10`), `2484` trees (`tropical_broadleaf 1905`, `palm 439`, `mangrove_cluster 140`), `20` water polygons |
| Gate 2 | Pilot bake CLI exit code and building source mode | exit `0`; `osm-overpass(skipped:overture-parquet-not-found)` (duckdb `2.0.1` installed, STAC probe found no direct buildings GeoParquet link; clean OSM fallback recorded in `manifest.json` `metadata.buildingSource`) |
| Gate 3 | `npx tsc --noEmit` | exit 0 |
| Gate 3 | `npm run lint` (`eslint --max-warnings=0`) | exit 0 |
| Gate 3 | `npm test` (`vitest run`) | 3 files, 26/26 tests passed, exit 0 |
| Gate 3 | `npm run build` (`tsc --noEmit && vite build`) | exit 0; `dist/index.html` + CSS + JS emitted |
| Gate 4 | `npm run test:e2e` (Playwright Chromium, `127.0.0.1:3002`) | 2/2 passed, exit 0; fixture: zero errors, `drawCalls=1`, `triangles=2048`, `activeChunks=["c_0_0"]`; pilot: zero errors, `drawCalls=9`, `triangles=18432`, all 9 chunks `c_0_0`..`c_2_2` active, `1002` unique screenshot colors; screenshots `test-results/pass2-fixture-terrain.png` and `test-results/pass2-pilot-terrain.png` reviewed |
| Gate 5 | Raw hex sweep in `src/` outside `theme.ts` | `HEX_SWEEP_CLEAN` |
| Gate 5 | Lowercase `public/**` | `BAD_PUBLIC_CASE: []`, exit 0 |
| Gate 5 | Temp artifacts `.tmp-*` / `*.tmp.*` | none found |
| Gate 5 | Lockfile hygiene | `LOCKFILE_HYGIENE_OK` (`package-lock.json` only) |
| Gate 6 | Ports `127.0.0.1:3001` and `127.0.0.1:3002` teardown | `http=000` / `http=000` |
| Commit | Commit on `main`, message `feat(pass-2): add python geospatial baker, bake las pinas pilot slice, and render multi-chunk terrain` | Created; see `git log -n 3 --oneline` |

Pass 2 is complete and ready for Xavi sign-off. Pass 3 is locked until sign-off.

### Pass 2 fixes during verification

- `encode_terrarium_png` clipped values to 256 m instead of 65,536 m; fixed the upper clip bound (test helper for fixtures).
- `vegetation.extract_trees_for_chunk` prepared an empty union (`prep(None)`); now guards on empty building/water unions.
- `detect_canopy_from_raster` returned every cell of a flat plateau; now keeps only the first cell of each equal-value plateau.
- Offline fixture and test expectations: centroid-on-boundary building moved inside its chunk, geo axis tolerance relaxed to `rel_tol=1e-9`, seam test lower bound aligned with the 5th-percentile datum, fixture strip building resized to stay `commercial_strip`, lowercase check applied to relative paths, tree-cap checkerboard enlarged to 1024 px.
- `HTTP_TIMEOUT_SECONDS` raised to `90` and `HTTP_MAX_RETRIES` set to `2` after a live Overpass probe with the polite `User-Agent` confirmed reachability.

## Section 6 — Pass 2.1 Verification Evidence

Recorded from verifier runs on 2026-12-20 in `/c/Projects/las-pinas-3d-sandbox`. The Pass 2 COMPLETE row above is unchanged and remains complete.

| Gate | Check | Result |
|---|---|---|
| Red-before-green | `./.venv/Scripts/python.exe -m pytest baker/tests/test_overture_stac.py -v` before any baker change | `ImportError: cannot import name 'parse_overture_rows'`, 1 error, exit 2 |
| Gate 1 | `./.venv/Scripts/python.exe -m pytest baker/tests -v` (offline) | 40/40 passed, exit 0 (35 existing + 5 new Overture STAC tests) |
| Gate 2 | Pilot audit (`public/world/pilot/` manifest, chunk files, size, elevation, seam, counts) | 9 chunks, `7.26 MB`, elevation `-7.23..23.75 m`, `maxSeamDiffM = 0.0`, `5342` buildings (`residential_house 4791`, `commercial_strip 527`, `commercial_large 14`, `midrise_condo 10`), `2572` trees (`tropical_broadleaf 1968`, `palm 480`, `mangrove_cluster 124`), `20` water polygons |
| Gate 2 | Pilot bake CLI (`--force`) exit code and building source | exit `0`; `buildingSource = "overture(2026-12-16.0)+osm-overpass"`; `overtureParsed = 5463`, `osmParsed = 1747`, `merged = 5465`; cache `.bake-cache/overture_2026-12-16.0_3c3db0a246ed7db2.json` |
| Gate 3 | `npx tsc --noEmit` | exit 0 |
| Gate 3 | `npm run lint` (`eslint --max-warnings=0`) | exit 0 |
| Gate 3 | `npm test` (`vitest run`) | 3 files, 26/26 tests passed, exit 0 |
| Gate 3 | `npm run build` (`tsc --noEmit && vite build`) | exit 0; `dist/index.html` + CSS + JS emitted |
| Gate 4 | `npm run test:e2e` (Playwright Chromium, `127.0.0.1:3003`) | 2/2 passed, exit 0; fixture: `drawCalls=1`, `triangles=2048`, `activeChunks=["c_0_0"]`; pilot: `drawCalls=9`, `triangles=18432`, all 9 chunks active, `1002` unique screenshot colors, zero console/page errors |
| Gate 5 | Raw hex sweep in `src/` outside `theme.ts` | `HEX_SWEEP_CLEAN` |
| Gate 5 | Lowercase `public/**` | `BAD_PUBLIC_CASE: []`, exit 0; 46 pilot files, all lowercase |
| Gate 5 | Temp artifacts `.tmp-*` / `*.tmp.*` | none found |
| Gate 5 | Lockfile hygiene | `LOCKFILE_HYGIENE_OK` (`package-lock.json` only) |
| Gate 6 | Ports `127.0.0.1:3001`, `3002`, `3003` teardown | `http=000` / `http=000` / `http=000` |
| Commit | Commit on `main`, message `feat(pass-2.1): add direct overture geoparquet s3 fetch via duckdb and rebake las pinas pilot` | Created; see `git log -n 4 --oneline` |

Pass 2.1 is complete and ready for Xavi sign-off. Pass 3 is locked until sign-off and moves to `127.0.0.1:3004`.

### Pass 2.1 notes during verification

- The Gate 2 audit snippet in the pass prompt read `el["heights"]`; the locked elevation schema key is `heightsMeters`, so the audit was run with `el["heightsMeters"]`.
- The first Overture fetch returned `5467` rows from S3 in about 71 seconds; parsing dropped 4 rows that failed WKB polygon parsing, giving `overtureParsed = 5463`.
- `parse_overture_rows` sorts features by `source_id` for deterministic output; the new test selects features by `source_id` prefix instead of list index.


## Section 7 — Pass 3 Verification Evidence

Recorded from verifier runs on 2026-12-21 in `/c/Projects/las-pinas-3d-sandbox`. The Pass 2.1 COMPLETE row above is unchanged and remains complete.

| Gate | Check | Result |
|---|---|---|
| Gate 1 | `npx tsc --noEmit` | exit 0 |
| Gate 1 | `npm run lint` (`eslint --max-warnings=0`) | exit 0 |
| Gate 1 | `npm test` (`vitest run`) | 4 files, 37/37 tests passed, exit 0 (`buildings.test.ts` 8 new, `loader.test.ts` 3 new) |
| Gate 1 | `./.venv/Scripts/python.exe -m pytest baker/tests -q` | 40 passed, exit 0 |
| Gate 1 | `npm run build` (`tsc --noEmit && vite build`) | exit 0; `dist/index.html` + CSS + JS emitted (Vite 8.4.4) |
| Gate 2 | `npm run test:e2e` (Playwright Chromium, `127.0.0.1:3004`) | 2/2 passed, exit 0; fixture: `buildingsTotal=2`, `drawCalls=4`, `triangles=2140`, `activeChunks=["c_0_0"]`; pilot: `buildingsTotal=5342`, `buildingsByArchetype={residential_house:4791,commercial_strip:527,commercial_large:14,midrise_condo:10}`, `drawCalls=36`, `triangles=194028`, all 9 chunks active; zero console/page errors |
| Gate 2 | Visual QA screenshots | `test-results/pass3-pilot-oblique.png` (`3216` unique colors): colored gabled/hipped roofs, readable wall facades, SM Southmall satellite roof, midrise condos; `test-results/pass3-pilot-topdown.png` (`4659` unique colors): roofs sit on exact satellite footprints with no visible offset; `test-results/pass3-fixture-buildings.png`: gabled roof + flat satellite strip with parapet |
| Gate 3 | Raw hex sweep in `src/` outside `theme.ts` | `HEX_SWEEP_CLEAN` |
| Gate 3 | Lowercase `public/**` | `BAD_PUBLIC_CASE: []`, exit 0 |
| Gate 3 | Temp artifacts `.tmp-*` / `*.tmp.*` | none found |
| Gate 3 | Lockfile hygiene | `LOCKFILE_HYGIENE_OK` (`package-lock.json` only) |
| Gate 4 | Ports `127.0.0.1:3001`, `3002`, `3003`, `3004` teardown | `http=000` / `http=000` / `http=000` / `http=000` |
| Commit | Commit on `main`, message `feat(pass-3): add msfs procedural building engine, las pinas facade atlas, and chunk batching` | Created; see `git log -n 4 --oneline` |

Pass 3 is complete and ready for Xavi sign-off. Pass 4 is locked until sign-off and moves to `127.0.0.1:3005`.

### Pass 3 notes during verification

- Unit tests caught one real UV bug: `bandVRange` mapped band 0 to `v = 0..0.25` instead of the canvas-top band `v = 0.75..1.0`; fixed before the first green unit run.
- Concave pitched roofs use a vertical eave fascia in the pitched-roof batch plus an upward-facing triangulated cap; the L-shape unit test verifies both triangle families separately.

## Section 8 — Pass 3.1 Verification Evidence

Recorded from verifier runs on 2026-12-21 in `/c/Projects/las-pinas-3d-sandbox`. The Pass 3 COMPLETE row above is unchanged and remains complete.

| Gate | Check | Result |
|---|---|---|
| Task 1 | Read-only diagnostic audit | Top buildings included duplicate OSM `SM Southmall Main Building` (`58624.8 m2`) repeated by relation `14485444` (outline + part); SM Southmall height `9.3 m`; `167` `residential_house` footprints `>= 350 m2` (top `5720.6 m2`); SM Southmall apron elevation swing `28.74 m` peak-to-peak (`-5.13..23.61 m`); no OSM `building:part` elements in cache; Overture rows were present but deduped by IoU |
| Red-before-green | New tests before source edits | `pytest` `4 failed, 1 passed` exit `1` (`ImportError` for new constants/functions plus relation dedupe `assert 3 == 1`); strengthened mall test failed `assert 16.0 <= 9.3`; `vitest` `1 failed | 8 passed` (`expected 0.999 to be close to 0.7333`) |
| Gate 1 | `./.venv/Scripts/python.exe -m pytest baker/tests -v` (offline) | `45 passed in 5.21s`, exit `0` (40 existing + 5 new Pass 3.1 tests) |
| Gate 2 | Pilot audit (`public/world/pilot/`) | `9` chunks, `7.26 MB`, elevation `-3.16..14.79 m` (range `17.95 m`, was `31 m`), `baseElevationMeters = 25.7`, `maxSeamDiffM = 0.0`; `5340` buildings (`residential_house 4674`, `commercial_strip 527`, `commercial_large 129`, `midrise_condo 10`); `2594` trees; `20` water polygons; SM Southmall `18.0 m` `flat_satellite` with pad interior peak-to-peak `0.28 m` |
| Gate 2 | Pilot re-bake CLI (`--cache-dir .bake-cache --force`) | exit `0`; `buildingSource = "overture(2026-12-16.0)+osm-overpass"`; `overtureParsed = 5463`, `osmParsed = 1745`, `merged = 5463` |
| Gate 3 | `npx tsc --noEmit` | exit `0` |
| Gate 3 | `npm run lint` (`eslint --max-warnings=0`) | exit `0` |
| Gate 3 | `npm test` (`vitest run`) | 4 files, `38/38` tests passed, exit `0` |
| Gate 3 | `npm run build` (`tsc --noEmit && vite build`) | exit `0`; `dist/index.html` + CSS + JS emitted |
| Gate 4 | `npm run test:e2e` (Playwright Chromium, `127.0.0.1:3005`) | `2/2` passed, exit `0`; fixture `buildingsTotal=2`, `drawCalls=4`, `triangles=2140`; pilot `buildingsTotal=5340`, `buildingsByArchetype={residential_house:4674,commercial_strip:527,commercial_large:129,midrise_condo:10}`, `drawCalls=36`, `triangles=199215`, all 9 chunks active; zero console/page errors |
| Gate 4 | Visual QA screenshots | `test-results/pass3-1-southmall-oblique.png` (`3271` unique colors): tall light SM Southmall with seamless solar roof, leveled parking lot, crisp commercial arcade walls, light cream condos with balconies, smooth terrain; `test-results/pass3-1-southmall-street.png` (`2640` unique colors): low view over leveled lot, tall mall facade, light condos, crisp stucco houses; `test-results/pass3-1-pilot-topdown.png` (`4714` unique colors): seamless SM Southmall roof with zero chunk-boundary streaks |
| Gate 5 | Raw hex sweep in `src/` outside `theme.ts` | `HEX_SWEEP_CLEAN` |
| Gate 5 | Lowercase `public/**` | `BAD_PUBLIC_CASE: []` |
| Gate 5 | Temp artifacts `.tmp-*` / `*.tmp.*` | none found |
| Gate 5 | Lockfile hygiene | `LOCKFILE_HYGIENE_OK` (`package-lock.json` only) |
| Gate 6 | Ports `127.0.0.1:3001`..`3005` teardown | `http=000` for all five ports |
| Commit | Commit on `main`, message `fix(pass-3.1): smooth urban terrain, seamless world-uv mall roofs, and polish large buildings` | Created; see `git log -n 5 --oneline` |

Pass 3.1 is complete and ready for Xavi sign-off. Pass 4 moves to `127.0.0.1:3006` and is locked until sign-off.

## Section 9 — Pass 3.2 Verification Evidence

Recorded from verifier runs on 2026-12-21 in `/c/Projects/las-pinas-3d-sandbox`. Pass 3 and Pass 3.1 COMPLETE rows remain unchanged.

| Gate | Check | Result |
|---|---|---|
| Gate 1 | `npx tsc --noEmit` | exit `0` |
| Gate 1 | `npm run lint` (`eslint --max-warnings=0`) | exit `0` |
| Gate 1 | `npm test` (`vitest run`) | 4 files, `43/43` tests passed, exit `0` |
| Gate 1 | `./.venv/Scripts/python.exe -m pytest baker/tests -q` | `45 passed in 6.80s`, exit `0` |
| Gate 2 | `npm run build` (`tsc --noEmit && vite build`) | exit `0`; `dist/index.html` + CSS + JS emitted |
| Gate 3 | `npm run test:e2e` (Playwright Chromium, `127.0.0.1:3006`) | `2/2` passed, exit `0`; fixture `buildingsTotal=2`, `drawCalls=4`, `triangles=2224`; pilot `buildingsTotal=5340`, `buildingsByArchetype={residential_house:4674,commercial_strip:527,commercial_large:129,midrise_condo:10}`, `drawCalls=36`, `triangles=371063`, all 9 chunks active; zero console/page errors |
| Gate 3 | Visual QA screenshots | `test-results/pass3-2-overview.png` (`3304` unique colors): whole-pilot oblique with varied roofs, ridge caps, mall solar roof and rooftop boxes; `test-results/pass3-2-houses-closeup.png` (`3158` unique colors): crisp gable ends, soffits, corrugated roofs, window trim and warehouse HVAC; `test-results/pass3-2-southmall-closeup.png` (`2992` unique colors): SM Southmall solar roof, edge HVAC clusters, banded precast facade, clear solar center; `test-results/pass3-2-condos-closeup.png` (`3338` unique colors): condo tower piers, balconies, parapet coping, rooftop penthouses and tanks; `test-results/pass3-2-strip-warehouses.png` (`1707` unique colors): street-level shophouse storefronts, awnings, rolling shutters and parapet coping |
| Gate 4 | Raw hex sweep in `src/` outside `theme.ts` | `HEX_SWEEP_CLEAN` |
| Gate 4 | Lowercase `public/**` | `BAD_PUBLIC_CASE: []` |
| Gate 4 | Temp artifacts `.tmp-*` / `*.tmp.*` | none found |
| Gate 4 | Lockfile hygiene | `LOCKFILE_HYGIENE_OK` (`package-lock.json` only) |
| Gate 5 | Ports `127.0.0.1:3001`..`3006` teardown | `http=000` for all six ports |
| Commit | Commit on `main`, message `feat(pass-3.2): upgrade building micro-detail, pbr facade and roof maps, eaves, awnings, and penthouses` | Created; see `git log -n 6 --oneline` |

Pass 3.2 is complete and ready for Xavi sign-off. Pass 4 moves to `127.0.0.1:3007` and is locked until sign-off.

## Section 10 — Pass 4 Verification Evidence

Recorded from verifier runs on 2026-12-21 in `/c/Projects/las-pinas-3d-sandbox`. The Pass 3.2 COMPLETE row above is unchanged and remains complete.

| Gate | Check | Result |
|---|---|---|
| Gate 1 | `npx tsc --noEmit` | exit 0 |
| Gate 1 | `npm run lint` (`eslint --max-warnings=0`) | exit 0 |
| Gate 1 | `npm test` (`vitest run`) | 7 files, 58/58 tests passed, exit 0 (`43` existing Pass 1–3.2 tests intact + `15` new Pass 4 tests) |
| Gate 1 | `./.venv/Scripts/python.exe -m pytest baker/tests -q` | `45 passed in 7.55s`, exit 0 |
| Gate 1 | `npm run build` (`tsc --noEmit && vite build`) | exit 0; `dist/index.html` + CSS + JS emitted (existing `>500 kB` chunk advisory only) |
| Gate 2 | `npm run test:e2e` (Playwright Chromium, `127.0.0.1:3007`) | 2/2 passed, exit 0; zero console/page errors |
| Gate 2 | Fixture telemetry (`/?world=fixture-dev`) | `buildingsTotal = 2`, `treesTotal = 4` (`2 / 1 / 1`), `waterPolygonsTotal = 1`, `drawCalls = 9` (`<= 10`), `triangles = 3596` |
| Gate 2 | Pilot telemetry (`/`) | `buildingsTotal = 5340` (`4674 / 527 / 129 / 10`), `treesTotal = 2594` (`1989 / 481 / 124`), `waterPolygonsTotal = 20`, `drawCalls = 47` (`<= 65`), `triangles = 606130` (`<= 950000`), all 9 chunks active |
| Gate 2 | Golden Hour preset click | HUD clock readout `17:15 PHT`, preset active class set, `window.__SANDBOX_DEBUG__.timeOfDayHours = 17.25` |
| Gate 2 | Screenshot colour + warmth | Morning (`09:30`) `3403` unique colors, R/B ratio `0.9866`; Golden Hour (`17:15`) `3380` unique colors, R/B ratio `1.3805`; top-down (`12:30`) `4500` unique colors |
| Gate 2 | Visual QA screenshots reviewed | `test-results/pass4-fixture-full.png`, `test-results/pass4-pilot-morning.png`, `test-results/pass4-pilot-golden.png`, `test-results/pass4-pilot-topdown.png` |
| Gate 3 | Raw hex sweep in `src/` outside `theme.ts` | `HEX_SWEEP_CLEAN` |
| Gate 3 | Lowercase `public/**` | `BAD_PUBLIC_CASE: []`, exit 0 |
| Gate 3 | Temp artifacts `.tmp-*` / `*.tmp.*` | none found |
| Gate 3 | Lockfile hygiene | `LOCKFILE_HYGIENE_OK` (`package-lock.json` only) |
| Gate 4 | Ports `127.0.0.1:3001`..`3007` teardown | all `http=000` |
| Commit | Commit on `main`, message `feat(pass-4): add instanced tropical vegetation, animated water shader, and philippine atmosphere` | Created; see `git log -n 5 --oneline` |

### Pass 4 visual QA and known data limitation

- Morning (`09:30`): dense Las Piñas houses, SM Southmall solar roof, condos and BF Resort render under a pale humid sky; low-poly broadleaf, palm and mangrove canopies are scattered throughout the scene (for example around the mall apron, condos and residential blocks); roofs and tree crowns cast visible grounded shadows; the Time-of-Day card shows `09:30 PHT` with the slider at the default and no preset highlighted.
- Golden Hour (`17:15`): the same camera shows a warm orange sky and haze, warm-lit facades and roofs, and a clear measurable warmth shift (R/B `1.3805` vs `0.9866`); the Golden Hour preset is highlighted and the clock reads `17:15 PHT`.
- Top-down (`12:30`): roofs, tree crowns and streets align over the satellite drape across the full 9-chunk grid; the Midday preset is highlighted.
- Fixture: the blue creek ribbon triangulates and renders across the chunk with the road, the red gabled house and the flat-roof strip; `4` trees and `1` water polygon are live in telemetry.
- Known data limitation (not changed in Pass 4): all `20` baked pilot water polygons lie `0.21–3.73 m` below the Pass 3.1 smoothed terrain grid (`waterLevelMeters + 0.14` is under every outer-ring vertex). The `7` pilot water meshes exist and are drawn (included in the `47` draw calls), but their surfaces are occluded from above by the terrain; only the fixture creek is visibly exposed. A future bake should recompute pilot `waterLevelMeters` against the smoothed DEM; `public/world/pilot/**` is protected in Pass 4.

Pass 4 is complete and ready for Xavi sign-off. Pass 5 moves to `127.0.0.1:3008` and is locked until sign-off.

## Section 11 — Pass 4.1 Verification Evidence

Recorded from verifier runs on 2026-12-22 in `/c/Projects/las-pinas-3d-sandbox`. The Pass 4 COMPLETE row above is unchanged and remains complete.

| Gate | Check | Result |
|---|---|---|
| Red | `./.venv/Scripts/python.exe -m pytest baker/tests/test_vegetation_water.py -v` (before patch) | `2 failed, 8 passed`, exit 1 (`grove only produced 1 trees`; `ImportError: CREEK_CARVE_BANK_BLEND_METERS`) |
| Red | `npx vitest run tests/unit/vegetation.test.ts` (before patch) | `1 failed | 5 passed`, exit 1 (`expected 92 to be less than or equal to 84`) |
| Gate 1 | `./.venv/Scripts/python.exe -m pytest baker/tests -q` | `47 passed in 9.55s`, exit 0 |
| Gate 1 | `npx tsc --noEmit` | exit 0 |
| Gate 1 | `npm run lint` (`eslint --max-warnings=0`) | exit 0 |
| Gate 1 | `npm test` (`vitest run`) | 7 files, `59/59` tests passed, exit 0 |
| Gate 1 | `npm run build` (`tsc --noEmit && vite build`) | exit 0; existing `>500 kB` chunk advisory only |
| Gate 2 | Pilot re-bake (`baker.bake --region pilot ... --out public/world/pilot --zoom 18 --cache-dir .bake-cache`) | exit 0; `buildingsTotal = 5340` (`4674 / 527 / 129 / 10`), `treesTotal = 13996` (`11925 / 1259 / 812`), `waterPolygons = 20`, `baseElevationMeters = 25.5`, elevation `-3.95..14.99 m`, `totalMB = 10.39`, `maxSeamDiffM = 0.0` |
| Gate 2 | Pilot audit (visible water check) | `20/20` water polygons have `waterLevelMeters > carved_interior_terrain_min` (minimum clearance `0.29 m`) |
| Gate 3 | `npm run test:e2e` (Playwright Chromium, `127.0.0.1:3008`) | `2/2` passed, exit 0; zero console/page errors |
| Gate 3 | Fixture telemetry (`/?world=fixture-dev`) | `buildingsTotal = 2`, `treesTotal = 4` (`2 / 1 / 1`), `waterPolygonsTotal = 1`, `drawCalls = 9`, `triangles = 3524` |
| Gate 3 | Pilot telemetry (`/`) | `buildingsTotal = 5340`, `treesTotal = 13996`, `waterPolygonsTotal = 20`, `drawCalls = 47` (`<= 65`), `triangles = 1365242` (`<= 1450000`), all 9 chunks active |
| Gate 3 | Golden Hour preset click | HUD clock `17:15 PHT`, preset active class set, `timeOfDayHours = 17.25`; warmth R/B `0.9690` (morning overview) -> `1.3430` (golden) |
| Gate 3 | Screenshot colour + visual QA | `test-results/pass4-1-pilot-overview.png` (`3240` colors), `pass4-1-groves-closeup.png` (`2985`), `pass4-1-creek-closeup.png` (`2965`), `pass4-1-pilot-golden.png` (`3186`); all four reviewed |
| Gate 4 | Raw hex sweep in `src/` outside `theme.ts` | `HEX_SWEEP_CLEAN` |
| Gate 4 | Lowercase `public/**` | `BAD_PUBLIC_CASE: []` |
| Gate 4 | Temp artifacts `.tmp-*` / `*.tmp.*` | none found |
| Gate 4 | Lockfile hygiene | `LOCKFILE_HYGIENE_OK` (`package-lock.json` only) |
| Gate 5 | Ports `127.0.0.1:3001`..`3008` teardown | all `http=000` |
| Commit | Commit on `main`, message `feat(pass-4.1): natural dense tropical canopy groves, fuller lean tree meshes, and visible carved creeks` | Created; see `git log -n 5 --oneline` |

### Pass 4.1 visual QA notes

- Overview (`09:30`): wide oblique over the pilot slice shows dense dark-green woodland groves across the left and mid-left neighborhoods, SM Southmall solar roof, midrise condos and BF Resort houses; groves read as continuous overlapping canopy clusters rather than isolated pin-dots.
- Groves close-up: low-mid oblique shows an interlocking dark-green woodland grove in the foreground/right with varied crown sizes and heights; flat residential lawns and open lots stay clean green without stray trees.
- Creek close-up (`12:30`): bright rippling reflective water is visibly exposed inside its carved banks between buildings, with riparian mangrove clusters along the channel; no z-fighting seen on the water surface.
- Golden Hour (`17:15`): warm orange sky/haze and warm-lit facades with tree shadows; Golden Hour preset highlighted and clock at `17:15 PHT`.

Pass 4.1 is complete and ready for Xavi sign-off. Pass 5 moves to `127.0.0.1:3009` and is locked until sign-off.

## Section 12 — Pass 4.2 Verification Evidence

Recorded from verifier runs on 2026-12-23 in `/c/Projects/las-pinas-3d-sandbox`. The Pass 4.1 COMPLETE row above is unchanged and remains complete.

| Gate | Check | Result |
|---|---|---|
| Red | `./.venv/Scripts/python.exe -m pytest baker/tests/test_roads_props.py -v` (before patch) | `1 error in 1.66s`, exit 2 (`ImportError: cannot import name 'AVENUE_TREE_SPACING_METERS' from 'baker.constants'`) |
| Gate 1 | `./.venv/Scripts/python.exe -m pytest baker/tests -q` | `52 passed in 10.38s`, exit `0` (47 existing + 5 new V2 tests) |
| Gate 1 | `npx tsc --noEmit` | exit `0` |
| Gate 1 | `npm run lint` (`eslint --max-warnings=0`) | exit `0` |
| Gate 1 | `npm test` (`vitest run`) | 7 files, `59/59` tests passed, exit `0` |
| Gate 1 | `npm run build` (`tsc --noEmit && vite build`) | exit `0`; existing `>500 kB` chunk advisory only |
| Gate 2 | Pilot re-bake (`baker.bake --region pilot ... --out public/world/pilot --zoom 18 --cache-dir .bake-cache`, no `--force`) | exit `0`; `buildingsTotal = 5340`, `treesTotal = 14138` (`12067 / 1259 / 812`), `waterPolygons = 20`, `roadsTotal = 676`, `roadLengthKm = 52.47`, `intersectionsTotal = 42`, `trafficSignalsTotal = 23`, `crosswalksTotal = 196`, `parkingAreasTotal = 45`, `totalMB = 13.47`, cache `osm_roads_pois_661252e12ca0bd16.json` |
| Gate 2 | Pilot V2 audit | `buildingsByRoofVariant = {gabled 2953, flat_deck 1096, hipped 919, multi_wing 149, shed 122, warehouse_bay 101}`; `buildingsByRoofCondition = {fresh 3565, weathered 1354, rusted 421}`; `treesBySpecies = {mango_narra 8433, rain_tree 3453, coconut_palm 887, mangrove 812, royal_palm 372, flame_tree 181}`; `propsByKind = {parked_car 1725, storefront_sign 656, streetlight 275, traffic_light 67, utility_pole 62, billboard 9, gas_station_canopy 7, covered_court 2}`; `propCollisionCheck = 0 inside buildings / 0 inside water`; `visibleWaterPolygons = 20/20` (min clearance `0.294 m`); `maxSeamDiffM = 0.0`; `nonFiniteValues = 0` |
| Gate 3 | `npm run test:e2e` (Playwright Chromium, `127.0.0.1:3009`) | `2/2` passed, exit `0`; zero console/page errors |
| Gate 3 | Fixture telemetry (`/?world=fixture-dev`) | `buildingsTotal = 2`, `treesTotal = 4` (`2 / 1 / 1`), `waterPolygonsTotal = 1`, `drawCalls = 9`, `triangles = 3524` (unchanged static fixture) |
| Gate 3 | Pilot telemetry (`/`) | `buildingsTotal = 5340`, `treesTotal = 14138` (`12067 / 1259 / 812`), `waterPolygonsTotal = 20`, `drawCalls = 47` (`<= 65`), `triangles = 1375466` (`<= 1450000`), all 9 chunks active |
| Gate 3 | Backwards compatibility + warmth | Golden Hour click `17:15 PHT`, preset active, `timeOfDayHours = 17.25`; warmth R/B `0.9691` -> `1.3425`; screenshots regenerate cleanly |
| Gate 4 | Raw hex sweep in `src/` outside `theme.ts` | `HEX_SWEEP_CLEAN` |
| Gate 4 | Lowercase `public/**` | `BAD_PUBLIC_CASE: []` |
| Gate 4 | Temp artifacts `.tmp-*` / `*.tmp.*` | none found |
| Gate 4 | Lockfile hygiene | `LOCKFILE_HYGIENE_OK` (`package-lock.json` only) |
| Gate 5 | Ports `127.0.0.1:3001`..`3009` teardown | all `http=000` |
| Commit | Commit on `main`, message `feat(pass-4.2): add citywide baker v2 standard with osm roads, props, weathered buildings, and flame trees` | Created; see `git log -n 6 --oneline` |

### Pass 4.2 notes

- `baker/roads.py` parses every OSM highway class into canonical Las Piñas cross-sections from `ROAD_SPECS`, clips cleanly at chunk boundaries, samples the final carved DEM plus `ROAD_SURFACE_OFFSET_METERS = 0.06`, emits RHT directional `trafficLanes[]`, clusters arterial intersections with signal detection and perpendicular crosswalk anchors, and clips OSM parking plus commercial apron lots.
- `baker/props.py` places all eight prop kinds deterministically with building `0.8 m` clearance and water clearance, skips stacked poles/lights, and keeps all six road/street prop kinds plus court/canopy markers outside every building footprint and water polygon.
- `buildings.json` keeps all Pass 4.1 fields and enums intact and adds `roofVariant`, `roofCondition`, `wallTone`, `hasRooftopWaterTank`, `hasSolarHeater`, `hasPerimeterFence`, `isFuelCanopy`, `isCoveredCourt`. `vegetation.json` keeps `kind` in the three existing viewer enums and adds `species`; the pilot added `142` avenue `rain_tree` broadleaf trees (`13996 -> 14138`) and `181` sparse `flame_tree` accents.
- Offline fixture schema assertions in `baker/tests/test_cli_atomic.py` were extended for the additive building/tree fields plus `roads.json`/`props.json`; no existing assertion was weakened, skipped or deleted. `smoke.spec.ts` tracks the new pilot `treesTotal = 14138` and `tropical_broadleaf = 12067` (all other pilot constants unchanged).
- `public/world/pilot/` total size is `13.47 MB` (`<= 18 MB`), 64 lowercase files including new `roads.json` and `props.json` in every chunk.

Pass 4.2 is complete and ready for Xavi sign-off. Pass 4.3 moves to `127.0.0.1:3010` and is locked until sign-off.

## Section 13 — Pass 4.3 Verification Evidence

Recorded from verifier runs on 2026-12-23 in `/c/Projects/las-pinas-3d-sandbox`. The Pass 4.2 COMPLETE row above is unchanged and remains complete.

| Gate | Check | Result |
|---|---|---|
| Red | New Pass 4.3 unit tests before scene modules/V2 paths existed | `11 failed | 59 passed (70)`, exit `1` |
| Gate 1 | `npx tsc --noEmit` | exit `0` |
| Gate 1 | `npm run lint` (`eslint --max-warnings=0`) | exit `0` |
| Gate 1 | `npm test` (`vitest run`) | 9 files, `80/80` tests passed, exit `0` (`59` existing intact + `21` new Pass 4.3 tests) |
| Gate 1 | `./.venv/Scripts/python.exe -m pytest baker/tests -q` | `52 passed in 11.00s`, exit `0` |
| Gate 1 | `npm run build` (`tsc --noEmit && vite build`) | exit `0`; existing `>500 kB` chunk advisory only |
| Gate 2 | `npm run test:e2e` (Playwright Chromium, `127.0.0.1:3010`) | `2/2` passed, exit `0`; zero console errors, zero shader warnings, zero page errors |
| Gate 2 | Fixture telemetry (`/?world=fixture-dev`) | `buildingsTotal = 2`, `treesTotal = 4` (`2 / 1 / 1`), `treesBySpecies = {}`, `roadsTotal = 0`, `parkingAreasTotal = 0`, `waterPolygonsTotal = 1`, `drawCalls = 9` (`<= 12`), `triangles = 3524`; no `roads.json`/`props.json` fetched (zero 404s) |
| Gate 2 | Pilot telemetry (`/`) | `buildingsTotal = 5340` (`4674 / 527 / 129 / 10`), `treesTotal = 14138` (`12067 / 1259 / 812`), `treesBySpecies = {mango_narra 8433, rain_tree 3453, coconut_palm 887, mangrove 812, royal_palm 372, flame_tree 181}`, `roadsTotal = 676`, `parkingAreasTotal = 45`, `waterPolygonsTotal = 20`, `drawCalls = 57` (`<= 72`), `triangles = 1649625` (`<= 2200000`), all 9 chunks active |
| Gate 2 | Golden Hour preset click + warmth | HUD clock `17:15 PHT`, preset active, `timeOfDayHours = 17.25`; warmth R/B `1.0139` (morning Southmall/SMDC) -> `1.4525` (golden) |
| Gate 2 | Visual QA screenshots (all 5 reviewed) | `pass4-3-southmall-smdc.png` (`3828` colors): textured SM Southmall roof with solar arrays and courtyard wing, white grid-mullioned SMDC condos, pastel Pilar Village houses and rain trees; `pass4-3-road-corridor.png` (`2996`): clear 4-lane Alabang-Zapote asphalt with white edge/dashed lines, double-yellow center, raised sidewalks, zebra crosswalks, rusted/weathered warehouse bays and avenue rain trees; `pass4-3-houses-variety.png` (`3306`): dense pastel houses with gabled/hipped/shed/flat-deck roofs, parapet decks, rooftop tanks and narrow local roads; `pass4-3-groves-flame.png` (`3030`): dense rain-tree umbrellas with vivid orange flame trees, white-striped parking apron foreground, thin blue creek at left, flat roof cropped lower-right; `pass4-3-golden.png` (`3653`): warm golden haze and long shadows over the same Southmall/SMDC view |
| Gate 3 | Raw hex sweep in `src/` outside `theme.ts` | `HEX_SWEEP_CLEAN` |
| Gate 3 | Lowercase `public/**` | `BAD_PUBLIC_CASE: []`, exit `0` |
| Gate 3 | Temp artifacts `.tmp-*` / `*.tmp.*` | none found |
| Gate 3 | Lockfile hygiene | `LOCKFILE_HYGIENE_OK` (`package-lock.json` only) |
| Gate 4 | Ports `127.0.0.1:3001`..`3010` teardown | all `http=000` |
| Commit | Commit on `main`, message `feat(pass-4.3): visual overhaul a with 3d roads, weathered buildings, canopies, and swaying trees` | Created; see `git log -n 6 --oneline` |

### Pass 4.3 notes

- `src/lib/scene/roads.ts` batches all 676 roads into 3 lane-marking tiers, sidewalks/medians into 1 mesh, 196 zebra crosswalks into 1 mesh and 45 parking aprons into 1 mesh (6 draw calls total); materials use `polygonOffsetFactor = -2` / `polygonOffsetUnits = -2`, meshes `receiveShadow = true` / `castShadow = false`.
- `src/lib/scene/landmarks-v2.ts` merges 7 gas station canopies and 2 covered courts into at most 2 shared meshes (`castShadow = true`, `receiveShadow = true`); buildings flagged `isFuelCanopy`/`isCoveredCourt` skip thick V1 boxes but still count toward `buildingsTotal = 5340`.
- `src/lib/scene/vegetation.ts` routes pilot trees to 5 species `InstancedMesh` buckets with exact `countsBySpecies`; fixture trees without `species` keep the 3 legacy meshes and `countsByKind` semantics. Sway is a shared `onBeforeCompile` vertex modification keyed by `uSwayTime` and driven by `updateVegetationTime`; zero shader warnings in E2E.
- Known visual notes for Pass 4.4: SM Southmall remains a flat satellite-textured roof (no curved mall mesh); `pass4-3-groves-flame.png` crops a large flat roof in the lower-right corner; fixture-dev stays a legacy 3-tree/no-road fixture. Pass 4.4 items (streetlights, signals, utility poles, parked cars, billboards, storefront signs, moving traffic, glowing windows, clouds) are intentionally not built.

Pass 4.3 is complete and ready for Xavi sign-off. Pass 4.4 moves to `127.0.0.1:3011` and is locked until sign-off.

## Section 14 — Pass 4.4 Verification Evidence

Recorded from verifier runs on 2026-12-24 in `/c/Projects/las-pinas-3d-sandbox`. The Pass 4.3 COMPLETE row above is unchanged and remains complete.

| Gate | Check | Result |
|---|---|---|
| Gate 1 | `npx tsc --noEmit` | exit `0` |
| Gate 1 | `npm run lint` (`eslint --max-warnings=0`) | exit `0` |
| Gate 1 | `npm test` (`vitest run`) | 12 files, `91/91` tests passed, exit `0` (`80` existing intact + `11` new Pass 4.4 tests: `street-props` 4, `traffic` 5, `clouds` 2; `buildings.test.ts` extended to 19 for the emissive facade atlas) |
| Gate 1 | `./.venv/Scripts/python.exe -m pytest baker/tests -q` | `52 passed`, exit `0` |
| Gate 1 | `npm run build` (`tsc --noEmit && vite build`) | exit `0`; existing `>500 kB` chunk advisory only |
| Gate 2 | `npm run test:e2e` (Playwright Chromium, `127.0.0.1:3011`) | `2/2` passed, exit `0`; zero console errors, zero shader warnings, zero 404/network errors, zero page errors |
| Gate 2 | Fixture telemetry (`/?world=fixture-dev`) | `buildingsTotal = 2`, `treesTotal = 4`, `waterPolygonsTotal = 1`, `propsTotal = 0`, `trafficVehiclesTotal = 0`, `drawCalls = 10` (`<= 14`), `triangles = 5252` |
| Gate 2 | Pilot telemetry (`/`) | `buildingsTotal = 5340`, `treesTotal = 14138`, `roadsTotal = 676`, `propsTotal = 2803` (`propsByKind = {billboard 9, gas_station_canopy 7, parked_car 1725, storefront_sign 656, streetlight 275, traffic_light 67, utility_pole 62, covered_court 2}`), `trafficVehiclesTotal = 240`, `drawCalls = 76` (`<= 90`), `triangles = 1973815` (`<= 2250000`), all 9 chunks active |
| Gate 2 | Live traffic motion (sample A -> ~900 ms + frame wait -> sample B) | `PILOT_LIVE_TRAFFIC_DELTA_METERS = 3.537` (`> 1.0 m`), zero NaN positions |
| Gate 2 | Time-of-day | Golden Hour click `17:15 PHT`, `timeOfDayHours = 17.25`, warmth R/B `0.9298` -> `1.3004` (golden clouds); Twilight `18.6` / `18:36 PHT` clean, clipping `{black 0.0007, white 0}` |
| Gate 2 | Visual QA screenshots (all 5 reviewed) | `pass4-4-alabang-zapote-life.png` (`2751` colors): Alabang-Zapote corridor with sedans/vans/jeepneys, streetlights, utility poles/cables, dense roofs and trees under soft clouds; `pass4-4-intersection-closeup.png` (`2471`): mast-arm traffic signal with glowing green lens, two zebra crosswalks, crossing car, yellow center line, utility pole and cables, surrounding roofs/trees (storefront signs hidden by roofs in this frame); `pass4-4-parking-apron.png` (`2870`): marked parking apron with colorful parked cars, dense trees, mall behind; `pass4-4-golden-clouds.png` (`2857`): warm apricot/rose clouds over mall and condo blocks, subtle streetlamp/billboard glow; `pass4-4-twilight-glow.png` (`3159`): lit window grids across mall/condos, rose dusk sky, clouds, clean exposure (zero clipped whites) |
| Gate 3 | Raw hex sweep in `src/` outside `theme.ts` | `HEX_SWEEP_CLEAN` |
| Gate 3 | Lowercase `public/**` | `BAD_PUBLIC_CASE: []`, exit `0` |
| Gate 3 | Temp artifacts `.tmp-*` / `*.tmp.*` | none found |
| Gate 3 | Lockfile hygiene | `LOCKFILE_HYGIENE_OK` (`package-lock.json` only) |
| Gate 4 | Ports `127.0.0.1:3001`..`3011` teardown | all `http=000` |
| Commit | Commit on `main`, message `feat(pass-4.4): visual overhaul b with street props, parked cars, live traffic, signage, glow, and clouds` | Created; see `git log -n 6 --oneline` |

### Pass 4.4 notes

- `traffic.ts` reads baked `trafficLanes[].points` triples as `[x, z, elevationMeters]`, even though `BakedTrafficLane.points` types them as `[x, y, z]`; this matches the on-disk pilot data and keeps vehicles on the road surface. Unit fixtures use `[x, z, 5]`. Future schema work should align the `.d.ts` typing with the disk order.
- Signal state cycles green `10 s` -> amber `2.5 s` -> red `11.5 s` (`24 s`, hash-offset per intersection); signal keys are unique by position (`${id}@${Math.round(x*10)}:${Math.round(z*10)}`).
- Traffic quota: lanes `>= 35 m`, baseline `1` per lane plus proportional extras, cap `240`; deterministic fleet mix sedan `34%`, suv_van `24%`, jeepney `14%`, box_truck `10%`, motorcycle `18%`.
- Facade emissive uses a 4th `2048x2048` SRGB canvas after map/bump/roughness with a separate seeded RNG; `56%` window occupancy, `28%` cool white; Band 4 trim stays black and adds zero draw calls.
- Cloud dome: `CLOUD_DOME_FLATTEN = 0.05`, radial edge fade `0.88..1.0`, horizon mix `0.82..0.99` x `0.62`, cover `smoothstep(0.48, 0.66, body)`.
- Static props (`parked_car`, `streetlight` poles, `utility_pole`, `traffic_light` housings, billboard frames) cast and receive shadows; dynamic vehicles, lamps, glows, ground pools, signal lenses and clouds do not.

Pass 4.4 is complete and ready for Xavi sign-off. Pass 5 moves to `127.0.0.1:3012` and is locked until sign-off.
