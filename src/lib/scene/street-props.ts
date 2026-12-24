import * as THREE from "three";
import * as BufferGeometryUtils from "three/addons/utils/BufferGeometryUtils.js";
import {
  BILLBOARD_ATLAS_SIZE,
  BILLBOARD_BASE_HEIGHT_METERS,
  BILLBOARD_DEFAULT_WIDTH_METERS,
  BILLBOARD_EMISSIVE_DUSK_INTENSITY,
  BILLBOARD_HEIGHT_METERS,
  SIGN_ATLAS_SIZE,
  SIGN_BLADE_DEFAULT_WIDTH_METERS,
  SIGN_BLADE_ELEVATION_METERS,
  SIGN_BLADE_HEIGHT_METERS,
  SIGN_EMISSIVE_DAY_INTENSITY,
  SIGN_EMISSIVE_DUSK_INTENSITY,
  SIGN_FASCIA_DEFAULT_WIDTH_METERS,
  SIGN_FASCIA_ELEVATION_METERS,
  SIGN_FASCIA_HEIGHT_METERS,
  STREETLIGHT_ARM_REACH_METERS,
  STREETLIGHT_HEIGHT_METERS,
  STREETLIGHT_POOL_OPACITY,
  STREETLIGHT_POOL_SIZE_METERS,
  TRAFFIC_LIGHT_ARM_REACH_METERS,
  TRAFFIC_LIGHT_HEIGHT_METERS,
  TRAFFIC_SIGNAL_AMBER_SECONDS,
  TRAFFIC_SIGNAL_CYCLE_SECONDS,
  TRAFFIC_SIGNAL_GREEN_SECONDS,
  UTILITY_POLE_CABLE_MAX_SAG_METERS,
  UTILITY_POLE_CABLE_MIN_SAG_METERS,
  UTILITY_POLE_CABLE_SAG_RATIO,
  UTILITY_POLE_CABLE_SEGMENTS,
  UTILITY_POLE_MAX_CABLE_SPAN_METERS,
} from "../constants/world";
import {
  SIGNAGE_EMISSIVE_WHITE,
  SIGNAGE_PALETTE,
  STREET_PROP_PALETTE,
  VEHICLE_PAINT_PALETTE,
  VEHICLE_TEMPLATE_SHADES,
  srgbTupleToLinear,
  type SignSlotPalette,
} from "../constants/theme";
import type {
  BakedIntersection,
  BakedProp,
  RgbTuple,
  TrafficSignalState,
} from "../../types/world";

const TRAFFIC_LIGHT_INTERSECTION_SEARCH_RADIUS_METERS = 90;
const UTILITY_POLE_HEIGHT_METERS = 9.0;
const UTILITY_POLE_TOP_ARM_Y = 8.55;
const UTILITY_POLE_LOWER_ARM_Y = 8.12;
const UTILITY_POLE_CABLE_ATTACH_Y = 8.78;
const STREETLIGHT_POLE_BOTTOM_RADIUS = 0.16;
const STREETLIGHT_POLE_TOP_RADIUS = 0.1;
const STREETLIGHT_BULB_RADIUS = 0.27;
const PARKED_Y_LIFT_METERS = 0.03;
const PROP_SIGN_ATLAS_ANISOTROPY = 4;

const Y_AXIS = new THREE.Vector3(0, 1, 0);

export type VehicleGeometryKind =
  | "sedan"
  | "suv_van"
  | "pickup"
  | "truck_small"
  | "box_truck"
  | "jeepney"
  | "motorcycle";

export interface VehicleTemplateSpec {
  readonly lengthMeters: number;
  readonly widthMeters: number;
  readonly lightHeightMeters: number;
}

export const VEHICLE_TEMPLATE_SPECS: Readonly<Record<VehicleGeometryKind, VehicleTemplateSpec>> = {
  sedan: { lengthMeters: 4.4, widthMeters: 1.8, lightHeightMeters: 0.74 },
  suv_van: { lengthMeters: 4.8, widthMeters: 1.9, lightHeightMeters: 0.84 },
  pickup: { lengthMeters: 5.2, widthMeters: 1.95, lightHeightMeters: 0.86 },
  truck_small: { lengthMeters: 5.6, widthMeters: 2.1, lightHeightMeters: 0.95 },
  box_truck: { lengthMeters: 6.0, widthMeters: 2.2, lightHeightMeters: 0.98 },
  jeepney: { lengthMeters: 6.0, widthMeters: 2.0, lightHeightMeters: 0.9 },
  motorcycle: { lengthMeters: 2.4, widthMeters: 1.55, lightHeightMeters: 0.84 },
};

const STOREFRONT_SIGN_LABELS: readonly string[] = [
  "PANADERIA",
  "BOTICA",
  "SARI-SARI",
  "HARDWARE",
  "LAUNDRY",
  "WATER STATION",
  "AUTO CARE",
  "MILK TEA",
  "CARINDERIA",
  "DENTAL",
  "OPTICAL",
  "BAKESHOP",
  "PRINTING",
  "SALON",
  "ELECTRONICS",
  "CAFE",
];

const BILLBOARD_POSTERS: readonly (readonly [string, string])[] = [
  ["LAS PIÑAS", "SKYLINE LIVING"],
  ["FRESH HARVEST", "MARKET"],
  ["SOLAR HOME", "PHILIPPINES"],
  ["SOUTH METRO", "FIBER"],
];

interface ColoredPart {
  readonly geometry: THREE.BufferGeometry;
}

function rgba(color: RgbTuple, alpha = 1): string {
  return `rgba(${Math.round(color[0])}, ${Math.round(color[1])}, ${Math.round(color[2])}, ${alpha})`;
}

function linearColor(tuple: RgbTuple): THREE.Color {
  const linear = srgbTupleToLinear(tuple);
  return new THREE.Color().setRGB(linear.r, linear.g, linear.b);
}

function hashString(value: string): number {
  let hash = 2_166_136_261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return hash >>> 0;
}

export function hashUnit(value: string): number {
  return hashString(value) / 4_294_967_296;
}

export function signalKeyForIntersection(
  intersection: Pick<BakedIntersection, "id" | "x" | "z">,
): string {
  return `${intersection.id}@${Math.round(intersection.x * 10)}:${Math.round(intersection.z * 10)}`;
}

export function getSignalState(signalKey: string, timeSeconds: number): TrafficSignalState {
  const time = Number.isFinite(timeSeconds) ? timeSeconds : 0;
  const offset = hashUnit(signalKey) * TRAFFIC_SIGNAL_CYCLE_SECONDS;
  const phase =
    (((time + offset) % TRAFFIC_SIGNAL_CYCLE_SECONDS) + TRAFFIC_SIGNAL_CYCLE_SECONDS) %
    TRAFFIC_SIGNAL_CYCLE_SECONDS;
  if (phase < TRAFFIC_SIGNAL_GREEN_SECONDS) {
    return "green";
  }
  if (phase < TRAFFIC_SIGNAL_GREEN_SECONDS + TRAFFIC_SIGNAL_AMBER_SECONDS) {
    return "amber";
  }
  return "red";
}

function nearestIntersection(
  x: number,
  z: number,
  intersections: readonly BakedIntersection[],
  signalOnly: boolean,
): BakedIntersection | null {
  let best: BakedIntersection | null = null;
  let bestDistance = TRAFFIC_LIGHT_INTERSECTION_SEARCH_RADIUS_METERS;
  for (const intersection of intersections) {
    if (signalOnly && !intersection.hasTrafficSignal) {
      continue;
    }
    if (!Number.isFinite(intersection.x) || !Number.isFinite(intersection.z)) {
      continue;
    }
    const distance = Math.hypot(intersection.x - x, intersection.z - z);
    if (distance <= bestDistance) {
      bestDistance = distance;
      best = intersection;
    }
  }
  return best;
}

function signalKeyForLightProp(
  prop: BakedProp,
  intersections: readonly BakedIntersection[],
): string {
  const signalized = nearestIntersection(prop.x, prop.z, intersections, true);
  if (signalized !== null) {
    return signalKeyForIntersection(signalized);
  }
  const anyIntersection = nearestIntersection(prop.x, prop.z, intersections, false);
  if (anyIntersection !== null) {
    return signalKeyForIntersection(anyIntersection);
  }
  return `${prop.id}@${Math.round(prop.x)}:${Math.round(prop.z)}`;
}

function addBox(
  parts: ColoredPart[],
  width: number,
  height: number,
  length: number,
  x: number,
  y: number,
  z: number,
  color: RgbTuple,
  rotation?: { readonly x?: number; readonly y?: number; readonly z?: number },
): void {
  const geometry = new THREE.BoxGeometry(width, height, length);
  if (rotation?.x !== undefined) {
    geometry.rotateX(rotation.x);
  }
  if (rotation?.y !== undefined) {
    geometry.rotateY(rotation.y);
  }
  if (rotation?.z !== undefined) {
    geometry.rotateZ(rotation.z);
  }
  geometry.translate(x, y, z);
  setSolidColor(geometry, color);
  parts.push({ geometry });
}

function addWheel(
  parts: ColoredPart[],
  radius: number,
  width: number,
  x: number,
  y: number,
  z: number,
): void {
  const geometry = new THREE.CylinderGeometry(radius, radius, width, 6, 1, true);
  geometry.rotateZ(Math.PI / 2);
  geometry.translate(x, y, z);
  setSolidColor(geometry, VEHICLE_TEMPLATE_SHADES.tire);
  parts.push({ geometry });
}

function mergeColoredParts(parts: readonly ColoredPart[], name: string): THREE.BufferGeometry {
  const merged = BufferGeometryUtils.mergeGeometries(
    parts.map((part) => part.geometry),
    false,
  );
  for (const part of parts) {
    part.geometry.dispose();
  }
  if (merged === null) {
    throw new Error(`Could not merge geometry for ${name}`);
  }
  merged.name = name;
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

function setSolidColor(geometry: THREE.BufferGeometry, tuple: RgbTuple): void {
  const linear = srgbTupleToLinear(tuple);
  const count = geometry.getAttribute("position").count;
  const colors = new Float32Array(count * 3);
  for (let index = 0; index < count; index += 1) {
    colors[index * 3] = linear.r;
    colors[index * 3 + 1] = linear.g;
    colors[index * 3 + 2] = linear.b;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
}

function buildSedanGeometry(): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];
  const shades = VEHICLE_TEMPLATE_SHADES;
  addBox(parts, 1.78, 0.5, 4.3, 0, 0.62, 0, shades.paint);
  addBox(parts, 1.56, 0.44, 2.1, 0, 1.09, -0.15, shades.glass);
  addBox(parts, 1.5, 0.1, 1.55, 0, 1.36, -0.2, shades.paint);
  addBox(parts, 1.8, 0.18, 0.16, 0, 0.48, 2.18, shades.bumper);
  addBox(parts, 1.8, 0.18, 0.16, 0, 0.48, -2.18, shades.bumper);
  addBox(parts, 1.4, 0.14, 0.06, 0, 0.74, 2.17, shades.headlight);
  addBox(parts, 1.4, 0.14, 0.06, 0, 0.74, -2.17, shades.taillight);
  for (const x of [-0.88, 0.88]) {
    for (const z of [-1.36, 1.36]) {
      addWheel(parts, 0.31, 0.22, x, 0.31, z);
    }
  }
  return mergeColoredParts(parts, "vehicle-sedan");
}

function buildSuvVanGeometry(): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];
  const shades = VEHICLE_TEMPLATE_SHADES;
  addBox(parts, 1.88, 0.72, 4.75, 0, 0.72, 0, shades.paint);
  addBox(parts, 1.8, 0.52, 3.7, 0, 1.31, -0.32, shades.glass);
  addBox(parts, 1.82, 0.12, 3.85, 0, 1.64, -0.3, shades.paint);
  addBox(parts, 1.4, 0.08, 2.2, 0, 1.74, -0.4, shades.roofRack);
  addBox(parts, 1.9, 0.2, 0.16, 0, 0.5, 2.38, shades.bumper);
  addBox(parts, 1.9, 0.2, 0.16, 0, 0.5, -2.38, shades.bumper);
  addBox(parts, 1.44, 0.16, 0.06, 0, 0.84, 2.36, shades.headlight);
  addBox(parts, 1.44, 0.16, 0.06, 0, 0.84, -2.36, shades.taillight);
  for (const x of [-0.92, 0.92]) {
    for (const z of [-1.5, 1.5]) {
      addWheel(parts, 0.36, 0.24, x, 0.36, z);
    }
  }
  return mergeColoredParts(parts, "vehicle-suv-van");
}

function buildPickupGeometry(): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];
  const shades = VEHICLE_TEMPLATE_SHADES;
  addBox(parts, 1.92, 0.62, 5.1, 0, 0.78, 0, shades.paint);
  addBox(parts, 1.72, 0.48, 1.65, 0, 1.33, 0.45, shades.glass);
  addBox(parts, 1.68, 0.11, 1.55, 0, 1.6, 0.45, shades.paint);
  addBox(parts, 1.72, 0.36, 2.1, 0, 1.22, -1.4, shades.bedLiner);
  addBox(parts, 1.94, 0.2, 0.16, 0, 0.52, 2.55, shades.bumper);
  addBox(parts, 1.94, 0.2, 0.16, 0, 0.52, -2.55, shades.bumper);
  addBox(parts, 1.46, 0.16, 0.06, 0, 0.88, 2.53, shades.headlight);
  addBox(parts, 1.46, 0.16, 0.06, 0, 0.88, -2.53, shades.taillight);
  for (const x of [-0.94, 0.94]) {
    for (const z of [-1.45, 1.6]) {
      addWheel(parts, 0.38, 0.26, x, 0.38, z);
    }
  }
  return mergeColoredParts(parts, "vehicle-pickup");
}

function buildTruckGeometry(name: string, cargoWidth: number, cargoHeight: number): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];
  const shades = VEHICLE_TEMPLATE_SHADES;
  addBox(parts, 2.05, 0.7, 2.1, 0, 0.95, 1.75, shades.paint);
  addBox(parts, 1.85, 0.55, 0.9, 0, 1.56, 2.0, shades.glass);
  addBox(parts, 1.95, 0.12, 1.7, 0, 1.87, 1.78, shades.paint);
  addBox(parts, cargoWidth, cargoHeight, 3.35, 0, 0.68 + cargoHeight / 2, -0.75, shades.paint);
  addBox(parts, 2.12, 0.22, 0.2, 0, 0.56, 2.82, shades.bumper);
  addBox(parts, 2.08, 0.22, 0.2, 0, 0.56, -2.45, shades.bumper);
  addBox(parts, 1.55, 0.16, 0.07, 0, 0.96, 2.81, shades.headlight);
  addBox(parts, 1.6, 0.16, 0.07, 0, 0.88, -2.44, shades.taillight);
  for (const x of [-1.02, 1.02]) {
    for (const z of [-1.55, 1.85]) {
      addWheel(parts, 0.4, 0.26, x, 0.4, z);
    }
  }
  return mergeColoredParts(parts, name);
}

function buildJeepneyGeometry(): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];
  const shades = VEHICLE_TEMPLATE_SHADES;
  addBox(parts, 2.0, 0.62, 5.8, 0, 0.88, 0, shades.paint);
  addBox(parts, 1.88, 0.62, 4.4, 0, 1.55, -0.35, shades.glass);
  addBox(parts, 1.96, 0.15, 5.9, 0, 2.02, 0, shades.paint);
  addBox(parts, 1.5, 0.18, 3.5, 0, 2.18, -0.4, shades.roofRack);
  addBox(parts, 1.72, 0.48, 1.15, 0, 1.22, 2.5, shades.paint);
  addBox(parts, 2.04, 0.22, 0.2, 0, 0.55, 3.0, shades.chrome);
  addBox(parts, 1.95, 0.2, 0.4, 0, 0.55, -3.02, shades.bumper);
  addBox(parts, 1.3, 0.16, 0.07, 0, 0.9, 3.01, shades.headlight);
  addBox(parts, 1.3, 0.14, 0.07, 0, 0.9, -3.01, shades.taillight);
  for (const x of [-1.0, 1.0]) {
    for (const z of [-2.0, 2.0]) {
      addWheel(parts, 0.36, 0.24, x, 0.36, z);
    }
  }
  return mergeColoredParts(parts, "vehicle-jeepney");
}

function buildMotorcycleTricycleGeometry(): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];
  const shades = VEHICLE_TEMPLATE_SHADES;
  addBox(parts, 0.36, 0.5, 1.65, 0, 0.68, 0, shades.paint);
  addBox(parts, 0.42, 0.14, 0.72, 0, 0.97, -0.25, shades.bedLiner);
  addBox(parts, 0.55, 0.1, 0.12, 0, 1.05, 0.62, shades.chrome);
  addBox(parts, 0.86, 0.52, 1.35, 0.88, 0.66, -0.15, shades.paint);
  addBox(parts, 0.76, 0.38, 0.08, 0.88, 0.95, 0.48, shades.glass);
  addBox(parts, 0.22, 0.12, 0.06, 0, 0.82, 0.84, shades.headlight);
  addBox(parts, 0.2, 0.1, 0.06, 0, 0.72, -0.82, shades.taillight);
  addWheel(parts, 0.28, 0.12, 0, 0.28, 0.82);
  addWheel(parts, 0.28, 0.12, 0, 0.28, -0.72);
  addWheel(parts, 0.25, 0.12, 1.26, 0.25, 0.1);
  return mergeColoredParts(parts, "vehicle-motorcycle-tricycle");
}

export function buildVehicleTemplateGeometry(kind: VehicleGeometryKind): THREE.BufferGeometry {
  switch (kind) {
    case "sedan":
      return buildSedanGeometry();
    case "suv_van":
      return buildSuvVanGeometry();
    case "pickup":
      return buildPickupGeometry();
    case "truck_small":
      return buildTruckGeometry("vehicle-truck-small", 2.1, 1.75);
    case "box_truck":
      return buildTruckGeometry("vehicle-box-truck", 2.18, 2.1);
    case "jeepney":
      return buildJeepneyGeometry();
    case "motorcycle":
      return buildMotorcycleTricycleGeometry();
  }
}

function buildStreetlightPoleGeometry(): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];
  const palette = STREET_PROP_PALETTE;
  const pole = new THREE.CylinderGeometry(
    STREETLIGHT_POLE_TOP_RADIUS,
    STREETLIGHT_POLE_BOTTOM_RADIUS,
    STREETLIGHT_HEIGHT_METERS,
    8,
    1,
    true,
  );
  pole.translate(0, STREETLIGHT_HEIGHT_METERS / 2, 0);
  setSolidColor(pole, palette.galvanizedSteel);
  parts.push({ geometry: pole });
  addBox(parts, 0.46, 0.46, 0.46, 0, 0.23, 0, palette.steelShade);
  const arm = new THREE.CylinderGeometry(0.07, 0.09, STREETLIGHT_ARM_REACH_METERS + 0.15, 6, 1, true);
  arm.rotateZ(Math.PI / 2);
  arm.translate(STREETLIGHT_ARM_REACH_METERS / 2, STREETLIGHT_HEIGHT_METERS - 0.04, 0);
  setSolidColor(arm, palette.galvanizedSteel);
  parts.push({ geometry: arm });
  addBox(
    parts,
    0.86,
    0.16,
    0.34,
    STREETLIGHT_ARM_REACH_METERS,
    STREETLIGHT_HEIGHT_METERS - 0.14,
    0,
    palette.steelDark,
  );
  addBox(
    parts,
    0.62,
    0.18,
    0.28,
    STREETLIGHT_ARM_REACH_METERS + 0.05,
    STREETLIGHT_HEIGHT_METERS - 0.3,
    0,
    palette.steelDark,
  );
  return mergeColoredParts(parts, "streetlight-pole");
}

function buildStreetlightBulbGeometry(): THREE.BufferGeometry {
  const bulb = new THREE.SphereGeometry(STREETLIGHT_BULB_RADIUS, 8, 5);
  bulb.translate(
    STREETLIGHT_ARM_REACH_METERS + 0.05,
    STREETLIGHT_HEIGHT_METERS - 0.42,
    0,
  );
  bulb.name = "streetlight-bulb";
  return bulb;
}

function buildStreetlightPoolGeometry(): THREE.BufferGeometry {
  const plane = new THREE.PlaneGeometry(STREETLIGHT_POOL_SIZE_METERS, STREETLIGHT_POOL_SIZE_METERS);
  plane.rotateX(-Math.PI / 2);
  plane.translate(STREETLIGHT_ARM_REACH_METERS + 0.05, 0.08, 0);
  plane.name = "streetlight-pool";
  return plane;
}

const TRAFFIC_SIGNAL_LENS_LOCAL_X = TRAFFIC_LIGHT_ARM_REACH_METERS - 0.2;
const TRAFFIC_SIGNAL_LENS_LOCAL_Y: readonly number[] = [5.92, 5.45, 4.98];
const TRAFFIC_SIGNAL_LENS_LOCAL_Z = 0.19;

function buildTrafficLightHousingGeometry(): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];
  const palette = STREET_PROP_PALETTE;
  const pole = new THREE.CylinderGeometry(
    0.1,
    0.15,
    TRAFFIC_LIGHT_HEIGHT_METERS,
    8,
    1,
    true,
  );
  pole.translate(0, TRAFFIC_LIGHT_HEIGHT_METERS / 2, 0);
  setSolidColor(pole, palette.galvanizedSteel);
  parts.push({ geometry: pole });
  const arm = new THREE.CylinderGeometry(0.07, 0.095, TRAFFIC_LIGHT_ARM_REACH_METERS, 6, 1, true);
  arm.rotateZ(Math.PI / 2);
  arm.translate(TRAFFIC_LIGHT_ARM_REACH_METERS / 2, 6.38, 0);
  setSolidColor(arm, palette.galvanizedSteel);
  parts.push({ geometry: arm });
  addBox(
    parts,
    0.54,
    1.42,
    0.34,
    TRAFFIC_SIGNAL_LENS_LOCAL_X,
    5.45,
    0,
    palette.signalHousing,
  );
  addBox(
    parts,
    0.64,
    0.1,
    0.42,
    TRAFFIC_SIGNAL_LENS_LOCAL_X,
    6.2,
    0.02,
    palette.signalHousingTrim,
  );
  addBox(
    parts,
    0.64,
    0.08,
    0.42,
    TRAFFIC_SIGNAL_LENS_LOCAL_X,
    4.7,
    0.02,
    palette.signalHousingTrim,
  );
  return mergeColoredParts(parts, "traffic-light-housing");
}

function buildUtilityPoleGeometry(): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];
  const palette = STREET_PROP_PALETTE;
  const pole = new THREE.CylinderGeometry(0.12, 0.19, UTILITY_POLE_HEIGHT_METERS, 8, 1, true);
  pole.translate(0, UTILITY_POLE_HEIGHT_METERS / 2, 0);
  setSolidColor(pole, palette.agedConcretePole);
  parts.push({ geometry: pole });
  const lowerBand = new THREE.CylinderGeometry(0.2, 0.22, 0.5, 8, 1, true);
  lowerBand.translate(0, 0.25, 0);
  setSolidColor(lowerBand, palette.concretePoleShade);
  parts.push({ geometry: lowerBand });
  addBox(parts, 2.3, 0.12, 0.14, 0, UTILITY_POLE_TOP_ARM_Y, 0, palette.crossArm);
  addBox(parts, 1.7, 0.1, 0.12, 0, UTILITY_POLE_LOWER_ARM_Y, 0, palette.crossArm);
  for (const x of [-0.9, 0, 0.9]) {
    addBox(parts, 0.1, 0.24, 0.1, x, UTILITY_POLE_TOP_ARM_Y + 0.18, 0, palette.insulator);
  }
  addBox(parts, 0.5, 0.62, 0.42, 0.35, 6.95, 0, palette.steelShade);
  return mergeColoredParts(parts, "utility-pole");
}

function buildBillboardFrameGeometry(): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];
  const palette = STREET_PROP_PALETTE;
  const width = BILLBOARD_DEFAULT_WIDTH_METERS;
  const height = BILLBOARD_HEIGHT_METERS;
  const base = BILLBOARD_BASE_HEIGHT_METERS;
  const pole = new THREE.CylinderGeometry(0.2, 0.28, base + height + 0.3, 8, 1, true);
  pole.translate(0, (base + height + 0.3) / 2, -0.25);
  setSolidColor(pole, palette.billboardFrame);
  parts.push({ geometry: pole });
  addBox(parts, width + 0.5, 0.2, 0.26, 0, base + height + 0.1, -0.16, palette.billboardTruss);
  addBox(parts, width + 0.5, 0.2, 0.26, 0, base - 0.1, -0.16, palette.billboardTruss);
  for (const x of [-(width / 2 + 0.14), width / 2 + 0.14]) {
    addBox(parts, 0.2, height + 0.2, 0.26, x, base + height / 2, -0.16, palette.billboardTruss);
  }
  addBox(parts, width + 0.3, 0.1, 0.46, 0, base - 0.26, 0.06, palette.billboardFrame);
  addBox(
    parts,
    width * 1.08,
    0.12,
    0.16,
    0,
    base + height * 0.45,
    -0.28,
    palette.billboardFrame,
    { z: 0.42 },
  );
  return mergeColoredParts(parts, "billboard-frame");
}

function signPalette(slot: number): SignSlotPalette {
  const entry = SIGNAGE_PALETTE[slot % SIGNAGE_PALETTE.length];
  if (entry === undefined) {
    throw new Error("SIGNAGE_PALETTE must contain at least one slot");
  }
  return entry;
}

function createCanvas2d(width: number, height: number): {
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
} | null {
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

function fallbackDataTexture(name: string): THREE.DataTexture {
  const data = new Uint8Array([255, 255, 255, 255]);
  const texture = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  texture.name = name;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

function drawFittedText(
  context: CanvasRenderingContext2D,
  text: string,
  centerX: number,
  centerY: number,
  maxWidth: number,
  maxFontSize: number,
  color: RgbTuple,
): void {
  let fontSize = maxFontSize;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillStyle = rgba(color, 1);
  for (let attempt = 0; attempt < 10; attempt += 1) {
    context.font = `900 ${Math.round(fontSize)}px "Arial Narrow", Arial, sans-serif`;
    if (context.measureText(text).width <= maxWidth) {
      break;
    }
    fontSize *= 0.9;
  }
  context.fillText(text, centerX, centerY);
}

function drawStorefrontSignAtlas(context: CanvasRenderingContext2D): void {
  const width = SIGN_ATLAS_SIZE.width;
  const height = SIGN_ATLAS_SIZE.height;
  const cellWidth = width / SIGN_ATLAS_SIZE.columns;
  const cellHeight = height / SIGN_ATLAS_SIZE.rows;
  let slot = 0;
  for (let row = 0; row < SIGN_ATLAS_SIZE.rows; row += 1) {
    for (let column = 0; column < SIGN_ATLAS_SIZE.columns; column += 1) {
      const palette = signPalette(slot);
      const x = column * cellWidth;
      const y = row * cellHeight;
      context.fillStyle = rgba(palette.background, 1);
      context.fillRect(x, y, cellWidth, cellHeight);
      // Subtle two-tone panel and accent bands.
      context.fillStyle = rgba(palette.accent, 0.16);
      context.fillRect(x, y, cellWidth, 22);
      context.fillRect(x, y + cellHeight * 0.5, cellWidth, cellHeight * 0.5);
      context.fillStyle = rgba(palette.accent, 0.95);
      context.fillRect(x, y, cellWidth, 9);
      context.fillRect(x, y + cellHeight - 9, cellWidth, 9);
      context.fillStyle = rgba(palette.text, 0.24);
      context.fillRect(x + 12, y + 18, cellWidth - 24, 3);
      context.fillRect(x + 12, y + cellHeight - 21, cellWidth - 24, 3);
      const label = STOREFRONT_SIGN_LABELS[slot % STOREFRONT_SIGN_LABELS.length] ?? "CAFE";
      drawFittedText(
        context,
        label,
        x + cellWidth / 2,
        y + cellHeight / 2 + 2,
        cellWidth - 34,
        56,
        palette.text,
      );
      slot += 1;
    }
  }
}

function drawBillboardAtlas(context: CanvasRenderingContext2D): void {
  const width = BILLBOARD_ATLAS_SIZE.width;
  const height = BILLBOARD_ATLAS_SIZE.height;
  const cellWidth = width / BILLBOARD_ATLAS_SIZE.columns;
  const cellHeight = height / BILLBOARD_ATLAS_SIZE.rows;
  const slots = [3, 1, 4, 12];
  let index = 0;
  for (let row = 0; row < BILLBOARD_ATLAS_SIZE.rows; row += 1) {
    for (let column = 0; column < BILLBOARD_ATLAS_SIZE.columns; column += 1) {
      const palette = signPalette(slots[index % slots.length] ?? 0);
      const x = column * cellWidth;
      const y = row * cellHeight;
      const gradient = context.createLinearGradient(x, y, x + cellWidth, y + cellHeight);
      gradient.addColorStop(0, rgba(palette.background, 1));
      gradient.addColorStop(1, rgba(palette.accent, 0.8));
      context.fillStyle = gradient;
      context.fillRect(x, y, cellWidth, cellHeight);
      // Generic graphic motifs: skyline bars, sun disc, market stripes, solar grid, fiber arcs.
      context.fillStyle = rgba(palette.accent, 0.95);
      context.beginPath();
      context.arc(x + cellWidth * 0.8, y + cellHeight * 0.28, 42, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = rgba(palette.background, 0.92);
      for (let bar = 0; bar < 7; bar += 1) {
        const barHeight = 26 + ((bar * 37 + index * 19) % 72);
        context.fillRect(
          x + cellWidth * 0.58 + bar * 26,
          y + cellHeight - barHeight - 18,
          20,
          barHeight,
        );
      }
      context.fillStyle = rgba(palette.text, 0.18);
      for (let stripe = 0; stripe < 5; stripe += 1) {
        context.fillRect(x + 24, y + 24 + stripe * 42, cellWidth * 0.42, 4);
      }
      const title = BILLBOARD_POSTERS[index % BILLBOARD_POSTERS.length] ?? ["SOUTH METRO", "FIBER"];
      drawFittedText(context, title[0], x + cellWidth * 0.34, y + 74, cellWidth * 0.58, 58, palette.text);
      drawFittedText(
        context,
        title[1],
        x + cellWidth * 0.34,
        y + 134,
        cellWidth * 0.58,
        46,
        palette.text,
      );
      drawFittedText(
        context,
        "LAS PIÑAS • SOUTH METRO",
        x + cellWidth * 0.5,
        y + cellHeight - 26,
        cellWidth - 48,
        22,
        palette.text,
      );
      index += 1;
    }
  }
}

function createAtlasTexture(
  kind: "sign" | "billboard",
): THREE.Texture {
  const size = kind === "sign" ? SIGN_ATLAS_SIZE : BILLBOARD_ATLAS_SIZE;
  const canvasPair = createCanvas2d(size.width, size.height);
  if (canvasPair === null) {
    return fallbackDataTexture(`${kind}-atlas-fallback`);
  }
  if (kind === "sign") {
    drawStorefrontSignAtlas(canvasPair.context);
  } else {
    drawBillboardAtlas(canvasPair.context);
  }
  const texture = new THREE.CanvasTexture(canvasPair.canvas);
  texture.name = `${kind}-atlas`;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = PROP_SIGN_ATLAS_ANISOTROPY;
  texture.needsUpdate = true;
  return texture;
}

function createLampPoolTexture(): THREE.Texture {
  const canvasPair = createCanvas2d(128, 128);
  if (canvasPair === null) {
    return fallbackDataTexture("lamp-pool-fallback");
  }
  const context = canvasPair.context;
  const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
  const white = STREET_PROP_PALETTE.lampPoolGradient;
  gradient.addColorStop(0, rgba(white, 0.95));
  gradient.addColorStop(0.45, rgba(white, 0.4));
  gradient.addColorStop(1, rgba(white, 0));
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvasPair.canvas);
  texture.name = "lamp-pool-texture";
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

function propTransform(prop: BakedProp, lift = 0): THREE.Matrix4 {
  const position = new THREE.Vector3(prop.x, prop.groundElevation + lift, prop.z);
  const quaternion = new THREE.Quaternion().setFromAxisAngle(Y_AXIS, prop.yawRad);
  const scale = new THREE.Vector3(1, 1, 1);
  return new THREE.Matrix4().compose(position, quaternion, scale);
}

function atlasCellUv(
  slot: number,
  columns: number,
  rows: number,
  insetPx: number,
): readonly [number, number, number, number] {
  const safeSlot = ((slot % (columns * rows)) + columns * rows) % (columns * rows);
  const column = safeSlot % columns;
  const row = Math.floor(safeSlot / columns);
  const padU = insetPx / SIGN_ATLAS_SIZE.width;
  const padV = insetPx / SIGN_ATLAS_SIZE.height;
  const u0 = column / columns + padU;
  const u1 = (column + 1) / columns - padU;
  const v1 = 1 - row / rows - padV;
  const v0 = 1 - (row + 1) / rows + padV;
  return [u0, v0, u1, v1] as const;
}

class VerticalQuadAccumulator {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly uvs: number[] = [];

  addQuad(
    x: number,
    baseY: number,
    z: number,
    width: number,
    height: number,
    yawRad: number,
    uv: readonly [number, number, number, number],
  ): void {
    const cos = Math.cos(yawRad);
    const sin = Math.sin(yawRad);
    const half = width / 2;
    const nx = sin;
    const nz = cos;
    const world = (lx: number, ly: number, lz: number): readonly [number, number, number] => [
      x + lx * cos + lz * sin,
      baseY + ly,
      z - lx * sin + lz * cos,
    ];
    const bl = world(-half, 0, 0);
    const br = world(half, 0, 0);
    const tr = world(half, height, 0);
    const tl = world(-half, height, 0);
    const [u0, v0, u1, v1] = uv;
    this.positions.push(
      bl[0], bl[1], bl[2],
      br[0], br[1], br[2],
      tr[0], tr[1], tr[2],
      bl[0], bl[1], bl[2],
      tr[0], tr[1], tr[2],
      tl[0], tl[1], tl[2],
    );
    for (let index = 0; index < 6; index += 1) {
      this.normals.push(nx, 0, nz);
    }
    this.uvs.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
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

export function buildUtilityCableGeometry(
  props: readonly BakedProp[],
): THREE.BufferGeometry | null {
  const poles = props
    .filter(
      (prop) =>
        prop.kind === "utility_pole" &&
        Number.isFinite(prop.x) &&
        Number.isFinite(prop.z) &&
        Number.isFinite(prop.groundElevation),
    )
    .map((prop) => ({
      x: prop.x,
      z: prop.z,
      y: prop.groundElevation + UTILITY_POLE_CABLE_ATTACH_Y,
    }));
  if (poles.length < 2) {
    return null;
  }
  const pairKeys = new Set<string>();
  const pairs: [number, number][] = [];
  for (let index = 0; index < poles.length; index += 1) {
    const pole = poles[index];
    if (pole === undefined) {
      continue;
    }
    const candidates: { readonly other: number; readonly distance: number }[] = [];
    for (let otherIndex = 0; otherIndex < poles.length; otherIndex += 1) {
      if (otherIndex === index) {
        continue;
      }
      const other = poles[otherIndex];
      if (other === undefined) {
        continue;
      }
      const distance = Math.hypot(other.x - pole.x, other.z - pole.z);
      if (distance > 1 && distance <= UTILITY_POLE_MAX_CABLE_SPAN_METERS) {
        candidates.push({ other: otherIndex, distance });
      }
    }
    candidates.sort((a, b) => a.distance - b.distance || a.other - b.other);
    for (const candidate of candidates.slice(0, 2)) {
      const low = Math.min(index, candidate.other);
      const high = Math.max(index, candidate.other);
      const key = `${low}:${high}`;
      if (pairKeys.has(key)) {
        continue;
      }
      pairKeys.add(key);
      pairs.push([low, high]);
    }
  }
  if (pairs.length === 0) {
    return null;
  }
  const positions: number[] = [];
  const wireOffsets = [-0.85, 0, 0.85];
  for (const pair of pairs) {
    const a = poles[pair[0]];
    const b = poles[pair[1]];
    if (a === undefined || b === undefined) {
      continue;
    }
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const span = Math.hypot(dx, dz);
    if (span < 1e-3) {
      continue;
    }
    const nx = -dz / span;
    const nz = dx / span;
    const sag = Math.min(
      UTILITY_POLE_CABLE_MAX_SAG_METERS,
      Math.max(UTILITY_POLE_CABLE_MIN_SAG_METERS, span * UTILITY_POLE_CABLE_SAG_RATIO),
    );
    for (const offset of wireOffsets) {
      const ax = a.x + nx * offset;
      const az = a.z + nz * offset;
      const bx = b.x + nx * offset;
      const bz = b.z + nz * offset;
      const sampleY = (t: number): number => a.y + (b.y - a.y) * t - sag * 4 * t * (1 - t);
      for (let segment = 0; segment < UTILITY_POLE_CABLE_SEGMENTS; segment += 1) {
        const t0 = segment / UTILITY_POLE_CABLE_SEGMENTS;
        const t1 = (segment + 1) / UTILITY_POLE_CABLE_SEGMENTS;
        positions.push(
          ax + (bx - ax) * t0, sampleY(t0), az + (bz - az) * t0,
          ax + (bx - ax) * t1, sampleY(t1), az + (bz - az) * t1,
        );
      }
    }
  }
  if (positions.length === 0) {
    return null;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.name = "utility-overhead-cables";
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

export interface StreetPropsInput {
  readonly props: readonly BakedProp[];
  readonly intersections?: readonly BakedIntersection[];
}

export interface StreetPropsCounts {
  readonly streetlights: number;
  readonly trafficLights: number;
  readonly utilityPoles: number;
  readonly parkedCars: number;
  readonly storefrontSigns: number;
  readonly billboards: number;
  readonly cableSpans: number;
}

export interface StreetPropsResult {
  readonly group: THREE.Group;
  readonly meshes: readonly THREE.Object3D[];
  readonly counts: StreetPropsCounts;
  readonly update: (timeSeconds: number, duskFactor: number) => void;
  readonly dispose: () => void;
}

function buildTrafficSignalLensMaterial(): THREE.ShaderMaterial {
  const palette = STREET_PROP_PALETTE;
  return new THREE.ShaderMaterial({
    name: "traffic-signal-lens-material",
    uniforms: {
      uTime: { value: 0 },
      uCycle: { value: TRAFFIC_SIGNAL_CYCLE_SECONDS },
      uGreen: { value: TRAFFIC_SIGNAL_GREEN_SECONDS },
      uAmber: { value: TRAFFIC_SIGNAL_AMBER_SECONDS },
      uRedColor: { value: linearColor(palette.signalRed) },
      uRedDim: { value: linearColor(palette.signalRedDim) },
      uAmberColor: { value: linearColor(palette.signalAmber) },
      uAmberDim: { value: linearColor(palette.signalAmberDim) },
      uGreenColor: { value: linearColor(palette.signalGreen) },
      uGreenDim: { value: linearColor(palette.signalGreenDim) },
    },
    vertexShader: /* glsl */ `
      attribute float aSlot;
      attribute float aPhaseOffset;
      varying float vSlot;
      varying float vPhaseOffset;

      void main() {
        vSlot = aSlot;
        vPhaseOffset = aPhaseOffset;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uCycle;
      uniform float uGreen;
      uniform float uAmber;
      uniform vec3 uRedColor;
      uniform vec3 uRedDim;
      uniform vec3 uAmberColor;
      uniform vec3 uAmberDim;
      uniform vec3 uGreenColor;
      uniform vec3 uGreenDim;
      varying float vSlot;
      varying float vPhaseOffset;

      void main() {
        float phase = mod(mod(uTime + vPhaseOffset, uCycle) + uCycle, uCycle);
        float isRed = phase >= (uGreen + uAmber) ? 1.0 : 0.0;
        float isAmber = (phase >= uGreen && phase < (uGreen + uAmber)) ? 1.0 : 0.0;
        float isGreen = phase < uGreen ? 1.0 : 0.0;
        vec3 activeColor = uRedColor;
        vec3 dimColor = uRedDim;
        float litLevel = isRed;
        if (vSlot >= 0.5 && vSlot < 1.5) {
          activeColor = uAmberColor;
          dimColor = uAmberDim;
          litLevel = isAmber;
        } else if (vSlot >= 1.5) {
          activeColor = uGreenColor;
          dimColor = uGreenDim;
          litLevel = isGreen;
        }
        vec3 color = mix(dimColor, activeColor, litLevel);
        color *= mix(0.7, 1.75, litLevel);
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    side: THREE.FrontSide,
    depthWrite: true,
    transparent: false,
    fog: false,
  });
}

function addInstancedMesh(
  group: THREE.Group,
  meshes: THREE.Object3D[],
  name: string,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  count: number,
  staticShadow: boolean,
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.name = name;
  mesh.castShadow = staticShadow;
  mesh.receiveShadow = staticShadow;
  mesh.frustumCulled = true;
  group.add(mesh);
  meshes.push(mesh);
  return mesh;
}

export function createStreetPropsGroup(input: StreetPropsInput): StreetPropsResult {
  const group = new THREE.Group();
  group.name = "street-props-group";
  const meshes: THREE.Object3D[] = [];
  const geometrySet = new Set<THREE.BufferGeometry>();
  const materialSet = new Set<THREE.Material>();
  const textureSet = new Set<THREE.Texture>();
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  const intersections = input.intersections ?? [];
  const props = input.props.filter(
    (prop) => Number.isFinite(prop.x) && Number.isFinite(prop.z) && Number.isFinite(prop.yawRad),
  );
  const streetlights = props.filter((prop) => prop.kind === "streetlight");
  const trafficLights = props.filter((prop) => prop.kind === "traffic_light");
  const utilityPoles = props.filter((prop) => prop.kind === "utility_pole");
  const parkedCars = props.filter((prop) => prop.kind === "parked_car");
  const storefrontSigns = props.filter((prop) => prop.kind === "storefront_sign");
  const billboards = props.filter((prop) => prop.kind === "billboard");

  const trackGeometry = (geometry: THREE.BufferGeometry): THREE.BufferGeometry => {
    geometrySet.add(geometry);
    return geometry;
  };
  const trackMaterial = <T extends THREE.Material>(material: T): T => {
    materialSet.add(material);
    materials.push(material);
    return material;
  };
  const trackTexture = <T extends THREE.Texture>(texture: T): T => {
    textureSet.add(texture);
    textures.push(texture);
    return texture;
  };

  let poolMaterial: THREE.MeshBasicMaterial | null = null;
  let poolMesh: THREE.InstancedMesh | null = null;
  let bulbMaterial: THREE.MeshBasicMaterial | null = null;
  let lensMaterial: THREE.ShaderMaterial | null = null;
  let signMaterial: THREE.MeshStandardMaterial | null = null;
  let billboardMaterial: THREE.MeshStandardMaterial | null = null;

  if (streetlights.length > 0) {
    const poleGeometry = trackGeometry(buildStreetlightPoleGeometry());
    const bulbGeometry = trackGeometry(buildStreetlightBulbGeometry());
    const poolGeometry = trackGeometry(buildStreetlightPoolGeometry());
    const poleMaterial = trackMaterial(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.6,
        metalness: 0.32,
      }),
    );
    poleMaterial.name = "streetlight-pole-material";
    bulbMaterial = trackMaterial(
      new THREE.MeshBasicMaterial({
        color: linearColor(STREET_PROP_PALETTE.lampGlassDay),
      }),
    );
    bulbMaterial.name = "streetlight-bulb-material";
    const poolTexture = trackTexture(createLampPoolTexture());
    poolMaterial = trackMaterial(
      new THREE.MeshBasicMaterial({
        color: linearColor(STREET_PROP_PALETTE.lampPool),
        map: poolTexture,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
        side: THREE.DoubleSide,
      }),
    );
    poolMaterial.name = "streetlight-pool-material";
    const poleMesh = addInstancedMesh(group, meshes, "streetlights-poles", poleGeometry, poleMaterial, streetlights.length, true);
    const bulbMesh = addInstancedMesh(group, meshes, "streetlights-bulbs", bulbGeometry, bulbMaterial, streetlights.length, false);
    poolMesh = addInstancedMesh(group, meshes, "streetlights-ground-pools", poolGeometry, poolMaterial, streetlights.length, false);
    poolMesh.renderOrder = 2;
    for (let index = 0; index < streetlights.length; index += 1) {
      const prop = streetlights[index];
      if (prop === undefined) {
        continue;
      }
      const matrix = propTransform(prop, 0.02);
      poleMesh.setMatrixAt(index, matrix);
      bulbMesh.setMatrixAt(index, matrix);
      poolMesh.setMatrixAt(index, matrix);
    }
    poleMesh.instanceMatrix.needsUpdate = true;
    bulbMesh.instanceMatrix.needsUpdate = true;
    poolMesh.instanceMatrix.needsUpdate = true;
    poleMesh.computeBoundingSphere();
    bulbMesh.computeBoundingSphere();
    poolMesh.computeBoundingSphere();
  }

  if (trafficLights.length > 0) {
    const housingGeometry = trackGeometry(buildTrafficLightHousingGeometry());
    const housingMaterial = trackMaterial(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.62,
        metalness: 0.38,
      }),
    );
    housingMaterial.name = "traffic-light-housing-material";
    const housingMesh = addInstancedMesh(group, meshes, "traffic-light-housings", housingGeometry, housingMaterial, trafficLights.length, true);
    for (let index = 0; index < trafficLights.length; index += 1) {
      const prop = trafficLights[index];
      if (prop === undefined) {
        continue;
      }
      housingMesh.setMatrixAt(index, propTransform(prop, 0.02));
    }
    housingMesh.instanceMatrix.needsUpdate = true;
    housingMesh.computeBoundingSphere();

    const lensGeometry = trackGeometry(new THREE.CircleGeometry(0.16, 12));
    const instanceCount = trafficLights.length * 3;
    const slots = new Float32Array(instanceCount);
    const offsets = new Float32Array(instanceCount);
    let cursor = 0;
    for (const prop of trafficLights) {
      const key = signalKeyForLightProp(prop, intersections);
      const phaseOffset = hashUnit(key) * TRAFFIC_SIGNAL_CYCLE_SECONDS;
      for (let slot = 0; slot < 3; slot += 1) {
        slots[cursor] = slot;
        offsets[cursor] = phaseOffset;
        cursor += 1;
      }
    }
    lensGeometry.setAttribute("aSlot", new THREE.InstancedBufferAttribute(slots, 1));
    lensGeometry.setAttribute("aPhaseOffset", new THREE.InstancedBufferAttribute(offsets, 1));
    lensMaterial = trackMaterial(buildTrafficSignalLensMaterial());
    const lensMesh = new THREE.InstancedMesh(lensGeometry, lensMaterial, instanceCount);
    lensMesh.name = "traffic-light-lenses";
    lensMesh.castShadow = false;
    lensMesh.receiveShadow = false;
    lensMesh.frustumCulled = false;
    let lensCursor = 0;
    for (const prop of trafficLights) {
      const baseMatrix = propTransform(prop, 0.02);
      for (let slot = 0; slot < 3; slot += 1) {
        const localY = TRAFFIC_SIGNAL_LENS_LOCAL_Y[slot] ?? 5.45;
        const lensMatrix = baseMatrix
          .clone()
          .multiply(
            new THREE.Matrix4().makeTranslation(
              TRAFFIC_SIGNAL_LENS_LOCAL_X,
              localY,
              TRAFFIC_SIGNAL_LENS_LOCAL_Z,
            ),
          );
        lensMesh.setMatrixAt(lensCursor, lensMatrix);
        lensCursor += 1;
      }
    }
    lensMesh.instanceMatrix.needsUpdate = true;
    group.add(lensMesh);
    meshes.push(lensMesh);
  }

  let cableSpans = 0;
  if (utilityPoles.length > 0) {
    const poleGeometry = trackGeometry(buildUtilityPoleGeometry());
    const poleMaterial = trackMaterial(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.82,
        metalness: 0.12,
      }),
    );
    poleMaterial.name = "utility-pole-material";
    const poleMesh = addInstancedMesh(group, meshes, "utility-poles", poleGeometry, poleMaterial, utilityPoles.length, true);
    for (let index = 0; index < utilityPoles.length; index += 1) {
      const prop = utilityPoles[index];
      if (prop === undefined) {
        continue;
      }
      poleMesh.setMatrixAt(index, propTransform(prop, 0.02));
    }
    poleMesh.instanceMatrix.needsUpdate = true;
    poleMesh.computeBoundingSphere();

    const cableGeometry = buildUtilityCableGeometry(utilityPoles);
    if (cableGeometry !== null) {
      trackGeometry(cableGeometry);
      const cableMaterial = trackMaterial(
        new THREE.LineBasicMaterial({
          color: linearColor(STREET_PROP_PALETTE.cable),
          transparent: true,
          opacity: 0.92,
          fog: true,
        }),
      );
      cableMaterial.name = "utility-cable-material";
      const cableLines = new THREE.LineSegments(cableGeometry, cableMaterial);
      cableLines.name = "utility-overhead-cables";
      cableLines.castShadow = false;
      cableLines.receiveShadow = false;
      group.add(cableLines);
      meshes.push(cableLines);
      const positionAttribute = cableGeometry.getAttribute("position");
      cableSpans = Math.round(
        positionAttribute.count / (2 * UTILITY_POLE_CABLE_SEGMENTS * 3),
      );
    }
  }

  if (parkedCars.length > 0) {
    const parkedMaterial = trackMaterial(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.52,
        metalness: 0.18,
      }),
    );
    parkedMaterial.name = "parked-car-material";
    const variants: readonly ("sedan" | "suv_van" | "pickup" | "truck_small")[] = [
      "sedan",
      "suv_van",
      "pickup",
      "truck_small",
    ];
    const paintKeys = Object.keys(VEHICLE_PAINT_PALETTE);
    const paintRecord = VEHICLE_PAINT_PALETTE as Readonly<Record<string, RgbTuple>>;
    for (const variant of variants) {
      const variantProps = parkedCars.filter((prop) => (prop.variant ?? "sedan") === variant);
      if (variantProps.length === 0) {
        continue;
      }
      const geometry = trackGeometry(buildVehicleTemplateGeometry(variant));
      const mesh = addInstancedMesh(group, meshes, `parked-cars-${variant}`, geometry, parkedMaterial, variantProps.length, true);
      const color = new THREE.Color();
      let cursor = 0;
      for (const prop of parkedCars) {
        if ((prop.variant ?? "sedan") !== variant) {
          continue;
        }
        const colorKey = prop.colorKey ?? paintKeys[cursor % paintKeys.length] ?? "silver";
        const tuple =
          paintRecord[colorKey] ??
          paintRecord[paintKeys[cursor % paintKeys.length] ?? "silver"] ??
          VEHICLE_PAINT_PALETTE.silver;
        const linear = srgbTupleToLinear(tuple);
        color.setRGB(linear.r, linear.g, linear.b);
        mesh.setColorAt(cursor, color);
        mesh.setMatrixAt(cursor, propTransform(prop, PARKED_Y_LIFT_METERS));
        cursor += 1;
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor !== null) {
        mesh.instanceColor.needsUpdate = true;
      }
      mesh.computeBoundingSphere();
    }
  }

  if (storefrontSigns.length > 0) {
    const accumulator = new VerticalQuadAccumulator();
    for (let index = 0; index < storefrontSigns.length; index += 1) {
      const prop = storefrontSigns[index];
      if (prop === undefined) {
        continue;
      }
      const blade = prop.variant === "projecting_blade";
      const width = blade
        ? prop.widthMeters ?? SIGN_BLADE_DEFAULT_WIDTH_METERS
        : prop.widthMeters ?? SIGN_FASCIA_DEFAULT_WIDTH_METERS;
      const height = blade ? SIGN_BLADE_HEIGHT_METERS : SIGN_FASCIA_HEIGHT_METERS;
      const elevation = blade ? SIGN_BLADE_ELEVATION_METERS : SIGN_FASCIA_ELEVATION_METERS;
      const slot = hashString(prop.id) % (SIGN_ATLAS_SIZE.columns * SIGN_ATLAS_SIZE.rows);
      const uv = atlasCellUv(slot, SIGN_ATLAS_SIZE.columns, SIGN_ATLAS_SIZE.rows, 4);
      accumulator.addQuad(
        prop.x,
        prop.groundElevation + elevation,
        prop.z,
        Math.max(width, 0.4),
        height,
        prop.yawRad,
        uv,
      );
    }
    const signGeometry = accumulator.toGeometry("storefront-signs");
    if (signGeometry !== null) {
      trackGeometry(signGeometry);
      const atlasTexture = trackTexture(createAtlasTexture("sign"));
      signMaterial = trackMaterial(
        new THREE.MeshStandardMaterial({
          map: atlasTexture,
          emissiveMap: atlasTexture,
          emissive: linearColor(SIGNAGE_EMISSIVE_WHITE),
          emissiveIntensity: SIGN_EMISSIVE_DAY_INTENSITY,
          roughness: 0.6,
          metalness: 0,
          side: THREE.DoubleSide,
        }),
      );
      signMaterial.name = "storefront-sign-material";
      const signMesh = new THREE.Mesh(signGeometry, signMaterial);
      signMesh.name = "storefront-signs";
      signMesh.castShadow = false;
      signMesh.receiveShadow = false;
      group.add(signMesh);
      meshes.push(signMesh);
    }
  }

  if (billboards.length > 0) {
    const frameGeometry = trackGeometry(buildBillboardFrameGeometry());
    const frameMaterial = trackMaterial(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.62,
        metalness: 0.4,
      }),
    );
    frameMaterial.name = "billboard-frame-material";
    const frameMesh = addInstancedMesh(group, meshes, "billboard-frames", frameGeometry, frameMaterial, billboards.length, true);
    const accumulator = new VerticalQuadAccumulator();
    for (let index = 0; index < billboards.length; index += 1) {
      const prop = billboards[index];
      if (prop === undefined) {
        continue;
      }
      const width = prop.widthMeters ?? BILLBOARD_DEFAULT_WIDTH_METERS;
      const position = new THREE.Vector3(prop.x, prop.groundElevation + 0.02, prop.z);
      const quaternion = new THREE.Quaternion().setFromAxisAngle(Y_AXIS, prop.yawRad);
      const scale = new THREE.Vector3(width / BILLBOARD_DEFAULT_WIDTH_METERS, 1, 1);
      frameMesh.setMatrixAt(index, new THREE.Matrix4().compose(position, quaternion, scale));
      const slot = hashString(prop.id) % (BILLBOARD_ATLAS_SIZE.columns * BILLBOARD_ATLAS_SIZE.rows);
      const uv = atlasCellUv(slot, BILLBOARD_ATLAS_SIZE.columns, BILLBOARD_ATLAS_SIZE.rows, 6);
      accumulator.addQuad(
        prop.x,
        prop.groundElevation + BILLBOARD_BASE_HEIGHT_METERS,
        prop.z,
        Math.max(width, 2),
        BILLBOARD_HEIGHT_METERS,
        prop.yawRad,
        uv,
      );
    }
    frameMesh.instanceMatrix.needsUpdate = true;
    frameMesh.computeBoundingSphere();
    const posterGeometry = accumulator.toGeometry("billboard-posters");
    if (posterGeometry !== null) {
      trackGeometry(posterGeometry);
      const billboardTexture = trackTexture(createAtlasTexture("billboard"));
      billboardMaterial = trackMaterial(
        new THREE.MeshStandardMaterial({
          map: billboardTexture,
          emissiveMap: billboardTexture,
          emissive: linearColor(SIGNAGE_EMISSIVE_WHITE),
          emissiveIntensity: SIGN_EMISSIVE_DAY_INTENSITY,
          roughness: 0.64,
          metalness: 0,
          side: THREE.DoubleSide,
        }),
      );
      billboardMaterial.name = "billboard-poster-material";
      const posterMesh = new THREE.Mesh(posterGeometry, billboardMaterial);
      posterMesh.name = "billboard-posters";
      posterMesh.castShadow = true;
      posterMesh.receiveShadow = true;
      group.add(posterMesh);
      meshes.push(posterMesh);
    }
  }

  const dayBulbColor = linearColor(STREET_PROP_PALETTE.lampGlassDay);
  const duskBulbColor = linearColor(STREET_PROP_PALETTE.lampGlow);

  const update = (timeSeconds: number, duskFactor: number): void => {
    const safeTime = Number.isFinite(timeSeconds) ? timeSeconds : 0;
    const dusk = Math.min(1, Math.max(0, Number.isFinite(duskFactor) ? duskFactor : 0));
    if (lensMaterial !== null) {
      const timeUniform = lensMaterial.uniforms["uTime"];
      if (timeUniform !== undefined) {
        timeUniform.value = safeTime;
      }
    }
    if (bulbMaterial !== null) {
      bulbMaterial.color.copy(dayBulbColor).lerp(duskBulbColor, dusk);
    }
    if (poolMaterial !== null) {
      poolMaterial.opacity = dusk * STREETLIGHT_POOL_OPACITY;
    }
    if (poolMesh !== null) {
      poolMesh.visible = dusk > 0.015;
    }
    if (signMaterial !== null) {
      signMaterial.emissiveIntensity =
        SIGN_EMISSIVE_DAY_INTENSITY +
        (SIGN_EMISSIVE_DUSK_INTENSITY - SIGN_EMISSIVE_DAY_INTENSITY) * dusk;
    }
    if (billboardMaterial !== null) {
      billboardMaterial.emissiveIntensity =
        SIGN_EMISSIVE_DAY_INTENSITY +
        (BILLBOARD_EMISSIVE_DUSK_INTENSITY - SIGN_EMISSIVE_DAY_INTENSITY) * dusk;
    }
  };

  const dispose = (): void => {
    for (const geometry of geometrySet) {
      geometry.dispose();
    }
    for (const material of materialSet) {
      material.dispose();
    }
    for (const texture of textureSet) {
      texture.dispose();
    }
    group.clear();
  };

  update(0, 0);

  return {
    group,
    meshes,
    counts: {
      streetlights: streetlights.length,
      trafficLights: trafficLights.length,
      utilityPoles: utilityPoles.length,
      parkedCars: parkedCars.length,
      storefrontSigns: storefrontSigns.length,
      billboards: billboards.length,
      cableSpans,
    },
    update,
    dispose,
  };
}
