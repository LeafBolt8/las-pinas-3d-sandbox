import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createTrafficSystem } from "../../src/lib/scene/traffic";
import { getSignalState, signalKeyForIntersection } from "../../src/lib/scene/street-props";
import {
  TRAFFIC_MAX_VEHICLES,
  TRAFFIC_MIN_HEADWAY_METERS,
  TRAFFIC_SIGNAL_CYCLE_SECONDS,
} from "../../src/lib/constants/world";
import type { BakedIntersection, BakedTrafficLane } from "../../src/types/world";

function makeLane(id: string, x0: number, x1: number, z: number): BakedTrafficLane {
  return {
    id,
    roadId: `road_${id}`,
    class: "trunk",
    direction: "forward",
    laneIndex: 0,
    speedLimitMps: 9.7,
    // On-disk traffic lane triples are [x, z, elevationMeters].
    points: [
      [x0, z, 5],
      [x1, z, 5],
    ],
  };
}

function bodyPositions(group: THREE.Group): { readonly x: number; readonly z: number }[] {
  const positions: { x: number; z: number }[] = [];
  for (const child of group.children) {
    if (!(child instanceof THREE.InstancedMesh) || !child.name.startsWith("traffic-vehicles-")) {
      continue;
    }
    const array = child.instanceMatrix.array;
    for (let index = 0; index < child.count; index += 1) {
      positions.push({
        x: array[index * 16 + 12] as number,
        z: array[index * 16 + 14] as number,
      });
    }
  }
  return positions;
}

function allInstancesFinite(group: THREE.Group): boolean {
  for (const child of group.children) {
    if (!(child instanceof THREE.InstancedMesh)) {
      continue;
    }
    const array = child.instanceMatrix.array;
    for (let index = 0; index < child.count * 16; index += 1) {
      if (!Number.isFinite(array[index] as number)) {
        return false;
      }
    }
  }
  return true;
}

function findTimeForState(
  key: string,
  state: "red" | "green",
  holdSeconds: number,
): number {
  for (let time = 0; time < TRAFFIC_SIGNAL_CYCLE_SECONDS; time += 0.05) {
    let holds = true;
    for (let offset = 0; offset <= holdSeconds; offset += 0.1) {
      if (getSignalState(key, time + offset) !== state) {
        holds = false;
        break;
      }
    }
    if (holds) {
      return time;
    }
  }
  throw new Error(`No ${state} window found`);
}

describe("Pass 4.4 live right-hand traffic", () => {
  it("spawns a mixed Manila fleet within the vehicle cap and six draw calls", () => {
    const lanes = [
      makeLane("l0", 0, 400, 0),
      makeLane("l1", 0, 400, 50),
      makeLane("l2", 0, 400, 100),
      makeLane("l3", 0, 400, 150),
      makeLane("l4", 0, 400, 200),
    ];
    const traffic = createTrafficSystem({ lanes });
    expect(traffic.vehiclesTotal).toBeGreaterThanOrEqual(120);
    expect(traffic.vehiclesTotal).toBeLessThanOrEqual(TRAFFIC_MAX_VEHICLES);
    expect(traffic.group.children.length).toBeLessThanOrEqual(6);
    expect(traffic.meshes.length).toBeLessThanOrEqual(6);
    expect(traffic.meshes.length).toBe(6);
    for (const kind of ["sedan", "suv_van", "jeepney", "box_truck", "motorcycle"]) {
      expect(traffic.countsByKind[kind] ?? 0).toBeGreaterThan(0);
    }
    expect(Object.keys(traffic.countsByKind).sort()).toEqual(
      ["box_truck", "jeepney", "motorcycle", "sedan", "suv_van"].sort(),
    );
    for (const mesh of traffic.meshes) {
      expect(mesh).toBeInstanceOf(THREE.InstancedMesh);
      expect(mesh.castShadow).toBe(false);
      expect(mesh.receiveShadow).toBe(false);
    }
    const lights = traffic.meshes.find((mesh) => mesh.name === "traffic-vehicle-lights");
    expect(lights).toBeInstanceOf(THREE.InstancedMesh);
    if (lights instanceof THREE.InstancedMesh) {
      expect(lights.visible).toBe(false);
      traffic.update(0.05, 0.05, 0.15);
      expect(lights.visible).toBe(false);
      traffic.update(0.05, 0.1, 0.9);
      expect(lights.visible).toBe(true);
      expect((lights.material as THREE.MeshBasicMaterial).opacity).toBeGreaterThan(0);
    }
    expect(allInstancesFinite(traffic.group)).toBe(true);
    traffic.dispose();
    expect(traffic.group.children).toHaveLength(0);
  });

  it("advances sampled vehicles smoothly forward with zero NaNs", () => {
    const lanes = [makeLane("l0", 0, 220, 0), makeLane("l1", 0, 220, 60)];
    const traffic = createTrafficSystem({ lanes });
    const before = traffic.getSamplePositions(8);
    expect(before.length).toBeGreaterThan(0);
    expect(before.length).toBeLessThanOrEqual(8);
    for (const sample of before) {
      expect(Number.isFinite(sample.x)).toBe(true);
      expect(Number.isFinite(sample.y)).toBe(true);
      expect(Number.isFinite(sample.z)).toBe(true);
      expect(Number.isFinite(sample.yawRad)).toBe(true);
      // Elevation comes from the third triple value; Z comes from the second.
      expect(sample.y).toBeCloseTo(5, 5);
      expect(sample.z === 0 || sample.z === 60).toBe(true);
      expect(sample.x).toBeGreaterThanOrEqual(0);
      expect(sample.x).toBeLessThanOrEqual(220);
    }
    for (let step = 0; step < 30; step += 1) {
      traffic.update(0.1, step * 0.1, 0.2);
    }
    const after = traffic.getSamplePositions(8);
    expect(after.length).toBe(before.length);
    let maxDistance = 0;
    for (let index = 0; index < before.length; index += 1) {
      const a = before[index];
      const b = after[index];
      if (a === undefined || b === undefined) {
        continue;
      }
      const distance = Math.hypot(b.x - a.x, b.z - a.z);
      expect(Number.isFinite(distance)).toBe(true);
      maxDistance = Math.max(maxDistance, distance);
    }
    expect(maxDistance).toBeGreaterThan(1.0);
    expect(allInstancesFinite(traffic.group)).toBe(true);
    traffic.dispose();
  });

  it("keeps same-lane vehicles separated by at least the minimum headway", () => {
    const lanes = [
      makeLane("l0", 0, 120, 0),
      makeLane("l1", 0, 120, 50),
      makeLane("l2", 0, 120, 100),
      makeLane("l3", 0, 120, 150),
    ];
    const traffic = createTrafficSystem({ lanes });
    expect(traffic.vehiclesTotal).toBeGreaterThan(20);
    for (let step = 0; step < 300; step += 1) {
      traffic.update(0.1, step * 0.1, 0.3);
    }
    const positions = bodyPositions(traffic.group);
    expect(positions.length).toBe(traffic.vehiclesTotal);
    const byLane = new Map<number, number[]>();
    for (const position of positions) {
      expect(Number.isFinite(position.x)).toBe(true);
      expect(Number.isFinite(position.z)).toBe(true);
      const laneKey = Math.round(position.z);
      const list = byLane.get(laneKey) ?? [];
      list.push(position.x);
      byLane.set(laneKey, list);
    }
    expect(byLane.size).toBeGreaterThanOrEqual(4);
    let checkedPairs = 0;
    for (const xs of byLane.values()) {
      xs.sort((a, b) => a - b);
      for (let index = 0; index < xs.length; index += 1) {
        const current = xs[index];
        const next = xs[(index + 1) % xs.length];
        if (current === undefined || next === undefined) {
          continue;
        }
        const gap = index === xs.length - 1 ? next + 120 - current : next - current;
        expect(gap).toBeGreaterThanOrEqual(TRAFFIC_MIN_HEADWAY_METERS - 0.15);
        checkedPairs += 1;
      }
    }
    expect(checkedPairs).toBeGreaterThan(20);
    expect(allInstancesFinite(traffic.group)).toBe(true);
    traffic.dispose();
  });

  it("stops vehicles at a red signal stop line and releases them on green", () => {
    const intersection: BakedIntersection = {
      id: "i_test",
      x: 85,
      z: 0,
      y: 5,
      hasTrafficSignal: true,
      radiusMeters: 4.75,
      roadClasses: ["trunk"],
    };
    const key = signalKeyForIntersection(intersection);
    const stopS = 85 - Math.max(intersection.radiusMeters + 3, 4);
    const lane: BakedTrafficLane = {
      id: "l_signal",
      roadId: "road_signal",
      class: "trunk",
      direction: "forward",
      laneIndex: 0,
      speedLimitMps: 9.7,
      points: [
        [0, 0, 5],
        [100, 0, 5],
      ],
    };
    const traffic = createTrafficSystem({ lanes: [lane], intersections: [intersection] });
    expect(traffic.vehiclesTotal).toBeGreaterThanOrEqual(6);

    const redStart = findTimeForState(key, "red", 4.0);
    for (let step = 0; step < 45; step += 1) {
      traffic.update(0.1, redStart + step * 0.1, 0.4);
    }
    const redPositions = bodyPositions(traffic.group);
    let stoppedAtLine = 0;
    for (const position of redPositions) {
      expect(Number.isFinite(position.x)).toBe(true);
      // Nobody crosses the stop line while the signal is red.
      const inForbiddenZone = position.x > stopS + 0.35 && position.x < stopS + 2.5;
      expect(inForbiddenZone).toBe(false);
      if (Math.abs(position.x - stopS) <= 0.3) {
        stoppedAtLine += 1;
      }
    }
    expect(stoppedAtLine).toBeGreaterThanOrEqual(1);

    const greenStart = findTimeForState(key, "green", 3.0);
    for (let step = 0; step < 30; step += 1) {
      traffic.update(0.1, greenStart + step * 0.1, 0.4);
    }
    const greenPositions = bodyPositions(traffic.group);
    let leftStopLine = 0;
    for (const position of greenPositions) {
      expect(Number.isFinite(position.x)).toBe(true);
      if (position.x > stopS + 0.8 && position.x < stopS + 22) {
        leftStopLine += 1;
      }
    }
    expect(leftStopLine).toBeGreaterThanOrEqual(1);
    expect(allInstancesFinite(traffic.group)).toBe(true);
    traffic.dispose();
  });

  it("handles empty and short lane inputs without errors or draw calls", () => {
    const empty = createTrafficSystem({ lanes: [] });
    expect(empty.vehiclesTotal).toBe(0);
    expect(empty.group.children).toHaveLength(0);
    expect(empty.getSamplePositions(8)).toEqual([]);
    expect(() => empty.update(0.1, 1, 0.5)).not.toThrow();
    expect(() => empty.dispose()).not.toThrow();

    const shortLane: BakedTrafficLane = {
      ...makeLane("short", 0, 20, 0),
    };
    const shortSystem = createTrafficSystem({ lanes: [shortLane] });
    expect(shortSystem.vehiclesTotal).toBe(0);
    expect(shortSystem.group.children).toHaveLength(0);
    shortSystem.dispose();
  });
});
