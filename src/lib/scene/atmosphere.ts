import * as THREE from "three";
import {
  ATMOSPHERE_KEYFRAMES,
  srgbTupleToLinear,
  type AtmosphereKeyframe,
} from "../constants/theme";
import {
  MIN_SUN_Y,
  PHILIPPINE_LATITUDE_DEG,
  SHADOW_CONSTANTS,
  SHADOW_REFOCUS_DISTANCE_METERS,
  SKY_DOME_RADIUS_METERS,
  SKY_DOME_SEGMENTS,
  SOLAR_NOON_HOURS,
  TIME_OF_DAY_MAX_HOURS,
  TIME_OF_DAY_MIN_HOURS,
} from "../constants/world";
import type { AtmosphereState, Direction3, RgbTuple } from "../../types/world";

function clampHours(timeHours: number): number {
  if (!Number.isFinite(timeHours)) {
    return SOLAR_NOON_HOURS;
  }
  return Math.min(TIME_OF_DAY_MAX_HOURS, Math.max(TIME_OF_DAY_MIN_HOURS, timeHours));
}

function smoothStep(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return clamped * clamped * (3 - 2 * clamped);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpTuple(a: RgbTuple, b: RgbTuple, t: number): RgbTuple {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

interface KeyframePair {
  readonly from: AtmosphereKeyframe;
  readonly to: AtmosphereKeyframe;
  readonly t: number;
}

function resolveKeyframePair(hours: number): KeyframePair {
  const frames = ATMOSPHERE_KEYFRAMES;
  const first = frames[0];
  const last = frames[frames.length - 1];
  if (first === undefined || last === undefined) {
    throw new Error("ATMOSPHERE_KEYFRAMES must contain at least one keyframe");
  }
  if (hours <= first.hours) {
    return { from: first, to: first, t: 0 };
  }
  if (hours >= last.hours) {
    return { from: last, to: last, t: 0 };
  }
  for (let index = 0; index < frames.length - 1; index += 1) {
    const from = frames[index];
    const to = frames[index + 1];
    if (from === undefined || to === undefined) {
      continue;
    }
    if (hours >= from.hours && hours <= to.hours) {
      const span = Math.max(to.hours - from.hours, 1e-6);
      return { from, to, t: smoothStep((hours - from.hours) / span) };
    }
  }
  return { from: last, to: last, t: 0 };
}

/**
 * Pure deterministic Philippine (14.43 N) east-to-west solar arc and sky solver.
 * Sunrise is in the East (+X), midday peaks high and slightly south (+Z), sunset in the West (-X).
 */
export function computePhilippineAtmosphere(timeHours: number): AtmosphereState {
  const hours = clampHours(timeHours);
  const latitudeRad = (PHILIPPINE_LATITUDE_DEG * Math.PI) / 180;
  const hourAngle = ((hours - SOLAR_NOON_HOURS) / 12) * Math.PI;
  const rawX = -Math.sin(hourAngle);
  const rawY = Math.max(Math.cos(latitudeRad) * Math.cos(hourAngle), MIN_SUN_Y);
  const rawZ = Math.sin(latitudeRad) * Math.cos(hourAngle);
  const length = Math.hypot(rawX, rawY, rawZ);
  const sunDirection: Direction3 = {
    x: rawX / length,
    y: rawY / length,
    z: rawZ / length,
  };
  const sunElevationDeg = (Math.asin(sunDirection.y) * 180) / Math.PI;

  const { from, to, t } = resolveKeyframePair(hours);
  const skyZenith = srgbTupleToLinear(lerpTuple(from.skyZenith, to.skyZenith, t));
  const skyHorizon = srgbTupleToLinear(lerpTuple(from.skyHorizon, to.skyHorizon, t));
  const sunColor = srgbTupleToLinear(lerpTuple(from.sunColor, to.sunColor, t));
  const hemiSkyColor = srgbTupleToLinear(lerpTuple(from.hemiSky, to.hemiSky, t));
  const hemiGroundColor = srgbTupleToLinear(lerpTuple(from.hemiGround, to.hemiGround, t));
  const fogColor = srgbTupleToLinear(lerpTuple(from.fogColor, to.fogColor, t));

  return {
    hours,
    sunDirection,
    sunElevationDeg,
    sunIntensity: lerp(from.sunIntensity, to.sunIntensity, t),
    sunColor,
    hemiIntensity: lerp(from.hemiIntensity, to.hemiIntensity, t),
    hemiSkyColor,
    hemiGroundColor,
    skyZenithColor: skyZenith,
    skyHorizonColor: skyHorizon,
    fogColor,
    fogDensity: lerp(from.fogDensity, to.fogDensity, t),
    exposure: lerp(from.exposure, to.exposure, t),
  };
}

/** Formats decimal hours as a 24-hour Philippines clock, e.g. 9.5 -> "09:30". */
export function formatTimeOfDay(timeHours: number): string {
  const clamped = clampHours(timeHours);
  const totalMinutes = Math.round(clamped * 60);
  const hoursPart = Math.floor(totalMinutes / 60) % 24;
  const minutesPart = totalMinutes % 60;
  return `${String(hoursPart).padStart(2, "0")}:${String(minutesPart).padStart(2, "0")}`;
}

const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vDirection;

  void main() {
    vDirection = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uSunDirection;
  uniform vec3 uSunColor;
  uniform vec3 uSkyZenithColor;
  uniform vec3 uSkyHorizonColor;
  uniform vec3 uFogColor;
  uniform float uSunVisibility;

  varying vec3 vDirection;

  void main() {
    vec3 dir = normalize(vDirection);
    float up = clamp(dir.y, 0.0, 1.0);
    vec3 sky = mix(uSkyHorizonColor, uSkyZenithColor, pow(up, 0.55));
    float haze = exp(-max(dir.y, 0.0) * 9.0);
    sky = mix(sky, uFogColor, haze * 0.66);
    sky = mix(uFogColor, sky, smoothstep(-0.12, 0.06, dir.y));

    vec3 sunDir = normalize(uSunDirection);
    float sunDot = max(dot(dir, sunDir), 0.0);
    float halo = pow(sunDot, 14.0) * 0.35;
    float disc = smoothstep(0.9992, 0.9998, sunDot) * 1.6;
    sky += uSunColor * (halo + disc) * uSunVisibility;

    gl_FragColor = vec4(sky, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export interface AtmosphereRig {
  readonly skyDome: THREE.Mesh;
  readonly sunLight: THREE.DirectionalLight;
  setTimeOfDay(hours: number): AtmosphereState;
  update(cameraPosition: THREE.Vector3, shadowFocusTarget: THREE.Vector3): void;
  getState(): AtmosphereState;
  dispose(): void;
}

/**
 * Owns the procedural sky dome, sun/hemisphere lights, FogExp2 and the texel-snapped
 * directional shadow camera. The shadow map is re-rendered only on time-of-day change or
 * when the focus target travels past the refocus distance, keeping steady-state draw calls low.
 */
export function createAtmosphereRig(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  initialTimeHours: number,
): AtmosphereRig {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;

  const hemisphere = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
  hemisphere.name = "atmosphere-hemisphere";
  const sunLight = new THREE.DirectionalLight(0xffffff, 2);
  sunLight.name = "atmosphere-sun";
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(SHADOW_CONSTANTS.mapSize, SHADOW_CONSTANTS.mapSize);
  sunLight.shadow.camera.left = -SHADOW_CONSTANTS.frustumHalfExtent;
  sunLight.shadow.camera.right = SHADOW_CONSTANTS.frustumHalfExtent;
  sunLight.shadow.camera.top = SHADOW_CONSTANTS.frustumHalfExtent;
  sunLight.shadow.camera.bottom = -SHADOW_CONSTANTS.frustumHalfExtent;
  sunLight.shadow.camera.near = SHADOW_CONSTANTS.cameraNear;
  sunLight.shadow.camera.far = SHADOW_CONSTANTS.cameraFar;
  sunLight.shadow.bias = SHADOW_CONSTANTS.bias;
  sunLight.shadow.normalBias = SHADOW_CONSTANTS.normalBias;
  sunLight.shadow.camera.updateProjectionMatrix();

  const skyGeometry = new THREE.SphereGeometry(
    SKY_DOME_RADIUS_METERS,
    SKY_DOME_SEGMENTS.width,
    SKY_DOME_SEGMENTS.height,
  );
  const skyMaterial = new THREE.ShaderMaterial({
    name: "sky-dome-material",
    uniforms: {
      uSunDirection: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color(1, 1, 1) },
      uSkyZenithColor: { value: new THREE.Color(0.1, 0.3, 0.7) },
      uSkyHorizonColor: { value: new THREE.Color(0.5, 0.7, 0.8) },
      uFogColor: { value: new THREE.Color(0.5, 0.7, 0.8) },
      uSunVisibility: { value: 1 },
    },
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: SKY_FRAGMENT_SHADER,
    side: THREE.BackSide,
    depthWrite: false,
    transparent: false,
    fog: false,
  });
  const skyDome = new THREE.Mesh(skyGeometry, skyMaterial);
  skyDome.name = "sky-dome";
  skyDome.frustumCulled = false;
  skyDome.renderOrder = -1;
  skyDome.castShadow = false;
  skyDome.receiveShadow = false;

  const fog = new THREE.FogExp2(0xffffff, 0.0006);
  scene.fog = fog;
  scene.add(hemisphere, sunLight, sunLight.target, skyDome);

  let state = computePhilippineAtmosphere(initialTimeHours);
  let shadowDirty = true;
  const lastShadowFocus = new THREE.Vector3(Number.NaN, 0, Number.NaN);
  const sunDirectionVector = new THREE.Vector3();
  const lightXAxis = new THREE.Vector3();
  const lightYAxis = new THREE.Vector3();
  const lightZAxis = new THREE.Vector3();
  const worldUp = new THREE.Vector3(0, 1, 0);
  const snappedFocus = new THREE.Vector3();
  const texelSize = (SHADOW_CONSTANTS.frustumHalfExtent * 2) / SHADOW_CONSTANTS.mapSize;

  const snapFocusToShadowTexels = (focus: THREE.Vector3): void => {
    lightZAxis.copy(sunDirectionVector).normalize();
    lightXAxis.crossVectors(worldUp, lightZAxis);
    if (lightXAxis.lengthSq() < 1e-6) {
      lightXAxis.set(1, 0, 0);
    }
    lightXAxis.normalize();
    lightYAxis.crossVectors(lightZAxis, lightXAxis).normalize();
    const lateralX = Math.round(focus.dot(lightXAxis) / texelSize) * texelSize;
    const lateralY = Math.round(focus.dot(lightYAxis) / texelSize) * texelSize;
    const depthZ = focus.dot(lightZAxis);
    snappedFocus
      .set(0, 0, 0)
      .addScaledVector(lightXAxis, lateralX)
      .addScaledVector(lightYAxis, lateralY)
      .addScaledVector(lightZAxis, depthZ);
  };

  const applyState = (next: AtmosphereState): void => {
    state = next;
    sunDirectionVector.set(next.sunDirection.x, next.sunDirection.y, next.sunDirection.z);
    hemisphere.color.setRGB(next.hemiSkyColor.r, next.hemiSkyColor.g, next.hemiSkyColor.b);
    hemisphere.groundColor.setRGB(
      next.hemiGroundColor.r,
      next.hemiGroundColor.g,
      next.hemiGroundColor.b,
    );
    hemisphere.intensity = next.hemiIntensity;
    sunLight.color.setRGB(next.sunColor.r, next.sunColor.g, next.sunColor.b);
    sunLight.intensity = next.sunIntensity;
    fog.color.setRGB(next.fogColor.r, next.fogColor.g, next.fogColor.b);
    fog.density = next.fogDensity;

    const skyUniforms = skyMaterial.uniforms;
    const sunDirUniform = skyUniforms["uSunDirection"]?.value as THREE.Vector3 | undefined;
    sunDirUniform?.copy(sunDirectionVector);
    const sunColorUniform = skyUniforms["uSunColor"]?.value as THREE.Color | undefined;
    sunColorUniform?.setRGB(next.sunColor.r, next.sunColor.g, next.sunColor.b);
    const zenithUniform = skyUniforms["uSkyZenithColor"]?.value as THREE.Color | undefined;
    zenithUniform?.setRGB(
      next.skyZenithColor.r,
      next.skyZenithColor.g,
      next.skyZenithColor.b,
    );
    const horizonUniform = skyUniforms["uSkyHorizonColor"]?.value as THREE.Color | undefined;
    horizonUniform?.setRGB(
      next.skyHorizonColor.r,
      next.skyHorizonColor.g,
      next.skyHorizonColor.b,
    );
    const skyFogUniform = skyUniforms["uFogColor"]?.value as THREE.Color | undefined;
    skyFogUniform?.setRGB(next.fogColor.r, next.fogColor.g, next.fogColor.b);
    const visibilityUniform = skyUniforms["uSunVisibility"];
    if (visibilityUniform !== undefined) {
      visibilityUniform.value = Math.min(1, Math.max(0, next.sunElevationDeg / 6));
    }
    renderer.toneMappingExposure = next.exposure;
    shadowDirty = true;
  };

  applyState(state);

  const update = (cameraPosition: THREE.Vector3, shadowFocusTarget: THREE.Vector3): void => {
    skyDome.position.copy(cameraPosition);
    snapFocusToShadowTexels(shadowFocusTarget);
    const moved =
      !Number.isFinite(lastShadowFocus.x) ||
      lastShadowFocus.distanceTo(snappedFocus) > SHADOW_REFOCUS_DISTANCE_METERS;
    if (shadowDirty || moved) {
      lastShadowFocus.copy(snappedFocus);
      sunLight.target.position.copy(snappedFocus);
      sunLight.position
        .copy(snappedFocus)
        .addScaledVector(sunDirectionVector, SHADOW_CONSTANTS.sunDistance);
      sunLight.target.updateMatrixWorld();
      sunLight.updateMatrixWorld();
      renderer.shadowMap.needsUpdate = true;
      shadowDirty = false;
    }
  };

  const setTimeOfDay = (hours: number): AtmosphereState => {
    applyState(computePhilippineAtmosphere(hours));
    return state;
  };

  const dispose = (): void => {
    scene.remove(hemisphere, sunLight, sunLight.target, skyDome);
    scene.fog = null;
    skyGeometry.dispose();
    skyMaterial.dispose();
    sunLight.dispose();
    hemisphere.dispose();
  };

  return {
    skyDome,
    sunLight,
    setTimeOfDay,
    update,
    getState: () => state,
    dispose,
  };
}

