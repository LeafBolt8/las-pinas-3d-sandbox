import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  buildMangroveClusterGeometry,
  buildPalmTreeGeometry,
  buildTropicalBroadleafGeometry,
  createVegetationInstancedGroup,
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
