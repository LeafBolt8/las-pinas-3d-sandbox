import * as THREE from "three";
import {
  ARCHETYPE_BAND_INDEX,
  BUILDING_CONSTANTS,
  LIGHTING_DEFAULTS,
} from "../constants/world";
import { trimSwatchUv } from "./facade-atlas";
import type { TrimSwatch } from "./facade-atlas";
import { PHILIPPINE_WALL_TONES, ROOF_WEATHERING_PALETTE } from "../constants/theme";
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
const UV_MARGIN = BC.FACADE_UV_MARGIN_PX / BC.FACADE_ATLAS_SIZE_PX;
const LIGHT_LENGTH = Math.hypot(LIGHTING_DEFAULTS.sunPosition.x, LIGHTING_DEFAULTS.sunPosition.z);
const LIGHT_X = LIGHT_LENGTH > 0 ? LIGHTING_DEFAULTS.sunPosition.x / LIGHT_LENGTH : 0;
const LIGHT_Z = LIGHT_LENGTH > 0 ? LIGHTING_DEFAULTS.sunPosition.z / LIGHT_LENGTH : 0;
const TRIM_WHITE: RingColor = { r: 1, g: 1, b: 1 };
const TRIM_VERTEX_SHADE = 0.92;
const TRIM_VERTEX_BRIGHT = 1.04;

function trimTint(shade: number): RingColor {
  return scaleColor(TRIM_WHITE, shade);
}

function trimFacetTint(nx: number, ny: number, nz: number): RingColor {
  if (ny < -0.5) {
    return trimTint(TRIM_VERTEX_SHADE * 0.86);
  }
  if (ny > 0.5) {
    return trimTint(TRIM_VERTEX_BRIGHT);
  }
  return scaleColor(TRIM_WHITE, TRIM_VERTEX_SHADE * facetShade(nx, nz));
}

interface TrimPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly u: number;
  readonly v: number;
  readonly color: RingColor;
}

function swatchVertex(
  x: number,
  y: number,
  z: number,
  swatch: TrimSwatch,
  tu: number,
  tv: number,
  tint: RingColor,
): TrimPoint {
  const rect = trimSwatchUv(swatch);
  return {
    x,
    y,
    z,
    u: rect[0] + (rect[2] - rect[0]) * clamp(tu, 0, 1),
    v: rect[1] + (rect[3] - rect[1]) * clamp(tv, 0, 1),
    color: tint,
  };
}

function addTrimTriangle(
  acc: GeometryAccumulator,
  a: TrimPoint,
  b: TrimPoint,
  c: TrimPoint,
  target: readonly [number, number, number],
): void {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const acx = c.x - a.x;
  const acy = c.y - a.y;
  const acz = c.z - a.z;
  const cx = aby * acz - abz * acy;
  const cy = abz * acx - abx * acz;
  const cz = abx * acy - aby * acx;
  const flip = cx * target[0] + cy * target[1] + cz * target[2] < 0;
  const normal = normalize3(target[0], target[1], target[2]);
  const second = flip ? c : b;
  const third = flip ? b : c;
  acc.addVertex(a.x, a.y, a.z, normal[0], normal[1], normal[2], a.u, a.v, a.color);
  acc.addVertex(second.x, second.y, second.z, normal[0], normal[1], normal[2], second.u, second.v, second.color);
  acc.addVertex(third.x, third.y, third.z, normal[0], normal[1], normal[2], third.u, third.v, third.color);
}

function addTrimQuad(
  acc: GeometryAccumulator,
  a: TrimPoint,
  b: TrimPoint,
  c: TrimPoint,
  d: TrimPoint,
  target: readonly [number, number, number],
): void {
  addTrimTriangle(acc, a, b, c, target);
  addTrimTriangle(acc, a, c, d, target);
}

function addSwatchQuad(
  acc: GeometryAccumulator,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
  d: readonly [number, number, number],
  target: readonly [number, number, number],
  swatch: TrimSwatch,
  tint: RingColor,
): void {
  addTrimQuad(
    acc,
    swatchVertex(a[0], a[1], a[2], swatch, 0, 0, tint),
    swatchVertex(b[0], b[1], b[2], swatch, 1, 0, tint),
    swatchVertex(c[0], c[1], c[2], swatch, 1, 1, tint),
    swatchVertex(d[0], d[1], d[2], swatch, 0, 1, tint),
    target,
  );
}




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

function blendColor(a: RingColor, b: RingColor, t: number): RingColor {
  const k = clamp(t, 0, 1);
  return {
    r: a.r + (b.r - a.r) * k,
    g: a.g + (b.g - a.g) * k,
    b: a.b + (b.b - a.b) * k,
  };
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
  // Canvas band 0 is the top strip of the 2048 px atlas.
  const bandSize = BC.FACADE_BAND_HEIGHT_PX / BC.FACADE_ATLAS_SIZE_PX;
  const vLow = 1 - (bandIndex + 1) * bandSize + UV_MARGIN;
  const vHigh = 1 - bandIndex * bandSize - UV_MARGIN;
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
    const isCondo = archetype === "midrise_condo" && stories > 1;
    const lobbySpan = bandSpan * BC.CONDO_LOBBY_BAND_FRACTION;
    let storyV0 = vLow;
    let storyV1 = vHigh;
    if (archetype === "commercial_strip" && story > 0) {
      storyV0 = vLow + bandSpan * BC.COMMERCIAL_STRIP_UPPER_BAND_FRACTION;
    } else if (isCondo && story === 0) {
      storyV1 = vLow + lobbySpan;
    } else if (isCondo) {
      storyV0 = vLow + lobbySpan;
    }
    slices.push({
      y0: groundElevation + story * storyHeight,
      y1: groundElevation + (story + 1) * storyHeight,
      v0: storyV0,
      v1: storyV1,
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
  groundElevation: number,
): void {
  const rect = trimSwatchUv("stucco");
  const uMid = (rect[0] + rect[2]) / 2;
  const ax = cornerA[0];
  const az = cornerA[1];
  const bx = cornerB[0];
  const bz = cornerB[1];
  const px = apex[0];
  const pz = apex[1];
  const edgeX = bx - ax;
  const edgeZ = bz - az;
  const apexRelX = px - ax;
  const apexRelY = ridgeY - eaveY;
  const apexRelZ = pz - az;
  let nx = -edgeZ * apexRelY;
  let ny = edgeZ * apexRelX - edgeX * apexRelZ;
  let nz = edgeX * apexRelY;
  let v1: readonly [number, number, number, number, number] = [bx, eaveY, bz, rect[2], rect[1]];
  let v2: readonly [number, number, number, number, number] = [px, ridgeY, pz, uMid, rect[3]];
  if (nx * outwardX + nz * outwardZ < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
    const swapped = v1;
    v1 = v2;
    v2 = swapped;
  }
  const normal = normalize3(nx, ny, nz);
  const baseColor = wallVertexColor(wallLinear, eaveY, groundElevation, ridgeY, normal[0], normal[2]);
  const apexColor = wallVertexColor(wallLinear, ridgeY, groundElevation, ridgeY, normal[0], normal[2]);
  acc.addVertex(ax, eaveY, az, normal[0], normal[1], normal[2], rect[0], rect[1], baseColor);
  acc.addVertex(v1[0], v1[1], v1[2], normal[0], normal[1], normal[2], v1[3], v1[4], baseColor);
  acc.addVertex(v2[0], v2[1], v2[2], normal[0], normal[1], normal[2], v2[3], v2[4], apexColor);
}

function addParapetRim(
  acc: GeometryAccumulator,
  outer: readonly Point2[],
  eaveY: number,
): void {
  const topY = eaveY + BC.PARAPET_HEIGHT_METERS;
  const copingHeight = BC.PARAPET_COPING_HEIGHT_METERS;
  const copingBottom = topY - copingHeight;
  const thickness = BC.PARAPET_THICKNESS_METERS;
  const overhang = BC.PARAPET_COPING_OVERHANG_METERS;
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
    const i0x = p0[0] - nx * thickness;
    const i0z = p0[1] - nz * thickness;
    const i1x = p1[0] - nx * thickness;
    const i1z = p1[1] - nz * thickness;
    const c0x = p0[0] + nx * overhang;
    const c0z = p0[1] + nz * overhang;
    const c1x = p1[0] + nx * overhang;
    const c1z = p1[1] + nz * overhang;
    const k0x = p0[0] - nx * (thickness + overhang);
    const k0z = p0[1] - nz * (thickness + overhang);
    const k1x = p1[0] - nx * (thickness + overhang);
    const k1z = p1[1] - nz * (thickness + overhang);
    const outward = trimFacetTint(nx, 0, nz);
    const inward = trimFacetTint(-nx, 0, -nz);
    const topTint = trimFacetTint(0, 1, 0);
    const downTint = trimFacetTint(0, -1, 0);
    // Parapet wall outer + inner faces (window-free concrete swatch).
    addSwatchQuad(acc, [p0[0], eaveY, p0[1]], [p1[0], eaveY, p1[1]], [p1[0], copingBottom, p1[1]], [p0[0], copingBottom, p0[1]], [nx, 0, nz], "concrete", outward);
    addSwatchQuad(acc, [i0x, eaveY, i0z], [i1x, copingBottom, i1z], [i1x, eaveY, i1z], [i0x, eaveY, i0z], [-nx, 0, -nz], "concrete", inward);
    // Overhanging coping cap: outer/inner fascia, top cap and underside lips.
    addSwatchQuad(acc, [c0x, copingBottom, c0z], [c1x, copingBottom, c1z], [c1x, topY, c1z], [c0x, topY, c0z], [nx, 0, nz], "concrete", outward);
    addSwatchQuad(acc, [k0x, copingBottom, k0z], [k1x, topY, k1z], [k1x, copingBottom, k1z], [k0x, copingBottom, k0z], [-nx, 0, -nz], "concrete", inward);
    addSwatchQuad(acc, [c0x, topY, c0z], [c1x, topY, c1z], [k1x, topY, k1z], [k0x, topY, k0z], [0, 1, 0], "concrete", topTint);
    addSwatchQuad(acc, [k0x, copingBottom, k0z], [k1x, copingBottom, k1z], [p1[0], copingBottom, p1[1]], [p0[0], copingBottom, p0[1]], [0, -1, 0], "soffit_dark", downTint);
    addSwatchQuad(acc, [i0x, copingBottom, i0z], [i1x, copingBottom, i1z], [c1x, copingBottom, c1z], [c0x, copingBottom, c0z], [0, -1, 0], "soffit_dark", downTint);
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

function addFasciaStrip(
  wallsAcc: GeometryAccumulator,
  topA: readonly [number, number, number],
  topB: readonly [number, number, number],
  nx: number,
  nz: number,
  swatch: TrimSwatch,
): void {
  const drop = BC.ROOF_FASCIA_DROP_METERS;
  const tint = trimFacetTint(nx, 0, nz);
  addSwatchQuad(
    wallsAcc,
    topA,
    topB,
    [topB[0], topB[1] - drop, topB[2]],
    [topA[0], topA[1] - drop, topA[2]],
    [nx, 0, nz],
    swatch,
    tint,
  );
}

function addSoffitQuad(
  wallsAcc: GeometryAccumulator,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
  d: readonly [number, number, number],
): void {
  addSwatchQuad(wallsAcc, a, b, c, d, [0, -1, 0], "soffit_dark", trimFacetTint(0, -1, 0));
}

function addRidgeCap(
  pitchedAcc: GeometryAccumulator,
  obb: Obb2D,
  startAlong: number,
  endAlong: number,
  ridgeY: number,
  roofLinear: RingColor,
): void {
  if (endAlong - startAlong < BC.MIN_ROOF_RIDGE_METERS) {
    return;
  }
  const tile = BC.ROOF_TEXTURE_TILE_METERS;
  const halfWidth = BC.ROOF_RIDGE_CAP_WIDTH_METERS / 2;
  const capTopY = ridgeY + BC.ROOF_RIDGE_CAP_HEIGHT_METERS;
  const capColor = scaleColor(roofLinear, BC.ROOF_RIDGE_BRIGHTEN * 0.92);
  const pointX = (along: number, across: number): number =>
    obb.centerX + obb.ux * along + obb.vx * across;
  const pointZ = (along: number, across: number): number =>
    obb.centerZ + obb.uz * along + obb.vz * across;
  const l0: RoofVertex = { x: pointX(startAlong, -halfWidth), y: ridgeY, z: pointZ(startAlong, -halfWidth), u: startAlong / tile, v: 0.4, color: capColor };
  const l1: RoofVertex = { x: pointX(endAlong, -halfWidth), y: ridgeY, z: pointZ(endAlong, -halfWidth), u: endAlong / tile, v: 0.4, color: capColor };
  const c0: RoofVertex = { x: pointX(startAlong, 0), y: capTopY, z: pointZ(startAlong, 0), u: startAlong / tile, v: 0.5, color: capColor };
  const c1: RoofVertex = { x: pointX(endAlong, 0), y: capTopY, z: pointZ(endAlong, 0), u: endAlong / tile, v: 0.5, color: capColor };
  const r0: RoofVertex = { x: pointX(startAlong, halfWidth), y: ridgeY, z: pointZ(startAlong, halfWidth), u: startAlong / tile, v: 0.6, color: capColor };
  const r1: RoofVertex = { x: pointX(endAlong, halfWidth), y: ridgeY, z: pointZ(endAlong, halfWidth), u: endAlong / tile, v: 0.6, color: capColor };
  addRoofQuad(pitchedAcc, l0, l1, c1, c0);
  addRoofQuad(pitchedAcc, c0, c1, r1, r0);
}

function addPitchedGableRoof(
  pitchedAcc: GeometryAccumulator,
  wallsAcc: GeometryAccumulator,
  obb: Obb2D,
  eaveY: number,
  groundElevation: number,
  wallLinear: RingColor,
  roofLinear: RingColor,
): void {
  const hl = obb.longSide / 2;
  const hs = obb.shortSide / 2;
  const ridgeHeight = clamp(obb.shortSide * BC.GABLE_SLOPE_RATIO, BC.MIN_ROOF_RIDGE_METERS, BC.MAX_GABLE_RIDGE_METERS);
  const ridgeY = eaveY + ridgeHeight;
  const tile = BC.ROOF_TEXTURE_TILE_METERS;
  const overhang = BC.ROOF_EAVE_OVERHANG_METERS;
  const outHL = hl + overhang;
  const outHS = hs + overhang;
  const slope = ridgeHeight / hs;
  const outEaveY = eaveY - overhang * slope;
  const slopeV = Math.hypot(outHS, ridgeY - outEaveY) / tile;
  const eaveColor = scaleColor(roofLinear, BC.ROOF_EAVE_DARKEN);
  const ridgeColor = scaleColor(roofLinear, BC.ROOF_RIDGE_BRIGHTEN);
  const a = obbPoint(obb, -hl, -hs);
  const b = obbPoint(obb, hl, -hs);
  const c = obbPoint(obb, hl, hs);
  const d = obbPoint(obb, -hl, hs);
  const oa = obbPoint(obb, -outHL, -outHS);
  const ob = obbPoint(obb, outHL, -outHS);
  const oc = obbPoint(obb, outHL, outHS);
  const od = obbPoint(obb, -outHL, outHS);
  const rw0 = obbPoint(obb, -hl, 0);
  const rw1 = obbPoint(obb, hl, 0);
  const ro0 = obbPoint(obb, -outHL, 0);
  const ro1 = obbPoint(obb, outHL, 0);
  const oaEave: RoofVertex = { x: oa.x, y: outEaveY, z: oa.z, u: -outHL / tile, v: 0, color: eaveColor };
  const obEave: RoofVertex = { x: ob.x, y: outEaveY, z: ob.z, u: outHL / tile, v: 0, color: eaveColor };
  const ocEave: RoofVertex = { x: oc.x, y: outEaveY, z: oc.z, u: outHL / tile, v: 0, color: eaveColor };
  const odEave: RoofVertex = { x: od.x, y: outEaveY, z: od.z, u: -outHL / tile, v: 0, color: eaveColor };
  const r0Ridge: RoofVertex = { x: ro0.x, y: ridgeY, z: ro0.z, u: -outHL / tile, v: slopeV, color: ridgeColor };
  const r1Ridge: RoofVertex = { x: ro1.x, y: ridgeY, z: ro1.z, u: outHL / tile, v: slopeV, color: ridgeColor };
  addRoofQuad(pitchedAcc, oaEave, obEave, r1Ridge, r0Ridge);
  addRoofQuad(pitchedAcc, ocEave, odEave, r0Ridge, r1Ridge);
  // Window-free gable end walls stay on the wall footprint.
  addGableEndTriangle(wallsAcc, [a.x, a.z], [d.x, d.z], [rw0.x, rw0.z], eaveY, ridgeY, -obb.ux, -obb.uz, wallLinear, groundElevation);
  addGableEndTriangle(wallsAcc, [b.x, b.z], [c.x, c.z], [rw1.x, rw1.z], eaveY, ridgeY, obb.ux, obb.uz, wallLinear, groundElevation);
  // Perimeter fascia rim, closed underside soffit and raised ridge cap.
  addFasciaStrip(wallsAcc, [oa.x, outEaveY, oa.z], [ob.x, outEaveY, ob.z], -obb.vx, -obb.vz, "concrete");
  addFasciaStrip(wallsAcc, [od.x, outEaveY, od.z], [oc.x, outEaveY, oc.z], obb.vx, obb.vz, "concrete");
  addFasciaStrip(wallsAcc, [oa.x, outEaveY, oa.z], [ro0.x, ridgeY, ro0.z], -obb.ux, -obb.uz, "concrete");
  addFasciaStrip(wallsAcc, [ro0.x, ridgeY, ro0.z], [od.x, outEaveY, od.z], -obb.ux, -obb.uz, "concrete");
  addFasciaStrip(wallsAcc, [ro1.x, ridgeY, ro1.z], [ob.x, outEaveY, ob.z], obb.ux, obb.uz, "concrete");
  addFasciaStrip(wallsAcc, [oc.x, outEaveY, oc.z], [ro1.x, ridgeY, ro1.z], obb.ux, obb.uz, "concrete");
  addSoffitQuad(wallsAcc, [a.x, eaveY, a.z], [b.x, eaveY, b.z], [ob.x, outEaveY, ob.z], [oa.x, outEaveY, oa.z]);
  addSoffitQuad(wallsAcc, [c.x, eaveY, c.z], [d.x, eaveY, d.z], [od.x, outEaveY, od.z], [oc.x, outEaveY, oc.z]);
  addSoffitQuad(wallsAcc, [a.x, eaveY, a.z], [oa.x, outEaveY, oa.z], [ro0.x, ridgeY, ro0.z], [rw0.x, ridgeY, rw0.z]);
  addSoffitQuad(wallsAcc, [d.x, eaveY, d.z], [od.x, outEaveY, od.z], [ro0.x, ridgeY, ro0.z], [rw0.x, ridgeY, rw0.z]);
  addSoffitQuad(wallsAcc, [b.x, eaveY, b.z], [ob.x, outEaveY, ob.z], [ro1.x, ridgeY, ro1.z], [rw1.x, ridgeY, rw1.z]);
  addSoffitQuad(wallsAcc, [c.x, eaveY, c.z], [oc.x, outEaveY, oc.z], [ro1.x, ridgeY, ro1.z], [rw1.x, ridgeY, rw1.z]);
  addRidgeCap(pitchedAcc, obb, -outHL, outHL, ridgeY, roofLinear);
}

function addPitchedHipRoof(
  pitchedAcc: GeometryAccumulator,
  wallsAcc: GeometryAccumulator,
  obb: Obb2D,
  eaveY: number,
  roofLinear: RingColor,
): void {
  const hl = obb.longSide / 2;
  const hs = obb.shortSide / 2;
  const ridgeHeight = clamp(obb.shortSide * BC.GABLE_SLOPE_RATIO, BC.MIN_ROOF_RIDGE_METERS, BC.MAX_GABLE_RIDGE_METERS);
  const ridgeY = eaveY + ridgeHeight;
  const tile = BC.ROOF_TEXTURE_TILE_METERS;
  const overhang = BC.ROOF_EAVE_OVERHANG_METERS;
  const outHL = hl + overhang;
  const outHS = hs + overhang;
  const slope = ridgeHeight / hs;
  const outEaveY = eaveY - overhang * slope;
  const slopeV = Math.hypot(outHS, ridgeY - outEaveY) / tile;
  const inset = Math.min(obb.shortSide * BC.HIP_RIDGE_INSET_RATIO, obb.longSide * 0.35);
  const ridgeHalf = Math.max(outHL - inset, 0);
  const eaveColor = scaleColor(roofLinear, BC.ROOF_EAVE_DARKEN);
  const ridgeColor = scaleColor(roofLinear, BC.ROOF_RIDGE_BRIGHTEN);
  const a = obbPoint(obb, -hl, -hs);
  const b = obbPoint(obb, hl, -hs);
  const c = obbPoint(obb, hl, hs);
  const d = obbPoint(obb, -hl, hs);
  const oa = obbPoint(obb, -outHL, -outHS);
  const ob = obbPoint(obb, outHL, -outHS);
  const oc = obbPoint(obb, outHL, outHS);
  const od = obbPoint(obb, -outHL, outHS);
  const r0 = obbPoint(obb, -ridgeHalf, 0);
  const r1 = obbPoint(obb, ridgeHalf, 0);
  const oaEave: RoofVertex = { x: oa.x, y: outEaveY, z: oa.z, u: -outHL / tile, v: 0, color: eaveColor };
  const obEave: RoofVertex = { x: ob.x, y: outEaveY, z: ob.z, u: outHL / tile, v: 0, color: eaveColor };
  const ocEave: RoofVertex = { x: oc.x, y: outEaveY, z: oc.z, u: outHL / tile, v: 0, color: eaveColor };
  const odEave: RoofVertex = { x: od.x, y: outEaveY, z: od.z, u: -outHL / tile, v: 0, color: eaveColor };
  const r0Ridge: RoofVertex = { x: r0.x, y: ridgeY, z: r0.z, u: -ridgeHalf / tile, v: slopeV, color: ridgeColor };
  const r1Ridge: RoofVertex = { x: r1.x, y: ridgeY, z: r1.z, u: ridgeHalf / tile, v: slopeV, color: ridgeColor };
  addRoofQuad(pitchedAcc, oaEave, obEave, r1Ridge, r0Ridge);
  addRoofQuad(pitchedAcc, ocEave, odEave, r0Ridge, r1Ridge);
  addRoofTriangle(pitchedAcc, oaEave, odEave, r0Ridge);
  addRoofTriangle(pitchedAcc, obEave, ocEave, r1Ridge);
  // Perimeter fascia rim, closed underside soffit and raised ridge cap.
  addFasciaStrip(wallsAcc, [oa.x, outEaveY, oa.z], [ob.x, outEaveY, ob.z], -obb.vx, -obb.vz, "concrete");
  addFasciaStrip(wallsAcc, [ob.x, outEaveY, ob.z], [oc.x, outEaveY, oc.z], obb.ux, obb.uz, "concrete");
  addFasciaStrip(wallsAcc, [od.x, outEaveY, od.z], [oc.x, outEaveY, oc.z], obb.vx, obb.vz, "concrete");
  addFasciaStrip(wallsAcc, [oa.x, outEaveY, oa.z], [od.x, outEaveY, od.z], -obb.ux, -obb.uz, "concrete");
  addSoffitQuad(wallsAcc, [a.x, eaveY, a.z], [b.x, eaveY, b.z], [ob.x, outEaveY, ob.z], [oa.x, outEaveY, oa.z]);
  addSoffitQuad(wallsAcc, [b.x, eaveY, b.z], [c.x, eaveY, c.z], [oc.x, outEaveY, oc.z], [ob.x, outEaveY, ob.z]);
  addSoffitQuad(wallsAcc, [c.x, eaveY, c.z], [d.x, eaveY, d.z], [od.x, outEaveY, od.z], [oc.x, outEaveY, oc.z]);
  addSoffitQuad(wallsAcc, [d.x, eaveY, d.z], [a.x, eaveY, a.z], [oa.x, outEaveY, oa.z], [od.x, outEaveY, od.z]);
  addRidgeCap(pitchedAcc, obb, -ridgeHalf, ridgeHalf, ridgeY, roofLinear);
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

function addConcaveSoffit(
  wallsAcc: GeometryAccumulator,
  outer: readonly Point2[],
  eaveY: number,
): void {
  const overhang = BC.ROOF_EAVE_OVERHANG_METERS;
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
    addSoffitQuad(
      wallsAcc,
      [p0[0], eaveY, p0[1]],
      [p1[0], eaveY, p1[1]],
      [p1[0] + nx * overhang, eaveY, p1[1] + nz * overhang],
      [p0[0] + nx * overhang, eaveY, p0[1] + nz * overhang],
    );
  }
}

function addCommercialAwnings(
  wallsAcc: GeometryAccumulator,
  outer: readonly Point2[],
  groundElevation: number,
  eaveY: number,
  building: BakedBuilding,
): void {
  if (building.archetype !== "commercial_strip") {
    return;
  }
  const thickness = BC.COMMERCIAL_AWNING_THICKNESS_METERS;
  const awningY = groundElevation + BC.COMMERCIAL_AWNING_HEIGHT_METERS;
  if (
    building.heightMeters < BC.COMMERCIAL_AWNING_MIN_HEIGHT_METERS ||
    awningY + thickness > eaveY
  ) {
    return;
  }
  const topY = awningY + thickness;
  const overhang = BC.COMMERCIAL_AWNING_OVERHANG_METERS;
  for (let index = 0; index < outer.length; index += 1) {
    const p0 = outer[index];
    const p1 = outer[(index + 1) % outer.length];
    if (p0 === undefined || p1 === undefined) {
      continue;
    }
    const dx = p1[0] - p0[0];
    const dz = p1[1] - p0[1];
    const length = Math.hypot(dx, dz);
    if (length < BC.COMMERCIAL_AWNING_MIN_EDGE_METERS) {
      continue;
    }
    const nx = -dz / length;
    const nz = dx / length;
    const o0x = p0[0] + nx * overhang;
    const o0z = p0[1] + nz * overhang;
    const o1x = p1[0] + nx * overhang;
    const o1z = p1[1] + nz * overhang;
    const metalTint = trimFacetTint(0, 1, 0);
    const fasciaTint = trimFacetTint(nx, 0, nz);
    const downTint = trimFacetTint(0, -1, 0);
    addSwatchQuad(wallsAcc, [p0[0], topY, p0[1]], [p1[0], topY, p1[1]], [o1x, topY, o1z], [o0x, topY, o0z], [0, 1, 0], "hvac_metal", metalTint);
    addSwatchQuad(wallsAcc, [o0x, awningY, o0z], [o1x, awningY, o1z], [o1x, topY, o1z], [o0x, topY, o0z], [nx, 0, nz], "hvac_metal", fasciaTint);
    addSwatchQuad(wallsAcc, [p0[0], awningY, p0[1]], [p1[0], awningY, p1[1]], [o1x, awningY, o1z], [o0x, awningY, o0z], [0, -1, 0], "soffit_dark", downTint);
  }
}

function addFlatSatelliteRoof(
  flatAcc: GeometryAccumulator,
  wallsAcc: GeometryAccumulator,
  outer: readonly Point2[],
  holes: readonly (readonly Point2[])[],
  bounds: ChunkBoundsRect,
  eaveY: number,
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
  addParapetRim(wallsAcc, outer, eaveY);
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

function tintScale(color: RingColor, factor: number): RingColor {
  return scaleColor(color, factor);
}

function addSwatchTriangle(
  acc: GeometryAccumulator,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
  target: readonly [number, number, number],
  swatch: TrimSwatch,
  tint: RingColor,
): void {
  addTrimTriangle(
    acc,
    swatchVertex(a[0], a[1], a[2], swatch, 0, 0, tint),
    swatchVertex(b[0], b[1], b[2], swatch, 1, 0, tint),
    swatchVertex(c[0], c[1], c[2], swatch, 0.5, 1, tint),
    target,
  );
}

function addSwatchBox(
  acc: GeometryAccumulator,
  cx: number,
  cz: number,
  halfX: number,
  halfZ: number,
  baseY: number,
  topY: number,
  sideSwatch: TrimSwatch,
  topSwatch: TrimSwatch,
  factor: number,
): void {
  const x0 = cx - halfX;
  const x1 = cx + halfX;
  const z0 = cz - halfZ;
  const z1 = cz + halfZ;
  addSwatchQuad(acc, [x0, baseY, z0], [x1, baseY, z0], [x1, topY, z0], [x0, topY, z0], [0, 0, -1], sideSwatch, tintScale(trimFacetTint(0, 0, -1), factor));
  addSwatchQuad(acc, [x1, baseY, z0], [x1, baseY, z1], [x1, topY, z1], [x1, topY, z0], [1, 0, 0], sideSwatch, tintScale(trimFacetTint(1, 0, 0), factor));
  addSwatchQuad(acc, [x1, baseY, z1], [x0, baseY, z1], [x0, topY, z1], [x1, topY, z1], [0, 0, 1], sideSwatch, tintScale(trimFacetTint(0, 0, 1), factor));
  addSwatchQuad(acc, [x0, baseY, z1], [x0, baseY, z0], [x0, topY, z0], [x0, topY, z1], [-1, 0, 0], sideSwatch, tintScale(trimFacetTint(-1, 0, 0), factor));
  addSwatchQuad(acc, [x0, topY, z0], [x1, topY, z0], [x1, topY, z1], [x0, topY, z1], [0, 1, 0], topSwatch, tintScale(trimFacetTint(0, 1, 0), factor));
}

function addSwatchCylinder(
  acc: GeometryAccumulator,
  cx: number,
  cz: number,
  radius: number,
  baseY: number,
  topY: number,
  sides: number,
  sideSwatch: TrimSwatch,
  capSwatch: TrimSwatch,
  factor: number,
): void {
  const count = Math.max(3, Math.round(sides));
  for (let index = 0; index < count; index += 1) {
    const a0 = (index / count) * Math.PI * 2;
    const a1 = ((index + 1) / count) * Math.PI * 2;
    const x0 = cx + Math.cos(a0) * radius;
    const z0 = cz + Math.sin(a0) * radius;
    const x1 = cx + Math.cos(a1) * radius;
    const z1 = cz + Math.sin(a1) * radius;
    const mid = (a0 + a1) / 2;
    const nx = Math.cos(mid);
    const nz = Math.sin(mid);
    const tint = tintScale(trimFacetTint(nx, 0, nz), factor);
    addSwatchQuad(acc, [x0, baseY, z0], [x1, baseY, z1], [x1, topY, z1], [x0, topY, z0], [nx, 0, nz], sideSwatch, tint);
    addSwatchTriangle(acc, [cx, topY, cz], [x0, topY, z0], [x1, topY, z1], [0, 1, 0], capSwatch, tintScale(trimFacetTint(0, 1, 0), factor));
  }
}

function addMechanicalScreen(
  acc: GeometryAccumulator,
  cx: number,
  cz: number,
  halfX: number,
  halfZ: number,
  baseY: number,
  height: number,
  factor: number,
): void {
  const slab = 0.24;
  addSwatchBox(acc, cx, cz - halfZ, halfX, slab, baseY, baseY + height, "concrete", "concrete", factor);
  addSwatchBox(acc, cx, cz + halfZ, halfX, slab, baseY, baseY + height, "concrete", "concrete", factor);
  addSwatchBox(acc, cx - halfX, cz, slab, halfZ, baseY, baseY + height, "concrete", "concrete", factor);
  addSwatchBox(acc, cx + halfX, cz, slab, halfZ, baseY, baseY + height, "concrete", "concrete", factor);
}

interface RooftopFootprint {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly spanX: number;
  readonly spanZ: number;
}

function computeRooftopFootprint(outer: readonly Point2[]): RooftopFootprint | null {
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
    return null;
  }
  return { minX, maxX, minZ, maxZ, spanX, spanZ };
}

function addRooftopMechClusters(
  acc: GeometryAccumulator,
  building: BakedBuilding,
  outer: readonly Point2[],
  holes: readonly (readonly Point2[])[],
  area: number,
  footprint: RooftopFootprint,
  eaveY: number,
): void {
  if (area < BC.MALL_MECH_MIN_AREA_SQM) {
    return;
  }
  const avoidSolar = area >= BC.MALL_MECH_SOLAR_AVOID_AREA_SQM;
  const desired = clamp(
    BC.MALL_MECH_MIN_CLUSTERS + Math.floor(area / 3500) + Math.floor(hashUnit(`${building.id}:mall-count`) * 2),
    BC.MALL_MECH_MIN_CLUSTERS,
    BC.MALL_MECH_MAX_CLUSTERS,
  );
  const placed: { x: number; z: number; r: number }[] = [];
  for (let attempt = 0; attempt < desired * 14 && placed.length < desired; attempt += 1) {
    const cx = footprint.minX + footprint.spanX * (0.06 + 0.88 * hashUnit(`${building.id}:mall-x:${attempt}`));
    const cz = footprint.minZ + footprint.spanZ * (0.06 + 0.88 * hashUnit(`${building.id}:mall-z:${attempt}`));
    const kind = Math.floor(hashUnit(`${building.id}:mall-kind:${attempt}`) * 4);
    const unitUnit = hashUnit(`${building.id}:mall-size:${attempt}`);
    const heightUnit = hashUnit(`${building.id}:mall-h:${attempt}`);
    let halfX = BC.MALL_MECH_UNIT_MIN_HALF_METERS + (BC.MALL_MECH_UNIT_MAX_HALF_METERS - BC.MALL_MECH_UNIT_MIN_HALF_METERS) * unitUnit;
    let halfZ = halfX * 0.8;
    let height = BC.MALL_MECH_CHILLER_HEIGHT_MIN + (BC.MALL_MECH_CHILLER_HEIGHT_MAX - BC.MALL_MECH_CHILLER_HEIGHT_MIN) * heightUnit;
    let sideSwatch: TrimSwatch = "hvac_metal";
    let topSwatch: TrimSwatch = "soffit_dark";
    if (kind === 1) {
      halfX = BC.MALL_MECH_UNIT_MIN_HALF_METERS;
      halfZ = BC.MALL_MECH_UNIT_MIN_HALF_METERS * 0.85;
      height = BC.MALL_MECH_CHILLER_HEIGHT_MIN;
      sideSwatch = "concrete";
      topSwatch = "concrete";
    } else if (kind === 2) {
      halfX = BC.MALL_MECH_BULKHEAD_MIN_HALF_METERS + (BC.MALL_MECH_BULKHEAD_MAX_HALF_METERS - BC.MALL_MECH_BULKHEAD_MIN_HALF_METERS) * unitUnit;
      halfZ = halfX * 0.85;
      height = BC.MALL_MECH_BULKHEAD_HEIGHT_MIN + (BC.MALL_MECH_BULKHEAD_HEIGHT_MAX - BC.MALL_MECH_BULKHEAD_HEIGHT_MIN) * heightUnit;
      sideSwatch = "concrete";
      topSwatch = "concrete";
    } else if (kind === 3) {
      halfX = BC.MALL_MECH_VENT_HALF_METERS;
      halfZ = BC.MALL_MECH_VENT_HALF_METERS;
      height = BC.MALL_MECH_VENT_HEIGHT_MIN + (BC.MALL_MECH_VENT_HEIGHT_MAX - BC.MALL_MECH_VENT_HEIGHT_MIN) * heightUnit;
    }
    const clearance = Math.hypot(halfX, halfZ) + BC.ROOFTOP_BOX_SPACING_METERS;
    if (avoidSolar) {
      const edgeDistance = ringEdgeDistance(cx, cz, outer);
      if (edgeDistance < BC.MALL_MECH_EDGE_MIN_METERS || edgeDistance > BC.MALL_MECH_EDGE_MAX_METERS) {
        continue;
      }
      if (!pointInRingXZ(cx, cz, outer)) {
        continue;
      }
      let blockedHole = false;
      for (const hole of holes) {
        if (pointInRingXZ(cx, cz, hole) || ringEdgeDistance(cx, cz, hole) < clearance) {
          blockedHole = true;
          break;
        }
      }
      if (blockedHole) {
        continue;
      }
    } else if (!isInsideSafeInterior(cx, cz, outer, holes, clearance)) {
      continue;
    }
    let overlaps = false;
    for (const box of placed) {
      if (Math.hypot(cx - box.x, cz - box.z) < clearance + box.r) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) {
      continue;
    }
    if (kind === 1) {
      addMechanicalScreen(acc, cx, cz, halfX + 0.45, halfZ + 0.45, eaveY, 1.7, 0.98);
      addSwatchBox(acc, cx, cz, halfX * 0.62, halfZ * 0.62, eaveY, eaveY + 1.3, "hvac_metal", "soffit_dark", 0.96);
    } else {
      addSwatchBox(acc, cx, cz, halfX, halfZ, eaveY, eaveY + height, sideSwatch, topSwatch, 0.97);
    }
    placed.push({ x: cx, z: cz, r: clearance });
  }
}

function addCondoRooftop(
  acc: GeometryAccumulator,
  building: BakedBuilding,
  outer: readonly Point2[],
  holes: readonly (readonly Point2[])[],
  area: number,
  footprint: RooftopFootprint,
  eaveY: number,
): void {
  if (area < BC.CONDO_PENTHOUSE_MIN_AREA_SQM) {
    return;
  }
  const baseHalf = clamp(Math.min(footprint.spanX, footprint.spanZ) * 0.1, 2.2, 5.0);
  const halfX = baseHalf;
  const halfZ = baseHalf * 0.82;
  const centerMargin = Math.hypot(halfX, halfZ) + 2.2;
  let penthX = footprint.minX + footprint.spanX * 0.5;
  let penthZ = footprint.minZ + footprint.spanZ * 0.5;
  let found = false;
  for (let attempt = 0; attempt < 18 && !found; attempt += 1) {
    const ox = (hashUnit(`${building.id}:condo-px:${attempt}`) - 0.5) * footprint.spanX * 0.34;
    const oz = (hashUnit(`${building.id}:condo-pz:${attempt}`) - 0.5) * footprint.spanZ * 0.34;
    const cx = footprint.minX + footprint.spanX * 0.5 + ox;
    const cz = footprint.minZ + footprint.spanZ * 0.5 + oz;
    if (isInsideSafeInterior(cx, cz, outer, holes, centerMargin)) {
      penthX = cx;
      penthZ = cz;
      found = true;
    }
  }
  if (!found) {
    return;
  }
  const heightUnit = hashUnit(`${building.id}:condo-ph`);
  const baseHeight = BC.CONDO_PENTHOUSE_HEIGHT_MIN + (BC.CONDO_PENTHOUSE_HEIGHT_MAX - BC.CONDO_PENTHOUSE_HEIGHT_MIN) * heightUnit;
  addSwatchBox(acc, penthX, penthZ, halfX, halfZ, eaveY, eaveY + baseHeight, "concrete", "concrete", 0.98);
  const upperHalfX = halfX * 0.58;
  const upperHalfZ = halfZ * 0.58;
  addSwatchBox(acc, penthX, penthZ, upperHalfX, upperHalfZ, eaveY + baseHeight, eaveY + baseHeight + BC.CONDO_UPPER_TIER_HEIGHT_METERS, "concrete", "soffit_dark", 0.96);
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const angle = hashUnit(`${building.id}:condo-screen-angle:${attempt}`) * Math.PI * 2;
    const screenX = penthX + Math.cos(angle) * (halfX + 4.2);
    const screenZ = penthZ + Math.sin(angle) * (halfZ + 4.2);
    if (isInsideSafeInterior(screenX, screenZ, outer, holes, 3.0) && Math.hypot(screenX - penthX, screenZ - penthZ) > halfX + 2.6) {
      addMechanicalScreen(acc, screenX, screenZ, 1.9, 1.4, eaveY, 1.8, 0.98);
      break;
    }
  }
  const placed: { x: number; z: number; r: number }[] = [{ x: penthX, z: penthZ, r: Math.hypot(halfX, halfZ) + 0.9 }];
  for (let tank = 0; tank < BC.CONDO_TANK_COUNT; tank += 1) {
    const tankUnit = hashUnit(`${building.id}:condo-tank:${tank}`);
    const radius = BC.CONDO_WATER_TANK_RADIUS_MIN + (BC.CONDO_WATER_TANK_RADIUS_MAX - BC.CONDO_WATER_TANK_RADIUS_MIN) * tankUnit;
    const tankHeight = BC.CONDO_WATER_TANK_HEIGHT_MIN + (BC.CONDO_WATER_TANK_HEIGHT_MAX - BC.CONDO_WATER_TANK_HEIGHT_MIN) * hashUnit(`${building.id}:condo-tank-h:${tank}`);
    let placedTank = false;
    for (let attempt = 0; attempt < 16 && !placedTank; attempt += 1) {
      const angle = ((tank + 0.5) / BC.CONDO_TANK_COUNT) * Math.PI * 2 + attempt * 0.9 + hashUnit(`${building.id}:condo-tank-a:${tank}`) * Math.PI;
      const dist = Math.max(halfX, halfZ) + radius + 1.6 + (attempt % 4) * 1.1;
      const tx = penthX + Math.cos(angle) * dist;
      const tz = penthZ + Math.sin(angle) * dist;
      if (!isInsideSafeInterior(tx, tz, outer, holes, radius + 1.8)) {
        continue;
      }
      let overlaps = false;
      for (const item of placed) {
        if (Math.hypot(tx - item.x, tz - item.z) < radius + item.r) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) {
        continue;
      }
      addSwatchCylinder(acc, tx, tz, radius, eaveY, eaveY + tankHeight, BC.CONDO_WATER_TANK_SIDES, "hvac_metal", "soffit_dark", 0.97);
      placed.push({ x: tx, z: tz, r: radius + 0.8 });
      placedTank = true;
    }
  }
}

function addRooftopDetails(
  acc: GeometryAccumulator,
  building: BakedBuilding,
  outer: readonly Point2[],
  holes: readonly (readonly Point2[])[],
  area: number,
  eaveY: number,
): void {
  const footprint = computeRooftopFootprint(outer);
  if (footprint === null) {
    return;
  }
  if (building.archetype === "midrise_condo") {
    addCondoRooftop(acc, building, outer, holes, area, footprint, eaveY);
    return;
  }
  addRooftopMechClusters(acc, building, outer, holes, area, footprint, eaveY);
}

function rectangularObbFor(
  outer: readonly Point2[],
  holes: readonly (readonly Point2[])[],
): Obb2D | null {
  if (holes.length > 0 || outer.length > BC.MAX_GABLE_VERTICES) {
    return null;
  }
  const obb = computeObb(outer);
  if (obb === null || obb.area <= 0) {
    return null;
  }
  const outerArea = Math.abs(signedAreaXZ(outer));
  if (outerArea / obb.area < BC.RECTANGULARITY_THRESHOLD) {
    return null;
  }
  return obb;
}

function resolvePitchedStyle(building: BakedBuilding): "gabled" | "hipped" | null {
  const variant = building.roofVariant;
  if (variant === "gabled") {
    return "gabled";
  }
  if (variant === "hipped") {
    return "hipped";
  }
  if (variant === "multi_wing") {
    if (building.roofStyle === "gabled") {
      return "gabled";
    }
    if (building.roofStyle === "hipped") {
      return "hipped";
    }
    return null;
  }
  if (variant === "flat_deck" || variant === "warehouse_bay" || variant === "shed") {
    return null;
  }
  if (building.roofStyle === "gabled" || building.roofStyle === "hipped") {
    return building.roofStyle;
  }
  return null;
}

function resolveWallLinear(building: BakedBuilding): RingColor {
  const baked = srgbToLinear(building.wallRgb);
  if (building.archetype === "midrise_condo") {
    if (building.wallTone !== undefined) {
      const cream = srgbToLinear(PHILIPPINE_WALL_TONES.warm_cream);
      return blendColor(baked, cream, 0.4);
    }
    return applyBuildingTint(baked, building);
  }
  if (building.wallTone !== undefined) {
    const tone = srgbToLinear(PHILIPPINE_WALL_TONES[building.wallTone]);
    return applyBuildingTint(tone, building);
  }
  return applyBuildingTint(baked, building);
}

function applyRoofCondition(base: RingColor, building: BakedBuilding): RingColor {
  const condition = building.roofCondition;
  if (condition === undefined || condition === "fresh") {
    return base;
  }
  if (condition === "weathered") {
    const patina = srgbToLinear(ROOF_WEATHERING_PALETTE.oxidizedPatina);
    return blendColor(scaleColor(base, 0.78), patina, 0.22);
  }
  const rust = srgbToLinear(ROOF_WEATHERING_PALETTE.rustSienna);
  const darkRust = srgbToLinear(ROOF_WEATHERING_PALETTE.rustBrown);
  const baseRust = blendColor(base, rust, 0.62);
  return blendColor(scaleColor(baseRust, 0.82), darkRust, 0.25);
}

function addWarehouseBayRoof(
  pitchedAcc: GeometryAccumulator,
  wallsAcc: GeometryAccumulator,
  obb: Obb2D,
  eaveY: number,
  groundElevation: number,
  wallLinear: RingColor,
  roofLinear: RingColor,
): void {
  const hl = obb.longSide / 2;
  const hs = obb.shortSide / 2;
  const bayCount = clamp(Math.round(obb.shortSide / 10), 2, 4);
  const baySpan = obb.shortSide / bayCount;
  const ridgeHeight = clamp(Math.min(baySpan * 0.26, obb.shortSide * 0.12), 1.2, 2.8);
  const ridgeY = eaveY + ridgeHeight;
  const tile = BC.ROOF_TEXTURE_TILE_METERS;
  const overhang = BC.ROOF_EAVE_OVERHANG_METERS;
  const outHL = hl + overhang;
  const eaveColor = scaleColor(roofLinear, BC.ROOF_EAVE_DARKEN);
  const ridgeColor = scaleColor(roofLinear, BC.ROOF_RIDGE_BRIGHTEN);
  const slopeV = Math.hypot(baySpan / 2, ridgeHeight) / tile;
  for (let bay = 0; bay < bayCount; bay += 1) {
    const z0 = -hs + bay * baySpan;
    const z1 = z0 + baySpan;
    const zc = (z0 + z1) / 2;
    const eA = obbPoint(obb, -outHL, z0);
    const eB = obbPoint(obb, outHL, z0);
    const fA = obbPoint(obb, -outHL, z1);
    const fB = obbPoint(obb, outHL, z1);
    const rA = obbPoint(obb, -outHL, zc);
    const rB = obbPoint(obb, outHL, zc);
    const eAv: RoofVertex = { x: eA.x, y: eaveY, z: eA.z, u: -outHL / tile, v: 0, color: eaveColor };
    const eBv: RoofVertex = { x: eB.x, y: eaveY, z: eB.z, u: outHL / tile, v: 0, color: eaveColor };
    const fAv: RoofVertex = { x: fA.x, y: eaveY, z: fA.z, u: -outHL / tile, v: slopeV * 2, color: eaveColor };
    const fBv: RoofVertex = { x: fB.x, y: eaveY, z: fB.z, u: outHL / tile, v: slopeV * 2, color: eaveColor };
    const rAv: RoofVertex = { x: rA.x, y: ridgeY, z: rA.z, u: -outHL / tile, v: slopeV, color: ridgeColor };
    const rBv: RoofVertex = { x: rB.x, y: ridgeY, z: rB.z, u: outHL / tile, v: slopeV, color: ridgeColor };
    addRoofQuad(pitchedAcc, eAv, eBv, rBv, rAv);
    addRoofQuad(pitchedAcc, rAv, rBv, fBv, fAv);
    // Close each bay's gable ends so the ridged roof reads as real metal sheds.
    const a0 = obbPoint(obb, -hl, z0);
    const a1 = obbPoint(obb, -hl, z1);
    const aApex = obbPoint(obb, -hl, zc);
    addGableEndTriangle(
      wallsAcc,
      [a0.x, a0.z],
      [a1.x, a1.z],
      [aApex.x, aApex.z],
      eaveY,
      ridgeY,
      -obb.ux,
      -obb.uz,
      wallLinear,
      groundElevation,
    );
    const b0 = obbPoint(obb, hl, z0);
    const b1 = obbPoint(obb, hl, z1);
    const bApex = obbPoint(obb, hl, zc);
    addGableEndTriangle(
      wallsAcc,
      [b0.x, b0.z],
      [b1.x, b1.z],
      [bApex.x, bApex.z],
      eaveY,
      ridgeY,
      obb.ux,
      obb.uz,
      wallLinear,
      groundElevation,
    );
  }
}

function addShedRoof(
  pitchedAcc: GeometryAccumulator,
  wallsAcc: GeometryAccumulator,
  obb: Obb2D,
  eaveY: number,
  groundElevation: number,
  wallLinear: RingColor,
  roofLinear: RingColor,
): void {
  const hl = obb.longSide / 2;
  const hs = obb.shortSide / 2;
  const rise = clamp(obb.shortSide * 0.16, 1.2, 2.6);
  const tile = BC.ROOF_TEXTURE_TILE_METERS;
  const overhang = BC.ROOF_EAVE_OVERHANG_METERS;
  const outHL = hl + overhang;
  const outHS = hs + overhang;
  const slope = rise / obb.shortSide;
  const lowY = eaveY - overhang * slope;
  const highY = eaveY + rise + overhang * slope;
  const eaveColor = scaleColor(roofLinear, BC.ROOF_EAVE_DARKEN);
  const ridgeColor = scaleColor(roofLinear, BC.ROOF_RIDGE_BRIGHTEN);
  const l0 = obbPoint(obb, -outHL, -outHS);
  const l1 = obbPoint(obb, outHL, -outHS);
  const h0 = obbPoint(obb, -outHL, outHS);
  const h1 = obbPoint(obb, outHL, outHS);
  const slopeV = Math.hypot(obb.shortSide + overhang * 2, highY - lowY) / tile;
  const l0v: RoofVertex = { x: l0.x, y: lowY, z: l0.z, u: -outHL / tile, v: 0, color: eaveColor };
  const l1v: RoofVertex = { x: l1.x, y: lowY, z: l1.z, u: outHL / tile, v: 0, color: eaveColor };
  const h0v: RoofVertex = { x: h0.x, y: highY, z: h0.z, u: -outHL / tile, v: slopeV, color: ridgeColor };
  const h1v: RoofVertex = { x: h1.x, y: highY, z: h1.z, u: outHL / tile, v: slopeV, color: ridgeColor };
  addRoofQuad(pitchedAcc, l0v, l1v, h1v, h0v);
  // Close the two wedge gable ends below the single slope.
  const a0 = obbPoint(obb, -hl, -hs);
  const a1 = obbPoint(obb, -hl, hs);
  const a2 = obbPoint(obb, -hl, hs);
  addGableEndTriangle(wallsAcc, [a0.x, a0.z], [a1.x, a1.z], [a2.x, a2.z], eaveY, eaveY + rise, -obb.ux, -obb.uz, wallLinear, groundElevation);
  const b0 = obbPoint(obb, hl, -hs);
  const b1 = obbPoint(obb, hl, hs);
  const b2 = obbPoint(obb, hl, hs);
  addGableEndTriangle(wallsAcc, [b0.x, b0.z], [b1.x, b1.z], [b2.x, b2.z], eaveY, eaveY + rise, obb.ux, obb.uz, wallLinear, groundElevation);
  addFasciaStrip(wallsAcc, [h0.x, highY, h0.z], [h1.x, highY, h1.z], obb.vx, obb.vz, "concrete");
  addFasciaStrip(wallsAcc, [l0.x, lowY, l0.z], [l1.x, lowY, l1.z], -obb.vx, -obb.vz, "concrete");
}

interface HardwareSpot {
  readonly x: number;
  readonly z: number;
}

function findHardwareSpot(
  building: BakedBuilding,
  outer: readonly Point2[],
  holes: readonly (readonly Point2[])[],
  footprint: RooftopFootprint,
  key: string,
  margin: number,
  placed: readonly { readonly x: number; readonly z: number; readonly r: number }[],
): HardwareSpot | null {
  for (let attempt = 0; attempt < 18; attempt += 1) {
    const cx = footprint.minX + footprint.spanX * (0.18 + 0.64 * hashUnit(`${building.id}:${key}:x:${attempt}`));
    const cz = footprint.minZ + footprint.spanZ * (0.18 + 0.64 * hashUnit(`${building.id}:${key}:z:${attempt}`));
    if (!isInsideSafeInterior(cx, cz, outer, holes, margin)) {
      continue;
    }
    if (placed.some((item) => Math.hypot(cx - item.x, cz - item.z) < margin + item.r)) {
      continue;
    }
    return { x: cx, z: cz };
  }
  const cx = footprint.minX + footprint.spanX * 0.5;
  const cz = footprint.minZ + footprint.spanZ * 0.5;
  if (
    isInsideSafeInterior(cx, cz, outer, holes, margin) &&
    !placed.some((item) => Math.hypot(cx - item.x, cz - item.z) < margin + item.r)
  ) {
    return { x: cx, z: cz };
  }
  return null;
}

function addRooftopHardware(
  wallsAcc: GeometryAccumulator,
  building: BakedBuilding,
  outer: readonly Point2[],
  holes: readonly (readonly Point2[])[],
  footprint: RooftopFootprint,
  deckY: number,
): void {
  const placed: { x: number; z: number; r: number }[] = [];
  if (building.hasRooftopWaterTank) {
    const radius = 1.0;
    const margin = radius + 0.75;
    const spot = findHardwareSpot(building, outer, holes, footprint, "tank", margin, placed);
    if (spot !== null) {
      const legBase = deckY + 0.04;
      const legTop = legBase + 0.38;
      const tankTop = legTop + 1.72;
      for (const sx of [-1, 1] as const) {
        addSwatchBox(
          wallsAcc,
          spot.x + sx * 0.52,
          spot.z,
          0.09,
          0.11,
          legBase,
          legTop,
          "concrete",
          "concrete",
          0.82,
        );
      }
      addSwatchCylinder(
        wallsAcc,
        spot.x,
        spot.z,
        radius,
        legTop,
        tankTop,
        8,
        "hvac_metal",
        "soffit_dark",
        0.96,
      );
      placed.push({ x: spot.x, z: spot.z, r: margin });
    }
  }
  if (building.hasSolarHeater) {
    const margin = 1.5;
    const spot = findHardwareSpot(building, outer, holes, footprint, "solar", margin, placed);
    if (spot !== null) {
      const halfX = 1.15;
      const halfZ = 0.78;
      const lowY = deckY + 0.14;
      const highY = deckY + 0.58;
      const panelTint = tintScale(trimFacetTint(0, 1, 0), 0.86);
      // Tilted dark collector panel on the roof deck.
      addSwatchQuad(
        wallsAcc,
        [spot.x - halfX, lowY, spot.z - halfZ],
        [spot.x + halfX, highY, spot.z - halfZ],
        [spot.x + halfX, highY, spot.z + halfZ],
        [spot.x - halfX, lowY, spot.z + halfZ],
        [0, 1, 0],
        "soffit_dark",
        panelTint,
      );
      for (const sz of [-1, 1] as const) {
        addSwatchBox(
          wallsAcc,
          spot.x + halfX - 0.18,
          spot.z + sz * (halfZ - 0.16),
          0.06,
          0.08,
          deckY + 0.02,
          highY - 0.04,
          "hvac_metal",
          "hvac_metal",
          0.84,
        );
      }
      placed.push({ x: spot.x, z: spot.z, r: margin });
    }
  }
}

function addFlatDeckRoof(
  wallsAcc: GeometryAccumulator,
  building: BakedBuilding,
  outer: readonly Point2[],
  holes: readonly (readonly Point2[])[],
  eaveY: number,
): void {
  const deckTint = tintScale(trimFacetTint(0, 1, 0), 0.74);
  for (const triangle of triangulatePolygon(outer, holes)) {
    const [a, b, c] = triangle;
    addSwatchTriangle(
      wallsAcc,
      [a[0], eaveY, a[1]],
      [b[0], eaveY, b[1]],
      [c[0], eaveY, c[1]],
      [0, 1, 0],
      "concrete",
      deckTint,
    );
  }
  addParapetRim(wallsAcc, outer, eaveY);
  const footprint = computeRooftopFootprint(outer);
  if (footprint === null) {
    return;
  }
  addRooftopHardware(wallsAcc, building, outer, holes, footprint, eaveY + 0.06);
}

function addPerimeterFenceHint(
  wallsAcc: GeometryAccumulator,
  building: BakedBuilding,
  outer: readonly Point2[],
  groundElevation: number,
  area: number,
): void {
  if (building.archetype !== "residential_house" || !building.hasPerimeterFence || area < 220) {
    return;
  }
  let bestIndex = -1;
  let bestLength = 0;
  for (let index = 0; index < outer.length; index += 1) {
    const p0 = outer[index];
    const p1 = outer[(index + 1) % outer.length];
    if (p0 === undefined || p1 === undefined) {
      continue;
    }
    const length = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    if (length > bestLength) {
      bestLength = length;
      bestIndex = index;
    }
  }
  if (bestIndex < 0 || bestLength < 8) {
    return;
  }
  const p0 = outer[bestIndex];
  const p1 = outer[(bestIndex + 1) % outer.length];
  if (p0 === undefined || p1 === undefined) {
    return;
  }
  const dx = (p1[0] - p0[0]) / bestLength;
  const dz = (p1[1] - p0[1]) / bestLength;
  const nx = -dz;
  const nz = dx;
  const offset = 0.5;
  const wallLength = Math.min(bestLength * 0.62, 14);
  const midAlong = bestLength * 0.5;
  const t0 = midAlong - wallLength / 2;
  const t1 = midAlong + wallLength / 2;
  const ax = p0[0] + dx * t0 + nx * offset;
  const az = p0[1] + dz * t0 + nz * offset;
  const bx = p0[0] + dx * t1 + nx * offset;
  const bz = p0[1] + dz * t1 + nz * offset;
  const thickness = 0.22;
  const ix = -nx * thickness;
  const iz = -nz * thickness;
  const baseY = groundElevation - 0.3;
  const topY = groundElevation + 0.95;
  addSwatchQuad(wallsAcc, [ax, baseY, az], [bx, baseY, bz], [bx, topY, bz], [ax, topY, az], [nx, 0, nz], "concrete", trimFacetTint(nx, 0, nz));
  addSwatchQuad(wallsAcc, [ax + ix, baseY, az + iz], [bx + ix, baseY, bz + iz], [bx + ix, topY, bz + iz], [ax + ix, topY, az + iz], [-nx, 0, -nz], "concrete", trimFacetTint(-nx, 0, -nz));
  addSwatchQuad(wallsAcc, [ax, topY, az], [bx, topY, bz], [bx + ix, topY, bz + iz], [ax + ix, topY, az + iz], [0, 1, 0], "concrete", trimFacetTint(0, 1, 0));
}

function applyBuildingTint(color: RingColor, building: BakedBuilding): RingColor {
  if (building.archetype !== "residential_house") {
    return color;
  }
  const lum = 1 + (hashUnit(`${building.id}:lum`) - 0.5) * 2 * BC.HOUSE_TINT_LUMINANCE_SWING;
  const warm = (hashUnit(`${building.id}:warm`) - 0.5) * 2 * BC.HOUSE_TINT_WARM_SWING;
  return {
    r: color.r * lum * (1 + warm),
    g: color.g * lum,
    b: color.b * lum * (1 - warm),
  };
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
    if (building.isFuelCanopy || building.isCoveredCourt) {
      // Landmark geometry comes from props.json via landmarks-v2.ts, never a thick V1 box.
      continue;
    }

    const pitchedStyle = resolvePitchedStyle(building);
    const isPitched = pitchedStyle !== null;
    const isFlatDeck = building.roofVariant === "flat_deck";
    const isLargeFlatArchetype =
      !isPitched &&
      !isFlatDeck &&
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
    const wallLinear = resolveWallLinear(building);
    const roofLinear = applyRoofCondition(
      applyBuildingTint(srgbToLinear(building.roofRgb), building),
      building,
    );
    const area = Math.abs(signedAreaXZ(outer));

    const slices = buildWallSlices(building, building.archetype, baseY, groundElevation, eaveY);
    addWallRing(walls, outer, slices, wallLinear, groundElevation, eaveY);
    for (const hole of holes) {
      addWallRing(walls, hole, slices, wallLinear, groundElevation, eaveY);
    }

    let roofHandled = false;
    if (isFlatDeck) {
      addFlatDeckRoof(walls, building, outer, holes, eaveY);
      roofHandled = true;
    } else if (building.roofVariant === "warehouse_bay") {
      const warehouseObb = rectangularObbFor(outer, holes);
      if (warehouseObb !== null) {
        addWarehouseBayRoof(pitched, walls, warehouseObb, eaveY, groundElevation, wallLinear, roofLinear);
        roofHandled = true;
      }
    } else if (building.roofVariant === "shed") {
      const shedObb = rectangularObbFor(outer, holes);
      if (shedObb !== null) {
        addShedRoof(pitched, walls, shedObb, eaveY, groundElevation, wallLinear, roofLinear);
        roofHandled = true;
      }
    }
    if (!roofHandled) {
      if (isPitched) {
        const obb = rectangularObbFor(outer, holes);
        if (obb !== null) {
          if (pitchedStyle === "gabled") {
            addPitchedGableRoof(
              pitched,
              walls,
              obb,
              eaveY,
              groundElevation,
              wallLinear,
              roofLinear,
            );
          } else {
            addPitchedHipRoof(pitched, walls, obb, eaveY, roofLinear);
          }
        } else {
          addConcaveRoof(pitched, outer, holes, eaveY, roofLinear);
          addConcaveSoffit(walls, outer, eaveY);
        }
      } else {
        addFlatSatelliteRoof(
          flat,
          walls,
          outer,
          holes,
          worldBounds ?? chunkBounds,
          eaveY,
        );
        if (isLargeFlatArchetype) {
          addRooftopDetails(pitched, building, outer, holes, area, eaveY);
        } else if (building.hasRooftopWaterTank || building.hasSolarHeater) {
          const footprint = computeRooftopFootprint(outer);
          if (footprint !== null) {
            addRooftopHardware(walls, building, outer, holes, footprint, eaveY + 0.05);
          }
        }
      }
    }
    addPerimeterFenceHint(walls, building, outer, groundElevation, area);
    addCommercialAwnings(walls, outer, groundElevation, eaveY, building);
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
