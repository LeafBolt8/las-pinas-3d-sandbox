import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  buildFlameTreeGeometry,
  buildMangoNarraGeometry,
  buildMangroveClusterGeometry,
  buildPalmTreeGeometry,
  buildRainTreeGeometry,
  buildTropicalBroadleafGeometry,
  createVegetationInstancedGroup,
  updateVegetationTime,
} from "../../src/lib/scene/vegetation";
import { VEGETATION_CONSTANTS } from "../../src/lib/constants/world";
import type { BakedTree, TreeKind } from "../../src/types/world";

function triangleCount(geometry: THREE.BufferGeometry): number {
  const index = geometry.getIndex();
  const count =
    index !== null ? index.count : geometry.getAttribute("position").count;
  return count / 3;
}

function expectFiniteAttribute(geometry: THREE.BufferGeometry, name: string): void {
  const attribute = geometry.getAttribute(name);
  expect(attribute).toBeDefined();
  for (let index = 0; index < attribute.count * attribute.itemSize; index += 1) {
    expect(Number.isFinite(attribute.array[index] as number)).toBe(true);
  }
}

describe("procedural tropical tree templates", () => {
  const templates: readonly (readonly [string, () => THREE.BufferGeometry])[] = [
    ["tropical_broadleaf", buildTropicalBroadleafGeometry],
    ["palm", buildPalmTreeGeometry],
    ["mangrove_cluster", buildMangroveClusterGeometry],
  ];

  for (const [name, build] of templates) {
    it(`${name} has finite position, normal and color attributes within the triangle budget`, () => {
      const geometry = build();
      expectFiniteAttribute(geometry, "position");
      expectFiniteAttribute(geometry, "normal");
      expectFiniteAttribute(geometry, "color");
      const triangles = triangleCount(geometry);
      expect(triangles).toBeGreaterThan(20);
      expect(triangles).toBeLessThanOrEqual(VEGETATION_CONSTANTS.MAX_TEMPLATE_TRIANGLES);

      geometry.computeBoundingBox();
      const box = geometry.boundingBox;
      expect(box).not.toBeNull();
      if (box !== null) {
        expect(box.min.y).toBeGreaterThanOrEqual(-0.01);
        expect(box.max.y).toBeLessThanOrEqual(1.06);
        expect(Math.max(Math.abs(box.min.x), Math.abs(box.max.x))).toBeLessThanOrEqual(1.08);
        expect(Math.max(Math.abs(box.min.z), Math.abs(box.max.z))).toBeLessThanOrEqual(1.08);
      }
      geometry.dispose();
    });
  }
});

function makeTrees(count: number): BakedTree[] {
  const kinds: readonly TreeKind[] = ["tropical_broadleaf", "palm", "mangrove_cluster"];
  const trees: BakedTree[] = [];
  for (let index = 0; index < count; index += 1) {
    const kind = kinds[index % kinds.length] ?? "tropical_broadleaf";
    trees.push({
      id: `t_${String(index).padStart(4, "0")}`,
      kind,
      x: index * 3 - 180,
      z: index * 2 - 120,
      elevationMeters: 4 + (index % 7) * 0.5,
      heightMeters: 5 + (index % 5),
      canopyRadiusMeters: 2 + (index % 3) * 0.6,
      rotationDeg: (index * 37) % 360,
      rgb: [64, 112, 56],
    });
  }
  return trees;
}

describe("createVegetationInstancedGroup", () => {
  it("packs 120 mixed trees into at most 3 InstancedMesh draw calls", () => {
    const trees = makeTrees(120);
    const vegetation = createVegetationInstancedGroup(trees);
    expect(vegetation.group.name).toBe("vegetation-group");
    expect(vegetation.meshes.length).toBeLessThanOrEqual(3);
    expect(vegetation.meshes).toHaveLength(3);
    expect(vegetation.countsByKind).toEqual({
      tropical_broadleaf: 40,
      palm: 40,
      mangrove_cluster: 40,
    });
    expect(vegetation.group.children).toHaveLength(3);

    for (const mesh of vegetation.meshes) {
      expect(mesh).toBeInstanceOf(THREE.InstancedMesh);
      expect(mesh.castShadow).toBe(true);
      expect(mesh.receiveShadow).toBe(true);
      expect(mesh.count).toBe(40);
      expect(mesh.instanceColor).not.toBeNull();
      const kind = mesh.name.replace("vegetation-", "") as TreeKind;
      const expectedFirst = trees.find((tree) => tree.kind === kind);
      expect(expectedFirst).toBeDefined();
      if (expectedFirst === undefined) {
        continue;
      }
      const matrix = new THREE.Matrix4();
      mesh.getMatrixAt(0, matrix);
      const position = new THREE.Vector3().setFromMatrixPosition(matrix);
      expect(position.x).toBeCloseTo(expectedFirst.x, 5);
      expect(position.y).toBeCloseTo(
        expectedFirst.elevationMeters - VEGETATION_CONSTANTS.ROOT_ANCHOR_SINK_METERS,
        5,
      );
      expect(position.z).toBeCloseTo(expectedFirst.z, 5);
      const nonIdentity = !matrix.equals(new THREE.Matrix4());
      expect(nonIdentity).toBe(true);
      expect(mesh.boundingSphere).not.toBeNull();
      expect(mesh.boundingSphere?.radius ?? 0).toBeGreaterThan(0);
    }

    vegetation.dispose();
    expect(vegetation.group.children).toHaveLength(0);
  });

  it("handles a single tree kind without creating empty meshes", () => {
    const trees = makeTrees(6).filter((tree) => tree.kind === "palm");
    const vegetation = createVegetationInstancedGroup(trees);
    expect(vegetation.meshes).toHaveLength(1);
    expect(vegetation.countsByKind).toEqual({
      tropical_broadleaf: 0,
      palm: 2,
      mangrove_cluster: 0,
    });
    vegetation.dispose();
  });

  it("keeps all three templates <= 84 triangles with full canopy spread", () => {
    const broadleaf = buildTropicalBroadleafGeometry();
    const palm = buildPalmTreeGeometry();
    const mangrove = buildMangroveClusterGeometry();
    expect(triangleCount(broadleaf)).toBeLessThanOrEqual(84);
    expect(triangleCount(palm)).toBeLessThanOrEqual(80);
    expect(triangleCount(mangrove)).toBeLessThanOrEqual(84);

    const broadleafBox = broadleaf.boundingBox;
    expect(broadleafBox).not.toBeNull();
    if (broadleafBox !== null) {
      const spread = Math.max(
        Math.abs(broadleafBox.min.x),
        Math.abs(broadleafBox.max.x),
        Math.abs(broadleafBox.min.z),
        Math.abs(broadleafBox.max.z),
      );
      expect(spread).toBeGreaterThanOrEqual(0.92);
      expect(broadleafBox.min.y).toBeLessThanOrEqual(0.0);
      expect(broadleafBox.max.y).toBeLessThanOrEqual(1.06);
    }

    const mangroveBox = mangrove.boundingBox;
    expect(mangroveBox).not.toBeNull();
    if (mangroveBox !== null) {
      const spread = Math.max(
        Math.abs(mangroveBox.min.x),
        Math.abs(mangroveBox.max.x),
        Math.abs(mangroveBox.min.z),
        Math.abs(mangroveBox.max.z),
      );
      expect(spread).toBeGreaterThanOrEqual(1.0);
      expect(mangroveBox.min.y).toBeLessThanOrEqual(0.0);
    }

    const palmBox = palm.boundingBox;
    expect(palmBox).not.toBeNull();
    if (palmBox !== null) {
      const spread = Math.max(
        Math.abs(palmBox.min.x),
        Math.abs(palmBox.max.x),
        Math.abs(palmBox.min.z),
        Math.abs(palmBox.max.z),
      );
      expect(spread).toBeGreaterThanOrEqual(0.85);
      expect(palmBox.min.y).toBeLessThanOrEqual(0.0);
    }

    broadleaf.dispose();
    palm.dispose();
    mangrove.dispose();
  });
});

describe("Pass 4.3 five-species tropical trees and breeze sway", () => {
  it("keeps every species template inside its lean triangle budget", () => {
    const rain = buildRainTreeGeometry();
    const mango = buildMangoNarraGeometry();
    const palm = buildPalmTreeGeometry();
    const mangrove = buildMangroveClusterGeometry();
    const flame = buildFlameTreeGeometry();
    expect(triangleCount(rain)).toBeLessThanOrEqual(96);
    expect(triangleCount(mango)).toBeLessThanOrEqual(96);
    expect(triangleCount(palm)).toBeLessThanOrEqual(80);
    expect(triangleCount(mangrove)).toBeLessThanOrEqual(80);
    expect(triangleCount(flame)).toBeLessThanOrEqual(96);
    for (const geometry of [rain, mango, palm, mangrove, flame]) {
      expectFiniteAttribute(geometry, "position");
      expectFiniteAttribute(geometry, "normal");
      expectFiniteAttribute(geometry, "color");
      geometry.dispose();
    }
  });

  it("gives flame_tree a warm rust-orange crown with red above green", () => {
    const flame = buildFlameTreeGeometry();
    const position = flame.getAttribute("position");
    const color = flame.getAttribute("color");
    let red = 0;
    let green = 0;
    let blue = 0;
    let samples = 0;
    for (let index = 0; index < position.count; index += 1) {
      if (position.getY(index) > 0.35) {
        red += color.getX(index);
        green += color.getY(index);
        blue += color.getZ(index);
        samples += 1;
      }
    }
    expect(samples).toBeGreaterThan(0);
    expect(red / samples).toBeGreaterThan(green / samples);
    expect(red / samples).toBeGreaterThan(blue / samples);
    flame.dispose();
  });

  it("routes five species into at most five InstancedMesh draw calls and tracks species counts", () => {
    const speciesTrees: BakedTree[] = [
      { id: "t_rain", kind: "tropical_broadleaf", species: "rain_tree", x: 0, z: 0, elevationMeters: 4, heightMeters: 8, canopyRadiusMeters: 5, rotationDeg: 0, rgb: [64, 112, 56] },
      { id: "t_mango", kind: "tropical_broadleaf", species: "mango_narra", x: 8, z: 0, elevationMeters: 4, heightMeters: 7, canopyRadiusMeters: 4, rotationDeg: 30, rgb: [64, 112, 56] },
      { id: "t_coco", kind: "palm", species: "coconut_palm", x: 16, z: 0, elevationMeters: 4, heightMeters: 8, canopyRadiusMeters: 3, rotationDeg: 60, rgb: [88, 128, 62] },
      { id: "t_royal", kind: "palm", species: "royal_palm", x: 24, z: 0, elevationMeters: 4, heightMeters: 9, canopyRadiusMeters: 3.5, rotationDeg: 90, rgb: [88, 128, 62] },
      { id: "t_mangrove", kind: "mangrove_cluster", species: "mangrove", x: 32, z: 0, elevationMeters: 3, heightMeters: 5, canopyRadiusMeters: 3, rotationDeg: 120, rgb: [52, 98, 68] },
      { id: "t_flame", kind: "tropical_broadleaf", species: "flame_tree", x: 40, z: 0, elevationMeters: 4, heightMeters: 7, canopyRadiusMeters: 4.5, rotationDeg: 150, rgb: [64, 112, 56] },
    ];
    const vegetation = createVegetationInstancedGroup(speciesTrees);
    expect(vegetation.meshes.length).toBeLessThanOrEqual(5);
    expect(vegetation.meshes).toHaveLength(5);
    expect(vegetation.countsBySpecies).toEqual({
      rain_tree: 1,
      mango_narra: 1,
      coconut_palm: 1,
      royal_palm: 1,
      mangrove: 1,
      flame_tree: 1,
    });
    expect(vegetation.countsByKind).toEqual({
      tropical_broadleaf: 3,
      palm: 2,
      mangrove_cluster: 1,
    });
    const names = vegetation.meshes.map((mesh) => mesh.name).sort();
    expect(names).toEqual([
      "vegetation-flame_tree",
      "vegetation-mango_narra",
      "vegetation-mangrove",
      "vegetation-palm",
      "vegetation-rain_tree",
    ]);
    updateVegetationTime(2.5);
    vegetation.dispose();
  });
});
