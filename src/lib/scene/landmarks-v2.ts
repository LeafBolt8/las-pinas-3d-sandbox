import * as THREE from "three";
import { LANDMARK_V2_CONSTANTS } from "../constants/world";
import { LANDMARK_V2_PALETTE, srgbTupleToLinear } from "../constants/theme";
import type { BakedProp, RgbTuple } from "../../types/world";

const LC = LANDMARK_V2_CONSTANTS;

export interface LandmarksV2Group {
  readonly group: THREE.Group;
  readonly meshes: readonly THREE.Mesh[];
  readonly geometries: readonly THREE.BufferGeometry[];
  readonly materials: readonly THREE.Material[];
  readonly canopyCount: number;
  readonly courtCount: number;
  readonly dispose: () => void;
}

interface LinearColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

function toLinear(tuple: RgbTuple): LinearColor {
  return srgbTupleToLinear(tuple);
}

function shadeLinear(color: LinearColor, factor: number): LinearColor {
  return { r: color.r * factor, g: color.g * factor, b: color.b * factor };
}

class ColoredAccumulator {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];

  addTriangle(
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
    normal: readonly [number, number, number],
    color: LinearColor,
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
    this.colors.push(
      color.r, color.g, color.b,
      color.r, color.g, color.b,
      color.r, color.g, color.b,
    );
  }

  addQuad(
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
    d: readonly [number, number, number],
    normal: readonly [number, number, number],
    color: LinearColor,
  ): void {
    this.addTriangle(a, b, c, normal, color);
    this.addTriangle(a, c, d, normal, color);
  }

  toGeometry(name: string): THREE.BufferGeometry | null {
    if (this.positions.length === 0) {
      return null;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.name = name;
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

interface YawTransform {
  readonly originX: number;
  readonly originZ: number;
  readonly yaw: number;
  readonly cos: number;
  readonly sin: number;
}

function makeTransform(prop: BakedProp): YawTransform {
  const yaw = Number.isFinite(prop.yawRad) ? prop.yawRad : 0;
  return {
    originX: prop.x,
    originZ: prop.z,
    yaw,
    cos: Math.cos(yaw),
    sin: Math.sin(yaw),
  };
}

function worldXZ(transform: YawTransform, lx: number, lz: number): readonly [number, number] {
  return [
    transform.originX + lx * transform.cos - lz * transform.sin,
    transform.originZ + lx * transform.sin + lz * transform.cos,
  ];
}

function addLocalBox(
  acc: ColoredAccumulator,
  transform: YawTransform,
  centerY: number,
  sizeX: number,
  sizeY: number,
  sizeZ: number,
  localX: number,
  localZ: number,
  colorTuple: RgbTuple,
): void {
  const hx = sizeX / 2;
  const hy = sizeY / 2;
  const hz = sizeZ / 2;
  const y0 = centerY - hy;
  const y1 = centerY + hy;
  const base = toLinear(colorTuple);
  const topColor = shadeLinear(base, 1.04);
  const sideColor = shadeLinear(base, 0.92);
  const darkColor = shadeLinear(base, 0.72);
  const corner = (lx: number, lz: number, y: number): [number, number, number] => {
    const [wx, wz] = worldXZ(transform, localX + lx, localZ + lz);
    return [wx, y, wz];
  };
  const x0 = -hx;
  const x1 = hx;
  const z0 = -hz;
  const z1 = hz;
  const axisX: [number, number, number] = [transform.cos, 0, transform.sin];
  const axisZ: [number, number, number] = [-transform.sin, 0, transform.cos];
  // Top and bottom.
  acc.addQuad(corner(x0, z0, y1), corner(x1, z0, y1), corner(x1, z1, y1), corner(x0, z1, y1), [0, 1, 0], topColor);
  acc.addQuad(corner(x0, z0, y0), corner(x1, z1, y0), corner(x1, z0, y0), corner(x0, z1, y0), [0, -1, 0], darkColor);
  // Sides: -Z, +Z, -X, +X.
  acc.addQuad(
    corner(x0, z0, y0),
    corner(x0, z0, y1),
    corner(x1, z0, y1),
    corner(x1, z0, y0),
    [-axisZ[0], 0, -axisZ[2]],
    sideColor,
  );
  acc.addQuad(
    corner(x0, z1, y0),
    corner(x1, z1, y0),
    corner(x1, z1, y1),
    corner(x0, z1, y1),
    axisZ,
    sideColor,
  );
  acc.addQuad(
    corner(x0, z0, y0),
    corner(x0, z1, y0),
    corner(x0, z1, y1),
    corner(x0, z0, y1),
    [-axisX[0], 0, -axisX[2]],
    sideColor,
  );
  acc.addQuad(
    corner(x1, z0, y0),
    corner(x1, z0, y1),
    corner(x1, z1, y1),
    corner(x1, z1, y0),
    axisX,
    sideColor,
  );
}

function isRedBrand(prop: BakedProp): boolean {
  const name = (prop.name ?? "").toLowerCase();
  return name.includes("shell") || name.includes("caltex") || name.includes("phoenix");
}

function propHash(prop: BakedProp): number {
  let hash = 2_166_136_261;
  for (let index = 0; index < prop.id.length; index += 1) {
    hash ^= prop.id.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return hash >>> 0;
}

export function buildGasCanopyGeometry(props: readonly BakedProp[]): THREE.BufferGeometry | null {
  const acc = new ColoredAccumulator();
  const canopies = props.filter((prop) => prop.kind === "gas_station_canopy");
  for (const prop of canopies) {
    const transform = makeTransform(prop);
    const baseY = prop.groundElevation;
    const width = LC.CANOPY_WIDTH_METERS;
    const depth = LC.CANOPY_DEPTH_METERS;
    const clearance = LC.CANOPY_CLEARANCE_METERS;
    // Concrete apron pad.
    addLocalBox(
      acc,
      transform,
      baseY + LC.CANOPY_PLINTH_HEIGHT_METERS / 2,
      width + 1.4,
      LC.CANOPY_PLINTH_HEIGHT_METERS,
      depth + 1.4,
      0,
      0,
      LANDMARK_V2_PALETTE.canopyPlinth,
    );
    const columnBase = baseY + LC.CANOPY_PLINTH_HEIGHT_METERS;
    const columnHeight = clearance - LC.CANOPY_PLINTH_HEIGHT_METERS;
    const insetX = width / 2 - LC.CANOPY_COLUMN_INSET_X_METERS;
    const insetZ = depth / 2 - LC.CANOPY_COLUMN_INSET_Z_METERS;
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        addLocalBox(
          acc,
          transform,
          columnBase + columnHeight / 2,
          LC.CANOPY_COLUMN_SIZE_METERS,
          columnHeight,
          LC.CANOPY_COLUMN_SIZE_METERS,
          sx * insetX,
          sz * insetZ,
          LANDMARK_V2_PALETTE.canopyColumn,
        );
      }
    }
    // Colored fascia deck band (green or red brand variant).
    const accent = isRedBrand(prop)
      ? LANDMARK_V2_PALETTE.gasCanopyRed
      : LANDMARK_V2_PALETTE.gasCanopyGreen;
    const deckCenterY = baseY + clearance + LC.CANOPY_DECK_HEIGHT_METERS / 2;
    addLocalBox(
      acc,
      transform,
      deckCenterY,
      width,
      LC.CANOPY_DECK_HEIGHT_METERS,
      depth,
      0,
      0,
      accent,
    );
    // Bright white raised roof cap with a slight overhang.
    addLocalBox(
      acc,
      transform,
      baseY + clearance + LC.CANOPY_DECK_HEIGHT_METERS + LC.CANOPY_ROOF_HEIGHT_METERS / 2,
      width + 0.7,
      LC.CANOPY_ROOF_HEIGHT_METERS,
      depth + 0.7,
      0,
      0,
      LANDMARK_V2_PALETTE.canopyWhite,
    );
    // White fascia stripe on the long front face.
    addLocalBox(
      acc,
      transform,
      baseY + clearance + LC.CANOPY_DECK_HEIGHT_METERS * 0.52,
      width * 0.72,
      LC.CANOPY_DECK_HEIGHT_METERS * 0.3,
      0.12,
      0,
      depth / 2 + 0.06,
      LANDMARK_V2_PALETTE.canopyTrim,
    );
  }
  return acc.toGeometry("landmarks-v2-gas-canopies");
}

export function buildCoveredCourtGeometry(props: readonly BakedProp[]): THREE.BufferGeometry | null {
  const acc = new ColoredAccumulator();
  const courts = props.filter((prop) => prop.kind === "covered_court");
  for (const prop of courts) {
    const transform = makeTransform(prop);
    const baseY = prop.groundElevation;
    const length = LC.COURT_LENGTH_METERS;
    const width = LC.COURT_WIDTH_METERS;
    const slabTop = baseY + LC.COURT_SLAB_HEIGHT_METERS;
    // Painted floor slab, alternating blue/green like barangay courts.
    const floorColor =
      propHash(prop) % 2 === 0
        ? LANDMARK_V2_PALETTE.courtFloorBlue
        : LANDMARK_V2_PALETTE.courtFloorGreen;
    addLocalBox(
      acc,
      transform,
      baseY + LC.COURT_SLAB_HEIGHT_METERS / 2,
      length,
      LC.COURT_SLAB_HEIGHT_METERS,
      width,
      0,
      0,
      floorColor,
    );
    // White boundary, center and key lines just above the slab.
    const lineHeight = 0.04;
    const lineCenterY = slabTop + lineHeight / 2;
    const lineWidth = LC.COURT_LINE_WIDTH_METERS;
    const halfLineLength = LC.COURT_LINE_OFFSET_X_METERS * 2;
    const halfLineWidth = LC.COURT_LINE_OFFSET_Z_METERS * 2;
    for (const sz of [-1, 1] as const) {
      addLocalBox(
        acc,
        transform,
        lineCenterY,
        halfLineLength,
        lineHeight,
        lineWidth,
        0,
        sz * LC.COURT_LINE_OFFSET_Z_METERS,
        LANDMARK_V2_PALETTE.courtLineWhite,
      );
    }
    for (const sx of [-1, 1] as const) {
      addLocalBox(
        acc,
        transform,
        lineCenterY,
        lineWidth,
        lineHeight,
        halfLineWidth,
        sx * LC.COURT_LINE_OFFSET_X_METERS,
        0,
        LANDMARK_V2_PALETTE.courtLineWhite,
      );
    }
    addLocalBox(
      acc,
      transform,
      lineCenterY,
      lineWidth,
      lineHeight,
      halfLineWidth,
      0,
      0,
      LANDMARK_V2_PALETTE.courtLineWhite,
    );
    // Slender steel columns under the vault eave.
    const eaveY = baseY + LC.COURT_EAVE_HEIGHT_METERS;
    const columnHeight = LC.COURT_EAVE_HEIGHT_METERS - LC.COURT_SLAB_HEIGHT_METERS;
    const columnCount = LC.COURT_COLUMN_BAYS;
    for (let bay = 0; bay < columnCount; bay += 1) {
      const t = columnCount > 1 ? bay / (columnCount - 1) : 0.5;
      const lx = -length / 2 + 2.0 + t * (length - 4.0);
      for (const sz of [-1, 1] as const) {
        addLocalBox(
          acc,
          transform,
          slabTop + columnHeight / 2,
          LC.COURT_COLUMN_SIZE_METERS,
          columnHeight,
          LC.COURT_COLUMN_SIZE_METERS,
          lx,
          sz * LC.COURT_COLUMN_INSET_Z_METERS,
          LANDMARK_V2_PALETTE.courtSteelDark,
        );
      }
    }
    // Barrel-vaulted corrugated galvanized steel roof.
    const halfLength = length / 2 + LC.COURT_ROOF_OVERHANG_METERS;
    const halfSpan = width / 2 + LC.COURT_ROOF_OVERHANG_METERS;
    const archSegments = LC.COURT_ARCH_SEGMENTS;
    const lengthSegments = LC.COURT_ROOF_LENGTH_SEGMENTS;
    const roofBase = toLinear(LANDMARK_V2_PALETTE.courtRoof);
    const roofRib = toLinear(LANDMARK_V2_PALETTE.courtRoofRib);
    const arcPoint = (s: number, t: number): [number, number, number] => {
      const lx = -halfLength + (2 * halfLength * s) / lengthSegments;
      const lz = -halfSpan + 2 * halfSpan * t;
      const ly = eaveY + LC.COURT_ARCH_RISE_METERS * Math.sin(Math.PI * t);
      const [wx, wz] = worldXZ(transform, lx, lz);
      return [wx, ly, wz];
    };
    for (let li = 0; li < lengthSegments; li += 1) {
      const s0 = li / lengthSegments;
      const s1 = (li + 1) / lengthSegments;
      for (let ai = 0; ai < archSegments; ai += 1) {
        const t0 = ai / archSegments;
        const t1 = (ai + 1) / archSegments;
        const a = arcPoint(s0, t0);
        const b = arcPoint(s1, t0);
        const c = arcPoint(s1, t1);
        const d = arcPoint(s0, t1);
        const abx = b[0] - a[0];
        const aby = b[1] - a[1];
        const abz = b[2] - a[2];
        const adx = d[0] - a[0];
        const ady = d[1] - a[1];
        const adz = d[2] - a[2];
        let nx = aby * adz - abz * ady;
        let ny = abz * adx - abx * adz;
        let nz = abx * ady - aby * adx;
        if (ny < 0) {
          nx = -nx;
          ny = -ny;
          nz = -nz;
        }
        acc.addQuad(a, b, c, d, [nx, ny, nz], ai % 2 === 0 ? roofBase : roofRib);
      }
    }
  }
  return acc.toGeometry("landmarks-v2-covered-courts");
}

export function createLandmarksV2Group(props: readonly BakedProp[]): LandmarksV2Group | null {
  const canopyCount = props.filter((prop) => prop.kind === "gas_station_canopy").length;
  const courtCount = props.filter((prop) => prop.kind === "covered_court").length;
  if (canopyCount === 0 && courtCount === 0) {
    return null;
  }
  const group = new THREE.Group();
  group.name = "landmarks-v2-group";
  const meshes: THREE.Mesh[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.72,
    metalness: 0.1,
    side: THREE.FrontSide,
  });
  material.name = "landmarks-v2-material";
  materials.push(material);
  const canopyGeometry = canopyCount > 0 ? buildGasCanopyGeometry(props) : null;
  if (canopyGeometry !== null) {
    geometries.push(canopyGeometry);
    const mesh = new THREE.Mesh(canopyGeometry, material);
    mesh.name = "landmarks-v2-canopies";
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    meshes.push(mesh);
  }
  const courtGeometry = courtCount > 0 ? buildCoveredCourtGeometry(props) : null;
  if (courtGeometry !== null) {
    geometries.push(courtGeometry);
    const mesh = new THREE.Mesh(courtGeometry, material);
    mesh.name = "landmarks-v2-courts";
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    meshes.push(mesh);
  }
  if (meshes.length === 0) {
    material.dispose();
    group.clear();
    return null;
  }
  const dispose = (): void => {
    for (const geometry of geometries) {
      geometry.dispose();
    }
    for (const entry of materials) {
      entry.dispose();
    }
    group.clear();
  };
  return { group, meshes, geometries, materials, canopyCount, courtCount, dispose };
}
