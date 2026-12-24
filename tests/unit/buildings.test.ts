import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { BUILDING_CONSTANTS } from "../../src/lib/constants/world";
import { WINDOW_EMISSIVE_COOL, WINDOW_EMISSIVE_TINT } from "../../src/lib/constants/theme";
import {
  buildChunkBuildingBatches,
  createChunkBuildingMeshes,
} from "../../src/lib/scene/buildings";
import {
  createLasPinasFacadeTextureSet,
  createPitchedRoofTextureSet,
  trimSwatchUv,
} from "../../src/lib/scene/facade-atlas";
import type { TrimSwatch } from "../../src/lib/scene/facade-atlas";
import type { ChunkBoundsRect } from "../../src/lib/scene/buildings";
import type {
  BakedBuilding,
  BuildingArchetype,
  ChunkElevationData,
  RoofStyle,
} from "../../src/types/world";

const CHUNK_BOUNDS: ChunkBoundsRect = { minX: 0, maxX: 500, minZ: 0, maxZ: 500 };

function flatElevation(value: number): ChunkElevationData {
  const gridSize = 3;
  const heights: number[] = [];
  for (let index = 0; index < gridSize * gridSize; index += 1) {
    heights.push(value);
  }
  return {
    schemaVersion: "1.0.0",
    chunkId: "c_0_0",
    gridSize,
    gridWidth: gridSize,
    gridHeight: gridSize,
    chunkSizeMeters: 500,
    baseElevationMeters: value,
    minElevationMeters: value,
    maxElevationMeters: value,
    heightsMeters: heights,
  };
}

function makeBuilding(
  overrides: Partial<BakedBuilding> & { readonly footprint: readonly (readonly [number, number])[] },
): BakedBuilding {
  return {
    id: "b_test",
    archetype: "residential_house",
    roofStyle: "gabled",
    holes: [],
    heightMeters: 4.5,
    baseElevationMeters: 5,
    roofRgb: [178, 94, 74],
    wallRgb: [232, 224, 206],
    wallRgbIndex: 0,
    roofPitchDeg: 28,
    source: "overture",
    ...overrides,
  };
}

function count(geometry: THREE.BufferGeometry | null): number {
  if (geometry === null) {
    return 0;
  }
  const position = geometry.getAttribute("position");
  return position.count / 3;
}

function assertFiniteGeometry(geometry: THREE.BufferGeometry | null): void {
  expect(geometry).not.toBeNull();
  if (geometry === null) {
    return;
  }
  for (const name of ["position", "normal", "uv", "color"]) {
    const attribute = geometry.getAttribute(name);
    const array = attribute.array;
    for (let index = 0; index < array.length; index += 1) {
      expect(Number.isFinite(array[index])).toBe(true);
    }
  }
}

function readPositions(geometry: THREE.BufferGeometry): readonly (readonly [number, number, number])[] {
  const position = geometry.getAttribute("position");
  const points: (readonly [number, number, number])[] = [];
  for (let index = 0; index < position.count; index += 1) {
    points.push([position.getX(index), position.getY(index), position.getZ(index)]);
  }
  return points;
}

function hasVertexNear(
  geometry: THREE.BufferGeometry,
  x: number,
  z: number,
  tolerance = 1e-3,
): boolean {
  const position = geometry.getAttribute("position");
  for (let index = 0; index < position.count; index += 1) {
    if (
      Math.abs(position.getX(index) - x) <= tolerance &&
      Math.abs(position.getZ(index) - z) <= tolerance
    ) {
      return true;
    }
  }
  return false;
}

const TRIM_SWATCHES: readonly TrimSwatch[] = ["stucco", "concrete", "hvac_metal", "soffit_dark"];

function inRect(
  u: number,
  v: number,
  rect: readonly [number, number, number, number],
): boolean {
  return u >= rect[0] - 1e-6 && u <= rect[2] + 1e-6 && v >= rect[1] - 1e-6 && v <= rect[3] + 1e-6;
}

function inAnyTrimSwatch(u: number, v: number): boolean {
  return TRIM_SWATCHES.some((swatch) => inRect(u, v, trimSwatchUv(swatch)));
}

const RECTANGLE: readonly (readonly [number, number])[] = [
  [10, 10],
  [22, 10],
  [22, 18],
  [10, 18],
];

describe("buildChunkBuildingBatches — gabled residential house", () => {
  it("builds finite walls and pitched roofs with closed gable ends and outward normals", () => {
    const building = makeBuilding({
      footprint: [...RECTANGLE, RECTANGLE[0] ?? [10, 10]],
    });
    const batches = buildChunkBuildingBatches([building], CHUNK_BOUNDS, flatElevation(5));
    expect(batches.buildingCount).toBe(1);
    expect(batches.buildingsByArchetype.residential_house).toBe(1);
    expect(batches.wallsGeometry).not.toBeNull();
    expect(batches.pitchedRoofsGeometry).not.toBeNull();
    expect(batches.flatSatelliteRoofsGeometry).toBeNull();
    assertFiniteGeometry(batches.wallsGeometry);
    assertFiniteGeometry(batches.pitchedRoofsGeometry);
    const walls = batches.wallsGeometry;
    const roofs = batches.pitchedRoofsGeometry;
    if (walls === null || roofs === null) {
      return;
    }

    const eaveY = building.baseElevationMeters + building.heightMeters;
    const wallPoints = readPositions(walls);
    const maxWallY = Math.max(...wallPoints.map((point) => point[1]));
    expect(maxWallY).toBeGreaterThan(eaveY + 0.5);
    expect(count(walls)).toBeGreaterThan(8);

    const wallPosition = walls.getAttribute("position");
    const wallNormal = walls.getAttribute("normal");
    const wallUv = walls.getAttribute("uv");
    const atlasSize = BUILDING_CONSTANTS.FACADE_ATLAS_SIZE_PX;
    const bandSize = BUILDING_CONSTANTS.FACADE_BAND_HEIGHT_PX / atlasSize;
    const uvMargin = BUILDING_CONSTANTS.FACADE_UV_MARGIN_PX / atlasSize;
    const bandLow = 1 - bandSize + uvMargin;
    const bandHigh = 1 - uvMargin;
    const trimTopV = 1 - BUILDING_CONSTANTS.TRIM_BAND_TOP_Y_PX / atlasSize;
    const stucco = trimSwatchUv("stucco");
    const soffit = trimSwatchUv("soffit_dark");
    let wallBandVertices = 0;
    let trimVertices = 0;
    for (let index = 0; index < wallPosition.count; index += 1) {
      const u = wallUv.getX(index);
      const v = wallUv.getY(index);
      const inWallBand = v >= bandLow - 1e-6 && v <= bandHigh + 1e-6;
      const inTrimBand = v >= 0 && v <= trimTopV + 1e-6;
      expect(inWallBand || inTrimBand).toBe(true);
      if (inWallBand) {
        wallBandVertices += 1;
        expect(v).toBeGreaterThanOrEqual(bandLow - 1e-6);
        expect(v).toBeLessThanOrEqual(bandHigh + 1e-6);
        const dx = wallPosition.getX(index) - 16;
        const dz = wallPosition.getZ(index) - 14;
        const outward = wallNormal.getX(index) * dx + wallNormal.getZ(index) * dz;
        expect(outward).toBeGreaterThan(0);
      } else {
        trimVertices += 1;
        expect(inAnyTrimSwatch(u, v)).toBe(true);
      }
    }
    expect(wallBandVertices).toBeGreaterThan(0);
    expect(trimVertices).toBeGreaterThan(0);
    const roofPoints = readPositions(roofs);
    const overhang = BUILDING_CONSTANTS.ROOF_EAVE_OVERHANG_METERS;
    expect(Math.min(...roofPoints.map((point) => point[0]))).toBeLessThanOrEqual(10 - overhang + 1e-3);
    expect(Math.max(...roofPoints.map((point) => point[0]))).toBeGreaterThanOrEqual(22 + overhang - 1e-3);
    expect(Math.min(...roofPoints.map((point) => point[2]))).toBeLessThanOrEqual(10 - overhang + 1e-3);
    expect(Math.max(...roofPoints.map((point) => point[2]))).toBeGreaterThanOrEqual(18 + overhang - 1e-3);
    const ridgeHeight = Math.min(
      Math.max(8 * BUILDING_CONSTANTS.GABLE_SLOPE_RATIO, BUILDING_CONSTANTS.MIN_ROOF_RIDGE_METERS),
      BUILDING_CONSTANTS.MAX_GABLE_RIDGE_METERS,
    );
    const ridgeY = eaveY + ridgeHeight;
    expect(Math.max(...roofPoints.map((point) => point[1]))).toBeGreaterThanOrEqual(ridgeY + BUILDING_CONSTANTS.ROOF_RIDGE_CAP_HEIGHT_METERS - 1e-3);
    const roofNormal = roofs.getAttribute("normal");
    let upwardRoofNormals = 0;
    for (let index = 0; index < roofNormal.count; index += 1) {
      expect(Number.isFinite(roofNormal.getY(index))).toBe(true);
      if (roofNormal.getY(index) > 0.5) {
        upwardRoofNormals += 1;
      }
    }
    expect(upwardRoofNormals).toBeGreaterThanOrEqual(8);
    let stuccoTriangles = 0;
    let soffitTriangles = 0;
    for (let index = 0; index + 2 < wallPosition.count; index += 3) {
      const uvs = [0, 1, 2].map((offset) => ({ u: wallUv.getX(index + offset), v: wallUv.getY(index + offset) }));
      if (uvs.every((uv) => inRect(uv.u, uv.v, stucco))) {
        stuccoTriangles += 1;
      }
      if (uvs.every((uv) => inRect(uv.u, uv.v, soffit))) {
        soffitTriangles += 1;
        for (let offset = 0; offset < 3; offset += 1) {
          expect(wallNormal.getY(index + offset)).toBeLessThan(-0.5);
        }
      }
    }
    expect(stuccoTriangles).toBe(2);
    expect(soffitTriangles).toBeGreaterThan(0);
  });
});

describe("buildChunkBuildingBatches — hipped roof and concave footprints", () => {
  it("builds four sloped hipped faces with upward normals", () => {
    const building = makeBuilding({ roofStyle: "hipped", footprint: RECTANGLE });
    const batches = buildChunkBuildingBatches([building], CHUNK_BOUNDS, flatElevation(5));
    assertFiniteGeometry(batches.pitchedRoofsGeometry);
    const roofs = batches.pitchedRoofsGeometry;
    if (roofs === null) {
      return;
    }
    expect(count(roofs)).toBeGreaterThanOrEqual(6);
    const normal = roofs.getAttribute("normal");
    for (let index = 0; index < normal.count; index += 1) {
      expect(normal.getY(index)).toBeGreaterThan(0.5);
    }
    const roofPoints = readPositions(roofs);
    const overhang = BUILDING_CONSTANTS.ROOF_EAVE_OVERHANG_METERS;
    expect(Math.min(...roofPoints.map((point) => point[0]))).toBeLessThanOrEqual(10 - overhang + 1e-3);
    expect(Math.max(...roofPoints.map((point) => point[2]))).toBeGreaterThanOrEqual(18 + overhang - 1e-3);
    const walls = batches.wallsGeometry;
    if (walls !== null) {
      const maxWallY = Math.max(...readPositions(walls).map((point) => point[1]));
      expect(maxWallY).toBeLessThanOrEqual(building.baseElevationMeters + building.heightMeters + 1e-3);
    }
  });

  it("preserves an L-shaped concave footprint without simplifying it to a box", () => {
    const lShape: readonly (readonly [number, number])[] = [
      [10, 10],
      [34, 10],
      [34, 18],
      [18, 18],
      [18, 34],
      [10, 34],
    ];
    const building = makeBuilding({ footprint: lShape, roofStyle: "gabled" });
    const batches = buildChunkBuildingBatches([building], CHUNK_BOUNDS, flatElevation(5));
    assertFiniteGeometry(batches.wallsGeometry);
    assertFiniteGeometry(batches.pitchedRoofsGeometry);
    const walls = batches.wallsGeometry;
    const roofs = batches.pitchedRoofsGeometry;
    if (walls === null || roofs === null) {
      return;
    }
    expect(hasVertexNear(walls, 18, 18)).toBe(true);
    expect(hasVertexNear(roofs, 18, 18)).toBe(true);
    const roofNormal = roofs.getAttribute("normal");
    let capTriangles = 0;
    for (let index = 0; index + 2 < roofNormal.count; index += 3) {
      const nyA = roofNormal.getY(index);
      const nyB = roofNormal.getY(index + 1);
      const nyC = roofNormal.getY(index + 2);
      const allUp = nyA > 0.5 && nyB > 0.5 && nyC > 0.5;
      const allVertical = Math.abs(nyA) < 1e-6 && Math.abs(nyB) < 1e-6 && Math.abs(nyC) < 1e-6;
      expect(allUp || allVertical).toBe(true);
      if (allUp) {
        capTriangles += 1;
      }
    }
    expect(capTriangles).toBeGreaterThan(0);
  });

  it("preserves an inner courtyard hole in walls and roof triangulation", () => {
    const outer: readonly (readonly [number, number])[] = [
      [10, 10],
      [40, 10],
      [40, 40],
      [10, 40],
    ];
    const hole: readonly (readonly [number, number])[] = [
      [20, 20],
      [30, 20],
      [30, 30],
      [20, 30],
    ];
    const building = makeBuilding({
      footprint: outer,
      holes: [hole],
      archetype: "commercial_large",
      roofStyle: "flat_satellite",
      heightMeters: 9,
    });
    const batches = buildChunkBuildingBatches([building], CHUNK_BOUNDS, flatElevation(5));
    assertFiniteGeometry(batches.wallsGeometry);
    assertFiniteGeometry(batches.flatSatelliteRoofsGeometry);
    const walls = batches.wallsGeometry;
    const roof = batches.flatSatelliteRoofsGeometry;
    if (walls === null || roof === null) {
      return;
    }
    expect(hasVertexNear(walls, 20, 20)).toBe(true);
    expect(hasVertexNear(roof, 20, 20)).toBe(true);
    expect(hasVertexNear(roof, 30, 30)).toBe(true);
    const roofPoints = readPositions(roof);
    for (let index = 0; index < roofPoints.length; index += 3) {
      const a = roofPoints[index];
      const b = roofPoints[index + 1];
      const c = roofPoints[index + 2];
      if (a === undefined || b === undefined || c === undefined) {
        continue;
      }
      const cx = (a[0] + b[0] + c[0]) / 3;
      const cz = (a[2] + b[2] + c[2]) / 3;
      expect(cx > 20.5 && cx < 29.5 && cz > 20.5 && cz < 29.5).toBe(false);
    }
    const holePosition = walls.getAttribute("position");
    const holeNormal = walls.getAttribute("normal");
    let checkedHoleWall = false;
    for (let index = 0; index < holePosition.count; index += 1) {
      const x = holePosition.getX(index);
      const z = holePosition.getZ(index);
      if (
        Math.abs(x - 20) < 1e-3 &&
        Math.abs(z - 30) < 1e-3 &&
        holeNormal.getX(index) > 0.5
      ) {
        checkedHoleWall = true;
        break;
      }
    }
    expect(checkedHoleWall).toBe(true);
  });
});

describe("buildChunkBuildingBatches — flat satellite roofs and parapets", () => {
  it("maps flat roof UVs to the chunk satellite grid and adds a parapet rim", () => {
    const building = makeBuilding({
      footprint: [
        [10, 20],
        [60, 20],
        [60, 70],
        [10, 70],
      ],
      archetype: "commercial_strip",
      roofStyle: "flat_satellite",
      heightMeters: 6,
    });
    const batches = buildChunkBuildingBatches([building], CHUNK_BOUNDS, flatElevation(2));
    expect(batches.pitchedRoofsGeometry).toBeNull();
    assertFiniteGeometry(batches.flatSatelliteRoofsGeometry);
    assertFiniteGeometry(batches.wallsGeometry);
    const flat = batches.flatSatelliteRoofsGeometry;
    const walls = batches.wallsGeometry;
    if (flat === null || walls === null) {
      return;
    }
    const eaveY = building.baseElevationMeters + building.heightMeters;
    const position = flat.getAttribute("position");
    const normal = flat.getAttribute("normal");
    const uv = flat.getAttribute("uv");
    const chunkSize = CHUNK_BOUNDS.maxX - CHUNK_BOUNDS.minX;
    for (let index = 0; index < position.count; index += 1) {
      expect(position.getY(index)).toBeCloseTo(eaveY, 5);
      expect(normal.getY(index)).toBeCloseTo(1, 5);
      const expectedU = Math.min(
        Math.max((position.getX(index) - CHUNK_BOUNDS.minX) / chunkSize, 0.001),
        0.999,
      );
      const expectedV = Math.min(
        Math.max(1 - (position.getZ(index) - CHUNK_BOUNDS.minZ) / chunkSize, 0.001),
        0.999,
      );
      expect(uv.getX(index)).toBeCloseTo(expectedU, 5);
      expect(uv.getY(index)).toBeCloseTo(expectedV, 5);
    }
    const maxWallY = Math.max(...readPositions(walls).map((point) => point[1]));
    expect(maxWallY).toBeCloseTo(eaveY + BUILDING_CONSTANTS.PARAPET_HEIGHT_METERS, 4);
    expect(count(walls)).toBeGreaterThanOrEqual(4 * 3 * 2);
  });
});

describe("buildChunkBuildingBatches — foundation skirt and MSFS base AO", () => {
  it("drops the base below the sampled ground by the skirt and darkens ground vertices", () => {
    const building = makeBuilding({
      footprint: RECTANGLE,
      baseElevationMeters: 5,
      heightMeters: 4.5,
    });
    const batches = buildChunkBuildingBatches([building], CHUNK_BOUNDS, flatElevation(3));
    const walls = batches.wallsGeometry;
    if (walls === null) {
      throw new Error("wallsGeometry missing");
    }
    const position = walls.getAttribute("position");
    const color = walls.getAttribute("color");
    const expectedBaseY =
      Math.min(building.baseElevationMeters, 3) - BUILDING_CONSTANTS.FOUNDATION_SKIRT_METERS;
    let minY = Number.POSITIVE_INFINITY;
    let groundLuminance = 0;
    let groundCount = 0;
    let upperLuminance = 0;
    let upperCount = 0;
    const aoTop = building.baseElevationMeters + BUILDING_CONSTANTS.BASE_AO_TOP_HEIGHT_METERS;
    for (let index = 0; index < position.count; index += 1) {
      const y = position.getY(index);
      minY = Math.min(minY, y);
      const luminance = color.getX(index) + color.getY(index) + color.getZ(index);
      if (y <= 3 + 1e-6) {
        groundLuminance += luminance;
        groundCount += 1;
      } else if (y >= aoTop - 1e-6) {
        upperLuminance += luminance;
        upperCount += 1;
      }
    }
    expect(minY).toBeCloseTo(expectedBaseY, 5);
    expect(groundCount).toBeGreaterThan(0);
    expect(upperCount).toBeGreaterThan(0);
    expect(groundLuminance / groundCount).toBeLessThan(upperLuminance / upperCount);
  });
});

describe("buildChunkBuildingBatches — batch merging invariant", () => {
  it("merges 60 mixed buildings across all 4 archetypes into at most 3 geometries", () => {
    const archetypes: readonly BuildingArchetype[] = [
      "residential_house",
      "commercial_strip",
      "commercial_large",
      "midrise_condo",
    ];
    const roofStyles: Record<BuildingArchetype, RoofStyle> = {
      residential_house: "gabled",
      commercial_strip: "flat_satellite",
      commercial_large: "flat_satellite",
      midrise_condo: "flat_parapet",
    };
    const buildings: BakedBuilding[] = [];
    for (let index = 0; index < 60; index += 1) {
      const archetype = archetypes[index % archetypes.length] ?? "residential_house";
      const col = index % 10;
      const row = Math.floor(index / 10);
      const x = 20 + col * 46;
      const z = 20 + row * 70;
      const width = 14 + (index % 5);
      const depth = 10 + (index % 3);
      buildings.push(
        makeBuilding({
          id: `b_${index}`,
          archetype,
          roofStyle:
            archetype === "residential_house" && index % 8 === 0 ? "hipped" : roofStyles[archetype],
          footprint: [
            [x, z],
            [x + width, z],
            [x + width, z + depth],
            [x, z + depth],
          ],
          heightMeters: archetype === "midrise_condo" ? 21 : archetype === "residential_house" ? 4.5 : 6.5,
        }),
      );
    }
    const batches = buildChunkBuildingBatches(buildings, CHUNK_BOUNDS, flatElevation(4));
    expect(batches.buildingCount).toBe(60);
    expect(batches.buildingsByArchetype).toEqual({
      residential_house: 15,
      commercial_strip: 15,
      commercial_large: 15,
      midrise_condo: 15,
    });
    const geometries = [
      batches.wallsGeometry,
      batches.pitchedRoofsGeometry,
      batches.flatSatelliteRoofsGeometry,
    ];
    expect(geometries.every((geometry) => geometry !== null)).toBe(true);
    expect(geometries.length).toBeLessThanOrEqual(3);
    for (const geometry of geometries) {
      assertFiniteGeometry(geometry);
      expect(count(geometry)).toBeGreaterThan(0);
    }
  });
});

describe("createChunkBuildingMeshes", () => {
  it("creates at most three meshes with front-side materials and a satellite flat-roof material", () => {
    const building = makeBuilding({ footprint: RECTANGLE });
    const batches = buildChunkBuildingBatches([building], CHUNK_BOUNDS, flatElevation(5));
    const satelliteTexture = new THREE.Texture();
    const wallsMaterial = new THREE.MeshStandardMaterial({ vertexColors: true });
    const pitchedMaterial = new THREE.MeshStandardMaterial({ vertexColors: true });
    const meshes = createChunkBuildingMeshes(
      "c_0_0",
      batches,
      satelliteTexture,
      wallsMaterial,
      pitchedMaterial,
    );
    expect(meshes.group.children.length).toBeLessThanOrEqual(3);
    expect(meshes.geometries.length).toBeLessThanOrEqual(3);
    expect(meshes.flatRoofMaterial).toBeNull();
    for (const child of meshes.group.children) {
      expect(child).toBeInstanceOf(THREE.Mesh);
      expect((child as THREE.Mesh).castShadow).toBe(true);
      expect((child as THREE.Mesh).receiveShadow).toBe(true);
    }
  });
});

describe("buildChunkBuildingBatches — world-composite satellite roof UVs", () => {
  it("maps cross-chunk flat roof UVs into world bounds without chunk clamping", () => {
    const worldBounds: ChunkBoundsRect = { minX: -500, maxX: 1000, minZ: -500, maxZ: 1000 };
    const building = makeBuilding({
      footprint: [
        [-100, 100],
        [600, 100],
        [600, 300],
        [-100, 300],
      ],
      archetype: "commercial_large",
      roofStyle: "flat_satellite",
      heightMeters: 18,
    });
    const batches = buildChunkBuildingBatches(
      [building],
      CHUNK_BOUNDS,
      flatElevation(5),
      worldBounds,
    );
    const flat = batches.flatSatelliteRoofsGeometry;
    if (flat === null) {
      throw new Error("flatSatelliteRoofsGeometry missing");
    }
    const position = flat.getAttribute("position");
    const uv = flat.getAttribute("uv");
    const spanX = worldBounds.maxX - worldBounds.minX;
    const spanZ = worldBounds.maxZ - worldBounds.minZ;
    let minU = Number.POSITIVE_INFINITY;
    let maxU = Number.NEGATIVE_INFINITY;
    for (let index = 0; index < position.count; index += 1) {
      const x = position.getX(index);
      const z = position.getZ(index);
      const expectedU = (x - worldBounds.minX) / spanX;
      const expectedV = 1 - (z - worldBounds.minZ) / spanZ;
      expect(uv.getX(index)).toBeCloseTo(expectedU, 5);
      expect(uv.getY(index)).toBeCloseTo(expectedV, 5);
      expect(uv.getX(index)).toBeGreaterThan(BUILDING_CONSTANTS.SATELLITE_UV_MIN + 0.01);
      expect(uv.getX(index)).toBeLessThan(BUILDING_CONSTANTS.SATELLITE_UV_MAX - 0.01);
      minU = Math.min(minU, uv.getX(index));
      maxU = Math.max(maxU, uv.getX(index));
    }
    // Footprint spans x=-100..600 across a chunk seam: u must span a wide world range, not clamp.
    expect(maxU - minU).toBeGreaterThan(0.4);
  });
});

interface StubFillEvent {
  readonly canvasIndex: number;
  readonly style: string;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface StubCanvasInfo {
  readonly width: number;
  readonly height: number;
}

function withStubCanvasDocument(
  run: (info: {
    canvases: StubCanvasInfo[];
    fillCalls: () => number;
    fills: readonly StubFillEvent[];
  }) => void,
): void {
  const canvases: StubCanvasInfo[] = [];
  const fills: StubFillEvent[] = [];
  let fillCalls = 0;
  const gradient = { addColorStop: () => undefined };
  vi.stubGlobal("document", {
    createElement: (tag: string) => {
      if (tag !== "canvas") {
        return {};
      }
      const canvasIndex = canvases.length;
      const context = {
        fillStyle: "",
        globalAlpha: 1,
        fillRect: (x: number, y: number, width: number, height: number) => {
          fillCalls += 1;
          fills.push({
            canvasIndex,
            style: String(context.fillStyle),
            alpha: Number(context.globalAlpha),
            x,
            y,
            width,
            height,
          });
        },
        createLinearGradient: () => gradient,
      };
      const canvas = {
        width: 0,
        height: 0,
        getContext: (kind: string) => (kind === "2d" ? context : null),
      };
      canvases.push(canvas);
      return canvas;
    },
  });
  try {
    run({ canvases, fillCalls: () => fillCalls, fills });
  } finally {
    vi.unstubAllGlobals();
  }
}

describe("Pass 3.2 trim swatches and PBR texture sets", () => {
  it("returns four disjoint inset band-4 swatches clear of window bands", () => {
    const size = BUILDING_CONSTANTS.FACADE_ATLAS_SIZE_PX;
    const bandTopV = 1 - BUILDING_CONSTANTS.TRIM_BAND_TOP_Y_PX / size;
    const rects = TRIM_SWATCHES.map((swatch) => trimSwatchUv(swatch));
    for (const rect of rects) {
      expect(rect[0]).toBeGreaterThanOrEqual(0);
      expect(rect[1]).toBeGreaterThanOrEqual(0);
      expect(rect[2]).toBeLessThanOrEqual(1);
      expect(rect[3]).toBeLessThanOrEqual(bandTopV);
      expect(rect[2] - rect[0]).toBeGreaterThan(0.2);
      expect(rect[3] - rect[1]).toBeGreaterThan(0.1);
      expect(rect[3]).toBeLessThan(bandTopV - 2 / size);
    }
    for (let i = 0; i < rects.length; i += 1) {
      for (let j = i + 1; j < rects.length; j += 1) {
        const a = rects[i];
        const b = rects[j];
        if (a === undefined || b === undefined) {
          continue;
        }
        expect(a[2]).toBeLessThan(b[0]);
      }
    }
  });

  it("builds 2048 facade (map/bump/roughness/emissive) and 1024 roof PBR texture sets", () => {
    withStubCanvasDocument((info) => {
      const facade = createLasPinasFacadeTextureSet();
      const roof = createPitchedRoofTextureSet();
      expect(info.canvases.slice(0, 4).map((canvas) => canvas.width)).toEqual([2048, 2048, 2048, 2048]);
      expect(info.canvases.slice(4, 7).map((canvas) => canvas.width)).toEqual([1024, 1024, 1024]);
      expect(info.fillCalls()).toBeGreaterThan(1000);
      for (const set of [facade, roof]) {
        expect(set.map).toBeInstanceOf(THREE.CanvasTexture);
        expect(set.bumpMap).toBeInstanceOf(THREE.CanvasTexture);
        expect(set.roughnessMap).toBeInstanceOf(THREE.CanvasTexture);
        expect(set.bumpMap.image).not.toBe(set.map.image);
        expect(set.roughnessMap.image).not.toBe(set.map.image);
        expect(set.map.colorSpace).toBe(THREE.SRGBColorSpace);
        expect(set.bumpMap.colorSpace).toBe(THREE.NoColorSpace);
        expect(set.roughnessMap.colorSpace).toBe(THREE.NoColorSpace);
        expect(set.map.anisotropy).toBeGreaterThanOrEqual(4);
        for (const value of [set.map.anisotropy, set.bumpMap.anisotropy, set.roughnessMap.anisotropy]) {
          expect(Number.isFinite(value)).toBe(true);
        }
      }
      expect((facade.map.image as HTMLCanvasElement).width).toBe(2048);
      expect((facade.bumpMap.image as HTMLCanvasElement).width).toBe(2048);
      expect(facade.map.wrapS).toBe(THREE.RepeatWrapping);
      expect(facade.map.wrapT).toBe(THREE.ClampToEdgeWrapping);
      expect(roof.map.wrapS).toBe(THREE.RepeatWrapping);
      expect(roof.map.wrapT).toBe(THREE.RepeatWrapping);
      expect((roof.map.image as HTMLCanvasElement).width).toBe(1024);

      // Pass 4.4 facade emissive map: 2048x2048 SRGB, black base, lit panes only in Bands 0-3.
      expect(facade.emissiveMap).toBeInstanceOf(THREE.CanvasTexture);
      expect(facade.emissiveMap.image).not.toBe(facade.map.image);
      expect(facade.emissiveMap.colorSpace).toBe(THREE.SRGBColorSpace);
      expect(facade.emissiveMap.wrapS).toBe(THREE.RepeatWrapping);
      expect(facade.emissiveMap.wrapT).toBe(THREE.ClampToEdgeWrapping);
      expect((facade.emissiveMap.image as HTMLCanvasElement).width).toBe(2048);
      expect((facade.emissiveMap.image as HTMLCanvasElement).height).toBe(2048);

      const emissiveFills = info.fills.filter((fill) => fill.canvasIndex === 3);
      expect(emissiveFills.length).toBeGreaterThan(40);
      const baseFill = emissiveFills.find(
        (fill) => fill.x === 0 && fill.y === 0 && fill.width === 2048 && fill.height === 2048,
      );
      expect(baseFill).toBeDefined();
      expect(baseFill?.style).toBe("rgba(0, 0, 0, 1)");
      const warmStyle = `rgba(${WINDOW_EMISSIVE_TINT[0]}, ${WINDOW_EMISSIVE_TINT[1]}, ${WINDOW_EMISSIVE_TINT[2]}, `;
      const coolStyle = `rgba(${WINDOW_EMISSIVE_COOL[0]}, ${WINDOW_EMISSIVE_COOL[1]}, ${WINDOW_EMISSIVE_COOL[2]}, `;
      const trimTop = BUILDING_CONSTANTS.TRIM_BAND_TOP_Y_PX;
      let warmCount = 0;
      let coolCount = 0;
      for (const fill of emissiveFills) {
        if (fill.style === "rgba(0, 0, 0, 1)") {
          continue;
        }
        expect(fill.style.startsWith(warmStyle) || fill.style.startsWith(coolStyle)).toBe(true);
        if (fill.style.startsWith(warmStyle)) {
          warmCount += 1;
        } else {
          coolCount += 1;
        }
        // Strictly zero emissive inside Band 4 trim, concrete piers, walls and roofs.
        expect(fill.y).toBeGreaterThanOrEqual(0);
        expect(fill.y + fill.height).toBeLessThanOrEqual(trimTop);
        expect(fill.alpha).toBeGreaterThan(0);
      }
      expect(warmCount).toBeGreaterThan(10);
      expect(coolCount).toBeGreaterThan(2);
    });
  });
});

describe("Pass 3.2 commercial strip awning and coping", () => {
  it("projects a ground-floor awning beyond walls and crowns the parapet with concrete coping", () => {
    const building = makeBuilding({
      footprint: [
        [10, 10],
        [40, 10],
        [40, 22],
        [10, 22],
      ],
      archetype: "commercial_strip",
      roofStyle: "flat_satellite",
      heightMeters: 6.5,
    });
    const batches = buildChunkBuildingBatches([building], CHUNK_BOUNDS, flatElevation(5));
    assertFiniteGeometry(batches.wallsGeometry);
    const walls = batches.wallsGeometry;
    if (walls === null) {
      throw new Error("wallsGeometry missing");
    }
    const eaveY = building.baseElevationMeters + building.heightMeters;
    const awningY = building.baseElevationMeters + BUILDING_CONSTANTS.COMMERCIAL_AWNING_HEIGHT_METERS;
    const topY = eaveY + BUILDING_CONSTANTS.PARAPET_HEIGHT_METERS;
    const concrete = trimSwatchUv("concrete");
    const metal = trimSwatchUv("hvac_metal");
    const position = walls.getAttribute("position");
    const uv = walls.getAttribute("uv");
    let awningFound = false;
    let awningMetalFound = false;
    let copingFound = false;
    for (let index = 0; index < position.count; index += 1) {
      const x = position.getX(index);
      const y = position.getY(index);
      const u = uv.getX(index);
      const v = uv.getY(index);
      const overhang = BUILDING_CONSTANTS.COMMERCIAL_AWNING_OVERHANG_METERS;
      if (x >= 40 + overhang - 0.15 && y >= awningY - 1e-3 && y <= awningY + BUILDING_CONSTANTS.COMMERCIAL_AWNING_THICKNESS_METERS + 1e-3) {
        awningFound = true;
        if (inRect(u, v, metal)) {
          awningMetalFound = true;
        }
      }
      if (inRect(u, v, concrete) && Math.abs(y - topY) <= 1e-3) {
        copingFound = true;
      }
    }
    expect(awningFound).toBe(true);
    expect(awningMetalFound).toBe(true);
    expect(copingFound).toBe(true);
  });
});

describe("Pass 3.2 architectural rooftops", () => {
  it("adds a condo elevator penthouse, screen wall and water tanks above the roof deck", () => {
    const building = makeBuilding({
      footprint: [
        [10, 10],
        [40, 10],
        [40, 30],
        [10, 30],
      ],
      archetype: "midrise_condo",
      roofStyle: "flat_parapet",
      heightMeters: 21,
    });
    const batches = buildChunkBuildingBatches([building], CHUNK_BOUNDS, flatElevation(5));
    assertFiniteGeometry(batches.wallsGeometry);
    assertFiniteGeometry(batches.pitchedRoofsGeometry);
    const pitched = batches.pitchedRoofsGeometry;
    if (pitched === null) {
      throw new Error("condo rooftop geometry missing");
    }
    const eaveY = building.baseElevationMeters + building.heightMeters;
    const position = pitched.getAttribute("position");
    const uv = pitched.getAttribute("uv");
    const concrete = trimSwatchUv("concrete");
    const metal = trimSwatchUv("hvac_metal");
    const soffit = trimSwatchUv("soffit_dark");
    let concreteCount = 0;
    let metalCount = 0;
    let soffitCount = 0;
    let maxY = Number.NEGATIVE_INFINITY;
    for (let index = 0; index < position.count; index += 1) {
      const x = position.getX(index);
      const y = position.getY(index);
      const z = position.getZ(index);
      const u = uv.getX(index);
      const v = uv.getY(index);
      expect(inAnyTrimSwatch(u, v)).toBe(true);
      expect(x).toBeGreaterThanOrEqual(10 - 1e-3);
      expect(x).toBeLessThanOrEqual(40 + 1e-3);
      expect(z).toBeGreaterThanOrEqual(10 - 1e-3);
      expect(z).toBeLessThanOrEqual(30 + 1e-3);
      expect(y).toBeGreaterThanOrEqual(eaveY - 1e-3);
      if (inRect(u, v, concrete)) {
        concreteCount += 1;
      } else if (inRect(u, v, metal)) {
        metalCount += 1;
      } else if (inRect(u, v, soffit)) {
        soffitCount += 1;
      }
      maxY = Math.max(maxY, y);
    }
    expect(concreteCount).toBeGreaterThan(0);
    expect(metalCount).toBeGreaterThan(0);
    expect(soffitCount).toBeGreaterThan(0);
    expect(maxY).toBeGreaterThanOrEqual(eaveY + BUILDING_CONSTANTS.CONDO_PENTHOUSE_HEIGHT_MIN + BUILDING_CONSTANTS.CONDO_UPPER_TIER_HEIGHT_METERS - 1e-3);
    const walls = batches.wallsGeometry;
    if (walls === null) {
      throw new Error("condo walls missing");
    }
    const wallUv = walls.getAttribute("uv");
    const wallPos = walls.getAttribute("position");
    let copingFound = false;
    for (let index = 0; index < wallPos.count; index += 1) {
      if (inRect(wallUv.getX(index), wallUv.getY(index), concrete) && Math.abs(wallPos.getY(index) - (eaveY + BUILDING_CONSTANTS.PARAPET_HEIGHT_METERS)) <= 1e-3) {
        copingFound = true;
        break;
      }
    }
    expect(copingFound).toBe(true);
  });

  it("adds mall mechanical HVAC clusters inside the footprint using band-4 swatches", () => {
    const building = makeBuilding({
      footprint: [
        [10, 10],
        [50, 10],
        [50, 40],
        [10, 40],
      ],
      archetype: "commercial_large",
      roofStyle: "flat_satellite",
      heightMeters: 12,
    });
    const batches = buildChunkBuildingBatches([building], CHUNK_BOUNDS, flatElevation(5));
    assertFiniteGeometry(batches.wallsGeometry);
    assertFiniteGeometry(batches.pitchedRoofsGeometry);
    const pitched = batches.pitchedRoofsGeometry;
    if (pitched === null) {
      throw new Error("mall rooftop geometry missing");
    }
    const eaveY = building.baseElevationMeters + building.heightMeters;
    const position = pitched.getAttribute("position");
    const uv = pitched.getAttribute("uv");
    const hvac = trimSwatchUv("hvac_metal");
    const concrete = trimSwatchUv("concrete");
    let hvacCount = 0;
    let concreteCount = 0;
    let maxY = Number.NEGATIVE_INFINITY;
    for (let index = 0; index < position.count; index += 1) {
      const x = position.getX(index);
      const y = position.getY(index);
      const z = position.getZ(index);
      const u = uv.getX(index);
      const v = uv.getY(index);
      expect(inAnyTrimSwatch(u, v)).toBe(true);
      expect(x).toBeGreaterThanOrEqual(10 - 1e-3);
      expect(x).toBeLessThanOrEqual(50 + 1e-3);
      expect(z).toBeGreaterThanOrEqual(10 - 1e-3);
      expect(z).toBeLessThanOrEqual(40 + 1e-3);
      expect(y).toBeGreaterThanOrEqual(eaveY - 1e-3);
      if (inRect(u, v, hvac)) {
        hvacCount += 1;
      }
      if (inRect(u, v, concrete)) {
        concreteCount += 1;
      }
      maxY = Math.max(maxY, y);
    }
    expect(hvacCount).toBeGreaterThan(0);
    expect(concreteCount).toBeGreaterThan(0);
    expect(maxY).toBeGreaterThanOrEqual(eaveY + BUILDING_CONSTANTS.MALL_MECH_CHILLER_HEIGHT_MIN - 1e-3);

    const small = makeBuilding({
      footprint: [
        [10, 10],
        [30, 10],
        [30, 28],
        [10, 28],
      ],
      archetype: "commercial_large",
      roofStyle: "flat_satellite",
      heightMeters: 9,
    });
    const smallBatches = buildChunkBuildingBatches([small], CHUNK_BOUNDS, flatElevation(5));
    expect(smallBatches.pitchedRoofsGeometry).toBeNull();
  });
});

describe("Pass 4.3 V2 roof variants, weathering and rooftop flags", () => {
  it("splits a rectangular warehouse_bay into multiple parallel ridged roof bays", () => {
    const warehouse = makeBuilding({
      footprint: [
        [10, 10],
        [70, 10],
        [70, 40],
        [10, 40],
      ],
      archetype: "commercial_large",
      roofStyle: "flat_satellite",
      heightMeters: 9,
      roofRgb: [188, 188, 184],
      roofVariant: "warehouse_bay",
      roofCondition: "fresh",
    });
    const batches = buildChunkBuildingBatches([warehouse], CHUNK_BOUNDS, flatElevation(5));
    expect(batches.buildingCount).toBe(1);
    expect(batches.flatSatelliteRoofsGeometry).toBeNull();
    const roofs = batches.pitchedRoofsGeometry;
    expect(roofs).not.toBeNull();
    if (roofs === null) {
      return;
    }
    assertFiniteGeometry(roofs);
    const eaveY = warehouse.baseElevationMeters + warehouse.heightMeters;
    const points = readPositions(roofs);
    expect(Math.max(...points.map((point) => point[1]))).toBeGreaterThan(eaveY + 1.5);
    let ridgeTriangles = 0;
    const normal = roofs.getAttribute("normal");
    for (let index = 0; index < normal.count; index += 3) {
      if (normal.getY(index) > 0.35) {
        ridgeTriangles += 1;
      }
    }
    // Four sloped roof quads per bay (two slopes) -> at least 8 triangles for 2 bays or more.
    expect(ridgeTriangles).toBeGreaterThanOrEqual(8);
    // More than one bay ridge runs across the short side by checking distinct high-y vertices.
    const highPoints = points.filter((point) => point[1] > eaveY + 1.4);
    const ridgeZValues = new Set(highPoints.map((point) => Math.round(point[2] * 10) / 10));
    expect(ridgeZValues.size).toBeGreaterThanOrEqual(2);
  });

  it("builds a flat_deck house with a dark recessed deck, water tank and solar heater", () => {
    const house = makeBuilding({
      footprint: [
        [10, 10],
        [26, 10],
        [26, 22],
        [10, 22],
      ],
      roofStyle: "gabled",
      heightMeters: 5.5,
      roofVariant: "flat_deck",
      roofCondition: "weathered",
      wallTone: "dusty_peach",
      hasRooftopWaterTank: true,
      hasSolarHeater: true,
      hasPerimeterFence: true,
    });
    const batches = buildChunkBuildingBatches([house], CHUNK_BOUNDS, flatElevation(5));
    expect(batches.pitchedRoofsGeometry).toBeNull();
    expect(batches.flatSatelliteRoofsGeometry).toBeNull();
    const walls = batches.wallsGeometry;
    expect(walls).not.toBeNull();
    if (walls === null) {
      return;
    }
    assertFiniteGeometry(walls);
    const eaveY = house.baseElevationMeters + house.heightMeters;
    const position = walls.getAttribute("position");
    let maxY = Number.NEGATIVE_INFINITY;
    let tintedVertices = 0;
    const color = walls.getAttribute("color");
    for (let index = 0; index < position.count; index += 1) {
      maxY = Math.max(maxY, position.getY(index));
      if (Math.abs(color.getX(index) - color.getY(index)) > 0.002) {
        tintedVertices += 1;
      }
    }
    expect(maxY).toBeGreaterThanOrEqual(eaveY + 1.5);
    expect(tintedVertices).toBeGreaterThan(0);
  });

  it("builds a single-slope shed roof with upward roof normals", () => {
    const shed = makeBuilding({
      footprint: [
        [10, 10],
        [34, 10],
        [34, 24],
        [10, 24],
      ],
      archetype: "commercial_strip",
      roofStyle: "flat_satellite",
      heightMeters: 6,
      roofVariant: "shed",
      roofCondition: "fresh",
    });
    const batches = buildChunkBuildingBatches([shed], CHUNK_BOUNDS, flatElevation(5));
    const roofs = batches.pitchedRoofsGeometry;
    expect(roofs).not.toBeNull();
    if (roofs === null) {
      return;
    }
    assertFiniteGeometry(roofs);
    const eaveY = shed.baseElevationMeters + shed.heightMeters;
    const points = readPositions(roofs);
    const rise = Math.max(...points.map((point) => point[1])) - Math.min(...points.map((point) => point[1]));
    expect(rise).toBeGreaterThan(0.8);
    expect(Math.max(...points.map((point) => point[1]))).toBeGreaterThan(eaveY + 0.5);
    const normal = roofs.getAttribute("normal");
    for (let index = 0; index < normal.count; index += 1) {
      expect(normal.getY(index)).toBeGreaterThan(0.5);
    }
  });

  it("shifts rusted and weathered roofs darker and rustier than fresh roofs", () => {
    const base = {
      footprint: [
        [10, 10],
        [22, 10],
        [22, 18],
        [10, 18],
      ] as const,
      roofStyle: "gabled" as const,
      roofRgb: [154, 154, 154] as const,
    };
    const fresh = buildChunkBuildingBatches(
      [makeBuilding({ ...base, id: "fresh", roofVariant: "gabled", roofCondition: "fresh" })],
      CHUNK_BOUNDS,
      flatElevation(5),
    ).pitchedRoofsGeometry;
    const weathered = buildChunkBuildingBatches(
      [makeBuilding({ ...base, id: "weathered", roofVariant: "gabled", roofCondition: "weathered" })],
      CHUNK_BOUNDS,
      flatElevation(5),
    ).pitchedRoofsGeometry;
    const rusted = buildChunkBuildingBatches(
      [makeBuilding({ ...base, id: "rusted", roofVariant: "gabled", roofCondition: "rusted" })],
      CHUNK_BOUNDS,
      flatElevation(5),
    ).pitchedRoofsGeometry;
    const stats = (geometry: THREE.BufferGeometry | null): { r: number; g: number; b: number; lum: number } => {
      if (geometry === null) {
        throw new Error("Expected pitched roof geometry");
      }
      const color = geometry.getAttribute("color");
      let r = 0;
      let g = 0;
      let b = 0;
      for (let index = 0; index < color.count; index += 1) {
        r += color.getX(index);
        g += color.getY(index);
        b += color.getZ(index);
      }
      const count = Math.max(color.count, 1);
      return { r: r / count, g: g / count, b: b / count, lum: (r + g + b) / (3 * count) };
    };
    const freshStats = stats(fresh);
    const weatheredStats = stats(weathered);
    const rustedStats = stats(rusted);
    expect(freshStats.r / freshStats.b).toBeLessThan(300);
    expect(rustedStats.r / rustedStats.b).toBeGreaterThan(freshStats.r / freshStats.b * 1.15);
    expect(weatheredStats.lum).toBeLessThan(freshStats.lum);
    expect(weatheredStats.lum).toBeGreaterThan(rustedStats.lum * 0.85);
  });

  it("skips thick boxes for buildings flagged as fuel canopies or covered courts", () => {
    const canopyBuilding = makeBuilding({
      footprint: [
        [10, 10],
        [24, 10],
        [24, 20],
        [10, 20],
      ],
      id: "b_canopy",
      isFuelCanopy: true,
    });
    const batches = buildChunkBuildingBatches([canopyBuilding], CHUNK_BOUNDS, flatElevation(5));
    expect(batches.buildingCount).toBe(1);
    expect(batches.wallsGeometry).toBeNull();
    expect(batches.pitchedRoofsGeometry).toBeNull();
    expect(batches.flatSatelliteRoofsGeometry).toBeNull();
  });
});
