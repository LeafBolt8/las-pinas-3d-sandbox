import * as THREE from "three";
import { WATER_CONSTANTS } from "../constants/world";
import { WATER_PALETTE, srgbTupleToLinear } from "../constants/theme";
import type { AtmosphereState, ChunkWaterData, LinearRgb, RgbTuple } from "../../types/world";

function linearColor(linear: LinearRgb): THREE.Color {
  return new THREE.Color().setRGB(linear.r, linear.g, linear.b);
}

function linearColorFromTuple(tuple: RgbTuple): THREE.Color {
  return linearColor(srgbTupleToLinear(tuple));
}

/**
 * Triangulates every concave water polygon (with optional island holes) in a chunk
 * into one world-space BufferGeometry with strictly +Y normals. Returns null for empty chunks.
 */
export function buildChunkWaterGeometry(waterData: ChunkWaterData): THREE.BufferGeometry | null {
  if (waterData.polygons.length === 0) {
    return null;
  }
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  for (const polygon of waterData.polygons) {
    const outer = polygon.rings[0];
    if (outer === undefined || outer.length < 3) {
      continue;
    }
    const contour = outer.map(([x, z]) => new THREE.Vector2(x, z));
    const holes: THREE.Vector2[][] = [];
    for (let ringIndex = 1; ringIndex < polygon.rings.length; ringIndex += 1) {
      const ring = polygon.rings[ringIndex];
      if (ring !== undefined && ring.length >= 3) {
        holes.push(ring.map(([x, z]) => new THREE.Vector2(x, z)));
      }
    }
    const faces = THREE.ShapeUtils.triangulateShape(contour, holes);
    const allPoints: THREE.Vector2[] = [...contour];
    for (const hole of holes) {
      for (const point of hole) {
        allPoints.push(point);
      }
    }
    const surfaceY = polygon.waterLevelMeters + WATER_CONSTANTS.SURFACE_OFFSET_METERS;
    const base = positions.length / 3;
    for (const point of allPoints) {
      positions.push(point.x, surfaceY, point.y);
      normals.push(0, 1, 0);
    }
    for (const face of faces) {
      const ia = face[0];
      const ib = face[1];
      const ic = face[2];
      if (ia === undefined || ib === undefined || ic === undefined) {
        continue;
      }
      const a = allPoints[ia];
      const b = allPoints[ib];
      const c = allPoints[ic];
      if (a === undefined || b === undefined || c === undefined) {
        continue;
      }
      // Cross product y component for (b - a) x (c - a), with Vector2.y holding world z.
      const crossY = (b.y - a.y) * (c.x - a.x) - (b.x - a.x) * (c.y - a.y);
      if (crossY >= 0) {
        indices.push(base + ia, base + ib, base + ic);
      } else {
        indices.push(base + ia, base + ic, base + ib);
      }
    }
  }
  if (indices.length === 0) {
    return null;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

const WATER_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldPos;

  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const WATER_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uSunDirection;
  uniform vec3 uSunColor;
  uniform vec3 uSkyHorizonColor;
  uniform vec3 uSkyZenithColor;
  uniform vec3 uWaterDeepColor;
  uniform vec3 uWaterShallowColor;
  uniform vec3 uGlintColor;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform float uRippleSpeed;
  uniform float uRippleScale;

  varying vec3 vWorldPos;

  void main() {
    vec2 p = vWorldPos.xz;
    float t = uTime * uRippleSpeed;
    vec2 slope = vec2(0.0);
    slope += vec2(0.6, 0.3) * cos(dot(p, vec2(0.9, 0.4)) * uRippleScale * 6.0 + t * 1.7);
    slope += vec2(-0.4, 0.7) * cos(dot(p, vec2(-0.5, 0.85)) * uRippleScale * 9.0 - t * 2.3);
    slope += vec2(0.2, -0.5) * cos(dot(p, vec2(0.3, -0.8)) * uRippleScale * 15.0 + t * 3.1);

    vec3 normal = normalize(vec3(-slope.x * 0.35, 1.0, -slope.y * 0.35));
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    float fresnel = pow(1.0 - clamp(dot(viewDir, normal), 0.0, 1.0), 3.5);
    fresnel = mix(0.06, 0.85, fresnel);

    vec3 reflected = reflect(-viewDir, normal);
    float skyMix = clamp(reflected.y * 1.2, 0.0, 1.0);
    vec3 sky = mix(uSkyHorizonColor, uSkyZenithColor, pow(skyMix, 0.6));

    float rippleMix = clamp(0.5 + 0.5 * sin(p.x * uRippleScale * 4.0 + p.y * uRippleScale * 3.0 + t), 0.0, 1.0);
    vec3 water = mix(uWaterDeepColor, uWaterShallowColor, rippleMix * 0.65);
    vec3 color = mix(water, sky, fresnel);

    vec3 sunDir = normalize(uSunDirection);
    vec3 halfDir = normalize(viewDir + sunDir);
    float facing = max(dot(normal, halfDir), 0.0);
    float spec = pow(facing, 180.0);
    float glint = pow(facing, 24.0) * 0.18;
    float sunStrength = clamp(sunDir.y * 2.5, 0.0, 1.0);
    color += uSunColor * uGlintColor * (spec * 1.4 + glint) * sunStrength;

    float distanceToCamera = length(cameraPosition - vWorldPos);
    float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * distanceToCamera * distanceToCamera);
    color = mix(color, uFogColor, clamp(fogFactor, 0.0, 1.0));

    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** Animated reflective water material shared by every water mesh in the world. */
export function createWaterMaterial(initialAtmosphere: AtmosphereState): THREE.ShaderMaterial {
  const material = new THREE.ShaderMaterial({
    name: "water-shader-material",
    uniforms: {
      uTime: { value: 0 },
      uSunDirection: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color(1, 1, 1) },
      uSkyHorizonColor: { value: new THREE.Color(0.5, 0.7, 0.8) },
      uSkyZenithColor: { value: new THREE.Color(0.1, 0.3, 0.7) },
      uWaterDeepColor: { value: linearColorFromTuple(WATER_PALETTE.deep) },
      uWaterShallowColor: { value: linearColorFromTuple(WATER_PALETTE.shallow) },
      uGlintColor: { value: linearColorFromTuple(WATER_PALETTE.glint) },
      uFogColor: { value: new THREE.Color(0.5, 0.7, 0.8) },
      uFogDensity: { value: 0.0006 },
      uRippleSpeed: { value: WATER_CONSTANTS.RIPPLE_SPEED },
      uRippleScale: { value: WATER_CONSTANTS.RIPPLE_SCALE },
    },
    vertexShader: WATER_VERTEX_SHADER,
    fragmentShader: WATER_FRAGMENT_SHADER,
    side: THREE.FrontSide,
    transparent: false,
    depthWrite: true,
    fog: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  updateWaterAtmosphere(material, initialAtmosphere);
  return material;
}

/** Re-tints water reflections, sun sparkle and distance haze for a new atmosphere state. */
export function updateWaterAtmosphere(
  material: THREE.ShaderMaterial,
  atmosphere: AtmosphereState,
): void {
  const sunDirection = material.uniforms["uSunDirection"]?.value as THREE.Vector3 | undefined;
  sunDirection?.set(
    atmosphere.sunDirection.x,
    atmosphere.sunDirection.y,
    atmosphere.sunDirection.z,
  );
  const sunColor = material.uniforms["uSunColor"]?.value as THREE.Color | undefined;
  sunColor?.setRGB(atmosphere.sunColor.r, atmosphere.sunColor.g, atmosphere.sunColor.b);
  const skyHorizon = material.uniforms["uSkyHorizonColor"]?.value as THREE.Color | undefined;
  skyHorizon?.setRGB(
    atmosphere.skyHorizonColor.r,
    atmosphere.skyHorizonColor.g,
    atmosphere.skyHorizonColor.b,
  );
  const skyZenith = material.uniforms["uSkyZenithColor"]?.value as THREE.Color | undefined;
  skyZenith?.setRGB(
    atmosphere.skyZenithColor.r,
    atmosphere.skyZenithColor.g,
    atmosphere.skyZenithColor.b,
  );
  const fogColor = material.uniforms["uFogColor"]?.value as THREE.Color | undefined;
  fogColor?.setRGB(atmosphere.fogColor.r, atmosphere.fogColor.g, atmosphere.fogColor.b);
  const fogDensity = material.uniforms["uFogDensity"];
  if (fogDensity !== undefined) {
    fogDensity.value = atmosphere.fogDensity;
  }
}
