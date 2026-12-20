# HANDOFF.md — Operational Runbook for Iniesta

This runbook is the cold-start operational guide for Iniesta, the Windows 11 terminal executor. Read `ARCHITECTHANDOFF.md`, this file, `STATUS.md` and `PRD.md` before any pass. The repository root is `C:\Projects\las-pinas-3d-sandbox` (Git Bash: `/c/Projects/las-pinas-3d-sandbox`).

## 1. Environment & Toolchain

| Tool | Verified value | Rule |
|---|---|---|
| OS | Windows 11 | Use Git Bash and POSIX syntax |
| Node.js | `v24.22.0` | Verified in Pre-Pass 0 |
| npm | `11.19.1` | `npm` locked; never create `pnpm-lock.yaml`, `yarn.lock` or `bun.lockb` |
| Git | `2.56.0.windows.2` | Branch `main`, `core.autocrlf=false`, `core.eol=lf` |
| Python | `3.14.8` | Baker runs inside project-local `.venv/` with `pip` |

- Baker packages: `Pillow`, `numpy`, `shapely`, `requests`, plus optional `duckdb` (direct Overture GeoParquet reads with automatic OSM Overpass fallback). Zero GDAL/rasterio C-build requirement.
- Run Python as `.venv/Scripts/python.exe` after the venv exists. Never install baker packages into the global Python.
- PowerShell rules on this machine: use `powershell.exe -NoProfile -Command '...'` for short commands with no inner single quotes; write longer PowerShell to a `.ps1` file in the system temp folder and run it with `-File`. Never put PowerShell in bash double quotes.
- Git Bash converts leading `/` arguments to Windows paths. Use `MSYS2_ARG_CONV_EXCL='*'` for native switches that start with `/`.

## 2. Windows 11 & Three.js Hygiene Rules

**Servers and network**

- Bind every dev and preview server strictly to `127.0.0.1`. Never bind `0.0.0.0`.
- Spawn subprocesses with `shell: false`.
- The viewer makes zero third-party API calls at runtime. All data is baked under `/public/world/<region-id>/`.
- Tests are fully offline. Baker fetchers use injectable adapters; viewer tests use `/public/world/fixture-dev/`.

**Files and paths**

- All filenames under `/public/**` are strictly lowercase.
- LF line endings everywhere via `.gitattributes`; CRLF only for `*.bat`.
- Write every baker artifact to `.tmp.<pid>.<counter>` and rename it atomically. Retry Windows `EPERM`/`EBUSY` up to `ATOMIC_RENAME_MAX_RETRIES = 5`. Delete `.tmp.*` files on failure.
- Never edit `.agents/**`, `.claude/**` or `skills-lock.json` by hand.
- Never create `.md` placeholders such as unfinished markers in any file.

**Three.js performance**

- No per-building or per-tree `THREE.Mesh`. Merge buildings per `500 m × 500 m` chunk into `<= 3` batched meshes (`walls`, `pitchedRoofs`, `flatSatelliteRoofs`).
- Render trees with `THREE.InstancedMesh` using 3 meshes (`tropical_broadleaf`, `palm`, `mangrove_cluster`).
- Hard pilot draw-call ceiling: `<= 65` for the full `3 × 3` slice (9 terrain + `<= 27` building + `<= 9` water + 3–9 tree + sky/helpers).
- Keep all constants in `src/lib/constants/world.ts` and `baker/constants.py`. No magic numbers.
- No raw hex color literals in `src/` outside `src/lib/constants/theme.ts`.

**Testing and TypeScript**

- TypeScript: `strict: true`, `forceConsistentCasingInFileNames: true`, `noUncheckedIndexedAccess: true`, zero `any`, ESLint `--max-warnings=0`.
- Vitest excludes `.agents/**` and `.claude/**`.
- Playwright on headless Windows: if Chromium WebGL fails, add safe GPU flags such as `--use-angle=swiftshader` and `--enable-unsafe-swiftshader` in the Playwright launch config only. Never change app code to hide a browser flag problem.
- Zero weakening, skipping or deleting of tests. Write a failing test first for bug fixes, then fix the cause and rerun the same test.
- Report raw output and exit codes. Never pipe a check into `head` or `tail` when its exit status matters.

## 3. Verified Skill Usage Matrix

The 14 verified folders under `.agents/skills/` (identical set under `.claude/skills/`):

| Skill folder | Source | Active passes |
|---|---|---|
| `3dviz-pro-max` | `viettranx/3dviz-pro-max` | 1, 3, 4, 5, 6 |
| `browser-testing-with-devtools` | `addyosmani/agent-skills` | 1, 3, 4, 5 |
| `debugging-and-error-recovery` | `addyosmani/agent-skills` | 1, 2, 3, 4, 5, 6 |
| `incremental-implementation` | `addyosmani/agent-skills` | 1, 2, 3, 4, 5, 6 |
| `spec-driven-development` | `addyosmani/agent-skills` | 0, 1, 2, 3, 4, 5, 6 |
| `threejs-fundamentals` | `cloudai-x/threejs-skills` | 1, 3, 4, 5, 6 |
| `threejs-geometry` | `cloudai-x/threejs-skills` | 1, 3, 4 |
| `threejs-interaction` | `cloudai-x/threejs-skills` | 1, 5 |
| `threejs-lighting` | `cloudai-x/threejs-skills` | 4, 6 |
| `threejs-materials` | `cloudai-x/threejs-skills` | 3, 4, 6 |
| `threejs-performance` | `cloudai-x/threejs-skills` | 1, 3, 4, 5, 6 |
| `threejs-shaders` | `cloudai-x/threejs-skills` | 4, 6 |
| `threejs-spatial-data` | `cesartevisual/threejs-skills` | 0, 1, 2, 5, 6 |
| `threejs-textures` | `cloudai-x/threejs-skills` | 3, 4 |

Anti-collision lock: `cesartevisual/threejs-skills` contributed ONLY `threejs-spatial-data`. Never install any other skill from that repo.

## 4. Sequential Dev Port Table (Passes 1–6)

Only one pass port is active at a time. Start a server only on the port of the current pass. Before closing the pass, stop the server and run the teardown command.

| Pass | Bind address | Teardown check command | Expected |
|---|---|---|---|
| Pass 1 | `127.0.0.1:3001` | `curl -s -o /dev/null -w "http=%{http_code}\n" http://127.0.0.1:3001` | `http=000` |
| Pass 2 | `127.0.0.1:3002` | `curl -s -o /dev/null -w "http=%{http_code}\n" http://127.0.0.1:3002` | `http=000` |
| Pass 3 | `127.0.0.1:3003` | `curl -s -o /dev/null -w "http=%{http_code}\n" http://127.0.0.1:3003` | `http=000` |
| Pass 4 | `127.0.0.1:3004` | `curl -s -o /dev/null -w "http=%{http_code}\n" http://127.0.0.1:3004` | `http=000` |
| Pass 5 | `127.0.0.1:3005` | `curl -s -o /dev/null -w "http=%{http_code}\n" http://127.0.0.1:3005` | `http=000` |
| Pass 6 | `127.0.0.1:3006` | `curl -s -o /dev/null -w "http=%{http_code}\n" http://127.0.0.1:3006` | `http=000` |

- Pass 0 has no port.
- A pass cannot be signed off while its teardown check returns anything other than `http=000`.
- Use `process` background commands for servers and read their logs.

## 5. 2-Strike Rule Halt Protocol

- If the same command or fix attempt fails twice in a row, halt immediately.
- Report verbatim:
  1. the exact command run,
  2. the exit code,
  3. the raw stdout/stderr,
  4. every file and folder currently created or changed on disk.
- Do not improvise a workaround. Wait for Xavi.
- Record the halt in the Pass Log before ending the turn.

## 6. Active-Window Log Rotation

- Keep the current pass log plus the last 2 pass logs in this file.
- Once the project moves past Pass 4, move older pass log entries into `PASS_ARCHIVE.md` and leave a one-line reference here.
- Never delete history. Rotate it.

## 7. Chronological Pass Log

### Pre-Pass 0 — COMPLETE (2026-12-20)

- Created `C:\Projects\las-pinas-3d-sandbox`, empty before setup.
- `git init -b main`, `core.autocrlf=false`, `core.eol=lf`.
- Toolchain verified: Node `v24.22.0`, npm `11.19.1`, Git `2.56.0.windows.2`, Python `3.14.8`.
- Installed 14 skills at project scope with `--copy` and telemetry disabled: 4 from `addyosmani/agent-skills`, 8 from `cloudai-x/threejs-skills`, 1 from `cesartevisual/threejs-skills` (`threejs-spatial-data` only), 1 from `viettranx/3dviz-pro-max`.
- Verified `.agents/skills` count = 14 and `.claude/skills` count = 14, every folder has `SKILL.md`, `skills-lock.json` confirms the anti-collision lock.
- No app files, no `.md` files, no commit yet.

### Pass 0 — COMPLETE (2026-12-20)

- Scope: documentation, coordinate contract, schemas, theme tokens, invariants and roadmap only. No port. Zero application code.
- Created `.gitattributes`, `.gitignore`, `ARCHITECTHANDOFF.md`, `HANDOFF.md`, `STATUS.md`, `PRD.md`, all with LF line endings.
- Locked invariants: $0 offline static bake, reversible `+X = East / -Z = North / +Y = Up` coordinate contract with pilot origin `14.4328, 121.0085`, elevation datum, 60 FPS chunk-batching and instancing budget with `<= 65` pilot draw calls, offline determinism, atomic persistence with bounded Windows retry, strict TypeScript and Windows hygiene.
- Gates 1–6 passed: zero app scaffold, Sections A–E present, zero placeholder markers, LF endings verified, 14 skills unchanged with zero `.tmp-*` artifacts, port `127.0.0.1:3001` returned `http=000`.
- Baseline commit created on `main`: `chore(pass-0): lock architecture docs, schemas, and verified skill inventory`. Baseline commit SHA `d3cf748` recorded in `STATUS.md`.
- Next pass: Pass 1 on `127.0.0.1:3001`, not started.

### Pass 1 — COMPLETE (2026-12-20)

- Scope: Vite + Three.js `r186+` scaffold, reversible projection, deterministic 1-chunk dev fixture, baseline terrain viewer and Manila Glass HUD. Server port `127.0.0.1:3001`, torn down after checks.
- Installed with `npm`: `three@0.186.1`, Vite `8.4.4`, TypeScript, Vitest `5.1.2`, ESLint flat config, Playwright + Chromium. `npx playwright install chromium` installed Chrome for Testing 161 (chromium v1260) and headless shell.
- Created root configs (`package.json`, `package-lock.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `eslint.config.js`, `playwright.config.ts`, `index.html`), `src/**`, `scripts/generate-fixture.mjs`, `public/favicon.ico`, `public/world/fixture-dev/**`, `tests/unit/**` and `tests/e2e/smoke.spec.ts`.
- Fixture generator renders `satellite.jpg` in headless Chromium canvas and writes deterministic JSON for elevation (33 x 33, 0.5 m to 14.0 m), 2 buildings, 4 trees and 1 creek polygon, plus a valid 32 x 32 ICO favicon. All names under `public/` are lowercase.
- First verification round had four failures: missing `vite/client` type reference for the CSS import, `document` global lint error in the fixture script, and two projection test failures (an over-tight check against the approximated doc value `107,807.4` and `-0` vs `+0` on the z axis). Fixed by adding `src/vite-env.d.ts`, a `/* global document */` comment, canonical zero normalization in `latLonToLocal`, and a formula-based assertion. No test was weakened or skipped.
- Final gates: `tsc --noEmit` exit 0; `npm run lint` exit 0; `npm test` 25/25 passed; `npm run build` exit 0; `npm run test:e2e` 1/1 passed with telemetry `drawCalls=1`, `triangles=2048`, `activeChunks=["c_0_0"]`, `threeRevision="186"`, zero console and page errors; screenshot `test-results/pass1-fixture-terrain.png` visually reviewed and confirmed rendered; hex sweep clean; public lowercase clean; no temp artifacts; port `3001` returned `http=000`.
- Commit message: `feat(pass-1): scaffold vite threejs viewer, geo projection, and fixture terrain`. No amend after commit.
- Next pass: Pass 2 on `127.0.0.1:3002`, not started.
