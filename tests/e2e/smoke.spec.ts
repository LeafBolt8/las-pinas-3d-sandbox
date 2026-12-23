import { expect, test } from "@playwright/test";
import {
  FIXTURE_PASS4_3_DRAW_CALL_BUDGET,
  PILOT_PASS4_3_DRAW_CALL_BUDGET,
  PILOT_PASS4_3_TRIANGLE_BUDGET,
} from "../../src/lib/constants/world";
import { mkdirSync } from "node:fs";
import { inflateSync } from "node:zlib";

const FIXTURE_SCREENSHOT_PATH = "test-results/pass4-fixture-full.png";
const PILOT_SOUTHMALL_SCREENSHOT_PATH = "test-results/pass4-3-southmall-smdc.png";
const PILOT_ROAD_SCREENSHOT_PATH = "test-results/pass4-3-road-corridor.png";
const PILOT_HOUSES_SCREENSHOT_PATH = "test-results/pass4-3-houses-variety.png";
const PILOT_GROVES_SCREENSHOT_PATH = "test-results/pass4-3-groves-flame.png";
const PILOT_GOLDEN_SCREENSHOT_PATH = "test-results/pass4-3-golden.png";
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MIN_CANVAS_WIDTH = 800;
const MIN_CANVAS_HEIGHT = 500;
const THREE_MIN_REVISION = 186;
const MIN_UNIQUE_COLORS = 64;
const MIN_PILOT_UNIQUE_COLORS = 128;
const COLOR_SAMPLE_STEP = 13;
const FIXTURE_BUILDINGS_TOTAL = 2;
const FIXTURE_TREES_TOTAL = 4;
const FIXTURE_WATER_POLYGONS_TOTAL = 1;
const FIXTURE_TREES_BY_KIND = {
  tropical_broadleaf: 2,
  palm: 1,
  mangrove_cluster: 1,
} as const;
const FIXTURE_MIN_TRIANGLES = 2048;
const PILOT_CHUNK_IDS = [
  "c_0_0",
  "c_1_0",
  "c_2_0",
  "c_0_1",
  "c_1_1",
  "c_2_1",
  "c_0_2",
  "c_1_2",
  "c_2_2",
] as const;
const PILOT_BUILDINGS_TOTAL = 5340;
const PILOT_TREES_TOTAL = 14138;
const PILOT_MIN_GROVE_TREES = 6000;
const PILOT_TREES_BY_KIND = {
  tropical_broadleaf: 12067,
  palm: 1259,
  mangrove_cluster: 812,
} as const;
const PILOT_WATER_POLYGONS_TOTAL = 20;
const PILOT_TREES_BY_SPECIES = {
  mango_narra: 8433,
  rain_tree: 3453,
  coconut_palm: 887,
  mangrove: 812,
  royal_palm: 372,
  flame_tree: 181,
} as const;
const PILOT_ROADS_TOTAL = 676;
const PILOT_PARKING_AREAS_TOTAL = 45;
const PILOT_MIN_DRAW_CALLS = 10;
const PILOT_MAX_DRAW_CALLS = PILOT_PASS4_3_DRAW_CALL_BUDGET;
const PILOT_MIN_TRIANGLES = 199_216;
const PILOT_MAX_TRIANGLES = PILOT_PASS4_3_TRIANGLE_BUDGET;
const PILOT_SOUTHMALL_POS = [470, 260, 380] as const;
const PILOT_SOUTHMALL_TARGET = [190, 12, 40] as const;
const PILOT_ROAD_POS = [-346, 58, -547] as const;
const PILOT_ROAD_TARGET = [-130, 8, -425] as const;
const PILOT_HOUSES_POS = [-40, 48, 205] as const;
const PILOT_HOUSES_TARGET = [-155, 4, 105] as const;
const PILOT_GROVES_POS = [195, 105, -30] as const;
const PILOT_GROVES_TARGET = [-10, 16, -275] as const;
const CAMERA_SETTLE_MS = 450;
const GOLDEN_WARMTH_MARGIN = 0.03;

interface DecodedPng {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
  readonly bytesPerPixel: number;
}

function paethPredictor(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const distanceLeft = Math.abs(estimate - left);
  const distanceUp = Math.abs(estimate - up);
  const distanceUpLeft = Math.abs(estimate - upLeft);
  if (distanceLeft <= distanceUp && distanceLeft <= distanceUpLeft) {
    return left;
  }
  if (distanceUp <= distanceUpLeft) {
    return up;
  }
  return upLeft;
}

function decodePng(fileBuffer: Buffer): DecodedPng {
  if (!fileBuffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error("Screenshot is not a PNG file");
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatChunks: Buffer[] = [];

  while (offset < fileBuffer.length) {
    const length = fileBuffer.readUInt32BE(offset);
    offset += 4;
    const type = fileBuffer.toString("ascii", offset, offset + 4);
    offset += 4;
    const data = fileBuffer.subarray(offset, offset + length);
    offset += length + 4;
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data.readUInt8(8);
      colorType = data.readUInt8(9);
      interlace = data.readUInt8(12);
    } else if (type === "IDAT") {
      idatChunks.push(data);
    } else if (type === "IEND") {
      break;
    }
  }

  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6) || interlace !== 0) {
    throw new Error(
      `Unsupported PNG format: bitDepth=${bitDepth} colorType=${colorType} interlace=${interlace}`,
    );
  }

  const bytesPerPixel = colorType === 6 ? 4 : 3;
  const stride = width * bytesPerPixel;
  const raw = inflateSync(Buffer.concat(idatChunks));
  const pixels = new Uint8Array(height * stride);

  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const rowStart = y * (stride + 1) + 1;
    const outStart = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const value = raw[rowStart + x] ?? 0;
      const left = x >= bytesPerPixel ? (pixels[outStart + x - bytesPerPixel] ?? 0) : 0;
      const up = y > 0 ? (pixels[outStart - stride + x] ?? 0) : 0;
      const upLeft =
        y > 0 && x >= bytesPerPixel ? (pixels[outStart - stride + x - bytesPerPixel] ?? 0) : 0;
      let reconstructed = value;
      if (filter === 1) {
        reconstructed = value + left;
      } else if (filter === 2) {
        reconstructed = value + up;
      } else if (filter === 3) {
        reconstructed = value + Math.floor((left + up) / 2);
      } else if (filter === 4) {
        reconstructed = value + paethPredictor(left, up, upLeft);
      } else if (filter !== 0) {
        throw new Error(`Unknown PNG filter type ${String(filter)}`);
      }
      pixels[outStart + x] = reconstructed & 0xff;
    }
  }

  return { width, height, pixels, bytesPerPixel };
}

function countUniqueColors(png: DecodedPng): number {
  const colors = new Set<number>();
  for (let y = 0; y < png.height; y += COLOR_SAMPLE_STEP) {
    for (let x = 0; x < png.width; x += COLOR_SAMPLE_STEP) {
      const index = (y * png.width + x) * png.bytesPerPixel;
      const red = png.pixels[index] ?? 0;
      const green = png.pixels[index + 1] ?? 0;
      const blue = png.pixels[index + 2] ?? 0;
      colors.add((red << 16) | (green << 8) | blue);
    }
  }
  return colors.size;
}

function meanRedToBlueRatio(png: DecodedPng): number {
  let redTotal = 0;
  let blueTotal = 0;
  for (let y = 0; y < png.height; y += COLOR_SAMPLE_STEP) {
    for (let x = 0; x < png.width; x += COLOR_SAMPLE_STEP) {
      const index = (y * png.width + x) * png.bytesPerPixel;
      redTotal += png.pixels[index] ?? 0;
      blueTotal += png.pixels[index + 2] ?? 0;
    }
  }
  return redTotal / Math.max(blueTotal, 1);
}

test("fixture world renders terrain, buildings, instanced trees, water and HUD", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  const shaderWarnings: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(message.text());
    }
    if (message.type() === "warning" && /shader|WebGLProgram/i.test(message.text())) {
      shaderWarnings.push(message.text());
    }
  });
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });

  await page.goto("/?world=fixture-dev", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__SANDBOX_DEBUG__?.ready === true, undefined, {
    timeout: 30_000,
  });

  const debug = await page.evaluate(() => window.__SANDBOX_DEBUG__ ?? null);
  expect(debug).not.toBeNull();
  if (debug === null) {
    return;
  }

  console.log(
    "SANDBOX_TELEMETRY",
    JSON.stringify({
      buildingsTotal: debug.buildingsTotal,
      buildingsByArchetype: debug.buildingsByArchetype,
      treesTotal: debug.treesTotal,
      treesByKind: debug.treesByKind,
      treesBySpecies: debug.treesBySpecies,
      roadsTotal: debug.roadsTotal,
      parkingAreasTotal: debug.parkingAreasTotal,
      waterPolygonsTotal: debug.waterPolygonsTotal,
      timeOfDayHours: debug.timeOfDayHours,
      drawCalls: debug.drawCalls,
      triangles: debug.triangles,
      activeChunks: debug.activeChunks,
      threeRevision: debug.threeRevision,
      cameraLatLon: debug.cameraLatLon,
    }),
  );

  expect(debug.error).toBeNull();
  expect(debug.worldId).toBe("fixture-dev");
  expect(consoleErrors).toEqual([]);
  expect(shaderWarnings).toEqual([]);
  expect(pageErrors).toEqual([]);
  expect(debug.buildingsTotal).toBe(FIXTURE_BUILDINGS_TOTAL);
  expect(debug.treesTotal).toBe(FIXTURE_TREES_TOTAL);
  expect(debug.treesByKind).toEqual(FIXTURE_TREES_BY_KIND);
  expect(debug.treesBySpecies).toEqual({});
  expect(debug.roadsTotal).toBe(0);
  expect(debug.parkingAreasTotal).toBe(0);
  expect(debug.waterPolygonsTotal).toBe(FIXTURE_WATER_POLYGONS_TOTAL);

  const canvas = page.locator("canvas");
  await expect(canvas).toHaveCount(1);
  const canvasSize = await canvas.evaluate((node) => {
    const element = node as HTMLCanvasElement;
    return { width: element.width, height: element.height };
  });
  expect(canvasSize.width).toBeGreaterThanOrEqual(MIN_CANVAS_WIDTH);
  expect(canvasSize.height).toBeGreaterThanOrEqual(MIN_CANVAS_HEIGHT);

  expect(debug.drawCalls).toBeGreaterThan(0);
  expect(debug.drawCalls).toBeLessThanOrEqual(FIXTURE_PASS4_3_DRAW_CALL_BUDGET);
  expect(debug.triangles).toBeGreaterThanOrEqual(FIXTURE_MIN_TRIANGLES);
  expect(debug.activeChunks).toContain("c_0_0");
  expect(Number(debug.threeRevision)).toBeGreaterThanOrEqual(THREE_MIN_REVISION);

  const hud = page.locator(".hud-root");
  await expect(hud).toContainText("Las Piñas");
  await expect(hud).toContainText("Las Piñas Dev Fixture (1 Chunk)");
  await expect.poll(async () => hud.innerText()).toContain("READY");
  const hudText = await hud.innerText();
  expect(hudText).toMatch(/14\.4[23]\d/);
  await expect(page.locator('[data-field="camera-latlon"]')).toHaveText(/14\.4[23]\d/);
  await expect(page.locator('[data-field="draw-calls"]')).toHaveText(/^[1-9]\d*$/);
  await expect(page.locator('[data-field="triangles"]')).toHaveText(/^[1-9]\d*$/);
  await expect(page.locator('[data-field="active-chunks"]')).toHaveText("1 / 1 chunks");
  await expect(page.locator('[data-field="buildings"]')).toHaveText("2");
  await expect(page.locator('[data-field="trees"]')).toHaveText("4");
  await expect(page.locator('[data-field="water"]')).toHaveText("1");
  await expect(page.locator('[data-field="time-of-day"]')).toHaveText("09:30 PHT");
  await expect(page.locator('[aria-label="Time of day"]')).toHaveCount(1);
  await expect(page.locator(".hud-timeofday__preset")).toHaveCount(4);

  mkdirSync("test-results", { recursive: true });
  const screenshot = await page.screenshot({ path: FIXTURE_SCREENSHOT_PATH, fullPage: false });
  const decoded = decodePng(screenshot);
  expect(decoded.width).toBeGreaterThanOrEqual(MIN_CANVAS_WIDTH);
  expect(decoded.height).toBeGreaterThanOrEqual(MIN_CANVAS_HEIGHT);
  const uniqueColors = countUniqueColors(decoded);
  expect(uniqueColors).toBeGreaterThan(MIN_UNIQUE_COLORS);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test("real Las Piñas pilot world renders vegetation, water, shadows and time of day", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const consoleErrors: string[] = [];
  const shaderWarnings: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(message.text());
    }
    if (message.type() === "warning" && /shader|WebGLProgram/i.test(message.text())) {
      shaderWarnings.push(message.text());
    }
  });
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__SANDBOX_DEBUG__?.ready === true, undefined, {
    timeout: 30_000,
  });

  const debug = await page.evaluate(() => window.__SANDBOX_DEBUG__ ?? null);
  expect(debug).not.toBeNull();
  if (debug === null) {
    return;
  }

  console.log(
    "PILOT_TELEMETRY",
    JSON.stringify({
      buildingsTotal: debug.buildingsTotal,
      buildingsByArchetype: debug.buildingsByArchetype,
      treesTotal: debug.treesTotal,
      treesByKind: debug.treesByKind,
      treesBySpecies: debug.treesBySpecies,
      roadsTotal: debug.roadsTotal,
      parkingAreasTotal: debug.parkingAreasTotal,
      waterPolygonsTotal: debug.waterPolygonsTotal,
      timeOfDayHours: debug.timeOfDayHours,
      drawCalls: debug.drawCalls,
      triangles: debug.triangles,
      activeChunks: debug.activeChunks,
      threeRevision: debug.threeRevision,
      cameraLatLon: debug.cameraLatLon,
    }),
  );

  expect(debug.error).toBeNull();
  expect(debug.worldId).toBe("pilot");
  expect(consoleErrors).toEqual([]);
  expect(shaderWarnings).toEqual([]);
  expect(pageErrors).toEqual([]);
  expect(debug.activeChunks).toHaveLength(9);
  expect([...debug.activeChunks].sort()).toEqual([...PILOT_CHUNK_IDS].sort());
  expect(debug.buildingsTotal).toBe(PILOT_BUILDINGS_TOTAL);
  expect(debug.buildingsByArchetype).toEqual({
    residential_house: 4674,
    commercial_strip: 527,
    commercial_large: 129,
    midrise_condo: 10,
  });
  expect(debug.treesTotal).toBe(PILOT_TREES_TOTAL);
  expect(debug.treesTotal).toBeGreaterThanOrEqual(PILOT_MIN_GROVE_TREES);
  expect(debug.treesByKind).toEqual(PILOT_TREES_BY_KIND);
  expect(debug.treesBySpecies).toEqual(PILOT_TREES_BY_SPECIES);
  expect(debug.roadsTotal).toBe(PILOT_ROADS_TOTAL);
  expect(debug.parkingAreasTotal).toBe(PILOT_PARKING_AREAS_TOTAL);
  expect(debug.waterPolygonsTotal).toBe(PILOT_WATER_POLYGONS_TOTAL);
  expect(debug.timeOfDayHours).toBe(9.5);
  expect(debug.drawCalls).toBeGreaterThanOrEqual(PILOT_MIN_DRAW_CALLS);
  expect(debug.drawCalls).toBeLessThanOrEqual(PILOT_MAX_DRAW_CALLS);
  expect(debug.triangles).toBeGreaterThanOrEqual(PILOT_MIN_TRIANGLES);
  expect(debug.triangles).toBeLessThanOrEqual(PILOT_MAX_TRIANGLES);
  expect(Number(debug.threeRevision)).toBeGreaterThanOrEqual(THREE_MIN_REVISION);

  const hud = page.locator(".hud-root");
  await expect(hud).toContainText("Las Piñas Pilot Slice");
  await expect.poll(async () => hud.innerText()).toContain("READY");
  await expect(page.locator('[data-field="active-chunks"]')).toHaveText("9 / 9 chunks");
  await expect(page.locator('[data-field="buildings"]')).toHaveText("5,340");
  await expect(page.locator('[data-field="trees"]')).toHaveText("14,138");
  await expect(page.locator('[data-field="water"]')).toHaveText("20");
  await expect(page.locator('[data-field="draw-calls"]')).toHaveText(/^(1[0-9]|[2-6][0-9]|7[0-2])$/);
  await expect(page.locator('[data-field="triangles"]')).toHaveText(/^\d{6,7}$/);
  await expect(page.locator('[data-field="time-of-day"]')).toHaveText("09:30 PHT");

  const canvas = page.locator("canvas");
  await expect(canvas).toHaveCount(1);
  const canvasSize = await canvas.evaluate((node) => {
    const element = node as HTMLCanvasElement;
    return { width: element.width, height: element.height };
  });
  expect(canvasSize.width).toBeGreaterThanOrEqual(MIN_CANVAS_WIDTH);
  expect(canvasSize.height).toBeGreaterThanOrEqual(MIN_CANVAS_HEIGHT);

  mkdirSync("test-results", { recursive: true });

  const setPilotView = async (
    hours: number,
    pos: readonly [number, number, number],
    target: readonly [number, number, number],
  ): Promise<void> => {
    await page.evaluate(
      (cameraView) => {
        window.__SANDBOX_DEBUG__?.setTimeOfDay(cameraView.hours);
        window.__SANDBOX_DEBUG__?.setCameraView(
          [cameraView.pos[0], cameraView.pos[1], cameraView.pos[2]],
          [cameraView.target[0], cameraView.target[1], cameraView.target[2]],
        );
      },
      { hours, pos, target },
    );
    await page.waitForTimeout(CAMERA_SETTLE_MS);
  };
  const captureShot = async (
    path: string,
    label: string,
  ): Promise<{ colors: number; warmth: number }> => {
    const shot = await page.screenshot({ path, fullPage: false });
    const png = decodePng(shot);
    const colors = countUniqueColors(png);
    const warmth = meanRedToBlueRatio(png);
    console.log(label, "UNIQUE_COLORS", String(colors));
    console.log(label, "WARMTH", warmth.toFixed(4));
    expect(png.width).toBeGreaterThanOrEqual(MIN_CANVAS_WIDTH);
    expect(png.height).toBeGreaterThanOrEqual(MIN_CANVAS_HEIGHT);
    expect(colors).toBeGreaterThan(MIN_PILOT_UNIQUE_COLORS);
    return { colors, warmth };
  };

  // 1. Oblique over SM Southmall, grid-mullioned white SMDC condos, Pilar Village houses and rain trees.
  await setPilotView(9.5, PILOT_SOUTHMALL_POS, PILOT_SOUTHMALL_TARGET);
  const southmall = await captureShot(PILOT_SOUTHMALL_SCREENSHOT_PATH, "PILOT_SOUTHMALL_SMDC");

  // 2. Mid-low corridor looking down Alabang-Zapote Road: 4-lane asphalt, markings,
  //    sidewalks, zebra crosswalks, median strip, weathered/rusted warehouse bays.
  await setPilotView(9.5, PILOT_ROAD_POS, PILOT_ROAD_TARGET);
  await captureShot(PILOT_ROAD_SCREENSHOT_PATH, "PILOT_ROAD_CORRIDOR");

  // 3. Close-up over subdivision houses: gabled/hipped/shed/flat-deck mix, pastel walls,
  //    weathered/rusted roofs, rooftop water tanks, and local marked roads.
  await setPilotView(9.5, PILOT_HOUSES_POS, PILOT_HOUSES_TARGET);
  await captureShot(PILOT_HOUSES_SCREENSHOT_PATH, "PILOT_HOUSES_VARIETY");

  // 4. Dense rain-tree umbrella grove with sparse flame trees and a marked parking apron.
  await setPilotView(9.5, PILOT_GROVES_POS, PILOT_GROVES_TARGET);
  await captureShot(PILOT_GROVES_SCREENSHOT_PATH, "PILOT_GROVES_FLAME");

  // 5. Golden Hour: click the preset, confirm HUD/debug updates, capture warmth from the
  //    same Southmall/SMDC camera so the morning-to-golden warmth delta is directly comparable.
  await setPilotView(9.5, PILOT_SOUTHMALL_POS, PILOT_SOUTHMALL_TARGET);
  await page.locator('[data-preset="golden"]').click();
  await expect(page.locator('[data-field="time-of-day"]')).toHaveText("17:15 PHT");
  await expect(page.locator('[data-preset="golden"]')).toHaveClass(/is-active/);
  await expect
    .poll(async () => page.evaluate(() => window.__SANDBOX_DEBUG__?.timeOfDayHours ?? -1))
    .toBe(17.25);
  await page.waitForTimeout(CAMERA_SETTLE_MS);
  const golden = await captureShot(PILOT_GOLDEN_SCREENSHOT_PATH, "PILOT_GOLDEN");
  expect(golden.warmth).toBeGreaterThan(southmall.warmth + GOLDEN_WARMTH_MARGIN);

  expect(consoleErrors).toEqual([]);
  expect(shaderWarnings).toEqual([]);
  expect(pageErrors).toEqual([]);
});
