import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  buildUtilityCableGeometry,
  createStreetPropsGroup,
  getSignalState,
  signalKeyForIntersection,
} from "../../src/lib/scene/street-props";
import {
  TRAFFIC_SIGNAL_AMBER_SECONDS,
  TRAFFIC_SIGNAL_CYCLE_SECONDS,
  TRAFFIC_SIGNAL_GREEN_SECONDS,
  UTILITY_POLE_CABLE_SEGMENTS,
} from "../../src/lib/constants/world";
import type { BakedIntersection, BakedProp, PropKind } from "../../src/types/world";

function makeProp(
  kind: PropKind,
  index: number,
  overrides: Partial<BakedProp> = {},
): BakedProp {
  return {
    id: `${kind}_${index}`,
    kind,
    x: index * 12,
    z: (index % 5) * 18,
    groundElevation: 5,
    yawRad: 0,
    ...overrides,
  };
}

const SIGNALIZED_INTERSECTION: BakedIntersection = {
  id: "i_0001",
  x: 0,
  z: 0,
  y: 5,
  hasTrafficSignal: true,
  radiusMeters: 4.75,
  roadClasses: ["trunk"],
};

function mixedProps(): BakedProp[] {
  const props: BakedProp[] = [];
  let cursor = 0;
  const push = (kind: PropKind, overrides: Partial<BakedProp> = {}): void => {
    props.push(makeProp(kind, cursor, overrides));
    cursor += 1;
  };
  push("streetlight", { variant: "boulevard_double", x: 0, z: 0 });
  push("streetlight", { variant: "sidewalk_arm", x: 20, z: 0 });
  push("streetlight", { variant: "warm_signal_lamp", x: 40, z: 0 });
  push("traffic_light", { x: 54, z: 0 });
  push("utility_pole", { x: 0, z: 40 });
  push("utility_pole", { x: 30, z: 40 });
  push("utility_pole", { x: 60, z: 40 });
  push("parked_car", { variant: "sedan", colorKey: "white", yawRad: 0.4 });
  push("parked_car", { variant: "suv_van", colorKey: "silver", yawRad: 1.2 });
  push("parked_car", { variant: "pickup", colorKey: "crimson_red", yawRad: -0.6 });
  push("parked_car", { variant: "truck_small", colorKey: "navy_blue", yawRad: 2.1 });
  push("storefront_sign", { variant: "horizontal_fascia", widthMeters: 4.4 });
  push("storefront_sign", { variant: "projecting_blade", widthMeters: 0.95 });
  push("billboard", { widthMeters: 9.5 });
  return props;
}

describe("Pass 4.4 street-props batching and transforms", () => {
  it("batches every mixed static prop kind into at most 16 draw calls", () => {
    const props = mixedProps();
    const result = createStreetPropsGroup({
      props,
      intersections: [SIGNALIZED_INTERSECTION],
    });
    expect(result.meshes.length).toBeLessThanOrEqual(16);
    expect(result.group.children.length).toBeLessThanOrEqual(16);
    expect(result.counts.streetlights).toBe(3);
    expect(result.counts.trafficLights).toBe(1);
    expect(result.counts.utilityPoles).toBe(3);
    expect(result.counts.parkedCars).toBe(4);
    expect(result.counts.storefrontSigns).toBe(2);
    expect(result.counts.billboards).toBe(1);
    expect(result.counts.cableSpans).toBe(3);

    const instancedMeshes = result.meshes.filter(
      (mesh): mesh is THREE.InstancedMesh => mesh instanceof THREE.InstancedMesh,
    );
    expect(instancedMeshes.length).toBeGreaterThanOrEqual(8);
    for (const mesh of instancedMeshes) {
      const matrix = new THREE.Matrix4();
      for (let index = 0; index < mesh.count; index += 1) {
        mesh.getMatrixAt(index, matrix);
        for (const value of matrix.elements) {
          expect(Number.isFinite(value)).toBe(true);
        }
      }
    }

    const poleMesh = result.meshes.find((mesh) => mesh.name === "streetlights-poles");
    expect(poleMesh).toBeInstanceOf(THREE.InstancedMesh);
    if (poleMesh instanceof THREE.InstancedMesh) {
      expect(poleMesh.castShadow).toBe(true);
      expect(poleMesh.receiveShadow).toBe(true);
      const matrix = new THREE.Matrix4();
      poleMesh.getMatrixAt(0, matrix);
      // Yaw-only transform keeps the pole upright along +Y.
      expect(matrix.elements[1]).toBeCloseTo(0, 5);
      expect(matrix.elements[4]).toBeCloseTo(0, 5);
      expect(matrix.elements[5]).toBeGreaterThan(0.99);
      expect(matrix.elements[6]).toBeCloseTo(0, 5);
    }
    const parkedMesh = result.meshes.find((mesh) => mesh.name === "parked-cars-sedan");
    expect(parkedMesh).toBeInstanceOf(THREE.InstancedMesh);
    if (parkedMesh instanceof THREE.InstancedMesh) {
      expect(parkedMesh.castShadow).toBe(true);
      expect(parkedMesh.receiveShadow).toBe(true);
    }
    const poolMesh = result.meshes.find((mesh) => mesh.name === "streetlights-ground-pools");
    expect(poolMesh).toBeInstanceOf(THREE.InstancedMesh);
    if (poolMesh instanceof THREE.InstancedMesh) {
      expect(poolMesh.castShadow).toBe(false);
      expect(poolMesh.receiveShadow).toBe(false);
      expect(poolMesh.visible).toBe(false);
    }
    const lensMesh = result.meshes.find((mesh) => mesh.name === "traffic-light-lenses");
    expect(lensMesh).toBeInstanceOf(THREE.InstancedMesh);
    if (lensMesh instanceof THREE.InstancedMesh) {
      expect(lensMesh.castShadow).toBe(false);
      expect(lensMesh.receiveShadow).toBe(false);
    }
    const housingMesh = result.meshes.find((mesh) => mesh.name === "traffic-light-housings");
    expect(housingMesh).toBeInstanceOf(THREE.InstancedMesh);
    if (housingMesh instanceof THREE.InstancedMesh) {
      expect(housingMesh.castShadow).toBe(true);
      expect(housingMesh.receiveShadow).toBe(true);
    }
    const utilityMesh = result.meshes.find((mesh) => mesh.name === "utility-poles");
    expect(utilityMesh).toBeInstanceOf(THREE.InstancedMesh);
    if (utilityMesh instanceof THREE.InstancedMesh) {
      expect(utilityMesh.castShadow).toBe(true);
      expect(utilityMesh.receiveShadow).toBe(true);
    }
    const frameMesh = result.meshes.find((mesh) => mesh.name === "billboard-frames");
    expect(frameMesh).toBeInstanceOf(THREE.InstancedMesh);
    if (frameMesh instanceof THREE.InstancedMesh) {
      expect(frameMesh.castShadow).toBe(true);
      expect(frameMesh.receiveShadow).toBe(true);
    }

    result.update(1.25, 0.5);
    result.update(2.5, 1);
    if (poolMesh instanceof THREE.InstancedMesh) {
      expect(poolMesh.visible).toBe(true);
    }
    result.dispose();
    expect(result.group.children).toHaveLength(0);
  });

  it("cycles green, amber and red deterministically for each intersection key", () => {
    const key = signalKeyForIntersection(SIGNALIZED_INTERSECTION);
    expect(key).toBe("i_0001@0:0");
    const states = new Set<string>();
    let previous = getSignalState(key, 0);
    let greenSteps = 0;
    let amberSteps = 0;
    let redSteps = 0;
    const step = 0.1;
    for (let time = 0; time < TRAFFIC_SIGNAL_CYCLE_SECONDS; time += step) {
      const state = getSignalState(key, time);
      expect(state).toBe(getSignalState(key, time));
      states.add(state);
      if (state === "green") {
        greenSteps += 1;
      } else if (state === "amber") {
        amberSteps += 1;
      } else {
        redSteps += 1;
      }
      if (state !== previous) {
        expect(
          (previous === "green" && state === "amber") ||
            (previous === "amber" && state === "red") ||
            (previous === "red" && state === "green"),
        ).toBe(true);
      }
      previous = state;
    }
    expect(states).toEqual(new Set(["green", "amber", "red"]));
    expect(greenSteps * step).toBeGreaterThan(TRAFFIC_SIGNAL_GREEN_SECONDS - 0.25);
    expect(greenSteps * step).toBeLessThan(TRAFFIC_SIGNAL_GREEN_SECONDS + 0.25);
    expect(amberSteps * step).toBeGreaterThan(TRAFFIC_SIGNAL_AMBER_SECONDS - 0.25);
    expect(amberSteps * step).toBeLessThan(TRAFFIC_SIGNAL_AMBER_SECONDS + 0.25);
    expect(redSteps).toBeGreaterThan(0);
    expect(getSignalState("other_key", 3.3)).toBe(getSignalState("other_key", 3.3));
    expect(getSignalState(key, Number.NaN)).toBe(getSignalState(key, 0));
  });

  it("builds sagging three-wire cables only for utility pole spans up to 65 m", () => {
    const nearPoles: BakedProp[] = [
      makeProp("utility_pole", 1, { x: 0, z: 0, groundElevation: 5 }),
      makeProp("utility_pole", 2, { x: 30, z: 0, groundElevation: 5 }),
    ];
    const cable = buildUtilityCableGeometry(nearPoles);
    expect(cable).not.toBeNull();
    if (cable !== null) {
      const position = cable.getAttribute("position");
      const expectedVertices = 3 * UTILITY_POLE_CABLE_SEGMENTS * 2;
      expect(position.count).toBe(expectedVertices);
      for (let index = 0; index < position.count * 3; index += 1) {
        expect(Number.isFinite(position.array[index] as number)).toBe(true);
      }
      // Sagging catenary drops below the straight end-to-end chord at mid-span.
      const cableY = 5 + 8.78;
      let minMidY = Number.POSITIVE_INFINITY;
      for (let index = 0; index < position.count; index += 1) {
        const x = position.getX(index);
        if (Math.abs(x - 15) < 2.5) {
          minMidY = Math.min(minMidY, position.getY(index));
        }
      }
      expect(minMidY).toBeLessThan(cableY - 0.2);
      expect(minMidY).toBeGreaterThan(cableY - 1.6);
      cable.dispose();
    }

    const farPoles: BakedProp[] = [
      makeProp("utility_pole", 1, { x: 0, z: 0 }),
      makeProp("utility_pole", 2, { x: 80, z: 0 }),
    ];
    expect(buildUtilityCableGeometry(farPoles)).toBeNull();
    expect(buildUtilityCableGeometry(nearPoles.slice(0, 1))).toBeNull();
    expect(buildUtilityCableGeometry([])).toBeNull();

    const chain = buildUtilityCableGeometry([
      ...nearPoles,
      makeProp("utility_pole", 3, { x: 60, z: 0 }),
      makeProp("utility_pole", 4, { x: 200, z: 0 }),
    ]);
    expect(chain).not.toBeNull();
    if (chain !== null) {
      const spanCount = chain.getAttribute("position").count / (2 * UTILITY_POLE_CABLE_SEGMENTS * 3);
      // Three poles at 0/30/60 m form three spans; the 200 m pole is skipped.
      expect(spanCount).toBe(3);
      chain.dispose();
    }
  });

  it("handles empty prop input without errors and produces zero draw calls", () => {
    const result = createStreetPropsGroup({ props: [] });
    expect(result.group.children).toHaveLength(0);
    expect(result.meshes).toHaveLength(0);
    expect(result.counts).toEqual({
      streetlights: 0,
      trafficLights: 0,
      utilityPoles: 0,
      parkedCars: 0,
      storefrontSigns: 0,
      billboards: 0,
      cableSpans: 0,
    });
    expect(() => result.update(1, 0.4)).not.toThrow();
    expect(() => result.dispose()).not.toThrow();
  });
});
