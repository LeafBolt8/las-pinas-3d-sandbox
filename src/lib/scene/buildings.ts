import * as THREE from "three";
import {
  ARCHETYPE_BAND_INDEX,
  BUILDING_CONSTANTS,
  LIGHTING_DEFAULTS,
} from "../constants/world";
import type {
  BakedBuilding,
  BuildingArchetype,
  ChunkElevationData,
  RgbTuple,
} from "../../types/world";

export type Point2 = readonly [x: number, z: number];

export interface ChunkBoundsRect {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface ChunkBuildingBatches {
  readonly wallsGeometry: THREE.BufferGeometry | null;
  readonly pitchedRoofsGeometry: THREE.BufferGeometry | null;
  readonly flatSatelliteRoofsGeometry: THREE.BufferGeometry | null;
  readonly buildingCount: number;
  readonly buildingsByArchetype: Record<BuildingArchetype, number>;
}

export interface ChunkBuildingMeshes {
  readonly group: THREE.Group;
  readonly geometries: readonly THREE.BufferGeometry[];
  readonly flatRoofMaterial: THREE.MeshStandardMaterial | null;
}

interface LinearRgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

interface Obb2D {
  readonly centerX: number;
  readonly centerZ: number;
  readonly ux: number;
  readonly uz: number;
  readonly vx: number;
  readonly vz: number;
  readonly longSide: number;
  readonly shortSide: number;
  readonly area: number;
}

type RingColor = LinearRgb;

const BC = BUILDING_CONSTANTS;
const BAND_V_RANGE = 1 / BC.FACADE_BAND_COUNT;
const UV_MARGIN = BC.FACADE_UV_MARGIN_PX / BC.FACADE_ATLAS_SIZE_PX;
const LIGHT_LENGTH = Math.hypot(LIGHTING_DEFAULTS.sunPosition.x, LIGHTING_DEFAULTS.sunPosition.z);
const LIGHT_X = LIGHT_LENGTH > 0 ? LIGHTING_DEFAULTS.sunPosition.x / LIGHT_LENGTH : 0;
const LIGHT_Z = LIGHT_LENGTH > 0 ? LIGHTING_DEFAULTS.sunPosition.z / LIGHT_LENGTH : 0;

function srgbChannelToLinear(channel: number): number {
  const value = channel / 255;
  if (value <= 0.04045) {
    return value / 12.92;
  }
  return Math.pow((value + 0.055) / 1.055, 2.4);
}

function srgbToLinear(rgb: RgbTuple): LinearRgb {
  return {
    r: srgbChannelToLinear(rgb[0]),
    g: srgbChannelToLinear(rgb[1]),
    b: srgbChannelToLinear(rgb[2]),
  };
}

function scaleColor(color: RingColor, factor: number): RingColor {
  return { r: color.r * factor, g: color.g * factor, b: color.b * factor };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function signedAreaXZ(points: readonly Point2[]): number {
  let sum = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    if (current === undefined || next === undefined) {
      continue;
    }
    sum += current[0] * next[1] - next[0] * current[1];
  }
  return sum / 2;
}

/**
 * Removes duplicate closing/micro points and normalizes ring winding.
 * Outer rings are forced to negative signed area so the wall normal formula
 * (-dz, 0, dx) points away from the building; holes are forced to positive area.
 */
function sanitizeRing(ring: readonly Point2[], negativeArea: boolean): Point2[] {
  const cleaned: Point2[] = [];
  for (const point of ring) {
    if (!Number.isFinite(point[0]) || !Number.isFinite(point[1])) {
      continue;
    }
    const previous = cleaned[cleaned.length - 1];
    if (previous !== undefined) {
      const distance = Math.hypot(point[0] - previous[0], point[1] - previous[1]);
      if (distance < BC.MIN_EDGE_LENGTH_METERS) {
        continue;
      }
    }
    cleaned.push([point[0], point[1]]);
  }
  while (cleaned.length > 1) {
    const first = cleaned[0];
    const last = cleaned[cleaned.length - 1];
    if (first === undefined || last === undefined) {
      break;
    }
    const distance = Math.hypot(first[0] - last[0], first[1] - last[1]);
    if (distance >= BC.MIN_EDGE_LENGTH_METERS) {
      break;
    }
    cleaned.pop();
  }
  if (cleaned.length < 3) {
    return [];
  }
  const area = signedAreaXZ(cleaned);
  if (Math.abs(area) <= Number.EPSILON) {
    return [];
  }
  if (negativeArea ? area > 0 : area < 0) {
    cleaned.reverse();
  }
  return cleaned;
}

function sampleElevation(
  elevation: ChunkElevationData,
  bounds: ChunkBoundsRect,
  x: number,
  z: number,
): number | null {
  if (elevation.gridSize < 2) {
    return null;
  }
  const spanX = bounds.maxX - bounds.minX;
  const spanZ = bounds.maxZ - bounds.minZ;
  if (spanX <= 0 || spanZ <= 0) {
    return null;
  }
  const last = elevation.gridSize - 1;
  const fx = clamp((x - bounds.minX) / spanX, 0, 1) * last;
  const fz = clamp((z - bounds.minZ) / spanZ, 0, 1) * last;
  const x0 = Math.min(Math.floor(fx), last - 1);
  const z0 = Math.min(Math.floor(fz), last - 1);
  const tx = fx - x0;
  const tz = fz - z0;
  const width = elevation.gridWidth;
  const h00 = elevation.heightsMeters[z0 * width + x0];
  const h10 = elevation.heightsMeters[z0 * width + x0 + 1];
  const h01 = elevation.heightsMeters[(z0 + 1) * width + x0];
  const h11 = elevation.heightsMeters[(z0 + 1) * width + x0 + 1];
  if (h00 === undefined || h10 === undefined || h01 === undefined || h11 === undefined) {
    return null;
  }
  const top = h00 + (h10 - h00) * tx;
  const bottom = h01 + (h11 - h01) * tx;
  return top + (bottom - top) * tz;
}

class GeometryAccumulator {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly uvs: number[] = [];
  private readonly colors: number[] = [];

  get triangleCount(): number {
    return this.positions.length / 9;
  }

  addVertex(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    u: number,
    v: number,
    color: RingColor,
  ): void {
    this.positions.push(x, y, z);
    this.normals.push(nx, ny, nz);
    this.uvs.push(u, v);
    this.colors.push(color.r, color.g, color.b);
  }

  toGeometry(): THREE.BufferGeometry | null {
    if (this.positions.length === 0) {
      return null;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(this.positions), 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(this.normals), 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(this.uvs), 2));
    geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(this.colors), 3));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

function normalize3(x: number, y: number, z: number): readonly [number, number, number] {
  const length = Math.hypot(x, y, z);
  if (length <= Number.EPSILON) {
    return [0, 1, 0];
  }
  return [x / length, y / length, z / length];
}

function facetShade(nx: number, nz: number): number {
  const alignment = 0.5 + 0.5 * (nx * LIGHT_X + nz * LIGHT_Z);
  return BC.FACET_SHADE_MIN_FACTOR + (BC.FACET_SHADE_MAX_FACTOR - BC.FACET_SHADE_MIN_FACTOR) * alignment;
}

function wallAoFactor(y: number, groundElevation: number, eaveY: number): number {
  const bottom = BC.BASE_AO_BOTTOM_FACTOR;
  const aoTop = groundElevation + BC.BASE_AO_TOP_HEIGHT_METERS;
  if (y <= groundElevation) {
    return bottom;
  }
  if (eaveY <= aoTop) {
    const t = clamp((y - groundElevation) / BC.BASE_AO_TOP_HEIGHT_METERS, 0, 1);
    return bottom + (1 - bottom) * t;
  }
  if (y <= aoTop) {
    const t = (y - groundElevation) / BC.BASE_AO_TOP_HEIGHT_METERS;
    return bottom + (1 - bottom) * t;
  }
  const t = clamp((y - aoTop) / (eaveY - aoTop), 0, 1);
  return 1 + (BC.EAVE_AO_FACTOR - 1) * t;
}

function wallVertexColor(
  wallLinear: RingColor,
  y: number,
  groundElevation: number,
  eaveY: number,
  nx: number,
  nz: number,
): RingColor {
  return scaleColor(
    wallLinear,
    wallAoFactor(y, groundElevation, eaveY) * facetShade(nx, nz),
  );
}

function bandVRange(archetype: BuildingArchetype): readonly [number, number] {
  const bandIndex = ARCHETYPE_BAND_INDEX[archetype];
  // Canvas band 0 is the top strip of the atlas, which maps to v in [0.75, 1.0].
  const vLow = 1 - (bandIndex + 1) * BAND_V_RANGE + UV_MARGIN;
  const vHigh = 1 - bandIndex * BAND_V_RANGE - UV_MARGIN;
  return [vLow, vHigh];
}

function computeObb(points: readonly Point2[]): Obb2D | null {
  if (points.length < 3) {
    return null;
  }
  let best: Obb2D | null = null;
  for (let index = 0; index < points.length; index += 1) {
    const p0 = points[index];
    const p1 = points[(index + 1) % points.length];
    if (p0 === undefined || p1 === undefined) {
      continue;
    }
    const ex = p1[0] - p0[0];
    const ez = p1[1] - p0[1];
    const length = Math.hypot(ex, ez);
    if (length < BC.MIN_EDGE_LENGTH_METERS) {
      continue;
    }
    const ux = ex / length;
    const uz = ez / length;
    const vx = -uz;
    const vz = ux;
    let minU = Number.POSITIVE_INFINITY;
    let maxU = Number.NEGATIVE_INFINITY;
    let minV = Number.POSITIVE_INFINITY;
    let maxV = Number.NEGATIVE_INFINITY;
    for (const point of points) {
      const u = point[0] * ux + point[1] * uz;
      const v = point[0] * vx + point[1] * vz;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    const spanU = maxU - minU;
    const spanV = maxV - minV;
    const area = spanU * spanV;
    if (best === null || area < best.area) {
      let majorUx = ux;
      let majorUz = uz;
      let majorVx = vx;
      let majorVz = vz;
      let longSide = spanU;
      let shortSide = spanV;
      let longCenter = (minU + maxU) / 2;
      let shortCenter = (minV + maxV) / 2;
      if (spanV > spanU) {
        majorUx = vx;
        majorUz = vz;
        majorVx = ux;
        majorVz = uz;
        longSide = spanV;
        shortSide = spanU;
        longCenter = (minV + maxV) / 2;
        shortCenter = (minU + maxU) / 2;
      }
      const centerX = majorUx * longCenter + majorVx * shortCenter;
      const centerZ = majorUz * longCenter + majorVz * shortCenter;
      best = {
        centerX,
        centerZ,
        ux: majorUx,
        uz: majorUz,
        vx: majorVx,
        vz: majorVz,
        longSide,
        shortSide,
        area,
      };
    }
  }
  return best;
}

function triangulatePolygon(
  outer: readonly Point2[],
  holes: readonly (readonly Point2[])[],
): readonly (readonly [Point2, Point2, Point2])[] {
  const contour = outer.map((point) => new THREE.Vector2(point[0], point[1]));
  const holeVectors = holes.map((hole) => hole.map((point) => new THREE.Vector2(point[0], point[1])));
  const faces = THREE.ShapeUtils.triangulateShape(contour, holeVectors);
  const combined: Point2[] = [...outer, ...holes.flat()];
  const triangles: (readonly [Point2, Point2, Point2])[] = [];
  for (const face of faces) {
    const i0 = face[0];
    const i1 = face[1];
    const i2 = face[2];
    if (i0 === undefined || i1 === undefined || i2 === undefined) {
      continue;
    }
    const a = combined[i0];
    const b = combined[i1];
    const c = combined[i2];
    if (a === undefined || b === undefined || c === undefined) {
      continue;
    }
    triangles.push([a, b, c]);
  }
  return triangles;
}

interface WallSlice {
  readonly y0: number;
  readonly y1: number;
  readonly v0: number;
  readonly v1: number;
}

function buildWallSlices(
  building: BakedBuilding,
  archetype: BuildingArchetype,
  baseY: number,
  groundElevation: number,
  eaveY: number,
): WallSlice[] {
  const [vLow, vHigh] = bandVRange(archetype);
  const bandSpan = vHigh - vLow;
  const slices: WallSlice[] = [];
  if (groundElevation - baseY > BC.MIN_EDGE_LENGTH_METERS) {
    slices.push({
      y0: baseY,
      y1: groundElevation,
      v0: vLow,
      v1: vLow + bandSpan * BC.SKIRT_BAND_FRACTION,
    });
  }
  const stories = clamp(
    Math.round(building.heightMeters / BC.DEFAULT_STORY_HEIGHT_METERS),
    1,
    BC.MAX_STORIES,
  );
  const storyHeight = (eaveY - groundElevation) / stories;
  for (let story = 0; story < stories; story += 1) {
    const upperOnly =
      archetype === "commercial_strip" && story > 0;
    const storyV0 = upperOnly ? vLow + bandSpan * BC.COMMERCIAL_STRIP_UPPER_BAND_FRACTION : vLow;
    slices.push({
      y0: groundElevation + story * storyHeight,
      y1: groundElevation + (story + 1) * storyHeight,
      v0: storyV0,
      v1: vHigh,
    });
  }
  return slices;
}

function addWallRing(
  acc: GeometryAccumulator,
  ring: readonly Point2[],
  slices: readonly WallSlice[],
  wallLinear: RingColor,
  groundElevation: number,
  eaveY: number,
): void {
  let cumulative = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const p0 = ring[index];
    const p1 = ring[(index + 1) % ring.length];
    if (p0 === undefined || p1 === undefined) {
      continue;
    }
    const dx = p1[0] - p0[0];
    const dz = p1[1] - p0[1];
    const length = Math.hypot(dx, dz);
    if (length < BC.MIN_EDGE_LENGTH_METERS) {
      continue;
    }
    const nx = -dz / length;
    const nz = dx / length;
    const u0 = cumulative / BC.FACADE_BAY_WIDTH_METERS;
    const u1 = (cumulative + length) / BC.FACADE_BAY_WIDTH_METERS;
    for (const slice of slices) {
      const bottom0 = wallVertexColor(wallLinear, slice.y0, groundElevation, eaveY, nx, nz);
      const bottom1 = wallVertexColor(wallLinear, slice.y1, groundElevation, eaveY, nx, nz);
      const top1 = bottom1;
      const top0 = bottom0;
      // A, B, C / A, C, D: outward normal (-dz, 0, dx) for negative-area rings.
      acc.addVertex(p0[0], slice.y0, p0[1], nx, 0, nz, u0, slice.v0, bottom0);
      acc.addVertex(p1[0], slice.y0, p1[1], nx, 0, nz, u1, slice.v0, bottom1);
      acc.addVertex(p1[0], slice.y1, p1[1], nx, 0, nz, u1, slice.v1, top1);
      acc.addVertex(p0[0], slice.y0, p0[1], nx, 0, nz, u0, slice.v0, bottom0);
      acc.addVertex(p1[0], slice.y1, p1[1], nx, 0, nz, u1, slice.v1, top1);
      acc.addVertex(p0[0], slice.y1, p0[1], nx, 0, nz, u0, slice.v1, top0);
    }
    cumulative += length;
  }
}

function addGableEndTriangle(
  acc: GeometryAccumulator,
  cornerA: Point2,
  cornerB: Point2,
  apex: Point2,
  eaveY: number,
  ridgeY: number,
  outwardX: number,
  outwardZ: number,
  wallLinear: RingColor,
  archetype: BuildingArchetype,
  groundElevation: number,
): void {
  const [vLow, vHigh] = bandVRange(archetype);
  const baseV = vLow + (vHigh - vLow) * BC.GABLE_BASE_BAND_FRACTION;
  const ax = cornerA[0];
  const az = cornerA[1];
  const bx = cornerB[0];
  const bz = cornerB[1];
  const px = apex[0];
  const pz = apex[1];
  const edgeX = bx - ax;
  const edgeY = 0;
  const edgeZ = bz - az;
  const apexRelX = px - ax;
  const apexRelY = ridgeY - eaveY;
  const apexRelZ = pz - az;
  let nx = edgeY * apexRelZ - edgeZ * apexRelY;
  let ny = edgeZ * apexRelX - edgeX * apexRelZ;
  let nz = edgeX * apexRelY - edgeY * apexRelX;
  let secondX = bx;
  let secondY = eaveY;
  let secondZ = bz;
  let secondU = Math.hypot(bx - ax, bz - az) / BC.FACADE_BAY_WIDTH_METERS;
  let secondV = baseV;
  if (nx * outwardX + nz * outwardZ < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
    secondX = px;
    secondY = ridgeY;
    secondZ = pz;
    secondU = Math.hypot(bx - ax, bz - az) / BC.FACADE_BAY_WIDTH_METERS / 2;
    secondV = vHigh;
  }
  const normal = normalize3(nx, ny, nz);
  const baseColor = wallVertexColor(wallLinear, eaveY, groundElevation, ridgeY, normal[0], normal[2]);
  const apexColor = wallVertexColor(wallLinear, ridgeY, groundElevation, ridgeY, normal[0], normal[2]);
  acc.addVertex(ax, eaveY, az, normal[0], normal[1], normal[2], 0, baseV, baseColor);
  acc.addVertex(secondX, secondY, secondZ, normal[0], normal[1], normal[2], secondU, secondV, baseColor);
  acc.addVertex(px, ridgeY, pz, normal[0], normal[1], normal[2], secondU / 2, vHigh, apexColor);
}

function addParapetRim(
  acc: GeometryAccumulator,
  outer: readonly Point2[],
  wallLinear: RingColor,
  archetype: BuildingArchetype,
  eaveY: number,
): void {
  const [vLow, vHigh] = bandVRange(archetype);
  const vBottom = vLow;
  const vTop = vLow + (vHigh - vLow) * BC.SKIRT_BAND_FRACTION;
  const topY = eaveY + BC.PARAPET_HEIGHT_METERS;
  const thickness = BC.PARAPET_THICKNESS_METERS;
  let cumulative = 0;
  for (let index = 0; index < outer.length; index += 1) {
    const p0 = outer[index];
    const p1 = outer[(index + 1) % outer.length];
    if (p0 === undefined || p1 === undefined) {
      continue;
    }
    const dx = p1[0] - p0[0];
    const dz = p1[1] - p0[1];
    const length = Math.hypot(dx, dz);
    if (length < BC.MIN_EDGE_LENGTH_METERS) {
      continue;
    }
    const nx = -dz / length;
    const nz = dx / length;
    const inX = -nx * thickness;
    const inZ = -nz * thickness;
    const u0 = cumulative / BC.FACADE_BAY_WIDTH_METERS;
    const u1 = (cumulative + length) / BC.FACADE_BAY_WIDTH_METERS;
    const faceColor = scaleColor(wallLinear, BC.PARAPET_DARKEN_FACTOR * facetShade(nx, nz));
    const topColor = scaleColor(wallLinear, BC.PARAPET_DARKEN_FACTOR * BC.PARAPET_TOP_BRIGHTEN);
    // Outer face (outward normal).
    acc.addVertex(p0[0], eaveY, p0[1], nx, 0, nz, u0, vBottom, faceColor);
    acc.addVertex(p1[0], eaveY, p1[1], nx, 0, nz, u1, vBottom, faceColor);
    acc.addVertex(p1[0], topY, p1[1], nx, 0, nz, u1, vTop, faceColor);
    acc.addVertex(p0[0], eaveY, p0[1], nx, 0, nz, u0, vBottom, faceColor);
    acc.addVertex(p1[0], topY, p1[1], nx, 0, nz, u1, vTop, faceColor);
    acc.addVertex(p0[0], topY, p0[1], nx, 0, nz, u0, vTop, faceColor);
    // Top cap with +Y normal.
    const o0x = p0[0];
    const o0z = p0[1];
    const o1x = p1[0];
    const o1z = p1[1];
    const i0x = p0[0] + inX;
    const i0z = p0[1] + inZ;
    const i1x = p1[0] + inX;
    const i1z = p1[1] + inZ;
    const tu0 = o0x / BC.ROOF_TEXTURE_TILE_METERS;
    const tv0 = o0z / BC.ROOF_TEXTURE_TILE_METERS;
    const tu1 = o1x / BC.ROOF_TEXTURE_TILE_METERS;
    const tv1 = o1z / BC.ROOF_TEXTURE_TILE_METERS;
    const tiu0 = i0x / BC.ROOF_TEXTURE_TILE_METERS;
    const tiv0 = i0z / BC.ROOF_TEXTURE_TILE_METERS;
    const tiu1 = i1x / BC.ROOF_TEXTURE_TILE_METERS;
    const tiv1 = i1z / BC.ROOF_TEXTURE_TILE_METERS;
    addUpwardQuad(
      acc,
      upwardVertex(o0x, topY, o0z, tu0, tv0),
      upwardVertex(o1x, topY, o1z, tu1, tv1),
      upwardVertex(i1x, topY, i1z, tiu1, tiv1),
      upwardVertex(i0x, topY, i0z, tiu0, tiv0),
      topColor,
    );
    // Inner face (normal facing the roof interior).
    const innerNx = -nx;
    const innerNz = -nz;
    acc.addVertex(i0x, eaveY, i0z, innerNx, 0, innerNz, u0, vBottom, faceColor);
    acc.addVertex(i1x, topY, i1z, innerNx, 0, innerNz, u1, vTop, faceColor);
    acc.addVertex(i1x, eaveY, i1z, innerNx, 0, innerNz, u1, vBottom, faceColor);
    acc.addVertex(i0x, eaveY, i0z, innerNx, 0, innerNz, u0, vBottom, faceColor);
    acc.addVertex(i0x, topY, i0z, innerNx, 0, innerNz, u0, vTop, faceColor);
    acc.addVertex(i1x, topY, i1z, innerNx, 0, innerNz, u1, vTop, faceColor);
    cumulative += length;
  }
}

interface TexturedVertex {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly u: number;
  readonly v: number;
}

function upwardVertex(
  x: number,
  y: number,
  z: number,
  u: number,
  v: number,
): TexturedVertex {
  return { x, y, z, u, v };
}

/** Adds one triangle with a strict +Y normal, flipping winding when needed. */
function addUpwardTriangle(
  acc: GeometryAccumulator,
  a: TexturedVertex,
  b: TexturedVertex,
  c: TexturedVertex,
  color: RingColor,
): void {
  const abx = b.x - a.x;
  const abz = b.z - a.z;
  const acx = c.x - a.x;
  const acz = c.z - a.z;
  const crossY = abz * acx - abx * acz;
  const first = a;
  const second = crossY >= 0 ? b : c;
  const third = crossY >= 0 ? c : b;
  const normal = normalize3(0, 1, 0);
  acc.addVertex(first.x, first.y, first.z, normal[0], normal[1], normal[2], first.u, first.v, color);
  acc.addVertex(second.x, second.y, second.z, normal[0], normal[1], normal[2], second.u, second.v, color);
  acc.addVertex(third.x, third.y, third.z, normal[0], normal[1], normal[2], third.u, third.v, color);
}

function addUpwardQuad(
  acc: GeometryAccumulator,
  a: TexturedVertex,
  b: TexturedVertex,
  c: TexturedVertex,
  d: TexturedVertex,
  color: RingColor,
): void {
  addUpwardTriangle(acc, a, b, c, color);
  addUpwardTriangle(acc, a, c, d, color);
}

interface RoofVertex {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly u: number;
  readonly v: number;
  readonly color: RingColor;
}

function addRoofTriangle(
  acc: GeometryAccumulator,
  a: RoofVertex,
  b: RoofVertex,
  c: RoofVertex,
): void {
  const abx = b.x - a.x;
  const abz = b.z - a.z;
  const acx = c.x - a.x;
  const acz = c.z - a.z;
  const crossY = abz * acx - abx * acz;
  const ordered = crossY >= 0 ? [a, b, c] : [a, c, b];
  const p0 = ordered[0];
  const p1 = ordered[1];
  const p2 = ordered[2];
  if (p0 === undefined || p1 === undefined || p2 === undefined) {
    return;
  }
  const normal = normalize3(0, 1, 0);
  acc.addVertex(p0.x, p0.y, p0.z, normal[0], normal[1], normal[2], p0.u, p0.v, p0.color);
  acc.addVertex(p1.x, p1.y, p1.z, normal[0], normal[1], normal[2], p1.u, p1.v, p1.color);
  acc.addVertex(p2.x, p2.y, p2.z, normal[0], normal[1], normal[2], p2.u, p2.v, p2.color);
}

function addRoofQuad(acc: GeometryAccumulator, a: RoofVertex, b: RoofVertex, c: RoofVertex, d: RoofVertex): void {
  addRoofTriangle(acc, a, b, c);
  addRoofTriangle(acc, a, c, d);
}

function obbPoint(obb: Obb2D, along: number, across: number): TexturedVertex {
  return upwardVertex(
    obb.centerX + obb.ux * along + obb.vx * across,
    0,
    obb.centerZ + obb.uz * along + obb.vz * across,
    0,
    0,
  );
}

function addPitchedGableRoof(
  pitchedAcc: GeometryAccumulator,
  wallsAcc: GeometryAccumulator,
  obb: Obb2D,
  eaveY: number,
  groundElevation: number,
  wallLinear: RingColor,
  roofLinear: RingColor,
  archetype: BuildingArchetype,
): void {
  const hl = obb.longSide / 2;
  const hs = obb.shortSide / 2;
  const ridgeHeight = clamp(
    obb.shortSide * BC.GABLE_SLOPE_RATIO,
    BC.MIN_ROOF_RIDGE_METERS,
    BC.MAX_GABLE_RIDGE_METERS,
  );
  const ridgeY = eaveY + ridgeHeight;
  const tile = BC.ROOF_TEXTURE_TILE_METERS;
  const slopeV = Math.hypot(hs, ridgeHeight) / tile;
  const eaveColor = scaleColor(roofLinear, BC.ROOF_EAVE_DARKEN);
  const ridgeColor = scaleColor(roofLinear, BC.ROOF_RIDGE_BRIGHTEN);
  const a = obbPoint(obb, -hl, -hs);
  const b = obbPoint(obb, hl, -hs);
  const c = obbPoint(obb, hl, hs);
  const d = obbPoint(obb, -hl, hs);
  const r0 = obbPoint(obb, -hl, 0);
  const r1 = obbPoint(obb, hl, 0);
  const aEave: RoofVertex = { x: a.x, y: eaveY, z: a.z, u: -hl / tile, v: 0, color: eaveColor };
  const bEave: RoofVertex = { x: b.x, y: eaveY, z: b.z, u: hl / tile, v: 0, color: eaveColor };
  const cEave: RoofVertex = { x: c.x, y: eaveY, z: c.z, u: hl / tile, v: 0, color: eaveColor };
  const dEave: RoofVertex = { x: d.x, y: eaveY, z: d.z, u: -hl / tile, v: 0, color: eaveColor };
  const r0Ridge: RoofVertex = { x: r0.x, y: ridgeY, z: r0.z, u: -hl / tile, v: slopeV, color: ridgeColor };
  const r1Ridge: RoofVertex = { x: r1.x, y: ridgeY, z: r1.z, u: hl / tile, v: slopeV, color: ridgeColor };
  addRoofQuad(pitchedAcc, aEave, bEave, r1Ridge, r0Ridge);
  addRoofQuad(pitchedAcc, cEave, dEave, r0Ridge, r1Ridge);
  addGableEndTriangle(
    wallsAcc,
    [a.x, a.z],
    [d.x, d.z],
    [r0.x, r0.z],
    eaveY,
    ridgeY,
    -obb.ux,
    -obb.uz,
    wallLinear,
    archetype,
    groundElevation,
  );
  addGableEndTriangle(
    wallsAcc,
    [b.x, b.z],
    [c.x, c.z],
    [r1.x, r1.z],
    eaveY,
    ridgeY,
    obb.ux,
    obb.uz,
    wallLinear,
    archetype,
    groundElevation,
  );
}

function addPitchedHipRoof(
  pitchedAcc: GeometryAccumulator,
  obb: Obb2D,
  eaveY: number,
  roofLinear: RingColor,
): void {
  const hl = obb.longSide / 2;
  const hs = obb.shortSide / 2;
  const ridgeHeight = clamp(
    obb.shortSide * BC.GABLE_SLOPE_RATIO,
    BC.MIN_ROOF_RIDGE_METERS,
    BC.MAX_GABLE_RIDGE_METERS,
  );
  const ridgeY = eaveY + ridgeHeight;
  const tile = BC.ROOF_TEXTURE_TILE_METERS;
  const slopeV = Math.hypot(hs, ridgeHeight) / tile;
  const inset = Math.min(obb.shortSide * BC.HIP_RIDGE_INSET_RATIO, obb.longSide * 0.35);
  const ridgeHalf = Math.max(hl - inset, 0);
  const eaveColor = scaleColor(roofLinear, BC.ROOF_EAVE_DARKEN);
  const ridgeColor = scaleColor(roofLinear, BC.ROOF_RIDGE_BRIGHTEN);
  const a = obbPoint(obb, -hl, -hs);
  const b = obbPoint(obb, hl, -hs);
  const c = obbPoint(obb, hl, hs);
  const d = obbPoint(obb, -hl, hs);
  const r0 = obbPoint(obb, -ridgeHalf, 0);
  const r1 = obbPoint(obb, ridgeHalf, 0);
  const aEave: RoofVertex = { x: a.x, y: eaveY, z: a.z, u: -hl / tile, v: 0, color: eaveColor };
  const bEave: RoofVertex = { x: b.x, y: eaveY, z: b.z, u: hl / tile, v: 0, color: eaveColor };
  const cEave: RoofVertex = { x: c.x, y: eaveY, z: c.z, u: hl / tile, v: 0, color: eaveColor };
  const dEave: RoofVertex = { x: d.x, y: eaveY, z: d.z, u: -hl / tile, v: 0, color: eaveColor };
  const r0Ridge: RoofVertex = { x: r0.x, y: ridgeY, z: r0.z, u: -ridgeHalf / tile, v: slopeV, color: ridgeColor };
  const r1Ridge: RoofVertex = { x: r1.x, y: ridgeY, z: r1.z, u: ridgeHalf / tile, v: slopeV, color: ridgeColor };
  addRoofQuad(pitchedAcc, aEave, bEave, r1Ridge, r0Ridge);
  addRoofQuad(pitchedAcc, cEave, dEave, r0Ridge, r1Ridge);
  addRoofTriangle(pitchedAcc, aEave, dEave, r0Ridge);
  addRoofTriangle(pitchedAcc, bEave, cEave, r1Ridge);
}

function addConcaveRoof(
  pitchedAcc: GeometryAccumulator,
  outer: readonly Point2[],
  holes: readonly (readonly Point2[])[],
  eaveY: number,
  roofLinear: RingColor,
): void {
  const crownY = eaveY + BC.CONCAVE_ROOF_CROWN_METERS;
  const tile = BC.ROOF_TEXTURE_TILE_METERS;
  const fasciaColor = scaleColor(roofLinear, BC.ROOF_FASCIA_DARKEN);
  const capColor = scaleColor(roofLinear, BC.ROOF_RIDGE_BRIGHTEN);
  let cumulative = 0;
  for (let index = 0; index < outer.length; index += 1) {
    const p0 = outer[index];
    const p1 = outer[(index + 1) % outer.length];
    if (p0 === undefined || p1 === undefined) {
      continue;
    }
    const dx = p1[0] - p0[0];
    const dz = p1[1] - p0[1];
    const length = Math.hypot(dx, dz);
    if (length < BC.MIN_EDGE_LENGTH_METERS) {
      continue;
    }
    const nx = -dz / length;
    const nz = dx / length;
    const shade = scaleColor(fasciaColor, facetShade(nx, nz));
    const u0 = cumulative / tile;
    const u1 = (cumulative + length) / tile;
    const vTop = BC.CONCAVE_ROOF_CROWN_METERS / tile;
    pitchedAcc.addVertex(p0[0], eaveY, p0[1], nx, 0, nz, u0, 0, shade);
    pitchedAcc.addVertex(p1[0], eaveY, p1[1], nx, 0, nz, u1, 0, shade);
    pitchedAcc.addVertex(p1[0], crownY, p1[1], nx, 0, nz, u1, vTop, shade);
    pitchedAcc.addVertex(p0[0], eaveY, p0[1], nx, 0, nz, u0, 0, shade);
    pitchedAcc.addVertex(p1[0], crownY, p1[1], nx, 0, nz, u1, vTop, shade);
    pitchedAcc.addVertex(p0[0], crownY, p0[1], nx, 0, nz, u0, vTop, shade);
    cumulative += length;
  }
  for (const triangle of triangulatePolygon(outer, holes)) {
    const [a, b, c] = triangle;
    const va = upwardVertex(a[0], crownY, a[1], a[0] / tile, a[1] / tile);
    const vb = upwardVertex(b[0], crownY, b[1], b[0] / tile, b[1] / tile);
    const vc = upwardVertex(c[0], crownY, c[1], c[0] / tile, c[1] / tile);
    addUpwardTriangle(pitchedAcc, va, vb, vc, capColor);
  }
}

function addFlatSatelliteRoof(
  flatAcc: GeometryAccumulator,
  wallsAcc: GeometryAccumulator,
  outer: readonly Point2[],
  holes: readonly (readonly Point2[])[],
  bounds: ChunkBoundsRect,
  eaveY: number,
  wallLinear: RingColor,
  archetype: BuildingArchetype,
): void {
  const spanX = bounds.maxX - bounds.minX;
  const spanZ = bounds.maxZ - bounds.minZ;
  const white: RingColor = { r: 1, g: 1, b: 1 };
  const toU = (x: number): number => (x - bounds.minX) / spanX;
  const toV = (z: number): number => 1 - (z - bounds.minZ) / spanZ;
  for (const triangle of triangulatePolygon(outer, holes)) {
    const [a, b, c] = triangle;
    const va = upwardVertex(a[0], eaveY, a[1], toU(a[0]), toV(a[1]));
    const vb = upwardVertex(b[0], eaveY, b[1], toU(b[0]), toV(b[1]));
    const vc = upwardVertex(c[0], eaveY, c[1], toU(c[0]), toV(c[1]));
    addUpwardTriangle(flatAcc, va, vb, vc, white);
  }
  addParapetRim(wallsAcc, outer, wallLinear, archetype, eaveY);
}

function hashStringXZ(value: string): number {
  let hash = 2_166_136_261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return hash >>> 0;
}

function hashUnit(value: string): number {
  return (hashStringXZ(value) % 10_000) / 10_000;
}

function segmentDistanceSq(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lengthSq = dx * dx + dz * dz;
  if (lengthSq <= Number.EPSILON) {
    return (px - ax) * (px - ax) + (pz - az) * (pz - az);
  }
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / lengthSq, 0, 1);
  const qx = ax + dx * t;
  const qz = az + dz * t;
  return (px - qx) * (px - qx) + (pz - qz) * (pz - qz);
}

function pointInRingXZ(x: number, z: number, ring: readonly Point2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const pi = ring[i];
    const pj = ring[j];
    if (pi === undefined || pj === undefined) {
      continue;
    }
    const crosses =
      pi[1] > z !== pj[1] > z &&
      x < ((pj[0] - pi[0]) * (z - pi[1])) / (pj[1] - pi[1]) + pi[0];
    if (crosses) {
      inside = !inside;
    }
  }
  return inside;
}

function ringEdgeDistance(x: number, z: number, ring: readonly Point2[]): number {
  let bestSq = Number.POSITIVE_INFINITY;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    if (a === undefined || b === undefined) {
      continue;
    }
    bestSq = Math.min(bestSq, segmentDistanceSq(x, z, a[0], a[1], b[0], b[1]));
  }
  return Math.sqrt(bestSq);
}

function isInsideSafeInterior(
  x: number,
  z: number,
  outer: readonly Point2[],
  holes: readonly (readonly Point2[])[],
  margin: number,
): boolean {
  if (!pointInRingXZ(x, z, outer) || ringEdgeDistance(x, z, outer) < margin) {
    return false;
  }
  for (const hole of holes) {
    if (pointInRingXZ(x, z, hole) || ringEdgeDistance(x, z, hole) < margin) {
      return false;
    }
  }
  return true;
}

function addRooftopBox(
  acc: GeometryAccumulator,
  centerX: number,
  centerZ: number,
  half: number,
  baseY: number,
  topY: number,
  color: RingColor,
): void {
  const tile = BC.ROOF_TEXTURE_TILE_METERS;
  const corners: readonly Point2[] = [
    [centerX - half, centerZ - half],
    [centerX - half, centerZ + half],
    [centerX + half, centerZ + half],
    [centerX + half, centerZ - half],
  ];
  let cumulative = 0;
  for (let index = 0; index < corners.length; index += 1) {
    const p0 = corners[index];
    const p1 = corners[(index + 1) % corners.length];
    if (p0 === undefined || p1 === undefined) {
      continue;
    }
    const dx = p1[0] - p0[0];
    const dz = p1[1] - p0[1];
    const length = Math.hypot(dx, dz);
    if (length < BC.MIN_EDGE_LENGTH_METERS) {
      continue;
    }
    let nx = -dz / length;
    let nz = dx / length;
    const midX = (p0[0] + p1[0]) / 2 - centerX;
    const midZ = (p0[1] + p1[1]) / 2 - centerZ;
    if (nx * midX + nz * midZ < 0) {
      nx = -nx;
      nz = -nz;
    }
    const shade = scaleColor(color, facetShade(nx, nz));
    const u0 = cumulative / tile;
    const u1 = (cumulative + length) / tile;
    const vTop = (topY - baseY) / tile;
    acc.addVertex(p0[0], baseY, p0[1], nx, 0, nz, u0, 0, shade);
    acc.addVertex(p1[0], baseY, p1[1], nx, 0, nz, u1, 0, shade);
    acc.addVertex(p1[0], topY, p1[1], nx, 0, nz, u1, vTop, shade);
    acc.addVertex(p0[0], baseY, p0[1], nx, 0, nz, u0, 0, shade);
    acc.addVertex(p1[0], topY, p1[1], nx, 0, nz, u1, vTop, shade);
    acc.addVertex(p0[0], topY, p0[1], nx, 0, nz, u0, vTop, shade);
    cumulative += length;
  }
  const topColor = scaleColor(color, BC.ROOF_RIDGE_BRIGHTEN);
  const a = upwardVertex(centerX - half, topY, centerZ - half, (centerX - half) / tile, (centerZ - half) / tile);
  const b = upwardVertex(centerX + half, topY, centerZ - half, (centerX + half) / tile, (centerZ - half) / tile);
  const c = upwardVertex(centerX + half, topY, centerZ + half, (centerX + half) / tile, (centerZ + half) / tile);
  const d = upwardVertex(centerX - half, topY, centerZ + half, (centerX - half) / tile, (centerZ + half) / tile);
  addUpwardQuad(acc, a, b, c, d, topColor);
}

function addRooftopDetails(
  acc: GeometryAccumulator,
  building: BakedBuilding,
  outer: readonly Point2[],
  holes: readonly (readonly Point2[])[],
  area: number,
  eaveY: number,
  wallLinear: RingColor,
): void {
  if (area < BC.ROOFTOP_MIN_AREA_SQ_M) {
    return;
  }
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (const point of outer) {
    minX = Math.min(minX, point[0]);
    maxX = Math.max(maxX, point[0]);
    minZ = Math.min(minZ, point[1]);
    maxZ = Math.max(maxZ, point[1]);
  }
  const spanX = maxX - minX;
  const spanZ = maxZ - minZ;
  if (spanX <= 0 || spanZ <= 0) {
    return;
  }
  const desired = 1 + (hashStringXZ(building.id) % BC.ROOFTOP_BOX_COUNT_MODULUS);
  const color = scaleColor(wallLinear, BC.ROOFTOP_SHADE_FACTOR);
  const placed: { readonly x: number; readonly z: number; readonly half: number }[] = [];
  const baseHalf = clamp(
    Math.min(spanX, spanZ) * BC.ROOFTOP_BOX_HALF_EXTENT_RATIO,
    BC.ROOFTOP_BOX_MIN_HALF_EXTENT_METERS,
    BC.ROOFTOP_BOX_MAX_HALF_EXTENT_METERS,
  );
  for (let attempt = 0; attempt < desired * 6 && placed.length < desired; attempt += 1) {
    const cx = minX + spanX * (0.15 + 0.7 * hashUnit(`${building.id}:roof-x:${attempt}`));
    const cz = minZ + spanZ * (0.15 + 0.7 * hashUnit(`${building.id}:roof-z:${attempt}`));
    const heightUnit = hashUnit(`${building.id}:roof-h:${attempt}`);
    const half = baseHalf * (0.75 + 0.4 * heightUnit);
    if (!isInsideSafeInterior(cx, cz, outer, holes, half + BC.ROOFTOP_BOX_INSET_METERS)) {
      continue;
    }
    let overlaps = false;
    for (const box of placed) {
      if (Math.hypot(cx - box.x, cz - box.z) < half + box.half + BC.ROOFTOP_BOX_SPACING_METERS) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) {
      continue;
    }
    const height =
      BC.ROOFTOP_BOX_MIN_HEIGHT_METERS +
      (BC.ROOFTOP_BOX_MAX_HEIGHT_METERS - BC.ROOFTOP_BOX_MIN_HEIGHT_METERS) * heightUnit;
    addRooftopBox(acc, cx, cz, half, eaveY, eaveY + height, color);
    placed.push({ x: cx, z: cz, half });
  }
}

export function buildChunkBuildingBatches(
  buildings: readonly BakedBuilding[],
  chunkBounds: ChunkBoundsRect,
  elevation?: ChunkElevationData,
  worldBounds?: ChunkBoundsRect,
): ChunkBuildingBatches {
  const walls = new GeometryAccumulator();
  const pitched = new GeometryAccumulator();
  const flat = new GeometryAccumulator();
  const buildingsByArchetype: Record<BuildingArchetype, number> = {
    residential_house: 0,
    commercial_strip: 0,
    commercial_large: 0,
    midrise_condo: 0,
  };
  let processed = 0;

  for (const building of buildings) {
    const outer = sanitizeRing(building.footprint, true);
    if (outer.length < 3) {
      continue;
    }
    const holes: Point2[][] = [];
    for (const hole of building.holes) {
      const sanitizedHole = sanitizeRing(hole, false);
      if (sanitizedHole.length >= 3) {
        holes.push(sanitizedHole);
      }
    }
    processed += 1;
    buildingsByArchetype[building.archetype] += 1;

    const isPitched = building.roofStyle === "gabled" || building.roofStyle === "hipped";
    const isLargeFlatArchetype =
      !isPitched &&
      (building.archetype === "commercial_large" || building.archetype === "midrise_condo");
    const groundElevation = building.baseElevationMeters;
    let minGroundElevation = groundElevation;
    if (elevation !== undefined && !isLargeFlatArchetype) {
      for (const point of outer) {
        const sampled = sampleElevation(elevation, chunkBounds, point[0], point[1]);
        if (sampled !== null) {
          minGroundElevation = Math.min(minGroundElevation, sampled);
        }
      }
    }
    const baseY = Math.min(groundElevation, minGroundElevation) - BC.FOUNDATION_SKIRT_METERS;
    const eaveY = groundElevation + building.heightMeters;
    const wallLinear = srgbToLinear(building.wallRgb);
    const roofLinear = srgbToLinear(building.roofRgb);

    const slices = buildWallSlices(building, building.archetype, baseY, groundElevation, eaveY);
    addWallRing(walls, outer, slices, wallLinear, groundElevation, eaveY);
    for (const hole of holes) {
      addWallRing(walls, hole, slices, wallLinear, groundElevation, eaveY);
    }

    if (isPitched) {
      const outerArea = Math.abs(signedAreaXZ(outer));
      const obb = computeObb(outer);
      const isRectangular =
        obb !== null &&
        obb.area > 0 &&
        holes.length === 0 &&
        outer.length <= BC.MAX_GABLE_VERTICES &&
        outerArea / obb.area >= BC.RECTANGULARITY_THRESHOLD;
      if (isRectangular && obb !== null) {
        if (building.roofStyle === "gabled") {
          addPitchedGableRoof(
            pitched,
            walls,
            obb,
            eaveY,
            groundElevation,
            wallLinear,
            roofLinear,
            building.archetype,
          );
        } else {
          addPitchedHipRoof(pitched, obb, eaveY, roofLinear);
        }
      } else {
        addConcaveRoof(pitched, outer, holes, eaveY, roofLinear);
      }
    } else {
      addFlatSatelliteRoof(
        flat,
        walls,
        outer,
        holes,
        worldBounds ?? chunkBounds,
        eaveY,
        wallLinear,
        building.archetype,
      );
      if (isLargeFlatArchetype) {
        addRooftopDetails(
          pitched,
          building,
          outer,
          holes,
          Math.abs(signedAreaXZ(outer)),
          eaveY,
          wallLinear,
        );
      }
    }
  }

  return {
    wallsGeometry: walls.toGeometry(),
    pitchedRoofsGeometry: pitched.toGeometry(),
    flatSatelliteRoofsGeometry: flat.toGeometry(),
    buildingCount: processed,
    buildingsByArchetype,
  };
}

export function createChunkBuildingMeshes(
  chunkId: string,
  batches: ChunkBuildingBatches,
  satelliteTexture: THREE.Texture,
  wallsMaterial: THREE.MeshStandardMaterial,
  pitchedRoofsMaterial: THREE.MeshStandardMaterial,
  sharedFlatRoofMaterial?: THREE.MeshStandardMaterial | null,
): ChunkBuildingMeshes {
  const group = new THREE.Group();
  group.name = `buildings-${chunkId}`;
  const geometries: THREE.BufferGeometry[] = [];
  let flatRoofMaterial: THREE.MeshStandardMaterial | null = null;
  if (
    batches.flatSatelliteRoofsGeometry !== null &&
    (sharedFlatRoofMaterial === undefined || sharedFlatRoofMaterial === null)
  ) {
    flatRoofMaterial = new THREE.MeshStandardMaterial({
      map: satelliteTexture,
      roughness: BC.FLAT_ROOFS_ROUGHNESS,
      metalness: BC.FLAT_ROOFS_METALNESS,
    });
    flatRoofMaterial.name = `flat-satellite-roof-material-${chunkId}`;
  }
  const flatMaterial: THREE.Material =
    sharedFlatRoofMaterial !== undefined && sharedFlatRoofMaterial !== null
      ? sharedFlatRoofMaterial
      : flatRoofMaterial ?? wallsMaterial;
  const addMesh = (geometry: THREE.BufferGeometry | null, material: THREE.Material, suffix: string): void => {
    if (geometry === null) {
      return;
    }
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `buildings-${chunkId}-${suffix}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = true;
    group.add(mesh);
    geometries.push(geometry);
  };
  addMesh(batches.wallsGeometry, wallsMaterial, "walls");
  addMesh(batches.pitchedRoofsGeometry, pitchedRoofsMaterial, "pitched-roofs");
  addMesh(batches.flatSatelliteRoofsGeometry, flatMaterial, "flat-satellite-roofs");
  return { group, geometries, flatRoofMaterial };
}
