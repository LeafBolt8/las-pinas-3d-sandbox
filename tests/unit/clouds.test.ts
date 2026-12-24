import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createCloudsSystem } from "../../src/lib/scene/clouds";
import { computePhilippineAtmosphere } from "../../src/lib/scene/atmosphere";
import {
  CLOUD_DOME_FLATTEN,
  CLOUD_DRIFT_SPEED,
  CLOUD_LAYER_HEIGHT_METERS,
} from "../../src/lib/constants/world";

function uniformColor(material: THREE.ShaderMaterial, name: string): THREE.Color {
  const value = material.uniforms[name]?.value;
  if (!(value instanceof THREE.Color)) {
    throw new Error(`Uniform ${name} is not a color`);
  }
  return value;
}

describe("Pass 4.4 drifting cumulus cloud dome", () => {
  it("builds one finite dome mesh with safe transparent draw settings", () => {
    const clouds = createCloudsSystem();
    const { mesh } = clouds;
    expect(mesh).toBeInstanceOf(THREE.Mesh);
    expect(mesh.material).toBeInstanceOf(THREE.ShaderMaterial);
    expect(mesh.material.depthWrite).toBe(false);
    expect(mesh.material.transparent).toBe(true);
    expect(mesh.material.fog).toBe(false);
    expect(mesh.material.side).toBe(THREE.BackSide);
    expect(mesh.castShadow).toBe(false);
    expect(mesh.receiveShadow).toBe(false);
    expect(mesh.frustumCulled).toBe(false);
    expect(mesh.scale.y).toBeCloseTo(CLOUD_DOME_FLATTEN, 5);
    expect(mesh.position.y).toBeCloseTo(CLOUD_LAYER_HEIGHT_METERS, 5);
    const geometry = mesh.geometry;
    const position = geometry.getAttribute("position");
    expect(position.count).toBeGreaterThan(100);
    for (let index = 0; index < position.count * 3; index += 1) {
      expect(Number.isFinite(position.array[index] as number)).toBe(true);
    }
    expect(geometry.index).not.toBeNull();
    expect(mesh.material.uniforms["uDriftSpeed"]?.value).toBeCloseTo(CLOUD_DRIFT_SPEED, 6);
    clouds.dispose();
  });

  it("updates uniforms across day, golden hour and twilight and follows the camera", () => {
    const clouds = createCloudsSystem();
    const camera = new THREE.Vector3(120, 85, -240);
    const material = clouds.mesh.material;

    const noon = computePhilippineAtmosphere(12);
    clouds.update(1.5, camera, noon);
    const dayLit = uniformColor(material, "uLitColor").clone();
    const dayShade = uniformColor(material, "uShadeColor").clone();
    expect(material.uniforms["uTime"]?.value).toBeCloseTo(1.5, 5);
    expect(clouds.mesh.position.x).toBeCloseTo(120, 5);
    expect(clouds.mesh.position.z).toBeCloseTo(-240, 5);
    expect(clouds.mesh.position.y).toBeCloseTo(CLOUD_LAYER_HEIGHT_METERS, 5);

    const golden = computePhilippineAtmosphere(17.25);
    clouds.update(2.0, camera, golden);
    const goldenLit = uniformColor(material, "uLitColor").clone();
    const goldenShade = uniformColor(material, "uShadeColor").clone();
    expect(goldenLit.equals(dayLit)).toBe(false);
    expect(goldenShade.equals(dayShade)).toBe(false);

    const twilight = computePhilippineAtmosphere(18.6);
    clouds.update(2.5, camera, twilight);
    const twilightLit = uniformColor(material, "uLitColor").clone();
    expect(twilightLit.equals(goldenLit)).toBe(false);
    expect(twilightLit.equals(dayLit)).toBe(false);

    for (const uniform of Object.values(material.uniforms)) {
      const value: unknown = uniform.value;
      if (typeof value === "number") {
        expect(Number.isFinite(value)).toBe(true);
      } else if (value instanceof THREE.Color) {
        expect(Number.isFinite(value.r)).toBe(true);
        expect(Number.isFinite(value.g)).toBe(true);
        expect(Number.isFinite(value.b)).toBe(true);
      } else if (value instanceof THREE.Vector3) {
        expect(Number.isFinite(value.x)).toBe(true);
        expect(Number.isFinite(value.y)).toBe(true);
        expect(Number.isFinite(value.z)).toBe(true);
      }
    }
    const sunDirection = material.uniforms["uSunDirection"]?.value as THREE.Vector3;
    expect(sunDirection.length()).toBeCloseTo(1, 4);
    expect(() => clouds.update(Number.NaN, camera, twilight)).not.toThrow();
    expect(Number.isFinite(material.uniforms["uTime"]?.value as number)).toBe(true);
    expect(() => clouds.dispose()).not.toThrow();
  });
});
