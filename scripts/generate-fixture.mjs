/* global document */
// Deterministic Pass 1 dev fixture generator.
// Writes strictly lowercase files under public/:
//   public/favicon.ico
//   public/world/fixture-dev/manifest.json
//   public/world/fixture-dev/chunks/c_0_0/{elevation,buildings,vegetation,water}.json
//   public/world/fixture-dev/chunks/c_0_0/satellite.jpg  (rendered in Chromium canvas)

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC_DIR = path.join(ROOT, "public");
const WORLD_ID = "fixture-dev";
const WORLD_DIR = path.join(PUBLIC_DIR, "world", WORLD_ID);
const CHUNK_ID = "c_0_0";
const CHUNK_DIR = path.join(WORLD_DIR, "chunks", CHUNK_ID);

const SCHEMA_VERSION = "1.0.0";
const GRID_SIZE = 33;
const CHUNK_SIZE_METERS = 500;
const METERS_PER_DEG_LAT = 111320;
const ORIGIN = {
  originLat: 14.4328,
  originLon: 121.0085,
  baseElevationMeters: 12,
};
const IMAGE_SIZE = 512;

function metersPerDegLon(lat) {
  return METERS_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180);
}

function round(value, decimals) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

// Creek centerline in grid columns as a function of normalized row t (0 = North, 1 = South).
function creekCenterCol(t) {
  return 6 + 10 * t - 3.5 * Math.sin(Math.PI * t);
}

// Smooth slope from a 0.5 m creek channel in the north-west to a 14.0 m ridge in the south-east.
function elevationAt(col, row) {
  const u = col / (GRID_SIZE - 1);
  const v = row / (GRID_SIZE - 1);
  const slope = 0.5 + 13.5 * Math.pow((u + v) / 2, 1.15);
  const distance = Math.abs(col - creekCenterCol(v));
  const carve = 1.6 * Math.exp(-((distance / 2.4) ** 2));
  return round(Math.max(0.5, Math.min(14.0, slope - carve)), 3);
}

function buildElevation() {
  const heightsMeters = [];
  for (let row = 0; row < GRID_SIZE; row += 1) {
    for (let col = 0; col < GRID_SIZE; col += 1) {
      heightsMeters.push(elevationAt(col, row));
    }
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    chunkId: CHUNK_ID,
    gridSize: GRID_SIZE,
    gridWidth: GRID_SIZE,
    gridHeight: GRID_SIZE,
    chunkSizeMeters: CHUNK_SIZE_METERS,
    baseElevationMeters: ORIGIN.baseElevationMeters,
    minElevationMeters: Math.min(...heightsMeters),
    maxElevationMeters: Math.max(...heightsMeters),
    heightsMeters,
  };
}

function gridToLocalX(col) {
  return round((col / (GRID_SIZE - 1) - 0.5) * CHUNK_SIZE_METERS, 3);
}

function gridToLocalZ(row) {
  return round((row / (GRID_SIZE - 1) - 0.5) * CHUNK_SIZE_METERS, 3);
}

function buildBuildings() {
  return {
    schemaVersion: SCHEMA_VERSION,
    chunkId: CHUNK_ID,
    buildings: [
      {
        id: "b_0001",
        archetype: "residential_house",
        roofStyle: "gabled",
        // Concave L-shaped house footprint.
        footprint: [
          [-130, -70],
          [-108, -70],
          [-108, -92],
          [-84, -92],
          [-84, -40],
          [-130, -40],
        ],
        holes: [],
        heightMeters: 6.0,
        baseElevationMeters: 5.2,
        roofRgb: [178, 94, 74],
        wallRgb: [232, 224, 206],
        wallRgbIndex: 0,
        roofPitchDeg: 28,
        source: "overture",
      },
      {
        id: "b_0002",
        archetype: "commercial_strip",
        roofStyle: "flat_satellite",
        footprint: [
          [-40, 62],
          [46, 62],
          [46, 86],
          [-40, 86],
        ],
        holes: [],
        heightMeters: 6.5,
        baseElevationMeters: 8.6,
        roofRgb: [128, 126, 118],
        wallRgb: [186, 122, 96],
        wallRgbIndex: 7,
        roofPitchDeg: 0,
        source: "osm",
      },
    ],
  };
}

function buildVegetation() {
  return {
    schemaVersion: SCHEMA_VERSION,
    chunkId: CHUNK_ID,
    trees: [
      {
        id: "t_0001",
        kind: "tropical_broadleaf",
        x: 64,
        z: -84,
        elevationMeters: 6.4,
        heightMeters: 9.5,
        canopyRadiusMeters: 4.2,
        rotationDeg: 15,
        rgb: [64, 112, 56],
      },
      {
        id: "t_0002",
        kind: "palm",
        x: -32,
        z: 38,
        elevationMeters: 5.1,
        heightMeters: 8.2,
        canopyRadiusMeters: 2.8,
        rotationDeg: 80,
        rgb: [88, 128, 62],
      },
      {
        id: "t_0003",
        kind: "mangrove_cluster",
        x: 22,
        z: 148,
        elevationMeters: 1.6,
        heightMeters: 5.5,
        canopyRadiusMeters: 3.6,
        rotationDeg: 200,
        rgb: [52, 98, 68],
      },
      {
        id: "t_0004",
        kind: "tropical_broadleaf",
        x: -150,
        z: -140,
        elevationMeters: 3.9,
        heightMeters: 10.4,
        canopyRadiusMeters: 4.8,
        rotationDeg: 305,
        rgb: [70, 116, 52],
      },
    ],
  };
}

function buildWater() {
  const leftSide = [];
  const rightSide = [];
  const halfWidthMeters = 7;
  for (let row = 0; row < GRID_SIZE; row += 1) {
    const t = row / (GRID_SIZE - 1);
    const centerX = gridToLocalX(creekCenterCol(t));
    const z = gridToLocalZ(row);
    leftSide.push([round(centerX - halfWidthMeters, 3), z]);
    rightSide.push([round(centerX + halfWidthMeters, 3), z]);
  }
  const ring = [...leftSide, ...rightSide.reverse()];
  return {
    schemaVersion: SCHEMA_VERSION,
    chunkId: CHUNK_ID,
    polygons: [
      {
        id: "w_0001",
        kind: "creek",
        rings: [ring],
        waterLevelMeters: 0.4,
      },
    ],
  };
}

function buildManifest() {
  const half = CHUNK_SIZE_METERS / 2;
  const metersPerLon = metersPerDegLon(ORIGIN.originLat);
  const chunkFiles = {
    satellite: `chunks/${CHUNK_ID}/satellite.jpg`,
    elevation: `chunks/${CHUNK_ID}/elevation.json`,
    buildings: `chunks/${CHUNK_ID}/buildings.json`,
    vegetation: `chunks/${CHUNK_ID}/vegetation.json`,
    water: `chunks/${CHUNK_ID}/water.json`,
  };
  return {
    schemaVersion: SCHEMA_VERSION,
    regionId: WORLD_ID,
    name: "Las Piñas Dev Fixture (1 Chunk)",
    version: 1,
    origin: ORIGIN,
    bounds: {
      minLat: round(ORIGIN.originLat - half / METERS_PER_DEG_LAT, 6),
      maxLat: round(ORIGIN.originLat + half / METERS_PER_DEG_LAT, 6),
      minLon: round(ORIGIN.originLon - half / metersPerLon, 6),
      maxLon: round(ORIGIN.originLon + half / metersPerLon, 6),
    },
    chunkSizeMeters: CHUNK_SIZE_METERS,
    gridCols: 1,
    gridRows: 1,
    chunks: [
      {
        id: CHUNK_ID,
        gx: 0,
        gz: 0,
        minX: -half,
        maxX: half,
        minZ: -half,
        maxZ: half,
        files: chunkFiles,
      },
    ],
    landmarks: [
      {
        id: "fixture-center",
        name: "Las Piñas Dev Fixture Center",
        lat: ORIGIN.originLat,
        lon: ORIGIN.originLon,
        altitudeMeters: 520,
        headingDeg: 0,
        pitchDeg: 55,
      },
    ],
    generatedFrom: ["scripts/generate-fixture.mjs"],
  };
}

function createFaviconIco() {
  const size = 32;
  const andRowBytes = 4;
  const xorSize = size * size * 4;
  const andSize = andRowBytes * size;
  const bihSize = 40;
  const imageSize = bihSize + xorSize + andSize;
  const buffer = Buffer.alloc(6 + 16 + imageSize);
  let offset = 0;

  // ICONDIR
  buffer.writeUInt16LE(0, offset);
  offset += 2;
  buffer.writeUInt16LE(1, offset);
  offset += 2;
  buffer.writeUInt16LE(1, offset);
  offset += 2;

  // ICONDIRENTRY
  buffer.writeUInt8(size, offset);
  offset += 1;
  buffer.writeUInt8(size, offset);
  offset += 1;
  buffer.writeUInt8(0, offset);
  offset += 1;
  buffer.writeUInt8(0, offset);
  offset += 1;
  buffer.writeUInt16LE(1, offset);
  offset += 2;
  buffer.writeUInt16LE(32, offset);
  offset += 2;
  buffer.writeUInt32LE(imageSize, offset);
  offset += 4;
  buffer.writeUInt32LE(6 + 16, offset);
  offset += 4;

  // BITMAPINFOHEADER
  buffer.writeUInt32LE(bihSize, offset);
  offset += 4;
  buffer.writeInt32LE(size, offset);
  offset += 4;
  buffer.writeInt32LE(size * 2, offset);
  offset += 4;
  buffer.writeUInt16LE(1, offset);
  offset += 2;
  buffer.writeUInt16LE(32, offset);
  offset += 2;
  buffer.writeUInt32LE(0, offset);
  offset += 4;
  buffer.writeUInt32LE(xorSize + andSize, offset);
  offset += 4;
  buffer.writeInt32LE(0, offset);
  offset += 4;
  buffer.writeInt32LE(0, offset);
  offset += 4;
  buffer.writeUInt32LE(0, offset);
  offset += 4;
  buffer.writeUInt32LE(0, offset);
  offset += 4;

  // BGRA pixels, bottom-up.
  for (let y = size - 1; y >= 0; y -= 1) {
    for (let x = 0; x < size; x += 1) {
      const radius = Math.hypot(x - 15.5, y - 15.5);
      let red = 0;
      let green = 0;
      let blue = 0;
      let alpha = 0;
      if (radius < 6.5) {
        red = 245;
        green = 166;
        blue = 35;
        alpha = 255;
      } else if (radius < 14.5) {
        red = 23;
        green = 99;
        blue = 143;
        alpha = 255;
      }
      buffer.writeUInt8(blue, offset);
      buffer.writeUInt8(green, offset);
      buffer.writeUInt8(red, offset);
      buffer.writeUInt8(alpha, offset);
      offset += 4;
    }
  }
  // AND mask rows are already zero.
  return buffer;
}

function drawSatelliteTile({ size, gridSize, creekCols }) {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx === null) {
    throw new Error("2D canvas context unavailable");
  }

  function mulberry32(seed) {
    let state = seed;
    return function next() {
      state |= 0;
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const random = mulberry32(20261220);

  // Muted tropical base gradient: darker NW to lighter SE.
  const base = ctx.createLinearGradient(0, 0, size, size);
  base.addColorStop(0, "#62764f");
  base.addColorStop(0.5, "#7c8a5c");
  base.addColorStop(1, "#94986a");
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);

  // Deterministic patchwork of lots and canopy.
  const palette = [
    "rgba(96, 118, 74, 0.55)",
    "rgba(112, 128, 82, 0.5)",
    "rgba(134, 138, 96, 0.5)",
    "rgba(88, 108, 68, 0.55)",
    "rgba(146, 130, 100, 0.45)",
    "rgba(120, 122, 90, 0.5)",
  ];
  const cell = size / 32;
  for (let row = 0; row < 32; row += 1) {
    for (let col = 0; col < 32; col += 1) {
      const pick = palette[Math.floor(random() * palette.length)];
      ctx.fillStyle = pick;
      ctx.fillRect(col * cell, row * cell, cell + 1, cell + 1);
    }
  }

  // Faint subdivision lane grid for calibration reference.
  ctx.strokeStyle = "rgba(214, 208, 186, 0.22)";
  ctx.lineWidth = 3;
  for (const fraction of [0.25, 0.5, 0.75]) {
    const p = size * fraction;
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();
  }

  // Creek ribbon matching the low elevation channel.
  const creekPoint = (rowIndex) => {
    const frac = rowIndex / (gridSize - 1);
    return {
      x: (creekCols[rowIndex] / (gridSize - 1)) * size,
      y: frac * size,
    };
  };
  const traceCreek = () => {
    ctx.beginPath();
    for (let row = 0; row < gridSize; row += 1) {
      const point = creekPoint(row);
      if (row === 0) {
        ctx.moveTo(point.x, point.y);
      } else {
        ctx.lineTo(point.x, point.y);
      }
    }
  };
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  traceCreek();
  ctx.strokeStyle = "rgba(42, 62, 52, 0.6)";
  ctx.lineWidth = 38;
  ctx.stroke();
  traceCreek();
  ctx.strokeStyle = "#3d7f7c";
  ctx.lineWidth = 27;
  ctx.stroke();
  traceCreek();
  ctx.strokeStyle = "rgba(118, 178, 168, 0.65)";
  ctx.lineWidth = 9;
  ctx.stroke();

  // Alabang-Zapote diagonal road band (SW to NE).
  const roadStart = { x: 0, y: size * 0.84 };
  const roadEnd = { x: size, y: size * 0.2 };
  ctx.beginPath();
  ctx.moveTo(roadStart.x, roadStart.y);
  ctx.lineTo(roadEnd.x, roadEnd.y);
  ctx.strokeStyle = "#8f8a7d";
  ctx.lineWidth = 58;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(roadStart.x, roadStart.y);
  ctx.lineTo(roadEnd.x, roadEnd.y);
  ctx.strokeStyle = "#6f6c64";
  ctx.lineWidth = 46;
  ctx.stroke();
  ctx.beginPath();
  ctx.setLineDash([18, 14]);
  ctx.moveTo(roadStart.x, roadStart.y);
  ctx.lineTo(roadEnd.x, roadEnd.y);
  ctx.strokeStyle = "#d9cf9f";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.setLineDash([]);

  // Corner L-shaped orientation ticks.
  const tick = 26;
  const corners = [
    [10, 10, 1, 1],
    [size - 10, 10, -1, 1],
    [10, size - 10, 1, -1],
    [size - 10, size - 10, -1, -1],
  ];
  ctx.lineWidth = 5;
  for (const [cx, cy, dx, dy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx + dx * tick, cy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx, cy + dy * tick);
    ctx.strokeStyle = "rgba(12, 18, 22, 0.85)";
    ctx.stroke();
  }
  ctx.lineWidth = 2.5;
  for (const [cx, cy, dx, dy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx + dx * tick, cy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx, cy + dy * tick);
    ctx.strokeStyle = "#f2f5f7";
    ctx.stroke();
  }

  // Cardinal labels: N top (North, -Z), E right (East, +X), S bottom, W left.
  ctx.font = "bold 26px 'Segoe UI', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const labels = [
    ["N", size / 2, 28],
    ["S", size / 2, size - 28],
    ["W", 30, size / 2],
    ["E", size - 30, size / 2],
  ];
  for (const [text, x, y] of labels) {
    ctx.lineWidth = 5;
    ctx.strokeStyle = "rgba(10, 14, 18, 0.88)";
    ctx.strokeText(text, x, y);
    ctx.fillStyle = "#f2f5f7";
    ctx.fillText(text, x, y);
  }

  // Small arrow under the N label pointing up (North).
  ctx.beginPath();
  ctx.moveTo(size / 2, 46);
  ctx.lineTo(size / 2 - 9, 64);
  ctx.lineTo(size / 2 + 9, 64);
  ctx.closePath();
  ctx.fillStyle = "#f2f5f7";
  ctx.fill();

  return canvas.toDataURL("image/jpeg", 0.92);
}

async function generateSatelliteJpg(targetPath) {
  const creekCols = [];
  for (let row = 0; row < GRID_SIZE; row += 1) {
    creekCols.push(creekCenterCol(row / (GRID_SIZE - 1)));
  }
  const browser = await chromium.launch({
    args: [
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-webgl",
      "--ignore-gpu-blocklist",
    ],
  });
  try {
    const page = await browser.newPage();
    await page.setContent("<!doctype html><html><body></body></html>");
    const dataUrl = await page.evaluate(drawSatelliteTile, {
      size: IMAGE_SIZE,
      gridSize: GRID_SIZE,
      creekCols,
    });
    const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, "");
    await writeFile(targetPath, Buffer.from(base64, "base64"));
  } finally {
    await browser.close();
  }
}

async function writeJson(targetPath, data) {
  await writeFile(targetPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

async function main() {
  await mkdir(CHUNK_DIR, { recursive: true });

  await writeFile(path.join(PUBLIC_DIR, "favicon.ico"), createFaviconIco());
  await writeJson(path.join(WORLD_DIR, "manifest.json"), buildManifest());
  await writeJson(path.join(CHUNK_DIR, "elevation.json"), buildElevation());
  await writeJson(path.join(CHUNK_DIR, "buildings.json"), buildBuildings());
  await writeJson(path.join(CHUNK_DIR, "vegetation.json"), buildVegetation());
  await writeJson(path.join(CHUNK_DIR, "water.json"), buildWater());
  await generateSatelliteJpg(path.join(CHUNK_DIR, "satellite.jpg"));

  console.log("Fixture generated under public/");
  console.log("  public/favicon.ico");
  console.log(`  public/world/${WORLD_ID}/manifest.json`);
  console.log(`  public/world/${WORLD_ID}/chunks/${CHUNK_ID}/{satellite.jpg,elevation.json,buildings.json,vegetation.json,water.json}`);
}

await main();
