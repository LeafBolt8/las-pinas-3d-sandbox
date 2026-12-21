import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { inflateSync } from "node:zlib";

const FIXTURE_SCREENSHOT_PATH = "test-results/pass3-fixture-buildings.png";
const PILOT_OBLIQUE_SCREENSHOT_PATH = "test-results/pass3-1-southmall-oblique.png";
const PILOT_STREET_SCREENSHOT_PATH = "test-results/pass3-1-southmall-street.png";
const PILOT_TOPDOWN_SCREENSHOT_PATH = "test-results/pass3-1-pilot-topdown.png";
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MIN_CANVAS_WIDTH = 800;
const MIN_CANVAS_HEIGHT = 500;
const THREE_MIN_REVISION = 186;
const MIN_UNIQUE_COLORS = 64;
const MIN_PILOT_UNIQUE_COLORS = 128;
const COLOR_SAMPLE_STEP = 13;
const FIXTURE_BUILDINGS_TOTAL = 2;
const FIXTURE_MAX_DRAW_CALLS = 4;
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
const PILOT_MIN_DRAW_CALLS = 10;
const PILOT_MAX_DRAW_CALLS = 36;
const PILOT_MIN_TRIANGLES = 100_000;
const OBLIQUE_CAMERA_POS: [number, number, number] = [340, 300, 520];
const OBLIQUE_CAMERA_TARGET: [number, number, number] = [-20, 5, -80];
const STREET_CAMERA_POS: [number, number, number] = [360, 46, 430];
const STREET_CAMERA_TARGET: [number, number, number] = [250, 16, 20];
const TOPDOWN_CAMERA_POS: [number, number, number] = [0, 950, 1];
const TOPDOWN_CAMERA_TARGET: [number, number, number] = [0, 0, 0];
const CAMERA_SETTLE_MS = 300;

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

test("fixture buildings render with WebGL, clean console and live HUD", async ({ page }) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(message.text());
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
  expect(pageErrors).toEqual([]);
  expect(debug.buildingsTotal).toBe(FIXTURE_BUILDINGS_TOTAL);

  const canvas = page.locator("canvas");
  await expect(canvas).toHaveCount(1);
  const canvasSize = await canvas.evaluate((node) => {
    const element = node as HTMLCanvasElement;
    return { width: element.width, height: element.height };
  });
  expect(canvasSize.width).toBeGreaterThanOrEqual(MIN_CANVAS_WIDTH);
  expect(canvasSize.height).toBeGreaterThanOrEqual(MIN_CANVAS_HEIGHT);

  expect(debug.drawCalls).toBeGreaterThan(0);
  expect(debug.drawCalls).toBeLessThanOrEqual(FIXTURE_MAX_DRAW_CALLS);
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

test("real Las Piñas pilot world renders all buildings, nine chunks and aligned views", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(message.text());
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
  expect(debug.drawCalls).toBeGreaterThanOrEqual(PILOT_MIN_DRAW_CALLS);
  expect(debug.drawCalls).toBeLessThanOrEqual(PILOT_MAX_DRAW_CALLS);
  expect(debug.triangles).toBeGreaterThanOrEqual(PILOT_MIN_TRIANGLES);
  expect(Number(debug.threeRevision)).toBeGreaterThanOrEqual(THREE_MIN_REVISION);

  const hud = page.locator(".hud-root");
  await expect(hud).toContainText("Las Piñas Pilot Slice");
  await expect.poll(async () => hud.innerText()).toContain("READY");
  await expect(page.locator('[data-field="active-chunks"]')).toHaveText("9 / 9 chunks");
  await expect(page.locator('[data-field="buildings"]')).toHaveText("5,340");
  await expect(page.locator('[data-field="draw-calls"]')).toHaveText(/^(1[0-9]|2[0-9]|3[0-6])$/);
  await expect(page.locator('[data-field="triangles"]')).toHaveText(/^\d{6,}$/);

  const canvas = page.locator("canvas");
  await expect(canvas).toHaveCount(1);
  const canvasSize = await canvas.evaluate((node) => {
    const element = node as HTMLCanvasElement;
    return { width: element.width, height: element.height };
  });
  expect(canvasSize.width).toBeGreaterThanOrEqual(MIN_CANVAS_WIDTH);
  expect(canvasSize.height).toBeGreaterThanOrEqual(MIN_CANVAS_HEIGHT);

  mkdirSync("test-results", { recursive: true });
  await page.evaluate(
    (view) => {
      window.__SANDBOX_DEBUG__?.setCameraView(view.pos, view.target);
    },
    { pos: OBLIQUE_CAMERA_POS, target: OBLIQUE_CAMERA_TARGET },
  );
  await page.waitForTimeout(CAMERA_SETTLE_MS);
  const obliqueScreenshot = await page.screenshot({
    path: PILOT_OBLIQUE_SCREENSHOT_PATH,
    fullPage: false,
  });
  const obliqueDecoded = decodePng(obliqueScreenshot);
  expect(obliqueDecoded.width).toBeGreaterThanOrEqual(MIN_CANVAS_WIDTH);
  expect(obliqueDecoded.height).toBeGreaterThanOrEqual(MIN_CANVAS_HEIGHT);
  const obliqueUniqueColors = countUniqueColors(obliqueDecoded);
  console.log("PILOT_OBLIQUE_UNIQUE_COLORS", String(obliqueUniqueColors));
  expect(obliqueUniqueColors).toBeGreaterThan(MIN_PILOT_UNIQUE_COLORS);

  await page.evaluate(
    (view) => {
      window.__SANDBOX_DEBUG__?.setCameraView(view.pos, view.target);
    },
    { pos: STREET_CAMERA_POS, target: STREET_CAMERA_TARGET },
  );
  await page.waitForTimeout(CAMERA_SETTLE_MS);
  const streetScreenshot = await page.screenshot({
    path: PILOT_STREET_SCREENSHOT_PATH,
    fullPage: false,
  });
  const streetDecoded = decodePng(streetScreenshot);
  expect(streetDecoded.width).toBeGreaterThanOrEqual(MIN_CANVAS_WIDTH);
  expect(streetDecoded.height).toBeGreaterThanOrEqual(MIN_CANVAS_HEIGHT);
  const streetUniqueColors = countUniqueColors(streetDecoded);
  console.log("PILOT_STREET_UNIQUE_COLORS", String(streetUniqueColors));
  expect(streetUniqueColors).toBeGreaterThan(MIN_PILOT_UNIQUE_COLORS);

  await page.evaluate(
    (view) => {
      window.__SANDBOX_DEBUG__?.setCameraView(view.pos, view.target);
    },
    { pos: TOPDOWN_CAMERA_POS, target: TOPDOWN_CAMERA_TARGET },
  );
  await page.waitForTimeout(CAMERA_SETTLE_MS);
  const topdownScreenshot = await page.screenshot({
    path: PILOT_TOPDOWN_SCREENSHOT_PATH,
    fullPage: false,
  });
  const topdownDecoded = decodePng(topdownScreenshot);
  expect(topdownDecoded.width).toBeGreaterThanOrEqual(MIN_CANVAS_WIDTH);
  expect(topdownDecoded.height).toBeGreaterThanOrEqual(MIN_CANVAS_HEIGHT);
  const topdownUniqueColors = countUniqueColors(topdownDecoded);
  console.log("PILOT_TOPDOWN_UNIQUE_COLORS", String(topdownUniqueColors));
  expect(topdownUniqueColors).toBeGreaterThan(MIN_UNIQUE_COLORS);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
