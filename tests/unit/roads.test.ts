import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  buildCrosswalkGeometry,
  buildParkingGeometry,
  buildRoadSurfaceGeometry,
  buildSidewalkMedianGeometry,
  createRoadGroup,
  roadSurfaceTierForClass,
} from "../../src/lib/scene/roads";
import type {
  BakedCrosswalk,
  BakedParkingArea,
  BakedRoad,
} from "../../src/types/world";

function makeRoad(overrides: Partial<BakedRoad> & { readonly id: string }): BakedRoad {
  const base: BakedRoad = {
    id: overrides.id,
    source_id: `way/${overrides.id}`,
    part_index: 0,
    class: "trunk",
    name: "Test Road",
    widthMeters: 18,
    lanes: 4,
    hasMedian: false,
    hasSidewalk: false,
    speedLimitMps: 13.9,
    points: [
      [0, 0],
      [20, 0],
      [40, 10],
    ],
    elevationMeters: [5, 5.4, 5.8],
  };
  return { ...base, ...overrides };
}

function assertFiniteAttribute(geometry: THREE.BufferGeometry, name: string): void {
  const attribute = geometry.getAttribute(name);
  expect(attribute).toBeDefined();
  for (let index = 0; index < attribute.count * attribute.itemSize; index += 1) {
    expect(Number.isFinite(attribute.array[index] as number)).toBe(true);
  }
}

describe("road surface ribbons", () => {
  it("maps every OSM road class to the three lane-marking tiers", () => {
    expect(roadSurfaceTierForClass("trunk")).toBe("arterial_4lane");
    expect(roadSurfaceTierForClass("primary")).toBe("arterial_4lane");
    expect(roadSurfaceTierForClass("secondary")).toBe("arterial_4lane");
    expect(roadSurfaceTierForClass("tertiary")).toBe("collector_2lane");
    expect(roadSurfaceTierForClass("residential")).toBe("local_2lane");
    expect(roadSurfaceTierForClass("service")).toBe("local_2lane");
  });

  it("builds a continuous +Y ribbon with finite UVs following baked elevations", () => {
    const road = makeRoad({ id: "r_0001" });
    const geometry = buildRoadSurfaceGeometry([road], "arterial_4lane");
    expect(geometry).not.toBeNull();
    if (geometry === null) {
      return;
    }
    assertFiniteAttribute(geometry, "position");
    assertFiniteAttribute(geometry, "normal");
    assertFiniteAttribute(geometry, "uv");
    const normal = geometry.getAttribute("normal");
    const uv = geometry.getAttribute("uv");
    const position = geometry.getAttribute("position");
    let minU = Number.POSITIVE_INFINITY;
    let maxU = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    for (let index = 0; index < normal.count; index += 1) {
      expect(normal.getY(index)).toBeCloseTo(1, 6);
      expect(normal.getX(index)).toBeCloseTo(0, 6);
      expect(normal.getZ(index)).toBeCloseTo(0, 6);
      minU = Math.min(minU, uv.getX(index));
      maxU = Math.max(maxU, uv.getX(index));
      minY = Math.min(minY, position.getY(index));
    }
    expect(maxU - minU).toBeGreaterThan(0.95);
    expect(minY).toBeGreaterThanOrEqual(5 - 1e-6);
    expect(minY).toBeLessThanOrEqual(5.06);
    expect(position.count / 3).toBeGreaterThanOrEqual(4);
    geometry.dispose();
  });

  it("returns null for empty or degenerate road inputs", () => {
    expect(buildRoadSurfaceGeometry([], "arterial_4lane")).toBeNull();
    const single = makeRoad({ id: "r_short", points: [[0, 0]], elevationMeters: [1] });
    expect(buildRoadSurfaceGeometry([single], "local_2lane")).toBeNull();
  });
});

describe("sidewalks, medians, crosswalks and parking lots", () => {
  it("extrudes raised concrete sidewalks and median strips only when flagged", () => {
    const road = makeRoad({
      id: "r_sidewalk",
      widthMeters: 12,
      hasSidewalk: true,
      hasMedian: true,
    });
    const geometry = buildSidewalkMedianGeometry([road]);
    expect(geometry).not.toBeNull();
    if (geometry === null) {
      return;
    }
    assertFiniteAttribute(geometry, "position");
    assertFiniteAttribute(geometry, "normal");
    const position = geometry.getAttribute("position");
    let maxY = Number.NEGATIVE_INFINITY;
    for (let index = 0; index < position.count; index += 1) {
      maxY = Math.max(maxY, position.getY(index));
    }
    expect(maxY).toBeGreaterThan(5.1);
    geometry.dispose();

    const plain = makeRoad({ id: "r_plain", hasSidewalk: false, hasMedian: false });
    expect(buildSidewalkMedianGeometry([plain])).toBeNull();
    expect(buildSidewalkMedianGeometry([])).toBeNull();
  });

  it("orients zebra crosswalk bars along yawRad with the long axis across the road", () => {
    const crosswalk: BakedCrosswalk = {
      id: "c_0001",
      roadId: "r_0001",
      roadSourceId: "way/1",
      x: 10,
      z: 20,
      y: 5,
      yawRad: 0,
      widthMeters: 3.4,
      lengthMeters: 12,
    };
    const geometry = buildCrosswalkGeometry([crosswalk]);
    expect(geometry).not.toBeNull();
    if (geometry === null) {
      return;
    }
    assertFiniteAttribute(geometry, "position");
    assertFiniteAttribute(geometry, "normal");
    const position = geometry.getAttribute("position");
    const normal = geometry.getAttribute("normal");
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minZ = Number.POSITIVE_INFINITY;
    let maxZ = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    for (let index = 0; index < position.count; index += 1) {
      minX = Math.min(minX, position.getX(index));
      maxX = Math.max(maxX, position.getX(index));
      minZ = Math.min(minZ, position.getZ(index));
      maxZ = Math.max(maxZ, position.getZ(index));
      minY = Math.min(minY, position.getY(index));
      expect(normal.getY(index)).toBeCloseTo(1, 6);
    }
    // Long axis is X (12 m); bar thickness along Z is 3.4 m.
    expect(maxX - minX).toBeGreaterThan(9.5);
    expect(maxX - minX).toBeLessThanOrEqual(12.5);
    expect(maxZ - minZ).toBeLessThanOrEqual(3.5);
    expect(maxZ - minZ).toBeGreaterThanOrEqual(3.3);
    expect(minY).toBeGreaterThan(5);
    expect(minY).toBeLessThan(5.1);
    geometry.dispose();

    const rotated: BakedCrosswalk = { ...crosswalk, id: "c_0002", yawRad: Math.PI / 2 };
    const rotatedGeometry = buildCrosswalkGeometry([rotated]);
    expect(rotatedGeometry).not.toBeNull();
    if (rotatedGeometry !== null) {
      rotatedGeometry.computeBoundingBox();
      const box = rotatedGeometry.boundingBox;
      expect(box).not.toBeNull();
      if (box !== null) {
        expect(box.max.z - box.min.z).toBeGreaterThan(9.5);
        expect(box.max.x - box.min.x).toBeLessThanOrEqual(3.5);
      }
      rotatedGeometry.dispose();
    }
    expect(buildCrosswalkGeometry([])).toBeNull();
  });

  it("triangulates parking aprons with +Y normals, finite UVs and a ground elevation", () => {
    const lot: BakedParkingArea = {
      id: "pa_0001",
      kind: "apron",
      sourceId: "apron:b_1#0",
      areaM2: 240,
      rings: [
        [
          [0, 0],
          [20, 0],
          [20, 12],
          [0, 12],
        ],
      ],
    };
    const geometry = buildParkingGeometry([lot], () => 3);
    expect(geometry).not.toBeNull();
    if (geometry === null) {
      return;
    }
    assertFiniteAttribute(geometry, "position");
    assertFiniteAttribute(geometry, "normal");
    assertFiniteAttribute(geometry, "uv");
    const position = geometry.getAttribute("position");
    const normal = geometry.getAttribute("normal");
    for (let index = 0; index < position.count; index += 1) {
      expect(position.getY(index)).toBeGreaterThan(3);
      expect(position.getY(index)).toBeLessThan(3.1);
      expect(normal.getY(index)).toBeCloseTo(1, 6);
    }
    expect(position.count / 3).toBeGreaterThanOrEqual(2);
    geometry.dispose();
    expect(buildParkingGeometry([])).toBeNull();
  });
});

describe("createRoadGroup batching", () => {
  it("merges all road tiers, sidewalks, crosswalks and parking into six draw calls", () => {
    const roads: BakedRoad[] = [
      makeRoad({ id: "r_arterial", class: "trunk" }),
      makeRoad({
        id: "r_collector",
        class: "tertiary",
        widthMeters: 10,
        lanes: 2,
        points: [[0, 30], [25, 30]],
        elevationMeters: [5, 5],
      }),
      makeRoad({
        id: "r_local",
        class: "residential",
        widthMeters: 6.4,
        lanes: 2,
        hasSidewalk: true,
        points: [[0, 50], [25, 50]],
        elevationMeters: [5, 5],
      }),
    ];
    const crosswalks: BakedCrosswalk[] = [
      {
        id: "c_1",
        roadId: "r_arterial",
        roadSourceId: "way/r_arterial",
        x: 10,
        z: 0,
        y: 5,
        yawRad: Math.PI / 2,
        widthMeters: 3.4,
        lengthMeters: 18,
      },
    ];
    const parkingAreas: BakedParkingArea[] = [
      {
        id: "pa_1",
        kind: "osm",
        sourceId: "way/pa",
        areaM2: 120,
        rings: [
          [
            [50, 50],
            [65, 50],
            [65, 60],
            [50, 60],
          ],
        ],
      },
    ];
    const group = createRoadGroup({
      roads,
      crosswalks,
      parkingAreas,
      sampleElevation: () => 5,
    });
    expect(group).not.toBeNull();
    if (group === null) {
      return;
    }
    expect(group.group.name).toBe("roads-group");
    expect(group.meshes).toHaveLength(6);
    expect(group.group.children).toHaveLength(6);
    for (const mesh of group.meshes) {
      expect(mesh).toBeInstanceOf(THREE.Mesh);
      expect(mesh.receiveShadow).toBe(true);
      expect(mesh.castShadow).toBe(false);
      const material = mesh.material as THREE.MeshStandardMaterial;
      expect(material.polygonOffset).toBe(true);
      expect(material.polygonOffsetFactor).toBeLessThan(0);
      expect(material.polygonOffsetUnits).toBeLessThan(0);
    }
    group.dispose();
    expect(group.group.children).toHaveLength(0);

    expect(createRoadGroup({ roads: [], crosswalks: [], parkingAreas: [] })).toBeNull();
  });
});
