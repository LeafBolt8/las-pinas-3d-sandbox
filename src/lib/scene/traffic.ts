import * as THREE from "three";
import * as BufferGeometryUtils from "three/addons/utils/BufferGeometryUtils.js";
import {
  TRAFFIC_INTERSECTION_MATCH_RADIUS_METERS,
  TRAFFIC_MAX_VEHICLES,
  TRAFFIC_MIN_HEADWAY_METERS,
  TRAFFIC_MIN_LANE_LENGTH_METERS,
  TRAFFIC_STOP_LOOKAHEAD_METERS,
} from "../constants/world";
import {
  VEHICLE_PAINT_PALETTE,
  VEHICLE_TEMPLATE_SHADES,
  srgbTupleToLinear,
} from "../constants/theme";
import {
  VEHICLE_TEMPLATE_SPECS,
  buildVehicleTemplateGeometry,
  getSignalState,
  signalKeyForIntersection,
  type VehicleGeometryKind,
} from "./street-props";
import type {
  BakedIntersection,
  BakedTrafficLane,
  RgbTuple,
  TrafficSamplePosition,
} from "../../types/world";

const TRAFFIC_VEHICLE_KINDS: readonly TrafficVehicleKind[] = [
  "sedan",
  "suv_van",
  "jeepney",
  "box_truck",
  "motorcycle",
];

export type TrafficVehicleKind = "sedan" | "suv_van" | "jeepney" | "box_truck" | "motorcycle";

const VEHICLE_MIX: Readonly<Record<TrafficVehicleKind, number>> = {
  sedan: 0.34,
  suv_van: 0.24,
  jeepney: 0.14,
  box_truck: 0.1,
  motorcycle: 0.18,
};

const SPEED_FACTOR: Readonly<Record<TrafficVehicleKind, number>> = {
  sedan: 1.0,
  suv_van: 0.92,
  jeepney: 0.78,
  box_truck: 0.72,
  motorcycle: 1.06,
};

const PAINT_KEYS_BY_KIND: Readonly<Record<TrafficVehicleKind, readonly string[]>> = {
  sedan: [
    "white",
    "silver",
    "dark_charcoal",
    "black",
    "crimson_red",
    "navy_blue",
    "maroon",
    "taxi_yellow",
    "teal_green",
  ],
  suv_van: ["white", "white", "pearl_silver", "silver", "dark_charcoal", "black", "navy_blue"],
  jeepney: ["jeepney_yellow_orange", "crimson_red", "navy_blue", "teal_green", "silver"],
  box_truck: ["white", "pearl_silver", "fleet_cream", "fleet_orange", "navy_blue"],
  motorcycle: ["crimson_red", "navy_blue", "black", "teal_green", "jeepney_yellow_orange"],
};

const TRAFFIC_MAX_ACCELERATION = 2.2;
const TRAFFIC_MAX_DECELERATION = 4.5;
const TRAFFIC_STOP_LINE_OFFSET_METERS = 3.0;
const TRAFFIC_STOP_HOLD_BUFFER_METERS = 0.08;
const TRAFFIC_DEFAULT_SAMPLE_COUNT = 8;
const TRAFFIC_BODY_Y_LIFT_METERS = 0.04;
const LIGHT_REFERENCE_WIDTH_METERS = 1.8;
const LIGHT_REFERENCE_LENGTH_METERS = 4.4;
const LIGHT_REFERENCE_HEIGHT_METERS = 0.72;
const LIGHT_OPACITY_START_DUSK = 0.25;
const LIGHT_FADE_SPAN = 0.5;

interface LanePoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

interface SignalStop {
  readonly key: string;
  readonly s: number;
}

interface LaneData {
  readonly points: readonly LanePoint[];
  readonly cumulative: readonly number[];
  readonly length: number;
  readonly speedLimitMps: number;
  readonly vehicleIndices: number[];
  readonly stops: readonly SignalStop[];
}

interface VehicleState {
  readonly kind: TrafficVehicleKind;
  readonly geometryKind: VehicleGeometryKind;
  readonly laneIndex: number;
  readonly bucketIndex: number;
  readonly lengthMeters: number;
  readonly baseSpeedMps: number;
  s: number;
  speedMps: number;
}

interface SampleScratch {
  x: number;
  y: number;
  z: number;
  yawRad: number;
}

export interface TrafficInput {
  readonly lanes?: readonly BakedTrafficLane[];
  readonly intersections?: readonly BakedIntersection[];
}

export interface TrafficSystem {
  readonly group: THREE.Group;
  readonly meshes: readonly THREE.Object3D[];
  readonly vehiclesTotal: number;
  readonly countsByKind: Readonly<Record<string, number>>;
  readonly update: (dtSeconds: number, timeSeconds: number, duskFactor: number) => void;
  readonly getSamplePositions: (maxCount?: number) => TrafficSamplePosition[];
  readonly dispose: () => void;
}

function mixFraction(index: number): number {
  let value = Math.imul(index + 1, 2_654_435_761) >>> 0;
  value ^= value >>> 15;
  value = Math.imul(value, 2_246_822_519) >>> 0;
  value ^= value >>> 13;
  return (value >>> 0) / 4_294_967_296;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function vehicleKindForIndex(index: number): TrafficVehicleKind {
  const fraction = mixFraction(index);
  let cumulative = 0;
  for (const kind of TRAFFIC_VEHICLE_KINDS) {
    cumulative += VEHICLE_MIX[kind];
    if (fraction < cumulative) {
      return kind;
    }
  }
  return "motorcycle";
}

function geometryKindFor(kind: TrafficVehicleKind): VehicleGeometryKind {
  return kind;
}

function paintForVehicle(kind: TrafficVehicleKind, index: number): RgbTuple {
  const keys = PAINT_KEYS_BY_KIND[kind];
  const key = keys[Math.floor(mixFraction(index * 7 + 11) * keys.length) % keys.length] ?? "silver";
  const paintRecord = VEHICLE_PAINT_PALETTE as Readonly<Record<string, RgbTuple>>;
  return paintRecord[key] ?? VEHICLE_PAINT_PALETTE.silver;
}

function setPartColor(geometry: THREE.BufferGeometry, tuple: RgbTuple): void {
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

function buildVehicleLightGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const addLightBox = (x: number, y: number, z: number, tuple: RgbTuple): void => {
    const geometry = new THREE.BoxGeometry(0.34, 0.15, 0.07);
    geometry.translate(x, y, z);
    setPartColor(geometry, tuple);
    parts.push(geometry);
  };
  for (const x of [-0.62, 0.62]) {
    addLightBox(x, LIGHT_REFERENCE_HEIGHT_METERS, 2.17, VEHICLE_TEMPLATE_SHADES.headlight);
    addLightBox(x, LIGHT_REFERENCE_HEIGHT_METERS, -2.17, VEHICLE_TEMPLATE_SHADES.taillight);
  }
  const merged = BufferGeometryUtils.mergeGeometries(parts, false);
  for (const part of parts) {
    part.dispose();
  }
  if (merged === null) {
    throw new Error("Could not merge vehicle light geometry");
  }
  merged.name = "traffic-vehicle-lights";
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

function addLaneStops(
  lane: { readonly points: readonly LanePoint[]; readonly cumulative: readonly number[]; readonly length: number },
  intersections: readonly BakedIntersection[],
): SignalStop[] {
  const stops: SignalStop[] = [];
  const seen = new Set<string>();
  for (const intersection of intersections) {
    if (!intersection.hasTrafficSignal) {
      continue;
    }
    if (!Number.isFinite(intersection.x) || !Number.isFinite(intersection.z)) {
      continue;
    }
    let bestDistance = Number.POSITIVE_INFINITY;
    let bestArc = 0;
    for (let index = 0; index < lane.points.length - 1; index += 1) {
      const a = lane.points[index];
      const b = lane.points[index + 1];
      const cumulativeA = lane.cumulative[index];
      const cumulativeB = lane.cumulative[index + 1];
      if (a === undefined || b === undefined || cumulativeA === undefined || cumulativeB === undefined) {
        continue;
      }
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lengthSq = dx * dx + dz * dz;
      if (lengthSq < 1e-6) {
        continue;
      }
      const t = clamp(((intersection.x - a.x) * dx + (intersection.z - a.z) * dz) / lengthSq, 0, 1);
      const px = a.x + dx * t;
      const pz = a.z + dz * t;
      const distance = Math.hypot(px - intersection.x, pz - intersection.z);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestArc = cumulativeA + (cumulativeB - cumulativeA) * t;
      }
    }
    const matchRadius = Math.max(
      TRAFFIC_INTERSECTION_MATCH_RADIUS_METERS,
      intersection.radiusMeters + 8,
    );
    if (bestDistance > matchRadius) {
      continue;
    }
    const stopS =
      bestArc - Math.max(intersection.radiusMeters + TRAFFIC_STOP_LINE_OFFSET_METERS, 4);
    if (stopS <= 0.5 || stopS >= lane.length - 0.5) {
      continue;
    }
    const key = signalKeyForIntersection(intersection);
    const stopKey = `${key}:${Math.round(stopS)}`;
    if (seen.has(stopKey)) {
      continue;
    }
    seen.add(stopKey);
    stops.push({ key, s: stopS });
  }
  stops.sort((a, b) => a.s - b.s);
  return stops;
}

function buildLaneData(
  rawLanes: readonly BakedTrafficLane[],
  intersections: readonly BakedIntersection[],
): LaneData[] {
  const lanes: LaneData[] = [];
  for (const rawLane of rawLanes) {
    const points: LanePoint[] = [];
    for (const point of rawLane.points) {
      // Baked traffic lane triples are stored on disk as [x, z, elevationMeters].
      const x = point[0];
      const z = point[1];
      const y = point[2];
      if (
        typeof x !== "number" ||
        typeof y !== "number" ||
        typeof z !== "number" ||
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(z)
      ) {
        continue;
      }
      const previous = points[points.length - 1];
      if (previous !== undefined && Math.hypot(x - previous.x, z - previous.z) < 0.05) {
        continue;
      }
      points.push({ x, y, z });
    }
    if (points.length < 2) {
      continue;
    }
    const cumulative: number[] = [0];
    let length = 0;
    for (let index = 0; index < points.length - 1; index += 1) {
      const a = points[index];
      const b = points[index + 1];
      if (a === undefined || b === undefined) {
        continue;
      }
      length += Math.hypot(b.x - a.x, b.z - a.z);
      cumulative.push(length);
    }
    if (!Number.isFinite(length) || length < TRAFFIC_MIN_LANE_LENGTH_METERS) {
      continue;
    }
    const speedLimitMps = Number.isFinite(rawLane.speedLimitMps)
      ? Math.max(rawLane.speedLimitMps, 3)
      : 9.7;
    const laneBase = { points, cumulative, length };
    lanes.push({
      ...laneBase,
      speedLimitMps,
      vehicleIndices: [],
      stops: addLaneStops(laneBase, intersections),
    });
  }
  lanes.sort((a, b) => b.length - a.length);
  return lanes;
}

function sampleLaneAt(lane: LaneData, s: number, out: SampleScratch): void {
  const length = lane.length;
  const safeS = clamp(Number.isFinite(s) ? s : 0, 0, length);
  let segmentIndex = 0;
  for (let index = 0; index < lane.points.length - 1; index += 1) {
    const cumulativeEnd = lane.cumulative[index + 1];
    if (cumulativeEnd !== undefined && safeS <= cumulativeEnd) {
      segmentIndex = index;
      break;
    }
    segmentIndex = index;
  }
  const a = lane.points[segmentIndex] ?? lane.points[0];
  const b = lane.points[segmentIndex + 1] ?? lane.points[lane.points.length - 1] ?? a;
  const cumulativeA = lane.cumulative[segmentIndex] ?? 0;
  const cumulativeB = lane.cumulative[segmentIndex + 1] ?? cumulativeA + 1;
  if (a === undefined || b === undefined) {
    out.x = 0;
    out.y = 0;
    out.z = 0;
    out.yawRad = 0;
    return;
  }
  const span = Math.max(cumulativeB - cumulativeA, 1e-6);
  const t = clamp((safeS - cumulativeA) / span, 0, 1);
  out.x = a.x + (b.x - a.x) * t;
  out.y = a.y + (b.y - a.y) * t;
  out.z = a.z + (b.z - a.z) * t;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  out.yawRad = Math.hypot(dx, dz) > 1e-5 ? Math.atan2(dx, dz) : 0;
}

function allocateQuotas(lanes: readonly LaneData[]): number[] {
  if (lanes.length === 0) {
    return [];
  }
  const totalLength = lanes.reduce((sum, lane) => sum + lane.length, 0);
  if (totalLength <= 0) {
    return lanes.map(() => 0);
  }
  const target = Math.min(
    TRAFFIC_MAX_VEHICLES,
    Math.max(lanes.length, Math.floor(totalLength / 12)),
  );
  const quotas = lanes.map(() => 1);
  let remaining = Math.max(0, target - lanes.length);
  if (remaining === 0) {
    return quotas;
  }
  const idealExtras = lanes.map((lane) => (lane.length / totalLength) * remaining);
  const floors = idealExtras.map((value) => Math.floor(value));
  let assigned = 0;
  for (let index = 0; index < quotas.length; index += 1) {
    const extra = floors[index] ?? 0;
    quotas[index] = (quotas[index] ?? 1) + extra;
    assigned += extra;
  }
  remaining -= assigned;
  const order = lanes
    .map((_, index) => ({ index, fraction: (idealExtras[index] ?? 0) - (floors[index] ?? 0) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (const item of order) {
    if (remaining <= 0) {
      break;
    }
    quotas[item.index] = (quotas[item.index] ?? 1) + 1;
    remaining -= 1;
  }
  return quotas;
}

export function createTrafficSystem(input: TrafficInput = {}): TrafficSystem {
  const group = new THREE.Group();
  group.name = "traffic-group";
  const rawLanes = input.lanes ?? [];
  const intersections = input.intersections ?? [];
  const lanes = buildLaneData(rawLanes, intersections);
  const quotas = allocateQuotas(lanes);
  const vehicles: VehicleState[] = [];
  const countsByKind: Record<string, number> = {};
  for (const kind of TRAFFIC_VEHICLE_KINDS) {
    countsByKind[kind] = 0;
  }

  let globalIndex = 0;
  for (let laneIndex = 0; laneIndex < lanes.length; laneIndex += 1) {
    const lane = lanes[laneIndex];
    const quota = quotas[laneIndex] ?? 0;
    if (lane === undefined || quota <= 0) {
      continue;
    }
    const spacing = lane.length / quota;
    for (let slot = 0; slot < quota; slot += 1) {
      const kind = vehicleKindForIndex(globalIndex);
      const geometryKind = geometryKindFor(kind);
      const spec = VEHICLE_TEMPLATE_SPECS[geometryKind];
      const jitter = (mixFraction(globalIndex * 13 + 5) - 0.5) * 0.12 * spacing;
      const s = clamp((slot + 0.5) * spacing + jitter, 0.2, lane.length - 0.2);
      const baseSpeed = lane.speedLimitMps * SPEED_FACTOR[kind] * (0.94 + mixFraction(globalIndex * 17 + 3) * 0.12);
      const bucketIndex = countsByKind[kind] ?? 0;
      countsByKind[kind] = bucketIndex + 1;
      const vehicleIndex = vehicles.length;
      vehicles.push({
        kind,
        geometryKind,
        laneIndex,
        bucketIndex,
        lengthMeters: spec.lengthMeters,
        baseSpeedMps: Math.max(baseSpeed, 3),
        s,
        speedMps: Math.max(baseSpeed, 3),
      });
      lane.vehicleIndices.push(vehicleIndex);
      globalIndex += 1;
    }
  }

  const meshes: THREE.Object3D[] = [];
  const geometryList: THREE.BufferGeometry[] = [];
  const materialList: THREE.Material[] = [];
  const kindMeshes = new Map<TrafficVehicleKind, THREE.InstancedMesh>();
  let lightsMesh: THREE.InstancedMesh | null = null;
  let sharedLightMaterial: THREE.MeshBasicMaterial | null = null;

  if (vehicles.length > 0) {
    const bodyMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.5,
      metalness: 0.2,
    });
    bodyMaterial.name = "traffic-vehicle-body-material";
    materialList.push(bodyMaterial);
    for (const kind of TRAFFIC_VEHICLE_KINDS) {
      const count = countsByKind[kind] ?? 0;
      if (count <= 0) {
        continue;
      }
      const geometryKind = geometryKindFor(kind);
      const geometry = buildVehicleTemplateGeometry(geometryKind);
      geometryList.push(geometry);
      const mesh = new THREE.InstancedMesh(geometry, bodyMaterial, count);
      mesh.name = `traffic-vehicles-${kind}`;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      const color = new THREE.Color();
      for (let index = 0; index < vehicles.length; index += 1) {
        const vehicle = vehicles[index];
        if (vehicle === undefined || vehicle.kind !== kind) {
          continue;
        }
        const tuple = paintForVehicle(kind, index);
        const linear = srgbTupleToLinear(tuple);
        color.setRGB(linear.r, linear.g, linear.b);
        mesh.setColorAt(vehicle.bucketIndex, color);
      }
      if (mesh.instanceColor !== null) {
        mesh.instanceColor.needsUpdate = true;
      }
      group.add(mesh);
      meshes.push(mesh);
      kindMeshes.set(kind, mesh);
    }

    const lightGeometry = buildVehicleLightGeometry();
    geometryList.push(lightGeometry);
    sharedLightMaterial = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: true,
    });
    sharedLightMaterial.name = "traffic-vehicle-light-material";
    materialList.push(sharedLightMaterial);
    lightsMesh = new THREE.InstancedMesh(lightGeometry, sharedLightMaterial, vehicles.length);
    lightsMesh.name = "traffic-vehicle-lights";
    lightsMesh.castShadow = false;
    lightsMesh.receiveShadow = false;
    lightsMesh.frustumCulled = false;
    lightsMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    lightsMesh.visible = false;
    group.add(lightsMesh);
    meshes.push(lightsMesh);
  }

  const sampleVehicleIndices: number[] = [];
  for (const lane of lanes) {
    const firstVehicle = lane.vehicleIndices[0];
    if (firstVehicle !== undefined) {
      sampleVehicleIndices.push(firstVehicle);
    }
    if (sampleVehicleIndices.length >= TRAFFIC_DEFAULT_SAMPLE_COUNT) {
      break;
    }
  }
  if (sampleVehicleIndices.length < TRAFFIC_DEFAULT_SAMPLE_COUNT) {
    for (let index = 0; index < vehicles.length; index += 1) {
      if (!sampleVehicleIndices.includes(index)) {
        sampleVehicleIndices.push(index);
      }
      if (sampleVehicleIndices.length >= TRAFFIC_DEFAULT_SAMPLE_COUNT) {
        break;
      }
    }
  }

  const dummy = new THREE.Object3D();
  const lightDummy = new THREE.Object3D();
  const scratch: SampleScratch = { x: 0, y: 0, z: 0, yawRad: 0 };

  const update = (dtSeconds: number, timeSeconds: number, duskFactor: number): void => {
    const dt = clamp(Number.isFinite(dtSeconds) ? dtSeconds : 0, 0, 0.1);
    const time = Number.isFinite(timeSeconds) ? timeSeconds : 0;
    const dusk = clamp(Number.isFinite(duskFactor) ? duskFactor : 0, 0, 1);

    if (lightsMesh !== null && sharedLightMaterial !== null) {
      const lightOpacity =
        dusk <= LIGHT_OPACITY_START_DUSK
          ? 0
          : clamp((dusk - LIGHT_OPACITY_START_DUSK) / LIGHT_FADE_SPAN, 0, 1);
      sharedLightMaterial.opacity = lightOpacity;
      lightsMesh.visible = lightOpacity > 0.01;
    }

    for (let index = 0; index < vehicles.length; index += 1) {
      const vehicle = vehicles[index];
      if (vehicle === undefined) {
        continue;
      }
      const lane = lanes[vehicle.laneIndex];
      if (lane === undefined) {
        continue;
      }
      const s = vehicle.s;
      const laneLength = lane.length;

      // Same-lane headway: find the nearest vehicle ahead along the loop.
      let aheadGap = Number.POSITIVE_INFINITY;
      let aheadLength = vehicle.lengthMeters;
      for (const otherIndex of lane.vehicleIndices) {
        if (otherIndex === index) {
          continue;
        }
        const other = vehicles[otherIndex];
        if (other === undefined) {
          continue;
        }
        let gap = other.s - s;
        if (gap <= 0) {
          gap += laneLength;
        }
        if (gap < aheadGap) {
          aheadGap = gap;
          aheadLength = other.lengthMeters;
        }
      }
      const minGapAllowed = Math.max(
        TRAFFIC_MIN_HEADWAY_METERS,
        (vehicle.lengthMeters + aheadLength) / 2 + 2.5,
      );

      let desiredSpeed = vehicle.baseSpeedMps;
      let headwayCapMove = Number.POSITIVE_INFINITY;
      if (Number.isFinite(aheadGap)) {
        if (aheadGap <= minGapAllowed) {
          desiredSpeed = 0;
        } else if (aheadGap < minGapAllowed + 6) {
          desiredSpeed *= clamp((aheadGap - minGapAllowed) / 6, 0, 1);
        }
        headwayCapMove = Math.max(0, aheadGap - minGapAllowed);
      }

      // Signal red-light stopping (amber and green roll through cleanly).
      let redStopS: number | null = null;
      for (const stop of lane.stops) {
        const distance = stop.s - s;
        if (distance < -TRAFFIC_STOP_HOLD_BUFFER_METERS || distance > TRAFFIC_STOP_LOOKAHEAD_METERS) {
          continue;
        }
        if (getSignalState(stop.key, time) !== "red") {
          continue;
        }
        redStopS = stop.s;
        if (distance <= 0.6) {
          desiredSpeed = 0;
        } else {
          desiredSpeed *= clamp((distance - 0.6) / TRAFFIC_STOP_LOOKAHEAD_METERS, 0, 1);
        }
        break;
      }

      let speed = vehicle.speedMps;
      const targetSpeed = Math.max(0, desiredSpeed);
      if (speed < targetSpeed) {
        speed = Math.min(targetSpeed, speed + TRAFFIC_MAX_ACCELERATION * dt);
      } else {
        speed = Math.max(targetSpeed, speed - TRAFFIC_MAX_DECELERATION * dt);
      }
      if (!Number.isFinite(speed)) {
        speed = 0;
      }
      let move = speed * dt;

      if (Number.isFinite(headwayCapMove) && move > headwayCapMove) {
        move = Math.max(0, headwayCapMove);
        if (dt > 1e-5) {
          speed = Math.min(speed, move / dt);
        }
      }
      if (redStopS !== null && s <= redStopS + TRAFFIC_STOP_HOLD_BUFFER_METERS) {
        const allowed = Math.max(0, redStopS - s);
        if (move > allowed) {
          move = allowed;
          speed = allowed < 0.05 ? 0 : Math.min(speed, allowed / Math.max(dt, 1e-5));
        }
      }

      let nextS = s + move;
      if (nextS >= laneLength) {
        nextS -= laneLength * Math.floor(nextS / laneLength);
      }
      if (!Number.isFinite(nextS)) {
        nextS = 0;
      }
      vehicle.s = nextS;
      vehicle.speedMps = Number.isFinite(speed) ? Math.max(0, speed) : 0;

      sampleLaneAt(lane, nextS, scratch);
      dummy.position.set(scratch.x, scratch.y + TRAFFIC_BODY_Y_LIFT_METERS, scratch.z);
      dummy.rotation.set(0, scratch.yawRad, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      const bodyMesh = kindMeshes.get(vehicle.kind);
      bodyMesh?.setMatrixAt(vehicle.bucketIndex, dummy.matrix);

      if (lightsMesh !== null) {
        const spec = VEHICLE_TEMPLATE_SPECS[vehicle.geometryKind];
        lightDummy.position.set(scratch.x, scratch.y + TRAFFIC_BODY_Y_LIFT_METERS, scratch.z);
        lightDummy.rotation.set(0, scratch.yawRad, 0);
        lightDummy.scale.set(
          spec.widthMeters / LIGHT_REFERENCE_WIDTH_METERS,
          spec.lightHeightMeters / LIGHT_REFERENCE_HEIGHT_METERS,
          spec.lengthMeters / LIGHT_REFERENCE_LENGTH_METERS,
        );
        lightDummy.updateMatrix();
        lightsMesh.setMatrixAt(index, lightDummy.matrix);
      }
    }

    for (const mesh of kindMeshes.values()) {
      mesh.instanceMatrix.needsUpdate = true;
    }
    if (lightsMesh !== null) {
      lightsMesh.instanceMatrix.needsUpdate = true;
    }
  };

  const getSamplePositions = (maxCount = TRAFFIC_DEFAULT_SAMPLE_COUNT): TrafficSamplePosition[] => {
    const limit = Math.max(0, Math.min(Math.floor(maxCount), sampleVehicleIndices.length));
    const result: TrafficSamplePosition[] = [];
    for (let index = 0; index < limit; index += 1) {
      const vehicleIndex = sampleVehicleIndices[index];
      if (vehicleIndex === undefined) {
        continue;
      }
      const vehicle = vehicles[vehicleIndex];
      if (vehicle === undefined) {
        continue;
      }
      const lane = lanes[vehicle.laneIndex];
      if (lane === undefined) {
        continue;
      }
      sampleLaneAt(lane, vehicle.s, scratch);
      result.push({
        x: scratch.x,
        y: scratch.y,
        z: scratch.z,
        yawRad: scratch.yawRad,
      });
    }
    return result;
  };

  const dispose = (): void => {
    for (const geometry of geometryList) {
      geometry.dispose();
    }
    for (const material of materialList) {
      material.dispose();
    }
    group.clear();
    kindMeshes.clear();
  };

  update(0, 0, 0);

  return {
    group,
    meshes,
    vehiclesTotal: vehicles.length,
    countsByKind,
    update,
    getSamplePositions,
    dispose,
  };
}
