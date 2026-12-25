import { expect, test, type Locator } from "@playwright/test";
import {
  FIXTURE_PASS5_DRAW_CALL_BUDGET,
  METERS_PER_DEG_LAT,
  PILOT_LANDMARK_PRESETS,
  PILOT_ORIGIN,
  PILOT_PASS5_DRAW_CALL_BUDGET,
  PILOT_PASS5_TRIANGLE_BUDGET,
} from "../../src/lib/constants/world";
import { mkdirSync } from "node:fs";
import { inflateSync } from "node:zlib";

const FIXTURE_SCREENSHOT_PATH = "test-results/pass4-fixture-full.png";
const PILOT_ROAD_SCREENSHOT_PATH = "test-results/pass4-4-alabang-zapote-life.png";
const PILOT_INTERSECTION_SCREENSHOT_PATH = "test-results/pass4-4-intersection-closeup.png";
const PILOT_PARKING_SCREENSHOT_PATH = "test-results/pass4-4-parking-apron.png";
const PILOT_GOLDEN_SCREENSHOT_PATH = "test-results/pass4-4-golden-clouds.png";
const PILOT_TWILIGHT_SCREENSHOT_PATH = "test-results/pass4-4-twilight-glow.png";
const PASS5_HUD_SOUTHMALL_SCREENSHOT_PATH = "test-results/pass5-hud-southmall.png";
const PASS5_PRESET_ALABANG_SCREENSHOT_PATH = "test-results/pass5-preset-alabang-zapote.png";
const PASS5_FREEFLY_TWILIGHT_SCREENSHOT_PATH = "test-results/pass5-freefly-expanded-twilight.png";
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
const PILOT_MAX_DRAW_CALLS = PILOT_PASS5_DRAW_CALL_BUDGET;
const PILOT_MIN_TRIANGLES = 199_216;
const PILOT_MAX_TRIANGLES = PILOT_PASS5_TRIANGLE_BUDGET;
const PILOT_MIN_PROPS_TOTAL = 2700;
const PILOT_MIN_TRAFFIC_VEHICLES = 120;
const PILOT_TRAFFIC_MOTION_WAIT_MS = 900;
const PILOT_MIN_TRAFFIC_MOTION_METERS = 1.0;
const PILOT_ROAD_POS = [-346, 48, -547] as const;
const PILOT_ROAD_TARGET = [-130, 18, -425] as const;
const PILOT_INTERSECTION_POS = [-630, 19, 46] as const;
const PILOT_INTERSECTION_TARGET = [-621.5, 9, 29.7] as const;
const PILOT_PARKING_POS = [264, 36, 184] as const;
const PILOT_PARKING_TARGET = [254, 10, 132] as const;
const PILOT_GOLDEN_POS = [510, 175, 450] as const;
const PILOT_GOLDEN_TARGET = [120, 105, 10] as const;
const PILOT_TWILIGHT_POS = [470, 130, 360] as const;
const PILOT_TWILIGHT_TARGET = [180, 28, 60] as const;
const CAMERA_SETTLE_MS = 450;
const GOLDEN_WARMTH_MARGIN = 0.03;
const FREEFLY_MOVE_HOLD_MS = 350;
const FREEFLY_MIN_DISPLACEMENT_METERS = 5.0;
const PRESET_POSITION_TOLERANCE_METERS = 2.0;
const BUILDINGS_LAYER_MIN_DROP = 20;
const HUD_VIEWPORT_WIDTH = 1280;
const HUD_VIEWPORT_HEIGHT = 720;
const HUD_CARD_SELECTORS = [".hud-explorer", ".hud-timeofday", ".hud-telemetry"] as const;
const PILOT_METERS_PER_DEG_LON =
  METERS_PER_DEG_LAT * Math.cos((PILOT_ORIGIN.originLat * Math.PI) / 180);

interface CameraWorldPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

interface CameraDebugSnapshot {
  readonly cameraLatLon: { readonly lat: number; readonly lon: number } | null;
  readonly cameraAltitudeMeters: number;
}

function debugToLocalMeters(snapshot: CameraDebugSnapshot): CameraWorldPoint | null {
  if (snapshot.cameraLatLon === null) {
    return null;
  }
  return {
    x: (snapshot.cameraLatLon.lon - PILOT_ORIGIN.originLon) * PILOT_METERS_PER_DEG_LON,
    y: snapshot.cameraAltitudeMeters,
    z: -(snapshot.cameraLatLon.lat - PILOT_ORIGIN.originLat) * METERS_PER_DEG_LAT,
  };
}

function distanceBetween(a: CameraWorldPoint, b: CameraWorldPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

interface HudRect {
  readonly selector: string;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

function rectsOverlap(a: HudRect, b: HudRect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/** Fires the real DOM click handler without Playwright's multi-frame stability wait. */
async function dispatchClick(locator: Locator): Promise<void> {
  await locator.evaluate((node) => {
    (node as HTMLElement).click();
  });
}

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

function meanLuminance(png: DecodedPng): number {
  let total = 0;
  let samples = 0;
  for (let y = 0; y < png.height; y += COLOR_SAMPLE_STEP) {
    for (let x = 0; x < png.width; x += COLOR_SAMPLE_STEP) {
      const index = (y * png.width + x) * png.bytesPerPixel;
      const red = png.pixels[index] ?? 0;
      const green = png.pixels[index + 1] ?? 0;
      const blue = png.pixels[index + 2] ?? 0;
      total += 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      samples += 1;
    }
  }
  return total / Math.max(samples, 1);
}

function clippedPixelFractions(png: DecodedPng): { readonly black: number; readonly white: number } {
  let black = 0;
  let white = 0;
  let samples = 0;
  for (let y = 0; y < png.height; y += COLOR_SAMPLE_STEP) {
    for (let x = 0; x < png.width; x += COLOR_SAMPLE_STEP) {
      const index = (y * png.width + x) * png.bytesPerPixel;
      const red = png.pixels[index] ?? 0;
      const green = png.pixels[index + 1] ?? 0;
      const blue = png.pixels[index + 2] ?? 0;
      const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      if (luminance < 4) {
        black += 1;
      }
      if (luminance > 250) {
        white += 1;
      }
      samples += 1;
    }
  }
  return { black: black / Math.max(samples, 1), white: white / Math.max(samples, 1) };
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
      propsTotal: debug.propsTotal,
      propsByKind: debug.propsByKind,
      trafficVehiclesTotal: debug.trafficVehiclesTotal,
      trafficTimeSeconds: debug.trafficTimeSeconds,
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
  expect(debug.propsTotal).toBe(0);
  expect(debug.propsByKind).toEqual({});
  expect(debug.trafficVehiclesTotal).toBe(0);
  const fixtureTrafficSamples = await page.evaluate(
    () => window.__SANDBOX_DEBUG__?.getSampleTrafficPositions() ?? [],
  );
  expect(fixtureTrafficSamples).toEqual([]);

  const canvas = page.locator("canvas");
  await expect(canvas).toHaveCount(1);
  const canvasSize = await canvas.evaluate((node) => {
    const element = node as HTMLCanvasElement;
    return { width: element.width, height: element.height };
  });
  expect(canvasSize.width).toBeGreaterThanOrEqual(MIN_CANVAS_WIDTH);
  expect(canvasSize.height).toBeGreaterThanOrEqual(MIN_CANVAS_HEIGHT);

  expect(debug.drawCalls).toBeGreaterThan(0);
  expect(debug.drawCalls).toBeLessThanOrEqual(FIXTURE_PASS5_DRAW_CALL_BUDGET);
  expect(debug.cameraMode).toBe("orbit");
  expect(debug.activePresetId).toBeNull();
  expect(debug.telemetryExpanded).toBe(false);
  expect(Object.values(debug.layers)).toEqual([true, true, true, true, true, true, true, true]);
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
  await expect(page.locator(".hud-landmark")).toHaveCount(2);
  await expect(page.locator(".hud-layer")).toHaveCount(8);
  await expect(page.locator('[data-action="toggle-telemetry"]')).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await expect(page.locator("#hud-telemetry-body")).toBeHidden();
  await expect(page.locator('[data-field="freefly-hint"]')).toBeHidden();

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
      propsTotal: debug.propsTotal,
      propsByKind: debug.propsByKind,
      trafficVehiclesTotal: debug.trafficVehiclesTotal,
      trafficTimeSeconds: debug.trafficTimeSeconds,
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
  expect(debug.propsTotal).toBeGreaterThan(PILOT_MIN_PROPS_TOTAL);
  expect(debug.propsByKind.parked_car).toBeGreaterThan(0);
  expect(debug.propsByKind.streetlight).toBeGreaterThan(0);
  expect(debug.propsByKind.traffic_light).toBeGreaterThan(0);
  expect(debug.propsByKind.utility_pole).toBeGreaterThan(0);
  expect(debug.propsByKind.storefront_sign).toBeGreaterThan(0);
  expect(debug.propsByKind.billboard).toBeGreaterThan(0);
  expect(debug.trafficVehiclesTotal).toBeGreaterThanOrEqual(PILOT_MIN_TRAFFIC_VEHICLES);
  expect(debug.trafficTimeSeconds).toBeGreaterThanOrEqual(0);
  expect(Number.isFinite(debug.trafficTimeSeconds)).toBe(true);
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
  await expect(page.locator('[data-field="draw-calls"]')).toHaveText(/^(1[0-9]|[2-8][0-9]|90)$/);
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
  ): Promise<{ colors: number; warmth: number; luminance: number; png: DecodedPng }> => {
    const shot = await page.screenshot({ path, fullPage: false });
    const png = decodePng(shot);
    const colors = countUniqueColors(png);
    const warmth = meanRedToBlueRatio(png);
    const luminance = meanLuminance(png);
    console.log(label, "UNIQUE_COLORS", String(colors));
    console.log(label, "WARMTH", warmth.toFixed(4));
    console.log(label, "LUMINANCE", luminance.toFixed(2));
    expect(png.width).toBeGreaterThanOrEqual(MIN_CANVAS_WIDTH);
    expect(png.height).toBeGreaterThanOrEqual(MIN_CANVAS_HEIGHT);
    expect(colors).toBeGreaterThan(MIN_PILOT_UNIQUE_COLORS);
    return { colors, warmth, luminance, png };
  };

  // Live traffic motion: sample actual vehicle transforms, wait ~900 ms of animation
  // frames, then confirm at least one sampled vehicle moved forward with zero NaNs.
  const trafficTimeBefore = await page.evaluate(
    () => window.__SANDBOX_DEBUG__?.trafficTimeSeconds ?? 0,
  );
  const trafficBefore = await page.evaluate(
    () => window.__SANDBOX_DEBUG__?.getSampleTrafficPositions() ?? [],
  );
  expect(trafficBefore.length).toBeGreaterThan(0);
  await page.waitForTimeout(PILOT_TRAFFIC_MOTION_WAIT_MS);
  await page.waitForFunction(
    (start: number) => (window.__SANDBOX_DEBUG__?.trafficTimeSeconds ?? 0) > start + 0.3,
    trafficTimeBefore,
    { timeout: 20_000 },
  );
  const trafficAfter = await page.evaluate(
    () => window.__SANDBOX_DEBUG__?.getSampleTrafficPositions() ?? [],
  );
  expect(trafficAfter.length).toBe(trafficBefore.length);
  let maxTrafficDelta = 0;
  for (let index = 0; index < trafficBefore.length; index += 1) {
    const before = trafficBefore[index];
    const after = trafficAfter[index];
    if (before === undefined || after === undefined) {
      continue;
    }
    for (const sample of [before, after]) {
      expect(Number.isFinite(sample.x)).toBe(true);
      expect(Number.isFinite(sample.y)).toBe(true);
      expect(Number.isFinite(sample.z)).toBe(true);
      expect(Number.isFinite(sample.yawRad)).toBe(true);
    }
    const delta = Math.hypot(after.x - before.x, after.z - before.z);
    expect(Number.isFinite(delta)).toBe(true);
    maxTrafficDelta = Math.max(maxTrafficDelta, delta);
  }
  console.log("PILOT_LIVE_TRAFFIC_DELTA_METERS", maxTrafficDelta.toFixed(3));
  expect(maxTrafficDelta).toBeGreaterThan(PILOT_MIN_TRAFFIC_MOTION_METERS);

  // Morning baseline from the Golden camera for a direct same-camera warmth delta.
  await setPilotView(9.5, PILOT_GOLDEN_POS, PILOT_GOLDEN_TARGET);
  const morningPng = decodePng(await page.screenshot({ fullPage: false }));
  const morningWarmth = meanRedToBlueRatio(morningPng);
  console.log("PILOT_MORNING_GOLDEN_CAM_WARMTH", morningWarmth.toFixed(4));

  // 1. Daytime life down Alabang-Zapote Road: live traffic, parked cars, utility poles and
  //    sagging cables, streetlights, storefront signs, billboards and drifting clouds.
  await setPilotView(9.5, PILOT_ROAD_POS, PILOT_ROAD_TARGET);
  await captureShot(PILOT_ROAD_SCREENSHOT_PATH, "PILOT_ALABANG_ZAPOTE_LIFE");

  // 2. Tight signalized intersection close-up: mast-arm traffic lights with cycling lens,
  //    zebra crosswalks, storefront signs, stopped/moving vehicles and sidewalk lamps.
  await setPilotView(9.5, PILOT_INTERSECTION_POS, PILOT_INTERSECTION_TARGET);
  await captureShot(PILOT_INTERSECTION_SCREENSHOT_PATH, "PILOT_INTERSECTION_CLOSEUP");

  // 3. Busy marked parking apron: vibrant parked sedans, vans, pickups and trucks among rain trees.
  await setPilotView(9.5, PILOT_PARKING_POS, PILOT_PARKING_TARGET);
  await captureShot(PILOT_PARKING_SCREENSHOT_PATH, "PILOT_PARKING_APRON");

  // 4. Golden Hour: click the preset, confirm HUD/debug updates, capture warm apricot clouds,
  //    warm shadows, glowing billboards and awakening lamps, and verify the warmth shift.
  await setPilotView(9.5, PILOT_GOLDEN_POS, PILOT_GOLDEN_TARGET);
  await page.locator('[data-preset="golden"]').click();
  await expect(page.locator('[data-field="time-of-day"]')).toHaveText("17:15 PHT");
  await expect(page.locator('[data-preset="golden"]')).toHaveClass(/is-active/);
  await expect
    .poll(async () => page.evaluate(() => window.__SANDBOX_DEBUG__?.timeOfDayHours ?? -1))
    .toBe(17.25);
  await page.waitForTimeout(CAMERA_SETTLE_MS);
  const golden = await captureShot(PILOT_GOLDEN_SCREENSHOT_PATH, "PILOT_GOLDEN_CLOUDS");
  expect(golden.warmth).toBeGreaterThan(morningWarmth + GOLDEN_WARMTH_MARGIN);

  // 5. Twilight: click the Twilight preset, confirm 18.6 (18:36 PHT) renders without black
  //    crush or clipped whites, and capture glowing windows, lamps, headlights and dusk clouds.
  await page.locator('[data-preset="twilight"]').click();
  await expect(page.locator('[data-field="time-of-day"]')).toHaveText("18:36 PHT");
  await expect(page.locator('[data-preset="twilight"]')).toHaveClass(/is-active/);
  await expect
    .poll(async () => page.evaluate(() => window.__SANDBOX_DEBUG__?.timeOfDayHours ?? -1))
    .toBe(18.6);
  await setPilotView(18.6, PILOT_TWILIGHT_POS, PILOT_TWILIGHT_TARGET);
  const twilight = await captureShot(PILOT_TWILIGHT_SCREENSHOT_PATH, "PILOT_TWILIGHT_GLOW");
  const twilightClipping = clippedPixelFractions(twilight.png);
  console.log("PILOT_TWILIGHT_CLIPPING", JSON.stringify(twilightClipping));
  expect(twilight.luminance).toBeGreaterThan(25);
  expect(twilight.luminance).toBeLessThan(170);
  expect(twilightClipping.black).toBeLessThan(0.45);
  expect(twilightClipping.white).toBeLessThan(0.15);

  // --- Pass 5: collapsible telemetry drawer ---------------------------------
  const readDebug = () =>
    page.evaluate(
      () =>
        window.__SANDBOX_DEBUG__ === undefined
          ? null
          : {
              cameraMode: window.__SANDBOX_DEBUG__.cameraMode,
              activePresetId: window.__SANDBOX_DEBUG__.activePresetId,
              telemetryExpanded: window.__SANDBOX_DEBUG__.telemetryExpanded,
              layers: window.__SANDBOX_DEBUG__.layers,
              drawCalls: window.__SANDBOX_DEBUG__.drawCalls,
              cameraLatLon: window.__SANDBOX_DEBUG__.cameraLatLon,
              cameraAltitudeMeters: window.__SANDBOX_DEBUG__.cameraAltitudeMeters,
            },
    );
  const waitForPresetArrival = async (presetId: string): Promise<void> => {
    const preset = PILOT_LANDMARK_PRESETS.find((candidate) => candidate.id === presetId);
    expect(preset).toBeDefined();
    if (preset === undefined) {
      return;
    }
    const expected: CameraWorldPoint = {
      x: preset.position[0],
      y: preset.position[1],
      z: preset.position[2],
    };
    await expect
      .poll(
        async () => {
          const state = await readDebug();
          const point = state === null ? null : debugToLocalMeters(state);
          return point === null ? Number.POSITIVE_INFINITY : distanceBetween(point, expected);
        },
        { timeout: 15_000, intervals: [150] },
      )
      .toBeLessThan(PRESET_POSITION_TOLERANCE_METERS);
  };
  const telemetryToggle = page.locator('[data-action="toggle-telemetry"]');
  const telemetryBody = page.locator("#hud-telemetry-body");
  expect((await readDebug())?.telemetryExpanded).toBe(false);
  await expect(telemetryToggle).toHaveAttribute("aria-expanded", "false");
  await expect(telemetryBody).toBeHidden();
  await dispatchClick(telemetryToggle);
  await expect.poll(async () => (await readDebug())?.telemetryExpanded ?? null).toBe(true);
  await expect(telemetryToggle).toHaveAttribute("aria-expanded", "true");
  await expect(telemetryBody).toBeVisible();
  await expect(page.locator('[data-field="buildings"]')).toHaveText("5,340");
  await expect(page.locator('[data-field="trees"]')).toHaveText("14,138");
  await expect(page.locator('[data-field="props"]')).toHaveText("2,803");
  await expect(page.locator('[data-field="traffic"]')).toHaveText("240");
  await page.keyboard.press("t");
  await expect.poll(async () => (await readDebug())?.telemetryExpanded ?? null).toBe(false);
  await expect(telemetryToggle).toHaveAttribute("aria-expanded", "false");
  await expect(telemetryBody).toBeHidden();
  console.log("PASS5_TELEMETRY_DRAWER", "collapsed -> expanded -> collapsed (T hotkey)");

  // --- Pass 5: 8 layer toggles ----------------------------------------------
  const layerButton = (layer: string) => page.locator(`[data-layer="${layer}"]`);
  const getDrawCalls = async (): Promise<number> => (await readDebug())?.drawCalls ?? -1;
  await expect(page.locator(".hud-layer")).toHaveCount(8);
  for (const layer of ["buildings", "roads", "trees", "water", "props", "traffic", "clouds", "shadows"]) {
    await expect(layerButton(layer)).toHaveAttribute("aria-pressed", "true");
  }
  const baseDrawCalls = await getDrawCalls();
  expect(baseDrawCalls).toBeGreaterThanOrEqual(PILOT_MIN_DRAW_CALLS);
  expect(baseDrawCalls).toBeLessThanOrEqual(PILOT_MAX_DRAW_CALLS);

  await dispatchClick(layerButton("trees"));
  await expect(layerButton("trees")).toHaveAttribute("aria-pressed", "false");
  await expect.poll(async () => (await readDebug())?.layers.trees ?? true).toBe(false);
  await expect.poll(getDrawCalls).toBeLessThan(baseDrawCalls);
  const afterTreesOff = await getDrawCalls();

  await dispatchClick(layerButton("roads"));
  await expect(layerButton("roads")).toHaveAttribute("aria-pressed", "false");
  await expect.poll(async () => (await readDebug())?.layers.roads ?? true).toBe(false);
  await expect.poll(getDrawCalls).toBeLessThan(afterTreesOff);
  const afterRoadsOff = await getDrawCalls();

  await dispatchClick(layerButton("traffic"));
  await expect(layerButton("traffic")).toHaveAttribute("aria-pressed", "false");
  await expect.poll(async () => (await readDebug())?.layers.traffic ?? true).toBe(false);
  await expect.poll(getDrawCalls).toBeLessThan(afterRoadsOff);
  const afterTrafficOff = await getDrawCalls();

  await dispatchClick(layerButton("buildings"));
  await expect(layerButton("buildings")).toHaveAttribute("aria-pressed", "false");
  await expect.poll(async () => (await readDebug())?.layers.buildings ?? true).toBe(false);
  await expect.poll(getDrawCalls).toBeLessThanOrEqual(afterTrafficOff - BUILDINGS_LAYER_MIN_DROP);
  const afterBuildingsOff = await getDrawCalls();
  console.log(
    "PASS5_LAYER_DRAW_CALLS",
    JSON.stringify({ baseDrawCalls, afterTreesOff, afterRoadsOff, afterTrafficOff, afterBuildingsOff }),
  );

  await dispatchClick(layerButton("shadows"));
  await expect(layerButton("shadows")).toHaveAttribute("aria-pressed", "false");
  await expect.poll(async () => (await readDebug())?.layers.shadows ?? true).toBe(false);
  await dispatchClick(layerButton("shadows"));
  await expect(layerButton("shadows")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await readDebug())?.layers.shadows ?? false).toBe(true);

  await dispatchClick(layerButton("trees"));
  await dispatchClick(layerButton("roads"));
  await dispatchClick(layerButton("traffic"));
  await dispatchClick(layerButton("buildings"));
  await expect.poll(async () => {
    const state = await readDebug();
    return state === null ? false : Object.values(state.layers).every((visible) => visible);
  }).toBe(true);
  for (const layer of ["buildings", "roads", "trees", "water", "props", "traffic", "clouds", "shadows"]) {
    await expect(layerButton(layer)).toHaveAttribute("aria-pressed", "true");
  }
  await expect.poll(async () => {
    const calls = await getDrawCalls();
    return calls >= baseDrawCalls && calls <= PILOT_MAX_DRAW_CALLS;
  }).toBe(true);
  console.log("PASS5_LAYER_RESTORED_DRAW_CALLS", String(await getDrawCalls()));

  // --- Pass 5: dual camera Free-Fly ------------------------------------------
  const freeFlyHint = page.locator('[data-field="freefly-hint"]');
  await expect(freeFlyHint).toBeHidden();
  await page.keyboard.press("f");
  await expect.poll(async () => (await readDebug())?.cameraMode ?? null).toBe("free-fly");
  await expect(page.locator('[data-camera-mode="free-fly"]')).toHaveAttribute("aria-pressed", "true");
  await expect(freeFlyHint).toBeVisible();
  const beforeFlyState = await readDebug();
  expect(beforeFlyState).not.toBeNull();
  const beforeFlyPoint = beforeFlyState === null ? null : debugToLocalMeters(beforeFlyState);
  expect(beforeFlyPoint).not.toBeNull();
  await page.keyboard.down("w");
  await page.waitForTimeout(FREEFLY_MOVE_HOLD_MS);
  await page.keyboard.up("w");
  let freeFlyDelta = 0;
  await expect
    .poll(
      async () => {
        const state = await readDebug();
        const point = state === null ? null : debugToLocalMeters(state);
        if (point === null || beforeFlyPoint === null) {
          freeFlyDelta = 0;
          return 0;
        }
        expect(Number.isFinite(point.x)).toBe(true);
        expect(Number.isFinite(point.y)).toBe(true);
        expect(Number.isFinite(point.z)).toBe(true);
        freeFlyDelta = distanceBetween(beforeFlyPoint, point);
        return freeFlyDelta;
      },
      { timeout: 10_000 },
    )
    .toBeGreaterThan(FREEFLY_MIN_DISPLACEMENT_METERS);
  console.log("PASS5_FREEFLY_DISPLACEMENT_METERS", freeFlyDelta.toFixed(3));
  await page.keyboard.press("f");
  await expect.poll(async () => (await readDebug())?.cameraMode ?? null).toBe("orbit");
  await expect(freeFlyHint).toBeHidden();
  await expect(page.locator('[data-camera-mode="orbit"]')).toHaveAttribute("aria-pressed", "true");

  // --- Pass 5: 6 landmark presets + 3 visual QA screenshots ------------------
  await page.evaluate(() => {
    window.__SANDBOX_DEBUG__?.setTimeOfDay(9.5);
    window.__SANDBOX_DEBUG__?.flyToPreset("overview", { instant: true });
  });
  await expect(page.locator('[data-field="time-of-day"]')).toHaveText("09:30 PHT");
  await page.waitForTimeout(CAMERA_SETTLE_MS);
  await expect(page.locator(".hud-landmark")).toHaveCount(6);

  // 1. SM Southmall: animated click on the landmark pill, collapsed telemetry.
  await dispatchClick(page.locator('[data-landmark="sm_southmall"]'));
  await expect.poll(async () => (await readDebug())?.activePresetId ?? null).toBe("sm_southmall");
  await expect(page.locator('[data-landmark="sm_southmall"]')).toHaveAttribute("aria-pressed", "true");
  await waitForPresetArrival("sm_southmall");
  await page.waitForTimeout(CAMERA_SETTLE_MS);
  const southmallState = await readDebug();
  expect(southmallState?.telemetryExpanded).toBe(false);
  await expect(telemetryBody).toBeHidden();
  const southmallShot = await page.screenshot({ path: PASS5_HUD_SOUTHMALL_SCREENSHOT_PATH, fullPage: false });
  const southmallPng = decodePng(southmallShot);
  expect(southmallPng.width).toBeGreaterThanOrEqual(MIN_CANVAS_WIDTH);
  expect(southmallPng.height).toBeGreaterThanOrEqual(MIN_CANVAS_HEIGHT);
  expect(countUniqueColors(southmallPng)).toBeGreaterThan(MIN_PILOT_UNIQUE_COLORS);

  // 2. Alabang-Zapote corridor preset with live traffic and street furniture.
  await dispatchClick(page.locator('[data-landmark="alabang_zapote"]'));
  await expect.poll(async () => (await readDebug())?.activePresetId ?? null).toBe("alabang_zapote");
  await expect(page.locator('[data-landmark="alabang_zapote"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[data-landmark="sm_southmall"]')).toHaveAttribute("aria-pressed", "false");
  await waitForPresetArrival("alabang_zapote");
  await page.waitForTimeout(CAMERA_SETTLE_MS);
  const alabangShot = await page.screenshot({ path: PASS5_PRESET_ALABANG_SCREENSHOT_PATH, fullPage: false });
  const alabangPng = decodePng(alabangShot);
  expect(countUniqueColors(alabangPng)).toBeGreaterThan(MIN_PILOT_UNIQUE_COLORS);

  // 3. Free-Fly mode + expanded telemetry + Twilight over South Residences.
  await page.evaluate(() => {
    window.__SANDBOX_DEBUG__?.flyToPreset("south_residences", { instant: true });
  });
  await expect.poll(async () => (await readDebug())?.activePresetId ?? null).toBe("south_residences");
  await dispatchClick(page.locator('[data-preset="twilight"]'));
  await expect(page.locator('[data-field="time-of-day"]')).toHaveText("18:36 PHT");
  await expect
    .poll(async () => page.evaluate(() => window.__SANDBOX_DEBUG__?.timeOfDayHours ?? -1))
    .toBe(18.6);
  await page.keyboard.press("f");
  await expect.poll(async () => (await readDebug())?.cameraMode ?? null).toBe("free-fly");
  await expect(freeFlyHint).toBeVisible();
  await page.keyboard.press("t");
  await expect.poll(async () => (await readDebug())?.telemetryExpanded ?? null).toBe(true);
  await expect(telemetryBody).toBeVisible();
  await expect(page.locator('[data-field="buildings"]')).toHaveText("5,340");
  await expect(page.locator('[data-field="trees"]')).toHaveText("14,138");
  await page.waitForTimeout(CAMERA_SETTLE_MS);

  const hudRects = await page.evaluate((selectors) => {
    return selectors.map((selector) => {
      const node = document.querySelector(selector);
      if (node === null) {
        return null;
      }
      const rect = node.getBoundingClientRect();
      return {
        selector,
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      };
    });
  }, HUD_CARD_SELECTORS);
  const presentRects: HudRect[] = [];
  for (const rect of hudRects) {
    expect(rect).not.toBeNull();
    if (rect !== null) {
      expect(rect.width).toBeGreaterThan(0);
      expect(rect.height).toBeGreaterThan(0);
      expect(rect.left).toBeGreaterThanOrEqual(0);
      expect(rect.top).toBeGreaterThanOrEqual(0);
      expect(rect.right).toBeLessThanOrEqual(HUD_VIEWPORT_WIDTH);
      expect(rect.bottom).toBeLessThanOrEqual(HUD_VIEWPORT_HEIGHT);
      presentRects.push(rect);
    }
  }
  expect(presentRects).toHaveLength(HUD_CARD_SELECTORS.length);
  for (let i = 0; i < presentRects.length; i += 1) {
    for (let j = i + 1; j < presentRects.length; j += 1) {
      const first = presentRects[i];
      const second = presentRects[j];
      if (first !== undefined && second !== undefined) {
        expect(rectsOverlap(first, second)).toBe(false);
      }
    }
  }
  console.log("PASS5_HUD_RECTS", JSON.stringify(presentRects));

  const freeflyTwilightShot = await page.screenshot({
    path: PASS5_FREEFLY_TWILIGHT_SCREENSHOT_PATH,
    fullPage: false,
  });
  const freeflyTwilightPng = decodePng(freeflyTwilightShot);
  const freeflyTwilightClipping = clippedPixelFractions(freeflyTwilightPng);
  const freeflyTwilightLuminance = meanLuminance(freeflyTwilightPng);
  console.log("PASS5_FREEFLY_TWILIGHT_CLIPPING", JSON.stringify(freeflyTwilightClipping));
  expect(countUniqueColors(freeflyTwilightPng)).toBeGreaterThan(MIN_PILOT_UNIQUE_COLORS);
  expect(freeflyTwilightLuminance).toBeGreaterThan(20);
  expect(freeflyTwilightLuminance).toBeLessThan(175);
  expect(freeflyTwilightClipping.black).toBeLessThan(0.45);
  expect(freeflyTwilightClipping.white).toBeLessThan(0.15);

  // Cycle every landmark preset instantly and confirm exact finite placement.
  for (const preset of PILOT_LANDMARK_PRESETS) {
    const started = await page.evaluate(
      (presetId) => window.__SANDBOX_DEBUG__?.flyToPreset(presetId, { instant: true }) ?? false,
      preset.id,
    );
    expect(started).toBe(true);
    await expect.poll(async () => (await readDebug())?.activePresetId ?? null).toBe(preset.id);
    await page.waitForTimeout(CAMERA_SETTLE_MS);
    const state = await readDebug();
    const point = state === null ? null : debugToLocalMeters(state);
    expect(point).not.toBeNull();
    if (point !== null) {
      expect(Number.isFinite(point.x)).toBe(true);
      expect(Number.isFinite(point.y)).toBe(true);
      expect(Number.isFinite(point.z)).toBe(true);
      const expected: CameraWorldPoint = {
        x: preset.position[0],
        y: preset.position[1],
        z: preset.position[2],
      };
      expect(distanceBetween(point, expected)).toBeLessThan(PRESET_POSITION_TOLERANCE_METERS);
    }
  }
  console.log("PASS5_PRESETS_VERIFIED", PILOT_LANDMARK_PRESETS.map((preset) => preset.id).join(","));

  expect(consoleErrors).toEqual([]);
  expect(shaderWarnings).toEqual([]);
  expect(pageErrors).toEqual([]);
});
