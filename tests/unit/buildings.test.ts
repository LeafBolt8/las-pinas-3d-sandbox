import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { BUILDING_CONSTANTS } from "../../src/lib/constants/world";
import {
  buildChunkBuildingBatches,
  createChunkBuildingMeshes,
} from "../../src/lib/scene/buildings";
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
    const centerX = 16;
    const centerZ = 14;
    for (let index = 0; index < wallPosition.count; index += 1) {
      const dx = wallPosition.getX(index) - centerX;
      const dz = wallPosition.getZ(index) - centerZ;
      const outward = wallNormal.getX(index) * dx + wallNormal.getZ(index) * dz;
      expect(outward).toBeGreaterThan(0);
    }

    const roofNormal = roofs.getAttribute("normal");
    expect(roofNormal.count).toBeGreaterThan(0);
    for (let index = 0; index < roofNormal.count; index += 1) {
      expect(roofNormal.getY(index)).toBeGreaterThan(0.5);
    }
    expect(count(roofs)).toBe(4);

    const wallUv = walls.getAttribute("uv");
    const bandLow = 0.75 + 2 / 1024;
    const bandHigh = 1 - 2 / 1024;
    for (let index = 0; index < wallUv.count; index += 1) {
      const v = wallUv.getY(index);
      expect(v).toBeGreaterThanOrEqual(bandLow - 1e-6);
      expect(v).toBeLessThanOrEqual(bandHigh + 1e-6);
    }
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
    expect(count(roofs)).toBe(6);
    const normal = roofs.getAttribute("normal");
    for (let index = 0; index < normal.count; index += 1) {
      expect(normal.getY(index)).toBeGreaterThan(0.5);
    }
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
