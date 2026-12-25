import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  DualCameraController,
  type OrbitControlsLike,
} from "../../src/lib/scene/camera-controller";
import {
  CAMERA_CONTROLLER_CONSTANTS,
  PILOT_LANDMARK_PRESETS,
} from "../../src/lib/constants/world";

const GROUND_ELEVATION_METERS = 10;

interface Harness {
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControlsLike;
  readonly controller: DualCameraController;
  readonly canceledCount: () => number;
}

function createHarness(initialMode: "orbit" | "free-fly" = "orbit"): Harness {
  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 1, 12_000);
  camera.position.set(0, 100, 100);
  const target = new THREE.Vector3(0, 0, 0);
  camera.lookAt(target);
  const controls: OrbitControlsLike = {
    enabled: true,
    target,
    maxDistance: 2400,
    update(): void {
      camera.lookAt(target);
    },
    dispose(): void {
      return;
    },
  };
  let canceled = 0;
  const controller = new DualCameraController({
    camera,
    orbitControls: controls,
    bounds: { minX: -750, maxX: 750, minZ: -750, maxZ: 750 },
    sampleGroundElevation: () => GROUND_ELEVATION_METERS,
    initialMode,
    onCancelFlyTo: () => {
      canceled += 1;
    },
  });
  return { camera, controls, controller, canceledCount: () => canceled };
}

function expectFiniteVector(vector: THREE.Vector3): void {
  expect(Number.isFinite(vector.x)).toBe(true);
  expect(Number.isFinite(vector.y)).toBe(true);
  expect(Number.isFinite(vector.z)).toBe(true);
}

function expectFiniteRotation(camera: THREE.PerspectiveCamera): void {
  expect(Number.isFinite(camera.rotation.x)).toBe(true);
  expect(Number.isFinite(camera.rotation.y)).toBe(true);
  expect(Number.isFinite(camera.rotation.z)).toBe(true);
}

describe("DualCameraController orbit <-> free-fly switching", () => {
  it("preserves camera position and look direction with finite orientation", () => {
    const harness = createHarness();
    harness.controller.setOrbitView([180, 120, 220], [12, 8, -20], 3000);
    harness.controller.step(0.016);
    const startPosition = harness.camera.position.clone();
    const startDirection = harness.camera.getWorldDirection(new THREE.Vector3()).clone();

    harness.controller.setMode("free-fly");
    expect(harness.controller.mode).toBe("free-fly");
    expect(harness.controls.enabled).toBe(false);
    expect(harness.camera.position.distanceTo(startPosition)).toBeLessThan(1e-6);
    expectFiniteRotation(harness.camera);
    const freeFlyDirection = harness.camera.getWorldDirection(new THREE.Vector3());
    expect(freeFlyDirection.dot(startDirection)).toBeGreaterThan(0.999);

    harness.controller.step(0.016);
    expect(harness.camera.position.distanceTo(startPosition)).toBeLessThan(1e-6);

    harness.controller.setMode("orbit");
    expect(harness.controller.mode).toBe("orbit");
    expect(harness.controls.enabled).toBe(true);
    expect(harness.camera.position.distanceTo(startPosition)).toBeLessThan(1e-6);
    expectFiniteVector(harness.controls.target);
    expect(harness.controls.target.y).toBeCloseTo(GROUND_ELEVATION_METERS, 6);
    expect(harness.controls.target.x).toBeGreaterThanOrEqual(-750);
    expect(harness.controls.target.x).toBeLessThanOrEqual(750);
    expect(harness.controls.target.z).toBeGreaterThanOrEqual(-750);
    expect(harness.controls.target.z).toBeLessThanOrEqual(750);
    const horizontalDistance = Math.hypot(
      harness.controls.target.x - harness.camera.position.x,
      harness.controls.target.z - harness.camera.position.z,
    );
    expect(horizontalDistance).toBeGreaterThanOrEqual(
      CAMERA_CONTROLLER_CONSTANTS.ORBIT_MIN_HANDOFF_DISTANCE_METERS - 1e-6,
    );
    expect(horizontalDistance).toBeLessThanOrEqual(
      CAMERA_CONTROLLER_CONSTANTS.ORBIT_MAX_HANDOFF_DISTANCE_METERS + 1e-6,
    );
  });
});

describe("DualCameraController free-fly movement", () => {
  it("moves forward along the camera look direction with KeyW and clamps dt", () => {
    const harness = createHarness();
    harness.controller.setMode("free-fly");
    const start = harness.camera.position.clone();
    const lookDirection = harness.camera.getWorldDirection(new THREE.Vector3()).normalize();
    harness.controller.setKey("KeyW", true);
    harness.controller.step(0.05);
    const moved = harness.camera.position.clone().sub(start);
    const distance = moved.length();
    expect(distance).toBeCloseTo(CAMERA_CONTROLLER_CONSTANTS.FREE_FLY_BASE_SPEED_MPS * 0.05, 4);
    expect(moved.clone().normalize().dot(lookDirection)).toBeGreaterThan(0.99);

    const afterSmallStep = harness.camera.position.clone();
    harness.controller.step(5);
    const clampedStep = harness.camera.position.distanceTo(afterSmallStep);
    expect(clampedStep).toBeCloseTo(
      CAMERA_CONTROLLER_CONSTANTS.FREE_FLY_BASE_SPEED_MPS *
        CAMERA_CONTROLLER_CONSTANTS.MAX_STEP_SECONDS,
      4,
    );
    expectFiniteVector(harness.camera.position);
  });

  it("moves ~2.6x farther with Shift boost", () => {
    const normal = createHarness();
    normal.controller.setMode("free-fly");
    normal.controller.setKey("KeyW", true);
    normal.controller.step(0.05);
    const normalDistance = normal.camera.position.distanceTo(new THREE.Vector3(0, 100, 100));

    const boosted = createHarness();
    boosted.controller.setMode("free-fly");
    boosted.controller.setKey("KeyW", true);
    boosted.controller.setKey("ShiftLeft", true);
    boosted.controller.step(0.05);
    const boostedDistance = boosted.camera.position.distanceTo(new THREE.Vector3(0, 100, 100));

    expect(boostedDistance / normalDistance).toBeCloseTo(
      CAMERA_CONTROLLER_CONSTANTS.FREE_FLY_BOOST_MULTIPLIER,
      4,
    );
  });

  it("ascends with Space and descends with KeyC while clamping at ground clearance", () => {
    const harness = createHarness();
    harness.controller.setMode("free-fly");
    const startY = harness.camera.position.y;

    harness.controller.setKey("Space", true);
    harness.controller.step(0.05);
    expect(harness.camera.position.y).toBeGreaterThan(startY);
    expect(harness.camera.position.y - startY).toBeCloseTo(
      CAMERA_CONTROLLER_CONSTANTS.FREE_FLY_VERTICAL_SPEED_MPS * 0.05,
      4,
    );
    harness.controller.setKey("Space", false);

    harness.camera.position.y = GROUND_ELEVATION_METERS + 4;
    harness.controller.setKey("KeyC", true);
    for (let i = 0; i < 40; i += 1) {
      harness.controller.step(0.1);
      expect(harness.camera.position.y).toBeGreaterThanOrEqual(
        GROUND_ELEVATION_METERS + CAMERA_CONTROLLER_CONSTANTS.GROUND_CLEARANCE_METERS - 1e-6,
      );
    }
    expect(harness.camera.position.y).toBeCloseTo(
      GROUND_ELEVATION_METERS + CAMERA_CONTROLLER_CONSTANTS.GROUND_CLEARANCE_METERS,
      6,
    );
    harness.controller.setKey("KeyC", false);

    harness.camera.position.y = 1500;
    harness.controller.setKey("Space", true);
    for (let i = 0; i < 20; i += 1) {
      harness.controller.step(0.1);
    }
    expect(harness.camera.position.y).toBeLessThanOrEqual(
      CAMERA_CONTROLLER_CONSTANTS.MAX_ALTITUDE_METERS,
    );
    expectFiniteVector(harness.camera.position);
  });

  it("moves the shadow focus target ahead of the camera on the ground", () => {
    const harness = createHarness();
    harness.controller.setMode("free-fly");
    harness.camera.position.set(0, 120, 100);
    harness.controller.setKey("KeyW", true);
    harness.controller.step(0.016);
    const focus = harness.controller.getShadowFocusTarget();
    expectFiniteVector(focus);
    expect(focus.y).toBeCloseTo(GROUND_ELEVATION_METERS, 6);
    expect(focus.z).toBeLessThan(100);
  });
});

describe("DualCameraController fly-to transitions", () => {
  it("interpolates smoothly over durationMs and reaches the destination", () => {
    const harness = createHarness();
    harness.controller.setOrbitView([0, 100, 100], [0, 0, 0], 3000);
    harness.controller.step(0.016);
    const startPosition = harness.camera.position.clone();
    const endPosition: readonly [number, number, number] = [300, 200, 300];
    const endTarget: readonly [number, number, number] = [100, 20, 100];
    expect(harness.controller.flyTo(endPosition, endTarget, { durationMs: 1000 })).toBe(true);
    expect(harness.controller.isFlying()).toBe(true);

    harness.controller.step(0.1);
    const progressPoint = harness.camera.position.clone();
    expect(progressPoint.distanceTo(startPosition)).toBeGreaterThan(1);
    expect(progressPoint.distanceTo(new THREE.Vector3(...endPosition))).toBeGreaterThan(1);

    for (let i = 0; i < 15; i += 1) {
      harness.controller.step(0.1);
    }
    expect(harness.controller.isFlying()).toBe(false);
    expect(harness.camera.position.distanceTo(new THREE.Vector3(...endPosition))).toBeLessThan(1e-6);
    expect(harness.controls.target.distanceTo(new THREE.Vector3(...endTarget))).toBeLessThan(1e-6);
  });

  it("snaps instantly with instant: true and works in free-fly mode", () => {
    const harness = createHarness();
    expect(
      harness.controller.flyTo([220, 140, 260], [150, 18, 170], { instant: true }),
    ).toBe(true);
    expect(harness.controller.isFlying()).toBe(false);
    expect(harness.camera.position.toArray()).toEqual([220, 140, 260]);
    expect(harness.controls.target.toArray()).toEqual([150, 18, 170]);

    harness.controller.setMode("free-fly");
    expect(harness.controller.flyTo([220, 140, 260], [-100, 12, -80], { durationMs: 500 })).toBe(true);
    for (let i = 0; i < 10; i += 1) {
      harness.controller.step(0.1);
    }
    expect(harness.controller.isFlying()).toBe(false);
    expectFiniteRotation(harness.camera);
    const direction = harness.camera.getWorldDirection(new THREE.Vector3());
    const expected = new THREE.Vector3(-100, 12, -80).sub(new THREE.Vector3(220, 140, 260)).normalize();
    expect(direction.dot(expected)).toBeGreaterThan(0.99);
  });

  it("cancels fly-to cleanly on API call or movement key and freezes interpolation", () => {
    const harness = createHarness();
    expect(harness.controller.flyTo([300, 200, 300], [100, 20, 100], { durationMs: 1000 })).toBe(true);
    harness.controller.step(0.05);
    const beforeCancel = harness.camera.position.clone();
    harness.controller.cancelFlyTo();
    expect(harness.controller.isFlying()).toBe(false);
    expect(harness.canceledCount()).toBe(1);
    harness.controller.step(0.1);
    expect(harness.camera.position.distanceTo(beforeCancel)).toBeLessThan(1e-6);

    harness.controller.setMode("free-fly");
    harness.controller.flyTo([220, 140, 260], [150, 18, 170], { durationMs: 1000 });
    harness.controller.setKey("KeyW", true);
    expect(harness.controller.isFlying()).toBe(false);
    expect(harness.canceledCount()).toBe(2);
    harness.controller.setKey("KeyW", false);
  });

  it("rejects non-finite destinations", () => {
    const harness = createHarness();
    expect(
      harness.controller.flyTo([Number.NaN, 10, 10], [0, 0, 0], { instant: true }),
    ).toBe(false);
    expect(harness.controller.isFlying()).toBe(false);
  });
});

describe("PILOT_LANDMARK_PRESETS", () => {
  it("provides 6 unique presets with unique hotkeys 1..6 and finite in-bounds poses", () => {
    expect(PILOT_LANDMARK_PRESETS).toHaveLength(6);
    expect(new Set(PILOT_LANDMARK_PRESETS.map((preset) => preset.id)).size).toBe(6);
    expect(PILOT_LANDMARK_PRESETS.map((preset) => preset.hotkey)).toEqual(["1", "2", "3", "4", "5", "6"]);
    expect(new Set(PILOT_LANDMARK_PRESETS.map((preset) => preset.label)).size).toBe(6);
    for (const preset of PILOT_LANDMARK_PRESETS) {
      expect(preset.description.length).toBeGreaterThan(10);
      const [px, py, pz] = preset.position;
      const [tx, ty, tz] = preset.target;
      for (const value of [px, py, pz, tx, ty, tz]) {
        expect(Number.isFinite(value)).toBe(true);
      }
      expect(px).toBeGreaterThanOrEqual(-750);
      expect(px).toBeLessThanOrEqual(750);
      expect(pz).toBeGreaterThanOrEqual(-750);
      expect(pz).toBeLessThanOrEqual(750);
      expect(tx).toBeGreaterThanOrEqual(-750);
      expect(tx).toBeLessThanOrEqual(750);
      expect(tz).toBeGreaterThanOrEqual(-750);
      expect(tz).toBeLessThanOrEqual(750);
      // Every preset position sits strictly above ground and looks down on its target.
      expect(py).toBeGreaterThan(ty);
      expect(py).toBeGreaterThanOrEqual(
        CAMERA_CONTROLLER_CONSTANTS.GROUND_CLEARANCE_METERS + 15,
      );
      expect(py).toBeLessThanOrEqual(CAMERA_CONTROLLER_CONSTANTS.MAX_ALTITUDE_METERS);
      expect(ty).toBeGreaterThanOrEqual(0);
      const separation = Math.hypot(px - tx, py - ty, pz - tz);
      expect(separation).toBeGreaterThan(50);
    }
  });
});
