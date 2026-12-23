import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  buildCoveredCourtGeometry,
  buildGasCanopyGeometry,
  createLandmarksV2Group,
} from "../../src/lib/scene/landmarks-v2";
import type { BakedProp } from "../../src/types/world";

function makeProp(overrides: Partial<BakedProp> & { readonly id: string; readonly kind: BakedProp["kind"] }): BakedProp {
  const base: BakedProp = {
    id: overrides.id,
    kind: overrides.kind,
    x: 0,
    z: 0,
    groundElevation: 5,
    yawRad: 0,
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

describe("Pass 4.3 landmark v2 geometry", () => {
  const canopy = makeProp({
    id: "p_0001",
    kind: "gas_station_canopy",
    x: 0,
    z: 0,
    groundElevation: 5,
    variant: "canopy",
    name: "Shell",
  });
  const court = makeProp({
    id: "p_0002",
    kind: "covered_court",
    x: 40,
    z: 0,
    groundElevation: 5,
    variant: "open",
    sport: "basketball",
  });

  it("builds a cantilevered fuel canopy with columns and upward roof normals", () => {
    const geometry = buildGasCanopyGeometry([canopy]);
    expect(geometry).not.toBeNull();
    if (geometry === null) {
      return;
    }
    assertFiniteAttribute(geometry, "position");
    assertFiniteAttribute(geometry, "normal");
    assertFiniteAttribute(geometry, "color");
    const position = geometry.getAttribute("position");
    const normal = geometry.getAttribute("normal");
    let maxY = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let upwardNormals = 0;
    for (let index = 0; index < position.count; index += 1) {
      maxY = Math.max(maxY, position.getY(index));
      minY = Math.min(minY, position.getY(index));
      if (normal.getY(index) > 0.5) {
        upwardNormals += 1;
      }
    }
    expect(minY).toBeGreaterThanOrEqual(4.9);
    expect(maxY).toBeGreaterThan(9.8);
    expect(upwardNormals).toBeGreaterThan(0);
    expect(position.count / 3).toBeGreaterThan(30);
    geometry.dispose();
    expect(buildGasCanopyGeometry([])).toBeNull();
  });

  it("builds a barrel-vaulted covered court with a curved roof and painted floor", () => {
    const geometry = buildCoveredCourtGeometry([court]);
    expect(geometry).not.toBeNull();
    if (geometry === null) {
      return;
    }
    assertFiniteAttribute(geometry, "position");
    assertFiniteAttribute(geometry, "normal");
    assertFiniteAttribute(geometry, "color");
    const position = geometry.getAttribute("position");
    const normal = geometry.getAttribute("normal");
    let maxY = Number.NEGATIVE_INFINITY;
    let upwardNormals = 0;
    let roofApexFound = false;
    for (let index = 0; index < position.count; index += 1) {
      const x = position.getX(index);
      const y = position.getY(index);
      const z = position.getZ(index);
      maxY = Math.max(maxY, y);
      if (normal.getY(index) > 0.25) {
        upwardNormals += 1;
      }
      if (x > 38 && x < 42 && Math.abs(z) < 1 && y > 11.2) {
        roofApexFound = true;
      }
    }
    expect(maxY).toBeGreaterThan(11.5);
    expect(upwardNormals).toBeGreaterThan(0);
    expect(roofApexFound).toBe(true);
    expect(position.count / 3).toBeGreaterThan(60);
    geometry.dispose();
    expect(buildCoveredCourtGeometry([])).toBeNull();
  });

  it("merges all canopies and covered courts into at most two shared draw calls", () => {
    const result = createLandmarksV2Group([canopy, court]);
    expect(result).not.toBeNull();
    if (result === null) {
      return;
    }
    expect(result.group.name).toBe("landmarks-v2-group");
    expect(result.meshes.length).toBeLessThanOrEqual(2);
    expect(result.meshes).toHaveLength(2);
    expect(result.group.children.length).toBeLessThanOrEqual(2);
    expect(result.canopyCount).toBe(1);
    expect(result.courtCount).toBe(1);
    for (const mesh of result.meshes) {
      expect(mesh).toBeInstanceOf(THREE.Mesh);
      expect(mesh.castShadow).toBe(true);
      expect(mesh.receiveShadow).toBe(true);
    }
    result.dispose();
    expect(result.group.children).toHaveLength(0);

    const onlyCanopy = createLandmarksV2Group([canopy]);
    expect(onlyCanopy).not.toBeNull();
    if (onlyCanopy !== null) {
      expect(onlyCanopy.meshes).toHaveLength(1);
      onlyCanopy.dispose();
    }
    expect(createLandmarksV2Group([])).toBeNull();
    expect(
      createLandmarksV2Group([makeProp({ id: "p_9", kind: "streetlight" })]),
    ).toBeNull();
  });
});
