import * as THREE from "three";
import { CANOPY_SWAY_CONSTANTS, VEGETATION_CONSTANTS } from "../constants/world";
import { VEGETATION_PALETTE, srgbTupleToLinear } from "../constants/theme";
import type { BakedTree, RgbTuple, TreeKind, TreeSpecies } from "../../types/world";

type TreeBucket =
  | "rain_tree"
  | "mango_narra"
  | "flame_tree"
  | "palm"
  | "mangrove"
  | "mangrove_cluster"
  | "tropical_broadleaf";

const TREE_BUCKETS: readonly TreeBucket[] = [
  "rain_tree",
  "mango_narra",
  "flame_tree",
  "palm",
  "mangrove",
  "mangrove_cluster",
  "tropical_broadleaf",
];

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
 * 12 trunk + 60 canopy = 72 triangles.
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

/** Low, wide mangrove cluster template with prop roots and four dense foliage mounds (74 tris). */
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

/**
 * Iconic Las Piñas rain tree (wide flat-topped spreading acacia umbrella).
 * Dark woody trunk (12 tris) + four broad layered flattened domes (80 tris) = 92 tris.
 */
export function buildRainTreeGeometry(): THREE.BufferGeometry {
  const acc = createAccumulator();
  appendPart(
    acc,
    new THREE.CylinderGeometry(0.07, 0.115, 0.56, 6, 1, true),
    makeMatrix([0, 0.28, 0], [0, 0, 0], [1, 1, 1]),
    VEGETATION_PALETTE.rainTreeTrunk,
    0.66,
    1.0,
  );
  appendPart(
    acc,
    new THREE.IcosahedronGeometry(1, 0),
    makeMatrix([0.02, 0.68, 0.02], [0, 0.3, 0], [0.74, 0.27, 0.7]),
    VEGETATION_PALETTE.rainTreeCanopy,
    0.64,
    1.1,
  );
  appendPart(
    acc,
    new THREE.IcosahedronGeometry(1, 0),
    makeMatrix([-0.5, 0.61, 0.13], [0.12, 1.1, 0.04], [0.52, 0.23, 0.52]),
    VEGETATION_PALETTE.rainTreeCanopyDark,
    0.6,
    1.02,
  );
  appendPart(
    acc,
    new THREE.IcosahedronGeometry(1, 0),
    makeMatrix([0.51, 0.61, -0.12], [0.1, 2.2, 0.1], [0.52, 0.23, 0.52]),
    VEGETATION_PALETTE.rainTreeCanopyLight,
    0.64,
    1.06,
  );
  appendPart(
    acc,
    new THREE.IcosahedronGeometry(1, 0),
    makeMatrix([0.03, 0.86, 0.02], [0, 0.8, 0], [0.45, 0.19, 0.44]),
    VEGETATION_PALETTE.rainTreeCanopyLight,
    0.7,
    1.12,
  );
  return finalizeGeometry(acc, "rain-tree-template");
}

/**
 * Fuller rounded mango / narra tropical dome with asymmetric overlapping lobes.
 * Trunk (12 tris) + four lush emerald domes (80 tris) = 92 tris.
 */
export function buildMangoNarraGeometry(): THREE.BufferGeometry {
  const acc = createAccumulator();
  appendPart(
    acc,
    new THREE.CylinderGeometry(0.065, 0.105, 0.52, 6, 1, true),
    makeMatrix([0, 0.26, 0], [0, 0, 0], [1, 1, 1]),
    VEGETATION_PALETTE.broadleafTrunkDark,
    0.68,
    1.0,
  );
  appendPart(
    acc,
    new THREE.IcosahedronGeometry(1, 0),
    makeMatrix([0, 0.66, 0], [0, 0.5, 0], [0.68, 0.34, 0.68]),
    VEGETATION_PALETTE.broadleafCanopy,
    0.64,
    1.12,
  );
  appendPart(
    acc,
    new THREE.IcosahedronGeometry(1, 0),
    makeMatrix([-0.4, 0.56, 0.14], [0.14, 1.2, 0.06], [0.56, 0.28, 0.56]),
    VEGETATION_PALETTE.broadleafCanopyDark,
    0.6,
    1.04,
  );
  appendPart(
    acc,
    new THREE.IcosahedronGeometry(1, 0),
    makeMatrix([0.41, 0.57, -0.13], [0.1, 2.3, 0.12], [0.58, 0.28, 0.58]),
    VEGETATION_PALETTE.broadleafCanopyLight,
    0.66,
    1.08,
  );
  appendPart(
    acc,
    new THREE.IcosahedronGeometry(1, 0),
    makeMatrix([0.03, 0.82, 0.03], [0, 0.9, 0], [0.46, 0.22, 0.46]),
    VEGETATION_PALETTE.broadleafCanopy,
    0.7,
    1.14,
  );
  return finalizeGeometry(acc, "mango-narra-template");
}

/**
 * Flame tree umbrella silhouette with warm rust-orange / vermilion blossom crowns.
 * Trunk (12 tris) + four blossom domes (80 tris) = 92 tris.
 */
export function buildFlameTreeGeometry(): THREE.BufferGeometry {
  const acc = createAccumulator();
  appendPart(
    acc,
    new THREE.CylinderGeometry(0.07, 0.11, 0.54, 6, 1, true),
    makeMatrix([0, 0.27, 0], [0, 0, 0], [1, 1, 1]),
    VEGETATION_PALETTE.flameTreeTrunk,
    0.66,
    1.0,
  );
  appendPart(
    acc,
    new THREE.IcosahedronGeometry(1, 0),
    makeMatrix([0, 0.68, 0], [0, 0.35, 0], [0.72, 0.3, 0.72]),
    VEGETATION_PALETTE.flameTreeCanopy,
    0.68,
    1.12,
  );
  appendPart(
    acc,
    new THREE.IcosahedronGeometry(1, 0),
    makeMatrix([-0.42, 0.58, 0.12], [0.12, 1.15, 0.04], [0.56, 0.26, 0.56]),
    VEGETATION_PALETTE.flameTreeCanopyDark,
    0.62,
    1.02,
  );
  appendPart(
    acc,
    new THREE.IcosahedronGeometry(1, 0),
    makeMatrix([0.44, 0.6, -0.1], [0.1, 2.25, 0.1], [0.58, 0.26, 0.58]),
    VEGETATION_PALETTE.flameTreeCanopyHot,
    0.68,
    1.08,
  );
  appendPart(
    acc,
    new THREE.IcosahedronGeometry(1, 0),
    makeMatrix([0, 0.84, 0.02], [0, 0.75, 0], [0.46, 0.2, 0.46]),
    VEGETATION_PALETTE.flameTreeCanopyHot,
    0.74,
    1.15,
  );
  return finalizeGeometry(acc, "flame-tree-template");
}

function templateForBucket(bucket: TreeBucket): THREE.BufferGeometry {
  switch (bucket) {
    case "rain_tree":
      return buildRainTreeGeometry();
    case "mango_narra":
      return buildMangoNarraGeometry();
    case "flame_tree":
      return buildFlameTreeGeometry();
    case "palm":
      return buildPalmTreeGeometry();
    case "mangrove":
    case "mangrove_cluster":
      return buildMangroveClusterGeometry();
    case "tropical_broadleaf":
      return buildTropicalBroadleafGeometry();
  }
}

function bucketForTree(tree: BakedTree): TreeBucket {
  const species: TreeSpecies | undefined = tree.species;
  if (species === "rain_tree") {
    return "rain_tree";
  }
  if (species === "mango_narra") {
    return "mango_narra";
  }
  if (species === "flame_tree") {
    return "flame_tree";
  }
  if (species === "coconut_palm" || species === "royal_palm") {
    return "palm";
  }
  if (species === "mangrove") {
    return "mangrove";
  }
  if (tree.kind === "palm") {
    return "palm";
  }
  if (tree.kind === "mangrove_cluster") {
    return "mangrove_cluster";
  }
  return "tropical_broadleaf";
}

export interface VegetationInstancedGroup {
  readonly group: THREE.Group;
  readonly meshes: THREE.InstancedMesh[];
  readonly countsByKind: Record<TreeKind, number>;
  readonly countsBySpecies: Record<string, number>;
  readonly dispose: () => void;
}

function emptyTreeCounts(): Record<TreeKind, number> {
  return { tropical_broadleaf: 0, palm: 0, mangrove_cluster: 0 };
}

let vegetationTimeSeconds = 0;

interface SwayShaderUniforms {
  uniforms: {
    uSwayTime: { value: number };
  };
}

interface SwayMaterialUserData {
  shader?: SwayShaderUniforms;
}

const swayMaterials = new Set<THREE.MeshStandardMaterial>();

/** Advances the shared GLSL canopy breeze clock for every live vegetation material. */
export function updateVegetationTime(timeSeconds: number): void {
  if (!Number.isFinite(timeSeconds)) {
    return;
  }
  vegetationTimeSeconds = timeSeconds;
  for (const material of swayMaterials) {
    const data = material.userData as SwayMaterialUserData;
    const shader = data.shader;
    if (shader !== undefined && shader.uniforms.uSwayTime !== undefined) {
      shader.uniforms.uSwayTime.value = vegetationTimeSeconds;
    }
  }
}

function buildSwayShaderChunk(): string {
  const cs = CANOPY_SWAY_CONSTANTS;
  return `
// Sway weight is zero at the trunk base and peaks at the crown; instance XZ drives phase.
float swayWeight = smoothstep(${cs.HEIGHT_WEIGHT_START.toFixed(2)}, ${cs.HEIGHT_WEIGHT_END.toFixed(2)}, transformed.y);
float swayPhase = 0.0;
#ifdef USE_INSTANCING
  swayPhase = instanceMatrix[3].x * ${cs.PHASE_SCALE_X.toFixed(3)} + instanceMatrix[3].z * ${cs.PHASE_SCALE_Z.toFixed(3)};
#endif
float swayPrimary = sin(uSwayTime * ${cs.FREQUENCY_PRIMARY.toFixed(2)} + swayPhase);
float swaySecondary = sin(uSwayTime * ${cs.FREQUENCY_SECONDARY.toFixed(2)} + swayPhase * 1.7);
transformed.x += swayPrimary * ${cs.LOCAL_AMPLITUDE.toFixed(3)} * swayWeight;
transformed.z += (swaySecondary * ${cs.AMPLITUDE.toFixed(3)} + swayPrimary * ${(cs.AMPLITUDE * 0.45).toFixed(4)}) * swayWeight;
`;
}

function createSwayMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.0,
    flatShading: true,
    side: THREE.DoubleSide,
  });
  material.name = "vegetation-material";
  material.onBeforeCompile = (shader) => {
    shader.uniforms["uSwayTime"] = { value: vegetationTimeSeconds };
    shader.vertexShader = `uniform float uSwayTime;\n${shader.vertexShader}`;
    shader.vertexShader = shader.vertexShader.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>\n${buildSwayShaderChunk()}`,
    );
    const data = material.userData as SwayMaterialUserData;
    data.shader = shader as unknown as SwayShaderUniforms;
  };
  // Keep the custom vertex modification keyed so programs are not shared with unmodified materials.
  material.customProgramCacheKey = (): string => "vegetation-breeze-sway-v1";
  swayMaterials.add(material);
  return material;
}

/**
 * Packs every baked tree across the world into at most 5 species InstancedMesh draw calls
 * on the pilot (rain_tree, mango_narra, flame_tree, palm, mangrove), falling back cleanly to
 * the 3 legacy kind buckets when fixture-dev records omit `species`.
 */
export function createVegetationInstancedGroup(trees: readonly BakedTree[]): VegetationInstancedGroup {
  const group = new THREE.Group();
  group.name = "vegetation-group";
  const buckets: Record<TreeBucket, BakedTree[]> = {
    rain_tree: [],
    mango_narra: [],
    flame_tree: [],
    palm: [],
    mangrove: [],
    mangrove_cluster: [],
    tropical_broadleaf: [],
  };
  const countsByKind = emptyTreeCounts();
  const countsBySpecies: Record<string, number> = {};
  for (const tree of trees) {
    buckets[bucketForTree(tree)].push(tree);
    countsByKind[tree.kind] += 1;
    if (tree.species !== undefined) {
      countsBySpecies[tree.species] = (countsBySpecies[tree.species] ?? 0) + 1;
    }
  }
  const material = createSwayMaterial();
  const meshes: THREE.InstancedMesh[] = [];
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const tiltLimit = (4 * Math.PI) / 180;

  for (const bucket of TREE_BUCKETS) {
    const bucketTrees = buckets[bucket];
    if (bucketTrees.length === 0) {
      continue;
    }
    const geometry = templateForBucket(bucket);
    const mesh = new THREE.InstancedMesh(geometry, material, bucketTrees.length);
    mesh.name = `vegetation-${bucket}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    for (let index = 0; index < bucketTrees.length; index += 1) {
      const tree = bucketTrees[index];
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
  }

  const dispose = (): void => {
    for (const mesh of meshes) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
    swayMaterials.delete(material);
    material.dispose();
    group.clear();
  };

  return { group, meshes, countsByKind, countsBySpecies, dispose };
}
