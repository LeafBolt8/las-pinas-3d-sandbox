import * as THREE from "three";
import { MapControls } from "three/examples/jsm/controls/MapControls.js";
import { CAMERA_CONTROLLER_CONSTANTS, CAMERA_DEFAULTS } from "../constants/world";
import type { CameraMode } from "../../types/world";

export interface WorldBoundsRect {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/** Minimal orbit-controls surface so the controller can be unit tested headless. */
export interface OrbitControlsLike {
  enabled: boolean;
  target: THREE.Vector3;
  maxDistance: number;
  update(): void;
  dispose?(): void;
}

export interface FlyToOptions {
  readonly durationMs?: number;
  readonly instant?: boolean;
}

export interface DualCameraControllerOptions {
  readonly camera: THREE.PerspectiveCamera;
  readonly domElement?: HTMLElement | null;
  readonly orbitControls?: OrbitControlsLike;
  readonly keyboardTarget?: EventTarget | null;
  readonly bounds?: WorldBoundsRect;
  readonly sampleGroundElevation?: (x: number, z: number) => number;
  readonly initialMode?: CameraMode;
  readonly onCancelFlyTo?: () => void;
}

interface FlyState {
  readonly startPos: THREE.Vector3;
  readonly startTarget: THREE.Vector3;
  readonly endPos: THREE.Vector3;
  readonly endTarget: THREE.Vector3;
  readonly durationMs: number;
  elapsedMs: number;
}

const DEFAULT_BOUNDS: WorldBoundsRect = {
  minX: -1_000_000,
  maxX: 1_000_000,
  minZ: -1_000_000,
  maxZ: 1_000_000,
};

const TRACKED_KEY_CODES: ReadonlySet<string> = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Space",
  "KeyC",
  "KeyE",
  "KeyQ",
  "ShiftLeft",
  "ShiftRight",
]);

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (target === null || typeof target !== "object") {
    return false;
  }
  const element = target as {
    tagName?: unknown;
    isContentEditable?: unknown;
  };
  const tag = typeof element.tagName === "string" ? element.tagName.toUpperCase() : "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  return element.isContentEditable === true;
}

/**
 * Pass 5 dual camera controller:
 * - Orbit mode: ground-clamped MapControls.
 * - Free-Fly mode: WASD / arrow keys, Space/E ascend, C/Q descend, Shift boost,
 *   left-click-drag look (no pointer lock), world-bounds and ground clearance clamps.
 * - Smooth cubic ease-out fly-to that cancels on any manual camera input.
 */
export class DualCameraController {
  readonly camera: THREE.PerspectiveCamera;

  private readonly orbitControls: OrbitControlsLike;
  private readonly domElement: HTMLElement | null;
  private readonly keyboardTarget: EventTarget | null;
  private readonly onCancelFlyTo: (() => void) | undefined;

  private bounds: WorldBoundsRect;
  private sampleGround: (x: number, z: number) => number;
  private currentMode: CameraMode;

  private readonly keys: Set<string> = new Set();
  private yawRad = 0;
  private pitchRad = 0;
  private dragging = false;
  private pointerId: number | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private flyState: FlyState | null = null;
  private disposed = false;

  private readonly scratchForward = new THREE.Vector3();
  private readonly scratchRight = new THREE.Vector3();
  private readonly scratchDirection = new THREE.Vector3();
  private readonly scratchPosition = new THREE.Vector3();
  private readonly scratchTarget = new THREE.Vector3();

  constructor(options: DualCameraControllerOptions) {
    this.camera = options.camera;
    this.domElement = options.domElement ?? null;
    this.keyboardTarget = options.keyboardTarget ?? null;
    this.bounds = options.bounds ?? DEFAULT_BOUNDS;
    this.sampleGround = options.sampleGroundElevation ?? (() => 0);
    this.currentMode = options.initialMode ?? "orbit";
    this.onCancelFlyTo = options.onCancelFlyTo;

    if (options.orbitControls !== undefined) {
      this.orbitControls = options.orbitControls;
    } else {
      if (this.domElement === null) {
        throw new Error("DualCameraController needs a domElement or orbitControls");
      }
      const controls = new MapControls(this.camera, this.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = CAMERA_DEFAULTS.dampingFactor;
      controls.minPolarAngle = CAMERA_DEFAULTS.minPolarAngle;
      controls.maxPolarAngle = CAMERA_DEFAULTS.maxPolarAngle;
      controls.minDistance = CAMERA_DEFAULTS.minDistance;
      controls.maxDistance = CAMERA_DEFAULTS.maxDistance;
      this.orbitControls = controls;
    }
    this.orbitControls.enabled = this.currentMode === "orbit";

    if (this.domElement !== null) {
      const element = this.domElement;
      element.addEventListener("pointerdown", this.handlePointerDown);
      element.addEventListener("pointermove", this.handlePointerMove);
      element.addEventListener("pointerup", this.handlePointerUp);
      element.addEventListener("pointercancel", this.handlePointerUp);
      element.addEventListener("wheel", this.handleWheel, { passive: true });
    }
    if (this.keyboardTarget !== null) {
      this.keyboardTarget.addEventListener("keydown", this.handleKeyDown);
      this.keyboardTarget.addEventListener("keyup", this.handleKeyUp);
    }

    if (this.currentMode === "free-fly") {
      this.syncYawPitchFromCamera();
      this.applyOrientation();
    }
  }

  get mode(): CameraMode {
    return this.currentMode;
  }

  isFlying(): boolean {
    return this.flyState !== null;
  }

  setBounds(bounds: WorldBoundsRect): void {
    this.bounds = bounds;
  }

  setGroundSampler(sampleGroundElevation: (x: number, z: number) => number): void {
    this.sampleGround = sampleGroundElevation;
  }

  setKey(code: string, pressed: boolean): void {
    if (!TRACKED_KEY_CODES.has(code)) {
      return;
    }
    if (pressed) {
      this.cancelFlyToInternal(true);
      this.keys.add(code);
    } else {
      this.keys.delete(code);
    }
  }

  clearKeys(): void {
    this.keys.clear();
  }

  setMode(mode: CameraMode): void {
    if (this.disposed || mode === this.currentMode) {
      return;
    }
    this.cancelFlyToInternal(false);
    this.clearKeys();
    this.dragging = false;
    this.pointerId = null;
    if (mode === "free-fly") {
      this.currentMode = "free-fly";
      this.orbitControls.enabled = false;
      this.syncYawPitchFromCamera();
      this.applyOrientation();
      return;
    }
    const target = this.computeOrbitHandoffTarget(this.scratchTarget);
    this.currentMode = "orbit";
    this.orbitControls.target.copy(target);
    this.orbitControls.enabled = true;
    this.orbitControls.update();
    this.clampOrbitHeight();
  }

  applyLookDelta(deltaX: number, deltaY: number): void {
    if (this.currentMode !== "free-fly") {
      return;
    }
    if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) {
      return;
    }
    const sensitivity = CAMERA_CONTROLLER_CONSTANTS.FREE_FLY_LOOK_SENSITIVITY;
    this.yawRad -= deltaX * sensitivity;
    this.pitchRad = clamp(
      this.pitchRad - deltaY * sensitivity,
      CAMERA_CONTROLLER_CONSTANTS.FREE_FLY_MIN_PITCH_RAD,
      CAMERA_CONTROLLER_CONSTANTS.FREE_FLY_MAX_PITCH_RAD,
    );
    this.applyOrientation();
  }

  /** Advances the active camera mode and any fly-to animation. */
  step(dtSeconds: number): void {
    if (this.disposed) {
      return;
    }
    const dt = clamp(
      Number.isFinite(dtSeconds) ? dtSeconds : 0,
      0,
      CAMERA_CONTROLLER_CONSTANTS.MAX_STEP_SECONDS,
    );
    if (this.flyState !== null) {
      this.stepFlyTo(dt);
    }
    if (this.currentMode === "orbit") {
      this.orbitControls.update();
      this.clampOrbitHeight();
      return;
    }
    if (this.flyState === null) {
      this.stepFreeFly(dt);
    }
    this.clampFreeFlyPosition();
    this.applyOrientation();
  }

  flyTo(
    position: readonly [number, number, number],
    target: readonly [number, number, number],
    options: FlyToOptions = {},
  ): boolean {
    if (this.disposed) {
      return false;
    }
    const endPos = new THREE.Vector3(position[0], position[1], position[2]);
    const endTarget = new THREE.Vector3(target[0], target[1], target[2]);
    if (
      !Number.isFinite(endPos.x) ||
      !Number.isFinite(endPos.y) ||
      !Number.isFinite(endPos.z) ||
      !Number.isFinite(endTarget.x) ||
      !Number.isFinite(endTarget.y) ||
      !Number.isFinite(endTarget.z)
    ) {
      return false;
    }
    this.cancelFlyToInternal(false);
    this.clearKeys();
    this.dragging = false;

    if (options.instant === true) {
      this.snapTo(endPos, endTarget);
      return true;
    }
    const durationMs =
      options.durationMs !== undefined && Number.isFinite(options.durationMs) && options.durationMs > 0
        ? options.durationMs
        : CAMERA_CONTROLLER_CONSTANTS.FLY_TO_DURATION_MS;
    const startPos = this.camera.position.clone();
    let startTarget: THREE.Vector3;
    if (this.currentMode === "orbit") {
      startTarget = this.orbitControls.target.clone();
    } else {
      const forward = this.forwardVector(this.scratchForward);
      startTarget = new THREE.Vector3()
        .copy(startPos)
        .addScaledVector(forward, CAMERA_CONTROLLER_CONSTANTS.ORBIT_HANDOFF_LOOK_DISTANCE);
    }
    this.flyState = {
      startPos,
      startTarget,
      endPos,
      endTarget,
      durationMs,
      elapsedMs: 0,
    };
    return true;
  }

  /** Cancels an in-progress fly-to. User input cancels notify the app to clear the active preset. */
  cancelFlyTo(): void {
    this.cancelFlyToInternal(true);
  }

  /** Immediate camera view set used by legacy automation hooks. */
  setView(
    position: readonly [number, number, number],
    target: readonly [number, number, number],
  ): void {
    this.cancelFlyToInternal(false);
    this.clearKeys();
    this.dragging = false;
    this.snapTo(
      new THREE.Vector3(position[0], position[1], position[2]),
      new THREE.Vector3(target[0], target[1], target[2]),
    );
  }

  /** Frames the orbit camera on initial world load. */
  setOrbitView(
    position: readonly [number, number, number],
    target: readonly [number, number, number],
    maxDistance?: number,
  ): void {
    this.cancelFlyToInternal(false);
    this.clearKeys();
    this.dragging = false;
    this.currentMode = "orbit";
    this.orbitControls.enabled = true;
    this.camera.position.set(position[0], position[1], position[2]);
    this.orbitControls.target.set(target[0], target[1], target[2]);
    if (maxDistance !== undefined && Number.isFinite(maxDistance) && maxDistance > 0) {
      this.orbitControls.maxDistance = maxDistance;
    }
    this.orbitControls.update();
    this.clampOrbitHeight();
  }

  /** Shadow focus point: orbit target in Orbit mode, ground point ahead in Free-Fly mode. */
  getShadowFocusTarget(out?: THREE.Vector3): THREE.Vector3 {
    const result = out ?? new THREE.Vector3();
    if (this.currentMode === "orbit") {
      result.copy(this.orbitControls.target);
      return result;
    }
    const forward = this.forwardVector(this.scratchForward);
    const horizontalLength = Math.hypot(forward.x, forward.z);
    const minHorizontal = CAMERA_CONTROLLER_CONSTANTS.MIN_HORIZONTAL_LOOK_LENGTH;
    const forwardX = horizontalLength > minHorizontal ? forward.x / horizontalLength : 0;
    const forwardZ = horizontalLength > minHorizontal ? forward.z / horizontalLength : -1;
    const lookDistance = CAMERA_CONTROLLER_CONSTANTS.ORBIT_HANDOFF_LOOK_DISTANCE;
    const x = this.clampX(this.camera.position.x + forwardX * lookDistance);
    const z = this.clampZ(this.camera.position.z + forwardZ * lookDistance);
    result.set(x, this.safeGroundElevation(x, z), z);
    return result;
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.flyState = null;
    this.keys.clear();
    this.dragging = false;
    if (this.domElement !== null) {
      const element = this.domElement;
      element.removeEventListener("pointerdown", this.handlePointerDown);
      element.removeEventListener("pointermove", this.handlePointerMove);
      element.removeEventListener("pointerup", this.handlePointerUp);
      element.removeEventListener("pointercancel", this.handlePointerUp);
      element.removeEventListener("wheel", this.handleWheel);
    }
    if (this.keyboardTarget !== null) {
      this.keyboardTarget.removeEventListener("keydown", this.handleKeyDown);
      this.keyboardTarget.removeEventListener("keyup", this.handleKeyUp);
    }
    this.orbitControls.dispose?.();
  }

  private readonly handleKeyDown = (event: Event): void => {
    const keyEvent = event as KeyboardEvent;
    if (isEditableTarget(keyEvent.target)) {
      return;
    }
    if (keyEvent.ctrlKey || keyEvent.metaKey || keyEvent.altKey) {
      return;
    }
    if (this.currentMode !== "free-fly" || !TRACKED_KEY_CODES.has(keyEvent.code)) {
      return;
    }
    keyEvent.preventDefault();
    this.setKey(keyEvent.code, true);
  };

  private readonly handleKeyUp = (event: Event): void => {
    const keyEvent = event as KeyboardEvent;
    if (TRACKED_KEY_CODES.has(keyEvent.code)) {
      this.setKey(keyEvent.code, false);
    }
  };

  private readonly handlePointerDown = (event: Event): void => {
    const pointerEvent = event as PointerEvent;
    this.cancelFlyToInternal(true);
    if (this.currentMode !== "free-fly" || pointerEvent.button !== 0) {
      return;
    }
    this.dragging = true;
    this.pointerId = pointerEvent.pointerId;
    this.lastPointerX = pointerEvent.clientX;
    this.lastPointerY = pointerEvent.clientY;
    if (this.domElement !== null && typeof this.domElement.setPointerCapture === "function") {
      try {
        this.domElement.setPointerCapture(pointerEvent.pointerId);
      } catch {
        // Pointer capture can fail for synthetic events; dragging still works inside the canvas.
      }
    }
  };

  private readonly handlePointerMove = (event: Event): void => {
    const pointerEvent = event as PointerEvent;
    if (!this.dragging || this.currentMode !== "free-fly") {
      return;
    }
    if (this.pointerId !== null && pointerEvent.pointerId !== this.pointerId) {
      return;
    }
    const deltaX = pointerEvent.clientX - this.lastPointerX;
    const deltaY = pointerEvent.clientY - this.lastPointerY;
    this.lastPointerX = pointerEvent.clientX;
    this.lastPointerY = pointerEvent.clientY;
    this.applyLookDelta(deltaX, deltaY);
  };

  private readonly handlePointerUp = (event: Event): void => {
    const pointerEvent = event as PointerEvent;
    if (this.pointerId === null || pointerEvent.pointerId === this.pointerId) {
      this.dragging = false;
      this.pointerId = null;
    }
  };

  private readonly handleWheel = (): void => {
    this.cancelFlyToInternal(true);
  };

  private cancelFlyToInternal(notify: boolean): void {
    if (this.flyState === null) {
      return;
    }
    this.flyState = null;
    if (notify) {
      this.onCancelFlyTo?.();
    }
  }

  private snapTo(position: THREE.Vector3, target: THREE.Vector3): void {
    this.camera.position.copy(position);
    if (this.currentMode === "orbit") {
      this.orbitControls.enabled = true;
      this.orbitControls.target.copy(target);
      this.orbitControls.update();
      this.clampOrbitHeight();
      return;
    }
    this.orbitControls.target.copy(target);
    this.aimAt(target);
  }

  private stepFlyTo(dtSeconds: number): void {
    const fly = this.flyState;
    if (fly === null) {
      return;
    }
    fly.elapsedMs += dtSeconds * 1000;
    const t = clamp(fly.elapsedMs / fly.durationMs, 0, 1);
    const eased = 1 - Math.pow(1 - t, 3);
    this.scratchPosition.lerpVectors(fly.startPos, fly.endPos, eased);
    this.scratchTarget.lerpVectors(fly.startTarget, fly.endTarget, eased);
    if (this.currentMode === "orbit") {
      this.camera.position.copy(this.scratchPosition);
      this.orbitControls.target.copy(this.scratchTarget);
      this.orbitControls.update();
    } else {
      this.camera.position.copy(this.scratchPosition);
      this.aimAt(this.scratchTarget);
    }
    if (t >= 1) {
      this.flyState = null;
      this.snapTo(fly.endPos, fly.endTarget);
    }
  }

  private stepFreeFly(dtSeconds: number): void {
    if (this.keys.size === 0) {
      return;
    }
    const forward = this.forwardVector(this.scratchForward);
    const right = this.scratchRight.set(Math.cos(this.yawRad), 0, -Math.sin(this.yawRad));
    let moveX = 0;
    let moveY = 0;
    let moveZ = 0;
    const pressed = (...codes: readonly string[]): boolean => codes.some((code) => this.keys.has(code));
    if (pressed("KeyW", "ArrowUp")) {
      moveX += forward.x;
      moveY += forward.y;
      moveZ += forward.z;
    }
    if (pressed("KeyS", "ArrowDown")) {
      moveX -= forward.x;
      moveY -= forward.y;
      moveZ -= forward.z;
    }
    if (pressed("KeyD", "ArrowRight")) {
      moveX += right.x;
      moveZ += right.z;
    }
    if (pressed("KeyA", "ArrowLeft")) {
      moveX -= right.x;
      moveZ -= right.z;
    }
    const moveLength = Math.hypot(moveX, moveY, moveZ);
    if (moveLength > 1) {
      moveX /= moveLength;
      moveY /= moveLength;
      moveZ /= moveLength;
    }
    const verticalInput = (pressed("Space", "KeyE") ? 1 : 0) - (pressed("KeyC", "KeyQ") ? 1 : 0);
    const boost = pressed("ShiftLeft", "ShiftRight")
      ? CAMERA_CONTROLLER_CONSTANTS.FREE_FLY_BOOST_MULTIPLIER
      : 1;
    const speed = CAMERA_CONTROLLER_CONSTANTS.FREE_FLY_BASE_SPEED_MPS * boost * dtSeconds;
    const verticalSpeed =
      CAMERA_CONTROLLER_CONSTANTS.FREE_FLY_VERTICAL_SPEED_MPS * boost * dtSeconds;
    this.camera.position.x += moveX * speed;
    this.camera.position.y += moveY * speed + verticalInput * verticalSpeed;
    this.camera.position.z += moveZ * speed;
  }

  private clampFreeFlyPosition(): void {
    const position = this.camera.position;
    position.x = this.clampX(position.x);
    position.z = this.clampZ(position.z);
    const minY = this.safeGroundElevation(position.x, position.z) + CAMERA_CONTROLLER_CONSTANTS.GROUND_CLEARANCE_METERS;
    const maxY = Math.max(minY, CAMERA_CONTROLLER_CONSTANTS.MAX_ALTITUDE_METERS);
    position.y = clamp(position.y, minY, maxY);
  }

  private clampOrbitHeight(): void {
    const position = this.camera.position;
    const minY = this.safeGroundElevation(position.x, position.z) + CAMERA_CONTROLLER_CONSTANTS.GROUND_CLEARANCE_METERS;
    if (position.y < minY) {
      position.y = minY;
      this.camera.lookAt(this.orbitControls.target);
    }
  }

  private clampX(x: number): number {
    const margin = CAMERA_CONTROLLER_CONSTANTS.WORLD_BOUNDS_MARGIN_METERS;
    return clamp(x, this.bounds.minX - margin, this.bounds.maxX + margin);
  }

  private clampZ(z: number): number {
    const margin = CAMERA_CONTROLLER_CONSTANTS.WORLD_BOUNDS_MARGIN_METERS;
    return clamp(z, this.bounds.minZ - margin, this.bounds.maxZ + margin);
  }

  private safeGroundElevation(x: number, z: number): number {
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      return 0;
    }
    const value = this.sampleGround(x, z);
    return Number.isFinite(value) ? value : 0;
  }

  private forwardVector(out: THREE.Vector3): THREE.Vector3 {
    const cosPitch = Math.cos(this.pitchRad);
    out.set(
      -Math.sin(this.yawRad) * cosPitch,
      Math.sin(this.pitchRad),
      -Math.cos(this.yawRad) * cosPitch,
    );
    return out;
  }

  private syncYawPitchFromCamera(): void {
    const direction = this.camera.getWorldDirection(this.scratchDirection);
    this.yawRad = Math.atan2(-direction.x, -direction.z);
    this.pitchRad = clamp(
      Math.asin(clamp(direction.y, -1, 1)),
      CAMERA_CONTROLLER_CONSTANTS.FREE_FLY_MIN_PITCH_RAD,
      CAMERA_CONTROLLER_CONSTANTS.FREE_FLY_MAX_PITCH_RAD,
    );
  }

  private applyOrientation(): void {
    this.camera.rotation.set(this.pitchRad, this.yawRad, 0, "YXZ");
  }

  private aimAt(target: THREE.Vector3): void {
    const direction = this.scratchDirection.subVectors(target, this.camera.position);
    const length = direction.length();
    if (length > 1e-6) {
      this.yawRad = Math.atan2(-direction.x, -direction.z);
      this.pitchRad = clamp(
        Math.asin(clamp(direction.y / length, -1, 1)),
        CAMERA_CONTROLLER_CONSTANTS.FREE_FLY_MIN_PITCH_RAD,
        CAMERA_CONTROLLER_CONSTANTS.FREE_FLY_MAX_PITCH_RAD,
      );
    }
    this.applyOrientation();
  }

  private computeOrbitHandoffTarget(out: THREE.Vector3): THREE.Vector3 {
    const forward = this.camera.getWorldDirection(this.scratchDirection);
    const position = this.camera.position;
    const horizontalLength = Math.hypot(forward.x, forward.z);
    const minHorizontal = CAMERA_CONTROLLER_CONSTANTS.MIN_HORIZONTAL_LOOK_LENGTH;
    const forwardX = horizontalLength > minHorizontal ? forward.x / horizontalLength : 0;
    const forwardZ = horizontalLength > minHorizontal ? forward.z / horizontalLength : -1;
    let distance: number = CAMERA_CONTROLLER_CONSTANTS.ORBIT_HANDOFF_LOOK_DISTANCE;
    if (forward.y < -0.01 && horizontalLength > minHorizontal) {
      const probe = this.scratchPosition;
      probe.set(
        position.x + forwardX * CAMERA_CONTROLLER_CONSTANTS.ORBIT_HANDOFF_LOOK_DISTANCE,
        0,
        position.z + forwardZ * CAMERA_CONTROLLER_CONSTANTS.ORBIT_HANDOFF_LOOK_DISTANCE,
      );
      const ground = this.safeGroundElevation(probe.x, probe.z);
      const rayDistance = (position.y - ground) / -forward.y;
      if (Number.isFinite(rayDistance) && rayDistance > 0) {
        distance = rayDistance * horizontalLength;
      }
    }
    distance = clamp(
      distance,
      CAMERA_CONTROLLER_CONSTANTS.ORBIT_MIN_HANDOFF_DISTANCE_METERS,
      CAMERA_CONTROLLER_CONSTANTS.ORBIT_MAX_HANDOFF_DISTANCE_METERS,
    );
    const targetX = this.clampX(position.x + forwardX * distance);
    const targetZ = this.clampZ(position.z + forwardZ * distance);
    out.set(targetX, this.safeGroundElevation(targetX, targetZ), targetZ);
    return out;
  }
}
