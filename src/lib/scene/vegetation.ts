import * as THREE from "three";
import { VEGETATION_CONSTANTS } from "../constants/world";
import { VEGETATION_PALETTE, srgbTupleToLinear } from "../constants/theme";
import type { BakedTree, RgbTuple, TreeKind } from "../../types/world";

const TREE_KINDS: readonly TreeKind[] = ["tropical_broadleaf", "palm", "mangrove_cluster"];

interface GeometryAccumulator {
  readonly positions: number[];
  readonly normals: number[];
  readonly colors: number[];
  readonly localY: number[];
}

function createAccumulator(): GeometryAccumulator {
  return { positions: [], normals: [], colors: [], localY: [] };
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function hashString(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function nextFraction(seed: number): number {
  const mixed = Math.imul(seed ^ (seed >>> 15), 2246822519) >>> 0;
  return mixed / 4294967296;
}

function makeMatrix(
  position: readonly [number, number, number],
  rotation: readonly [number, number, number],
  scale: readonly [number, number, number],
): THREE.Matrix4 {
  const quaternion = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(rotation[0], rotation[1], rotation[2], "XYZ"),
  );
  return new THREE.Matrix4().compose(
    new THREE.Vector3(position[0], position[1], position[2]),
    quaternion,
    new THREE.Vector3(scale[0], scale[1], scale[2]),
  );
}

/** Transforms one primitive into the accumulator, bakes vertex color shading and disposes the input. */
function appendPart(
  accumulator: GeometryAccumulator,
  geometry: THREE.BufferGeometry,
  matrix: THREE.Matrix4,
  colorTuple: RgbTuple,
  shadeBottom: number,
  shadeTop: number,
): void {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  const minY = box?.min.y ?? -1;
  const maxY = box?.max.y ?? 1;
  const span = Math.max(maxY - minY, 1e-5);
  const source = geometry.index !== null ? geometry.toNonIndexed() : geometry;
  const position = source.getAttribute("position");
  const normal = source.getAttribute("normal");
  const localY = new Float32Array(position.count);
  for (let index = 0; index < position.count; index += 1) {
    localY[index] = position.getY(index);
  }
  source.applyMatrix4(matrix);
  const base = srgbTupleToLinear(colorTuple);
  for (let index = 0; index < position.count; index += 1) {
    const y = localY[index] ?? 0;
    const shade = shadeBottom + (shadeTop - shadeBottom) * clamp01((y - minY) / span);
    accumulator.positions.push(position.getX(index), position.getY(index), position.getZ(index));
    accumulator.normals.push(normal.getX(index), normal.getY(index), normal.getZ(index));
    accumulator.colors.push(base.r * shade, base.g * shade, base.b * shade);
  }
  if (source !== geometry) {
    source.dispose();
  }
  geometry.dispose();
}

function finalizeGeometry(accumulator: GeometryAccumulator, name: string): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(accumulator.positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(accumulator.normals, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(accumulator.colors, 3));
  geometry.name = name;
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Low-poly tropical broadleaf (acacia / narra / mango) template, unit height 1 and unit radius 1.
 * Three overlapping wide domes span the full radius with a low skirt (y ~0.24) so groves interlock.
 * 12 trunk + 60 canopy = 72 triangles (<= 84 budget).
 */
export function buildTropicalBroadleafGeometry(): THREE.BufferGeometry {
  const acc = createAccumulator();
  appendPart(
    acc,
    new THREE.CylinderGeometry(0.06, 0.1, 0.5, 6, 1, true),
    makeMatrix([0, 0.25, 0], [0, 0, 0], [1, 1, 1]),
    VEGETATION_PALETTE.broadleafTrunk,
    0.7,
    1.0,
  );
  appendPart(
    acc,
    new THREE.IcosahedronGeometry(1, 0),
    makeMatrix([0.02, 0.68, 0.04], [0, 0.4, 0], [0.64, 0.32, 0.64]),
    VEGETATION_PALETTE.broadleafCanopyLight,
    0.66,
    1.12,
  );
  appendPart(
    acc,
    new THREE.IcosahedronGeometry(1, 0),
    makeMatrix([-0.43, 0.58, 0.12], [0.16, 1.0, 0.05], [0.58, 0.3, 0.58]),
    VEGETATION_PALETTE.broadleafCanopyDark,
    0.62,
    1.04,
  );
  appendPart(
    acc,
    new THREE.IcosahedronGeometry(1, 0),
    makeMatrix([0.4, 0.58, -0.14], [0.1, 2.1, 0.12], [0.64, 0.3, 0.64]),
    VEGETATION_PALETTE.broadleafCanopy,
    0.66,
    1.08,
  );
  return finalizeGeometry(acc, "tropical-broadleaf-template");
}

function buildPalmTrunkGeometry(): THREE.BufferGeometry {
  const sides = 5;
  const segments = 3;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let segment = 0; segment <= segments; segment += 1) {
    const t = segment / segments;
    const radius = 0.055 - 0.027 * t;
    const centerX = 0.06 * t * t;
    const y = 0.86 * t;
    for (let side = 0; side < sides; side += 1) {
      const angle = (side / sides) * Math.PI * 2;
      positions.push(centerX + Math.cos(angle) * radius, y, Math.sin(angle) * radius);
    }
  }
  for (let segment = 0; segment < segments; segment += 1) {
    for (let side = 0; side < sides; side += 1) {
      const next = (side + 1) % sides;
      const a = segment * sides + side;
      const b = segment * sides + next;
      const c = (segment + 1) * sides + side;
      const d = (segment + 1) * sides + next;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function buildPalmFrondGeometry(): THREE.BufferGeometry {
  const segments = 2;
  const length = 0.9;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let index = 0; index <= segments; index += 1) {
    const t = index / segments;
    const x = t * length;
    const y = 0.86 + 0.05 * t - 0.32 * t * t;
    const halfWidth = 0.11 * Math.sin(Math.PI * Math.pow(t, 0.7)) + 0.008;
    positions.push(x, y, -halfWidth, x, y, halfWidth);
    if (index < segments) {
      const a = index * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** Low-poly coconut / royal palm template: curved trunk (30 tris) + 7 wide fronds (28 tris) = 58 tris. */
export function buildPalmTreeGeometry(): THREE.BufferGeometry {
  const acc = createAccumulator();
  appendPart(
    acc,
    buildPalmTrunkGeometry(),
    makeMatrix([0, 0, 0], [0, 0, 0], [1, 1, 1]),
    VEGETATION_PALETTE.palmTrunk,
    0.72,
    1.02,
  );
  const frondColors: readonly RgbTuple[] = [
    VEGETATION_PALETTE.palmFrond,
    VEGETATION_PALETTE.palmFrondLight,
    VEGETATION_PALETTE.palmFrondDark,
  ];
  const frondCount = 7;
  for (let index = 0; index < frondCount; index += 1) {
    const yaw = (index / frondCount) * Math.PI * 2 + 0.2;
    const pitch = -0.22 + (index % 3) * 0.14;
    const lengthScale = index % 2 === 0 ? 1.0 : 0.9;
    const color = frondColors[index % frondColors.length] ?? VEGETATION_PALETTE.palmFrond;
    appendPart(
      acc,
      buildPalmFrondGeometry(),
      makeMatrix([0.03, 0.02 * (index % 2), 0], [0, yaw, pitch], [lengthScale, 1, 1]),
      color,
      0.74,
      1.12,
    );
  }
  return finalizeGeometry(acc, "palm-template");
}

/** Low, wide mangrove cluster template with prop roots and four dense foliage mounds. */
export function buildMangroveClusterGeometry(): THREE.BufferGeometry {
  const acc = createAccumulator();
  const rootCount = 4;
  for (let index = 0; index < rootCount; index += 1) {
    const angle = (index / rootCount) * Math.PI * 2 + 0.35;
    const baseRadius = 0.36;
    const height = 0.5 + (index % 2) * 0.1;
    const start = new THREE.Vector3(Math.cos(angle) * baseRadius, 0.0, Math.sin(angle) * baseRadius);
    const end = new THREE.Vector3(Math.cos(angle) * 0.06, height, Math.sin(angle) * 0.06);
    const direction = end.clone().sub(start);
    const length = direction.length();
    direction.normalize();
    const geometry = new THREE.CylinderGeometry(0.03, 0.018, length, 4, 1, true);
    const quaternion = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      direction,
    );
    const midpoint = start.clone().add(end).multiplyScalar(0.5);
    const matrix = new THREE.Matrix4().compose(
      midpoint,
      quaternion,
      new THREE.Vector3(1, 1, 1),
    );
    appendPart(acc, geometry, matrix, VEGETATION_PALETTE.mangroveRoot, 0.68, 1.0);
  }
  appendPart(
    acc,
    new THREE.CylinderGeometry(0.05, 0.08, 0.34, 5, 1, true),
    makeMatrix([0, 0.17, 0], [0, 0, 0], [1, 1, 1]),
    VEGETATION_PALETTE.mangroveRootDark,
    0.7,
    1.0,
  );
  appendPart(
    acc,
    new THREE.OctahedronGeometry(1, 0),
    makeMatrix([0, 0.56, 0], [0, 0.4, 0], [0.58, 0.26, 0.58]),
    VEGETATION_PALETTE.mangroveCanopy,
    0.68,
    1.1,
  );
  appendPart(
    acc,
    new THREE.OctahedronGeometry(1, 0),
    makeMatrix([-0.44, 0.46, 0.14], [0, 1.3, 0], [0.58, 0.24, 0.58]),
    VEGETATION_PALETTE.mangroveCanopyDark,
    0.66,
    1.04,
  );
  appendPart(
    acc,
    new THREE.OctahedronGeometry(1, 0),
    makeMatrix([0.44, 0.48, -0.16], [0, 2.1, 0], [0.65, 0.25, 0.65]),
    VEGETATION_PALETTE.mangroveCanopyLight,
    0.7,
    1.08,
  );
  appendPart(
    acc,
    new THREE.OctahedronGeometry(1, 0),
    makeMatrix([0.02, 0.72, 0.08], [0, 0.7, 0], [0.36, 0.28, 0.36]),
    VEGETATION_PALETTE.mangroveCanopy,
    0.72,
    1.12,
  );
  return finalizeGeometry(acc, "mangrove-cluster-template");
}

function templateForKind(kind: TreeKind): THREE.BufferGeometry {
  if (kind === "tropical_broadleaf") {
    return buildTropicalBroadleafGeometry();
  }
  if (kind === "palm") {
    return buildPalmTreeGeometry();
  }
  return buildMangroveClusterGeometry();
}

export interface VegetationInstancedGroup {
  readonly group: THREE.Group;
  readonly meshes: THREE.InstancedMesh[];
  readonly countsByKind: Record<TreeKind, number>;
  readonly dispose: () => void;
}

function emptyTreeCounts(): Record<TreeKind, number> {
  return { tropical_broadleaf: 0, palm: 0, mangrove_cluster: 0 };
}

/**
 * Packs every baked tree across the world into at most 3 InstancedMesh draw calls
 * (one per non-empty TreeKind) with deterministic transform and near-white color variety.
 */
export function createVegetationInstancedGroup(trees: readonly BakedTree[]): VegetationInstancedGroup {
  const group = new THREE.Group();
  group.name = "vegetation-group";
  const buckets: Record<TreeKind, BakedTree[]> = {
    tropical_broadleaf: [],
    palm: [],
    mangrove_cluster: [],
  };
  for (const tree of trees) {
    buckets[tree.kind].push(tree);
  }
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.0,
    flatShading: true,
    side: THREE.DoubleSide,
  });
  material.name = "vegetation-material";
  const meshes: THREE.InstancedMesh[] = [];
  const countsByKind = emptyTreeCounts();
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const tiltLimit = (4 * Math.PI) / 180;

  for (const kind of TREE_KINDS) {
    const bucket = buckets[kind];
    if (bucket.length === 0) {
      continue;
    }
    const geometry = templateForKind(kind);
    const mesh = new THREE.InstancedMesh(geometry, material, bucket.length);
    mesh.name = `vegetation-${kind}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    for (let index = 0; index < bucket.length; index += 1) {
      const tree = bucket[index];
      if (tree === undefined) {
        continue;
      }
      const seed = hashString(tree.id);
      const height = Math.min(
        VEGETATION_CONSTANTS.MAX_TREE_HEIGHT,
        Math.max(VEGETATION_CONSTANTS.MIN_TREE_HEIGHT, tree.heightMeters),
      );
      const radius = Math.min(
        VEGETATION_CONSTANTS.MAX_CANOPY_RADIUS,
        Math.max(VEGETATION_CONSTANTS.MIN_CANOPY_RADIUS, tree.canopyRadiusMeters),
      );
      const yaw = nextFraction(seed + 11) * Math.PI * 2;
      const tiltX = (nextFraction(seed + 23) - 0.5) * 2 * tiltLimit;
      const tiltZ = (nextFraction(seed + 37) - 0.5) * 2 * tiltLimit;
      dummy.position.set(
        tree.x,
        tree.elevationMeters - VEGETATION_CONSTANTS.ROOT_ANCHOR_SINK_METERS,
        tree.z,
      );
      const aspectX = 0.88 + nextFraction(seed + 41) * 0.26;
      const aspectZ = 0.88 + nextFraction(seed + 43) * 0.26;
      dummy.rotation.set(tiltX, yaw, tiltZ);
      dummy.scale.set(radius * aspectX, height, radius * aspectZ);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);

      const brightness = 0.82 + nextFraction(seed + 53) * 0.28;
      const greenShift = (nextFraction(seed + 71) - 0.5) * 0.08;
      const redShift = (nextFraction(seed + 97) - 0.5) * 0.05;
      color.setRGB(
        Math.max(0.6, brightness + redShift),
        Math.max(0.6, brightness + greenShift),
        Math.max(0.6, brightness - redShift * 0.5),
      );
      mesh.setColorAt(index, color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor !== null) {
      mesh.instanceColor.needsUpdate = true;
    }
    mesh.computeBoundingSphere();
    group.add(mesh);
    meshes.push(mesh);
    countsByKind[kind] = bucket.length;
  }

  const dispose = (): void => {
    for (const mesh of meshes) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
    material.dispose();
    group.clear();
  };

  return { group, meshes, countsByKind, dispose };
}
