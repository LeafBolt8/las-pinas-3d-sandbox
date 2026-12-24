import * as THREE from "three";
import {
  CLOUD_DOME_FLATTEN,
  CLOUD_DOME_RADIUS_METERS,
  CLOUD_DOME_SEGMENTS,
  CLOUD_DRIFT_SPEED,
  CLOUD_LAYER_HEIGHT_METERS,
} from "../constants/world";
import { CLOUDS_PALETTE, srgbTupleToLinear } from "../constants/theme";
import type { AtmosphereState, RgbTuple } from "../../types/world";

const CLOUD_HOURS = {
  dayStart: 16.2,
  golden: 17.25,
  twilight: 18.6,
} as const;

const CLOUD_BASE_OPACITY = 0.92;

const CLOUD_VERTEX_SHADER = /* glsl */ `
  varying vec3 vLocal;

  void main() {
    vLocal = position;
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const CLOUD_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uLitColor;
  uniform vec3 uShadeColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uSunColor;
  uniform vec3 uSunDirection;
  uniform float uTime;
  uniform float uDriftSpeed;
  uniform float uOpacity;
  uniform float uRadius;

  varying vec3 vLocal;

  float hash21(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise21(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm21(vec2 p) {
    float value = 0.0;
    float amplitude = 0.5;
    mat2 rotation = mat2(1.6, 1.2, -1.2, 1.6);
    for (int octave = 0; octave < 5; octave += 1) {
      value += amplitude * noise21(p);
      p = rotation * p + vec2(3.1, 1.7);
      amplitude *= 0.5;
    }
    return value;
  }

  void main() {
    vec2 base = vLocal.xz / 720.0;
    vec2 drift = vec2(uTime * uDriftSpeed * 6.0, uTime * uDriftSpeed * 2.2);
    vec2 p = base + drift;
    vec2 warp = vec2(
      fbm21(p * 0.65 + vec2(1.7, 9.2)),
      fbm21(p * 0.65 + vec2(8.3, 2.8))
    );
    float body = fbm21(p + warp * 0.9);
    float detail = fbm21(p * 3.1 + vec2(4.0, 1.0));
    body += (detail - 0.5) * 0.14;

    float cover = smoothstep(0.48, 0.66, body);
    float radial = length(vLocal.xz) / max(uRadius, 1.0);
    float edgeFade = 1.0 - smoothstep(0.88, 1.0, radial);
    float alpha = cover * edgeFade * uOpacity;
    if (alpha < 0.004) {
      discard;
    }

    float puffy = smoothstep(0.42, 0.82, body);
    vec3 cloudNormal = normalize(vec3(vLocal.x, vLocal.y * 3.2 + 160.0, vLocal.z));
    float sunFacing = clamp(dot(cloudNormal, normalize(uSunDirection)), 0.0, 1.0);
    float light = clamp(0.18 + 0.52 * puffy + 0.35 * sunFacing, 0.0, 1.0);
    vec3 color = mix(uShadeColor, uLitColor, light);
    float rim = pow(clamp(1.0 - puffy, 0.0, 1.0), 2.0) * sunFacing;
    color += uSunColor * rim * 0.16;

    float horizonMix = smoothstep(0.82, 0.99, radial);
    color = mix(color, uHorizonColor, horizonMix * 0.62);

    gl_FragColor = vec4(color, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function smoothStep(value: number): number {
  const clamped = clamp01(value);
  return clamped * clamped * (3 - 2 * clamped);
}

function lerpTuple(a: RgbTuple, b: RgbTuple, t: number): RgbTuple {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function resolveCloudPalette(hours: number): { readonly lit: RgbTuple; readonly shade: RgbTuple } {
  if (!Number.isFinite(hours) || hours <= CLOUD_HOURS.dayStart) {
    return { lit: CLOUDS_PALETTE.dayLit, shade: CLOUDS_PALETTE.dayShade };
  }
  if (hours <= CLOUD_HOURS.golden) {
    const t = smoothStep((hours - CLOUD_HOURS.dayStart) / (CLOUD_HOURS.golden - CLOUD_HOURS.dayStart));
    return {
      lit: lerpTuple(CLOUDS_PALETTE.dayLit, CLOUDS_PALETTE.goldenLit, t),
      shade: lerpTuple(CLOUDS_PALETTE.dayShade, CLOUDS_PALETTE.goldenShade, t),
    };
  }
  if (hours < CLOUD_HOURS.twilight) {
    const t = smoothStep((hours - CLOUD_HOURS.golden) / (CLOUD_HOURS.twilight - CLOUD_HOURS.golden));
    return {
      lit: lerpTuple(CLOUDS_PALETTE.goldenLit, CLOUDS_PALETTE.twilightLit, t),
      shade: lerpTuple(CLOUDS_PALETTE.goldenShade, CLOUDS_PALETTE.twilightShade, t),
    };
  }
  return { lit: CLOUDS_PALETTE.twilightLit, shade: CLOUDS_PALETTE.twilightShade };
}

export interface CloudsSystem {
  readonly mesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  readonly update: (timeSeconds: number, cameraPosition: THREE.Vector3, atmosphere: AtmosphereState) => void;
  readonly dispose: () => void;
}

export function createCloudsSystem(): CloudsSystem {
  const geometry = new THREE.SphereGeometry(
    CLOUD_DOME_RADIUS_METERS,
    CLOUD_DOME_SEGMENTS.width,
    CLOUD_DOME_SEGMENTS.height,
    0,
    Math.PI * 2,
    0,
    Math.PI / 2,
  );
  geometry.name = "cloud-dome";

  const dayLit = srgbTupleToLinear(CLOUDS_PALETTE.dayLit);
  const dayShade = srgbTupleToLinear(CLOUDS_PALETTE.dayShade);
  const hazeLinear = srgbTupleToLinear(CLOUDS_PALETTE.horizonHaze);

  const material = new THREE.ShaderMaterial({
    name: "cloud-dome-material",
    uniforms: {
      uLitColor: { value: new THREE.Color().setRGB(dayLit.r, dayLit.g, dayLit.b) },
      uShadeColor: { value: new THREE.Color().setRGB(dayShade.r, dayShade.g, dayShade.b) },
      uHorizonColor: { value: new THREE.Color().setRGB(hazeLinear.r, hazeLinear.g, hazeLinear.b) },
      uSunColor: { value: new THREE.Color(1, 1, 1) },
      uSunDirection: { value: new THREE.Vector3(0, 1, 0) },
      uTime: { value: 0 },
      uDriftSpeed: { value: CLOUD_DRIFT_SPEED },
      uOpacity: { value: CLOUD_BASE_OPACITY },
      uRadius: { value: CLOUD_DOME_RADIUS_METERS },
    },
    vertexShader: CLOUD_VERTEX_SHADER,
    fragmentShader: CLOUD_FRAGMENT_SHADER,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    fog: false,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "cloud-dome";
  mesh.position.set(0, CLOUD_LAYER_HEIGHT_METERS, 0);
  mesh.scale.set(1, CLOUD_DOME_FLATTEN, 1);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;

  const litColor = material.uniforms["uLitColor"]?.value as THREE.Color;
  const shadeColor = material.uniforms["uShadeColor"]?.value as THREE.Color;
  const horizonColor = material.uniforms["uHorizonColor"]?.value as THREE.Color;
  const sunColor = material.uniforms["uSunColor"]?.value as THREE.Color;
  const sunDirection = material.uniforms["uSunDirection"]?.value as THREE.Vector3;
  const timeUniform = material.uniforms["uTime"] as { value: number } | undefined;
  const opacityUniform = material.uniforms["uOpacity"] as { value: number } | undefined;

  const update = (
    timeSeconds: number,
    cameraPosition: THREE.Vector3,
    atmosphere: AtmosphereState,
  ): void => {
    const time = Number.isFinite(timeSeconds) ? timeSeconds : 0;
    const hours = Number.isFinite(atmosphere.hours) ? atmosphere.hours : 12;
    const palette = resolveCloudPalette(hours);
    const litLinear = srgbTupleToLinear(palette.lit);
    const shadeLinear = srgbTupleToLinear(palette.shade);
    litColor.setRGB(litLinear.r, litLinear.g, litLinear.b);
    shadeColor.setRGB(shadeLinear.r, shadeLinear.g, shadeLinear.b);
    horizonColor.setRGB(atmosphere.fogColor.r, atmosphere.fogColor.g, atmosphere.fogColor.b);
    sunColor.setRGB(atmosphere.sunColor.r, atmosphere.sunColor.g, atmosphere.sunColor.b);
    sunDirection.set(atmosphere.sunDirection.x, atmosphere.sunDirection.y, atmosphere.sunDirection.z);
    if (sunDirection.lengthSq() < 1e-6) {
      sunDirection.set(0, 1, 0);
    } else {
      sunDirection.normalize();
    }
    if (timeUniform !== undefined) {
      timeUniform.value = time;
    }
    if (opacityUniform !== undefined) {
      const duskBoost = hours > CLOUD_HOURS.dayStart ? 0.94 : CLOUD_BASE_OPACITY;
      opacityUniform.value = duskBoost;
    }
    if (Number.isFinite(cameraPosition.x) && Number.isFinite(cameraPosition.z)) {
      mesh.position.set(cameraPosition.x, CLOUD_LAYER_HEIGHT_METERS, cameraPosition.z);
    }
  };

  const dispose = (): void => {
    geometry.dispose();
    material.dispose();
  };

  return { mesh, update, dispose };
}
