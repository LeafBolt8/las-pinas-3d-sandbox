import * as THREE from "three";
import { ROAD_RENDER_CONSTANTS } from "../constants/world";
import { ROAD_PALETTE, srgbTupleToLinear } from "../constants/theme";
import type {
  BakedCrosswalk,
  BakedParkingArea,
  BakedRoad,
  RgbTuple,
  RoadSurfaceTier,
} from "../../types/world";

const RC = ROAD_RENDER_CONSTANTS;

export interface RoadGeometryInput {
  readonly roads: readonly BakedRoad[];
  readonly crosswalks?: readonly BakedCrosswalk[];
  readonly parkingAreas?: readonly BakedParkingArea[];
  readonly sampleElevation?: (x: number, z: number) => number;
}

export interface RoadTextureSet {
  readonly map: THREE.Texture;
  readonly roughnessMap: THREE.Texture;
}

export interface RoadGroupResult {
  readonly group: THREE.Group;
  readonly meshes: readonly THREE.Mesh[];
  readonly materials: readonly THREE.Material[];
  readonly textures: readonly THREE.Texture[];
  readonly dispose: () => void;
}

interface CanvasPair {
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function rgba(color: RgbTuple, alpha = 1): string {
  return `rgba(${Math.round(color[0])}, ${Math.round(color[1])}, ${Math.round(color[2])}, ${alpha})`;
}

function gray(value: number): string {
  const channel = Math.round(clamp(value, 0, 1) * 255);
  return `rgb(${channel}, ${channel}, ${channel})`;
}

function linearColor(tuple: RgbTuple): THREE.Color {
  const linear = srgbTupleToLinear(tuple);
  return new THREE.Color().setRGB(linear.r, linear.g, linear.b);
}

function createCanvas2D(width: number, height: number): CanvasPair | null {
  if (typeof document === "undefined") {
    return null;
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (context === null) {
    return null;
  }
  return { canvas, context };
}

function fillRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  color: RgbTuple,
  alpha = 1,
): void {
  ctx.fillStyle = rgba(color, alpha);
  ctx.fillRect(x, y, width, height);
}

function fillGrayRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  value: number,
  alpha = 1,
): void {
  ctx.fillStyle = gray(value);
  ctx.globalAlpha = alpha;
  ctx.fillRect(x, y, width, height);
  ctx.globalAlpha = 1;
}

function makeNoise(seed: number): () => number {
  let state = seed >>> 0;
  return (): number => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 4_294_967_296;
  };
}

function textureFromCanvas(
  canvas: HTMLCanvasElement,
  name: string,
  colorSpace: THREE.ColorSpace,
  wrapS: THREE.Wrapping,
): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.name = name;
  texture.colorSpace = colorSpace;
  texture.wrapS = wrapS;
  texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = RC.ROAD_TEXTURE_ANISOTROPY;
  texture.needsUpdate = true;
  return texture;
}

function fallbackTexture(color: RgbTuple, name: string, colorSpace: THREE.ColorSpace): THREE.DataTexture {
  const data = new Uint8Array([
    Math.round(color[0]),
    Math.round(color[1]),
    Math.round(color[2]),
    255,
  ]);
  const texture = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  texture.name = name;
  texture.colorSpace = colorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

function drawGrain(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  count: number,
  colors: readonly RgbTuple[],
  maxAlpha: number,
  random: () => number,
): void {
  for (let index = 0; index < count; index += 1) {
    const color = colors[index % colors.length] ?? ROAD_PALETTE.asphaltGrainDark;
    const px = random() * width;
    const py = random() * height;
    const size = 1 + random() * 2.5;
    fillRect(ctx, px, py, size, size, color, random() * maxAlpha);
  }
}

function drawRoughnessGrain(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  count: number,
  base: number,
  random: () => number,
): void {
  fillGrayRect(ctx, 0, 0, width, height, base);
  for (let index = 0; index < count; index += 1) {
    const px = random() * width;
    const py = random() * height;
    const value = base - 0.07 + random() * 0.14;
    fillGrayRect(ctx, px, py, 1 + random() * 2, 1 + random() * 2, value, 0.6);
  }
}

function drawDashedLine(
  ctx: CanvasRenderingContext2D,
  x: number,
  width: number,
  height: number,
  color: RgbTuple,
  dashHeight: number,
  gapHeight: number,
): void {
  for (let y = 0; y < height; y += dashHeight + gapHeight) {
    fillRect(ctx, x, y, width, dashHeight, color, 0.94);
  }
}

function drawLaneMarkings(
  map: CanvasRenderingContext2D,
  rough: CanvasRenderingContext2D,
  tier: RoadSurfaceTier,
  width: number,
  height: number,
): void {
  const white = ROAD_PALETTE.trafficWhite;
  const yellow = ROAD_PALETTE.trafficYellow;
  if (tier === "arterial_4lane") {
    // Edge lines.
    fillRect(map, 3, 0, 4, height, white, 0.94);
    fillRect(map, width - 7, 0, 4, height, white, 0.94);
    // Dashed inner lane dividers at 1/4 and 3/4 across.
    drawDashedLine(map, Math.round(width * 0.25) - 1, 3, height, white, height * 0.48, height * 0.52);
    drawDashedLine(map, Math.round(width * 0.75) - 1, 3, height, white, height * 0.48, height * 0.52);
    // Double solid yellow center line.
    fillRect(map, Math.round(width * 0.5) - 7, 0, 4, height, yellow, 0.96);
    fillRect(map, Math.round(width * 0.5) + 3, 0, 4, height, yellow, 0.96);
    fillGrayRect(rough, 3, 0, width - 6, height, 0.78, 0.35);
  } else if (tier === "collector_2lane") {
    fillRect(map, 3, 0, 4, height, white, 0.9);
    fillRect(map, width - 7, 0, 4, height, white, 0.9);
    drawDashedLine(map, Math.round(width * 0.5) - 2, 4, height, yellow, height * 0.42, height * 0.58);
  } else {
    // Quiet residential road: faint worn concrete edge lines only.
    fillRect(map, 2, 0, 3, height, white, 0.22);
    fillRect(map, width - 5, 0, 3, height, white, 0.22);
  }
  // Painted lines are slightly smoother than raw asphalt.
  fillGrayRect(rough, 0, 0, width, height, 0.82, 0.1);
}

export function createRoadTextureSet(tier: RoadSurfaceTier): RoadTextureSet {
  const width = RC.ROAD_TEXTURE_WIDTH_PX;
  const height = RC.ROAD_TEXTURE_HEIGHT_PX;
  const mapCanvas = createCanvas2D(width, height);
  const roughCanvas = createCanvas2D(width, height);
  const base =
    tier === "arterial_4lane"
      ? ROAD_PALETTE.arterialAsphalt
      : tier === "collector_2lane"
        ? ROAD_PALETTE.collectorAsphalt
        : ROAD_PALETTE.localAsphalt;
  if (mapCanvas === null || roughCanvas === null) {
    return {
      map: fallbackTexture(base, `road-map-${tier}`, THREE.SRGBColorSpace),
      roughnessMap: fallbackTexture([226, 226, 226], `road-roughness-${tier}`, THREE.NoColorSpace),
    };
  }
  const map = mapCanvas.context;
  const rough = roughCanvas.context;
  const seed = tier === "arterial_4lane" ? 0x41a1 : tier === "collector_2lane" ? 0x41a2 : 0x41a3;
  const random = makeNoise(seed);
  fillRect(map, 0, 0, width, height, base);
  drawGrain(
    map,
    width,
    height,
    2100,
    [ROAD_PALETTE.asphaltGrainDark, ROAD_PALETTE.asphaltGrainLight],
    0.22,
    random,
  );
  // Subtle longitudinal tire-wear bands around each lane center.
  const wearBands = tier === "arterial_4lane" ? [0.14, 0.36, 0.64, 0.86] : [0.3, 0.7];
  for (const position of wearBands) {
    const center = Math.round(width * position);
    fillRect(map, center - 9, 0, 18, height, ROAD_PALETTE.tireWear, 0.18);
    fillRect(map, center - 2, 0, 4, height, ROAD_PALETTE.asphaltGrainDark, 0.16);
  }
  if (tier === "local_2lane") {
    for (let patch = 0; patch < 16; patch += 1) {
      const px = random() * width;
      const py = random() * height;
      fillRect(map, px, py, 8 + random() * 24, 4 + random() * 14, ROAD_PALETTE.asphaltGrainDark, 0.08);
      fillRect(map, px, py, 8 + random() * 24, 4 + random() * 14, ROAD_PALETTE.asphaltGrainLight, 0.06);
    }
  }
  drawLaneMarkings(map, rough, tier, width, height);
  drawRoughnessGrain(rough, width, height, 1500, 0.88, random);
  // Re-apply subtle marking smoothness on top of roughness grain.
  drawLaneMarkings(mapCanvas.context, rough, tier, width, height);
  return {
    map: textureFromCanvas(
      mapCanvas.canvas,
      `road-map-${tier}`,
      THREE.SRGBColorSpace,
      THREE.ClampToEdgeWrapping,
    ),
    roughnessMap: textureFromCanvas(
      roughCanvas.canvas,
      `road-roughness-${tier}`,
      THREE.NoColorSpace,
      THREE.ClampToEdgeWrapping,
    ),
  };
}

export function createParkingTextureSet(): RoadTextureSet {
  const size = 256;
  const mapCanvas = createCanvas2D(size, size);
  const roughCanvas = createCanvas2D(size, size);
  const base = ROAD_PALETTE.parkingAsphalt;
  if (mapCanvas === null || roughCanvas === null) {
    return {
      map: fallbackTexture(base, "parking-map", THREE.SRGBColorSpace),
      roughnessMap: fallbackTexture([224, 224, 224], "parking-roughness", THREE.NoColorSpace),
    };
  }
  const map = mapCanvas.context;
  const rough = roughCanvas.context;
  const random = makeNoise(0x41b1);
  fillRect(map, 0, 0, size, size, base);
  drawGrain(map, size, size, 1200, [ROAD_PALETTE.asphaltGrainDark, ROAD_PALETTE.asphaltGrainLight], 0.2, random);
  // Stall divider lines perpendicular to the lot primary axis; lower band is drive aisle.
  for (const x of [32, 160]) {
    fillRect(map, x, 12, 5, 186, ROAD_PALETTE.parkingStripe, 0.92);
  }
  fillRect(map, 0, 198, size, 3, ROAD_PALETTE.parkingStripe, 0.55);
  drawRoughnessGrain(rough, size, size, 900, 0.88, random);
  fillGrayRect(rough, 32, 12, 5, 186, 0.78, 0.5);
  fillGrayRect(rough, 160, 12, 5, 186, 0.78, 0.5);
  return {
    map: textureFromCanvas(mapCanvas.canvas, "parking-map", THREE.SRGBColorSpace, THREE.RepeatWrapping),
    roughnessMap: textureFromCanvas(roughCanvas.canvas, "parking-roughness", THREE.NoColorSpace, THREE.RepeatWrapping),
  };
}

export function roadSurfaceTierForClass(roadClass: string): RoadSurfaceTier {
  if (roadClass === "trunk" || roadClass === "primary" || roadClass === "secondary") {
    return "arterial_4lane";
  }
  if (roadClass === "tertiary") {
    return "collector_2lane";
  }
  return "local_2lane";
}

interface CleanPoint {
  readonly x: number;
  readonly z: number;
  readonly y: number;
}

function cleanPolyline(
  points: readonly (readonly [number, number])[],
  elevations: readonly number[],
): CleanPoint[] {
  const result: CleanPoint[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index];
    if (point === undefined) {
      continue;
    }
    const x = point[0];
    const z = point[1];
    const y = elevations[index];
    if (
      typeof x !== "number" ||
      !Number.isFinite(x) ||
      typeof z !== "number" ||
      !Number.isFinite(z) ||
      typeof y !== "number" ||
      !Number.isFinite(y)
    ) {
      continue;
    }
    const previous = result[result.length - 1];
    if (previous !== undefined && Math.hypot(x - previous.x, z - previous.z) < RC.MIN_SEGMENT_METERS) {
      continue;
    }
    result.push({ x, z, y });
  }
  return result;
}

interface RibbonFrame {
  readonly point: CleanPoint;
  readonly nx: number;
  readonly nz: number;
  readonly miter: number;
  readonly distance: number;
}

function buildRibbonFrames(points: readonly CleanPoint[]): RibbonFrame[] | null {
  if (points.length < 2) {
    return null;
  }
  const segmentNormals: { nx: number; nz: number; length: number }[] = [];
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index];
    const b = points[index + 1];
    if (a === undefined || b === undefined) {
      return null;
    }
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const length = Math.hypot(dx, dz);
    if (length < RC.MIN_SEGMENT_METERS) {
      return null;
    }
    segmentNormals.push({ nx: -dz / length, nz: dx / length, length });
  }
  const frames: RibbonFrame[] = [];
  let distance = 0;
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index];
    if (point === undefined) {
      continue;
    }
    if (index > 0) {
      distance += segmentNormals[index - 1]?.length ?? 0;
    }
    let nx: number;
    let nz: number;
    let miter = 1;
    if (index === 0) {
      const first = segmentNormals[0];
      nx = first?.nx ?? 0;
      nz = first?.nz ?? 1;
    } else if (index === points.length - 1) {
      const last = segmentNormals[segmentNormals.length - 1];
      const lastNx = last?.nx ?? 0;
      const lastNz = last?.nz ?? 1;
      nx = lastNx;
      nz = lastNz;
    } else {
      const previous = segmentNormals[index - 1];
      const next = segmentNormals[index];
      if (previous === undefined || next === undefined) {
        return null;
      }
      const sx = previous.nx + next.nx;
      const sz = previous.nz + next.nz;
      const length = Math.hypot(sx, sz);
      if (length < 1e-6) {
        nx = next.nx;
        nz = next.nz;
      } else {
        nx = sx / length;
        nz = sz / length;
        const alignment = nx * next.nx + nz * next.nz;
        miter = clamp(1 / Math.max(alignment, 0.5), 1, RC.MiterLimit);
      }
    }
    frames.push({ point, nx, nz, miter, distance });
  }
  return frames;
}

class TexturedAccumulator {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly uvs: number[] = [];

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  addUpwardTriangle(
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
    uvA: readonly [number, number],
    uvB: readonly [number, number],
    uvC: readonly [number, number],
  ): void {
    const abx = b[0] - a[0];
    const abz = b[2] - a[2];
    const acx = c[0] - a[0];
    const acz = c[2] - a[2];
    const crossY = abz * acx - abx * acz;
    const second = crossY >= 0 ? b : c;
    const third = crossY >= 0 ? c : b;
    const uvSecond = crossY >= 0 ? uvB : uvC;
    const uvThird = crossY >= 0 ? uvC : uvB;
    this.positions.push(a[0], a[1], a[2], second[0], second[1], second[2], third[0], third[1], third[2]);
    this.normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    this.uvs.push(uvA[0], uvA[1], uvSecond[0], uvSecond[1], uvThird[0], uvThird[1]);
  }

  addUpwardQuad(
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
    d: readonly [number, number, number],
    uvA: readonly [number, number],
    uvB: readonly [number, number],
    uvC: readonly [number, number],
    uvD: readonly [number, number],
  ): void {
    this.addUpwardTriangle(a, b, c, uvA, uvB, uvC);
    this.addUpwardTriangle(a, c, d, uvA, uvC, uvD);
  }

  toGeometry(name: string): THREE.BufferGeometry | null {
    if (this.positions.length === 0) {
      return null;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.name = name;
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

class ConcreteAccumulator {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];

  addTriangle(
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
    normal: readonly [number, number, number],
  ): void {
    const abx = b[0] - a[0];
    const aby = b[1] - a[1];
    const abz = b[2] - a[2];
    const acx = c[0] - a[0];
    const acy = c[1] - a[1];
    const acz = c[2] - a[2];
    const cx = aby * acz - abz * acy;
    const cy = abz * acx - abx * acz;
    const cz = abx * acy - aby * acx;
    const flip = cx * normal[0] + cy * normal[1] + cz * normal[2] < 0;
    const second = flip ? c : b;
    const third = flip ? b : c;
    const length = Math.hypot(normal[0], normal[1], normal[2]) || 1;
    const nx = normal[0] / length;
    const ny = normal[1] / length;
    const nz = normal[2] / length;
    this.positions.push(
      a[0], a[1], a[2],
      second[0], second[1], second[2],
      third[0], third[1], third[2],
    );
    this.normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  }

  addQuad(
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
    d: readonly [number, number, number],
    normal: readonly [number, number, number],
  ): void {
    this.addTriangle(a, b, c, normal);
    this.addTriangle(a, c, d, normal);
  }

  addUpwardQuad(
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
    d: readonly [number, number, number],
  ): void {
    this.addQuad(a, b, c, d, [0, 1, 0]);
  }

  toGeometry(name: string): THREE.BufferGeometry | null {
    if (this.positions.length === 0) {
      return null;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.name = name;
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

export function buildRoadSurfaceGeometry(
  roads: readonly BakedRoad[],
  tier: RoadSurfaceTier,
): THREE.BufferGeometry | null {
  const accumulator = new TexturedAccumulator();
  const tile = RC.ROAD_TILE_LENGTH_METERS[tier];
  for (const road of roads) {
    if (roadSurfaceTierForClass(road.class) !== tier) {
      continue;
    }
    const width = Math.max(road.widthMeters, 1.5);
    const frames = buildRibbonFrames(cleanPolyline(road.points, road.elevationMeters));
    if (frames === null) {
      continue;
    }
    const halfWidth = width / 2;
    for (let index = 0; index < frames.length - 1; index += 1) {
      const a = frames[index];
      const b = frames[index + 1];
      if (a === undefined || b === undefined) {
        continue;
      }
      const aLeft: [number, number, number] = [
        a.point.x + a.nx * halfWidth * a.miter,
        a.point.y + RC.SURFACE_LIFT_METERS,
        a.point.z + a.nz * halfWidth * a.miter,
      ];
      const aRight: [number, number, number] = [
        a.point.x - a.nx * halfWidth * a.miter,
        a.point.y + RC.SURFACE_LIFT_METERS,
        a.point.z - a.nz * halfWidth * a.miter,
      ];
      const bLeft: [number, number, number] = [
        b.point.x + b.nx * halfWidth * b.miter,
        b.point.y + RC.SURFACE_LIFT_METERS,
        b.point.z + b.nz * halfWidth * b.miter,
      ];
      const bRight: [number, number, number] = [
        b.point.x - b.nx * halfWidth * b.miter,
        b.point.y + RC.SURFACE_LIFT_METERS,
        b.point.z - b.nz * halfWidth * b.miter,
      ];
      const v0 = a.distance / tile;
      const v1 = b.distance / tile;
      // u = across road width (0 right edge -> 1 left edge), v = meters along road.
      accumulator.addUpwardQuad(
        aRight,
        bRight,
        bLeft,
        aLeft,
        [0, v0],
        [0, v1],
        [1, v1],
        [1, v0],
      );
    }
  }
  return accumulator.toGeometry(`road-surface-${tier}`);
}

export function buildSidewalkMedianGeometry(
  roads: readonly BakedRoad[],
): THREE.BufferGeometry | null {
  const accumulator = new ConcreteAccumulator();
  const sidewalkWidth = RC.SIDEWALK_WIDTH_METERS;
  const sidewalkHeight = RC.SIDEWALK_HEIGHT_METERS;
  const medianHalf = RC.MEDIAN_WIDTH_METERS / 2;
  const medianHeight = RC.MEDIAN_HEIGHT_METERS;
  for (const road of roads) {
    if (!road.hasSidewalk && !road.hasMedian) {
      continue;
    }
    const frames = buildRibbonFrames(cleanPolyline(road.points, road.elevationMeters));
    if (frames === null) {
      continue;
    }
    const halfWidth = road.widthMeters / 2;
    for (let index = 0; index < frames.length - 1; index += 1) {
      const a = frames[index];
      const b = frames[index + 1];
      if (a === undefined || b === undefined) {
        continue;
      }
      if (road.hasSidewalk) {
        for (const side of [1, -1] as const) {
          const aInner = {
            x: a.point.x + a.nx * side * halfWidth * a.miter,
            z: a.point.z + a.nz * side * halfWidth * a.miter,
          };
          const bInner = {
            x: b.point.x + b.nx * side * halfWidth * b.miter,
            z: b.point.z + b.nz * side * halfWidth * b.miter,
          };
          const aOuter = {
            x: a.point.x + a.nx * side * (halfWidth + sidewalkWidth) * a.miter,
            z: a.point.z + a.nz * side * (halfWidth + sidewalkWidth) * a.miter,
          };
          const bOuter = {
            x: b.point.x + b.nx * side * (halfWidth + sidewalkWidth) * b.miter,
            z: b.point.z + b.nz * side * (halfWidth + sidewalkWidth) * b.miter,
          };
          const aTop = a.point.y + sidewalkHeight;
          const bTop = b.point.y + sidewalkHeight;
          // Top surface.
          accumulator.addUpwardQuad(
            [aInner.x, aTop, aInner.z],
            [bInner.x, bTop, bInner.z],
            [bOuter.x, bTop, bOuter.z],
            [aOuter.x, aTop, aOuter.z],
          );
          // Curb face toward the road.
          const midNx = -(a.nx + b.nx) / 2;
          const midNz = -(a.nz + b.nz) / 2;
          accumulator.addQuad(
            [aInner.x, a.point.y - 0.04, aInner.z],
            [bInner.x, b.point.y - 0.04, bInner.z],
            [bInner.x, bTop, bInner.z],
            [aInner.x, aTop, aInner.z],
            [midNx * side, 0, midNz * side],
          );
          // Outer face anchored into the terrain.
          accumulator.addQuad(
            [aOuter.x, a.point.y - 0.35, aOuter.z],
            [bOuter.x, b.point.y - 0.35, bOuter.z],
            [bOuter.x, bTop, bOuter.z],
            [aOuter.x, aTop, aOuter.z],
            [-midNx * side, 0, -midNz * side],
          );
        }
      }
      if (road.hasMedian) {
        const aLeft = {
          x: a.point.x + a.nx * medianHalf * a.miter,
          z: a.point.z + a.nz * medianHalf * a.miter,
        };
        const aRight = {
          x: a.point.x - a.nx * medianHalf * a.miter,
          z: a.point.z - a.nz * medianHalf * a.miter,
        };
        const bLeft = {
          x: b.point.x + b.nx * medianHalf * b.miter,
          z: b.point.z + b.nz * medianHalf * b.miter,
        };
        const bRight = {
          x: b.point.x - b.nx * medianHalf * b.miter,
          z: b.point.z - b.nz * medianHalf * b.miter,
        };
        const aTop = a.point.y + medianHeight;
        const bTop = b.point.y + medianHeight;
        accumulator.addUpwardQuad(
          [aRight.x, aTop, aRight.z],
          [bRight.x, bTop, bRight.z],
          [bLeft.x, bTop, bLeft.z],
          [aLeft.x, aTop, aLeft.z],
        );
        const midNx = (a.nx + b.nx) / 2;
        const midNz = (a.nz + b.nz) / 2;
        accumulator.addQuad(
          [aLeft.x, a.point.y - 0.02, aLeft.z],
          [bLeft.x, b.point.y - 0.02, bLeft.z],
          [bLeft.x, bTop, bLeft.z],
          [aLeft.x, aTop, aLeft.z],
          [midNx, 0, midNz],
        );
        accumulator.addQuad(
          [aRight.x, a.point.y - 0.02, aRight.z],
          [bRight.x, b.point.y - 0.02, bRight.z],
          [bRight.x, bTop, bRight.z],
          [aRight.x, aTop, aRight.z],
          [-midNx, 0, -midNz],
        );
      }
    }
  }
  return accumulator.toGeometry("road-sidewalks-medians");
}

export function buildCrosswalkGeometry(
  crosswalks: readonly BakedCrosswalk[],
): THREE.BufferGeometry | null {
  const accumulator = new ConcreteAccumulator();
  const barWidth = RC.CROSSWALK_BAR_WIDTH_METERS;
  const spacing = RC.CROSSWALK_BAR_SPACING_METERS;
  const inset = RC.CROSSWALK_BAR_INSET_METERS;
  for (const crosswalk of crosswalks) {
    if (
      !Number.isFinite(crosswalk.x) ||
      !Number.isFinite(crosswalk.z) ||
      !Number.isFinite(crosswalk.y) ||
      !Number.isFinite(crosswalk.yawRad) ||
      !Number.isFinite(crosswalk.widthMeters) ||
      !Number.isFinite(crosswalk.lengthMeters)
    ) {
      continue;
    }
    if (crosswalk.widthMeters <= 0 || crosswalk.lengthMeters <= 0) {
      continue;
    }
    const cos = Math.cos(crosswalk.yawRad);
    const sin = Math.sin(crosswalk.yawRad);
    // yawRad is the crosswalk long axis (across the road); widthMeters runs along the road.
    const longX = cos;
    const longZ = sin;
    const acrossX = -sin;
    const acrossZ = cos;
    const halfLength = crosswalk.lengthMeters / 2;
    const halfWidth = crosswalk.widthMeters / 2;
    const usable = Math.max(crosswalk.lengthMeters - inset * 2, barWidth);
    const barCount = Math.max(RC.CROSSWALK_MIN_BAR_COUNT, Math.floor(usable / spacing));
    const step = barCount > 1 ? (usable - barWidth) / (barCount - 1) : 0;
    const start = -halfLength + inset + barWidth / 2;
    const y = crosswalk.y + RC.CROSSWALK_LIFT_METERS;
    for (let bar = 0; bar < barCount; bar += 1) {
      const s = start + bar * step;
      const cx = crosswalk.x + longX * s;
      const cz = crosswalk.z + longZ * s;
      const halfBar = barWidth / 2;
      accumulator.addUpwardQuad(
        [
          cx - longX * halfBar - acrossX * halfWidth,
          y,
          cz - longZ * halfBar - acrossZ * halfWidth,
        ],
        [
          cx + longX * halfBar - acrossX * halfWidth,
          y,
          cz + longZ * halfBar - acrossZ * halfWidth,
        ],
        [
          cx + longX * halfBar + acrossX * halfWidth,
          y,
          cz + longZ * halfBar + acrossZ * halfWidth,
        ],
        [
          cx - longX * halfBar + acrossX * halfWidth,
          y,
          cz - longZ * halfBar + acrossZ * halfWidth,
        ],
      );
    }
  }
  return accumulator.toGeometry("road-crosswalks");
}

function outerPrimaryAxis(ring: readonly (readonly [number, number])[]): readonly [number, number] {
  let bestLength = 0;
  let bestDx = 1;
  let bestDz = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    if (a === undefined || b === undefined) {
      continue;
    }
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length > bestLength) {
      bestLength = length;
      bestDx = dx;
      bestDz = dz;
    }
  }
  if (bestLength < 1e-6) {
    return [1, 0];
  }
  return [bestDx / bestLength, bestDz / bestLength];
}

export function buildParkingGeometry(
  parkingAreas: readonly BakedParkingArea[],
  sampleElevation?: (x: number, z: number) => number,
): THREE.BufferGeometry | null {
  const accumulator = new TexturedAccumulator();
  const groundAt = sampleElevation ?? (() => 0);
  const stallWidth = RC.PARKING_STALL_WIDTH_METERS;
  const stallDepth = RC.PARKING_STALL_DEPTH_METERS;
  for (const lot of parkingAreas) {
    const outer = lot.rings[0];
    if (outer === undefined || outer.length < 3) {
      continue;
    }
    const holes = lot.rings.slice(1).filter((ring) => ring.length >= 3);
    const contour = outer.map((point) => new THREE.Vector2(point[0], point[1]));
    const holeVectors = holes.map((ring) =>
      ring.map((point) => new THREE.Vector2(point[0], point[1])),
    );
    let faces: number[][];
    try {
      faces = THREE.ShapeUtils.triangulateShape(contour, holeVectors);
    } catch {
      continue;
    }
    const combined: (readonly [number, number])[] = [...outer, ...holes.flat()];
    const [axisX, axisZ] = outerPrimaryAxis(outer);
    const perpX = -axisZ;
    const perpZ = axisX;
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
      const va = a[0] * axisX + a[1] * axisZ;
      const vb = b[0] * axisX + b[1] * axisZ;
      const vc = c[0] * axisX + c[1] * axisZ;
      const wa = a[0] * perpX + a[1] * perpZ;
      const wb = b[0] * perpX + b[1] * perpZ;
      const wc = c[0] * perpX + c[1] * perpZ;
      const ya = groundAt(a[0], a[1]) + RC.PARKING_LIFT_METERS;
      const yb = groundAt(b[0], b[1]) + RC.PARKING_LIFT_METERS;
      const yc = groundAt(c[0], c[1]) + RC.PARKING_LIFT_METERS;
      if (!Number.isFinite(ya) || !Number.isFinite(yb) || !Number.isFinite(yc)) {
        continue;
      }
      accumulator.addUpwardTriangle(
        [a[0], ya, a[1]],
        [b[0], yb, b[1]],
        [c[0], yc, c[1]],
        [va / stallWidth, wa / stallDepth],
        [vb / stallWidth, wb / stallDepth],
        [vc / stallWidth, wc / stallDepth],
      );
    }
  }
  return accumulator.toGeometry("road-parking-aprons");
}

export function createRoadGroup(input: RoadGeometryInput): RoadGroupResult | null {
  const roads = input.roads;
  const surfaceTiers: readonly RoadSurfaceTier[] = [
    "arterial_4lane",
    "collector_2lane",
    "local_2lane",
  ];
  const surfaceGeometries = surfaceTiers
    .map((tier) => ({ tier, geometry: buildRoadSurfaceGeometry(roads, tier) }))
    .filter((entry): entry is { tier: RoadSurfaceTier; geometry: THREE.BufferGeometry } =>
      entry.geometry !== null,
    );
  const concreteGeometry = buildSidewalkMedianGeometry(roads);
  const crosswalkGeometry = buildCrosswalkGeometry(input.crosswalks ?? []);
  const parkingGeometry = buildParkingGeometry(input.parkingAreas ?? [], input.sampleElevation);
  if (
    surfaceGeometries.length === 0 &&
    concreteGeometry === null &&
    crosswalkGeometry === null &&
    parkingGeometry === null
  ) {
    return null;
  }
  const group = new THREE.Group();
  group.name = "roads-group";
  const meshes: THREE.Mesh[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  const addMesh = (geometry: THREE.BufferGeometry, material: THREE.Material, name: string): void => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = true;
    group.add(mesh);
    meshes.push(mesh);
  };
  const makeSurfaceMaterial = (map: THREE.Texture, roughnessMap: THREE.Texture | null, name: string): THREE.MeshStandardMaterial => {
    const material = new THREE.MeshStandardMaterial({
      map,
      ...(roughnessMap === null ? {} : { roughnessMap }),
      roughness: RC.SURFACE_ROUGHNESS,
      metalness: 0,
      vertexColors: false,
      side: THREE.FrontSide,
      polygonOffset: true,
      polygonOffsetFactor: RC.POLYGON_OFFSET_FACTOR,
      polygonOffsetUnits: RC.POLYGON_OFFSET_UNITS,
    });
    material.name = name;
    return material;
  };
  for (const entry of surfaceGeometries) {
    const set = createRoadTextureSet(entry.tier);
    textures.push(set.map, set.roughnessMap);
    const material = makeSurfaceMaterial(set.map, set.roughnessMap, `road-surface-material-${entry.tier}`);
    materials.push(material);
    addMesh(entry.geometry, material, `roads-surface-${entry.tier}`);
  }
  if (concreteGeometry !== null) {
    const material = new THREE.MeshStandardMaterial({
      color: linearColor(ROAD_PALETTE.sidewalkConcrete),
      roughness: RC.SIDEWALK_ROUGHNESS,
      metalness: 0,
      side: THREE.FrontSide,
      polygonOffset: true,
      polygonOffsetFactor: RC.POLYGON_OFFSET_FACTOR,
      polygonOffsetUnits: RC.POLYGON_OFFSET_UNITS,
    });
    material.name = "road-sidewalk-concrete-material";
    materials.push(material);
    addMesh(concreteGeometry, material, "roads-sidewalks-medians");
  }
  if (crosswalkGeometry !== null) {
    const material = new THREE.MeshStandardMaterial({
      color: linearColor(ROAD_PALETTE.crosswalkPaint),
      roughness: RC.CROSSWALK_ROUGHNESS,
      metalness: 0,
      side: THREE.FrontSide,
      polygonOffset: true,
      polygonOffsetFactor: RC.POLYGON_OFFSET_FACTOR,
      polygonOffsetUnits: RC.POLYGON_OFFSET_UNITS,
    });
    material.name = "road-crosswalk-paint-material";
    materials.push(material);
    addMesh(crosswalkGeometry, material, "roads-crosswalks");
  }
  if (parkingGeometry !== null) {
    const set = createParkingTextureSet();
    textures.push(set.map, set.roughnessMap);
    const material = makeSurfaceMaterial(set.map, set.roughnessMap, "road-parking-material");
    materials.push(material);
    addMesh(parkingGeometry, material, "roads-parking-aprons");
  }
  const dispose = (): void => {
    for (const mesh of meshes) {
      mesh.geometry.dispose();
    }
    for (const material of materials) {
      material.dispose();
    }
    for (const texture of textures) {
      texture.dispose();
    }
    group.clear();
  };
  return { group, meshes, materials, textures, dispose };
}
