import * as THREE from "three";
import { MapControls } from "three/examples/jsm/controls/MapControls.js";
import { SCENE_COLORS } from "../constants/theme";
import {
  CAMERA_DEFAULTS,
  CAMERA_FRAMING,
  FPS_SAMPLE_WINDOW_MS,
  LIGHTING_DEFAULTS,
  MAX_RENDERER_PIXEL_RATIO,
  RENDERER_DEFAULTS,
  TELEMETRY_INTERVAL_MS,
} from "../constants/world";
import { chunkGridToLocalBounds, localToLatLon } from "../geo/projection";
import {
  chunkFileUrl,
  loadChunkElevation,
  loadWorldManifest,
  resolveWorldId,
} from "../world/loader";
import { createTerrainMesh } from "./terrain";
import type {
  ChunkElevationData,
  ChunkManifestEntry,
  SandboxDebugHandle,
  WorldManifest,
} from "../../types/world";

export interface SandboxTelemetry {
  readonly fps: number;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly cameraLat: number;
  readonly cameraLon: number;
  readonly cameraAltitudeMeters: number;
  readonly activeChunks: readonly string[];
  readonly totalChunks: number;
}

export interface SandboxAppOptions {
  readonly container: HTMLElement;
  readonly onTelemetry?: (telemetry: SandboxTelemetry) => void;
  readonly onWorldName?: (name: string) => void;
}

export interface SandboxAppController {
  dispose(): void;
}

function publishDebug(state: SandboxDebugHandle): void {
  window.__SANDBOX_DEBUG__ = state;
}

function defaultFetcher(url: string): Promise<Response> {
  return fetch(url);
}

interface LoadedChunk {
  readonly entry: ChunkManifestEntry;
  readonly elevation: ChunkElevationData;
  readonly satelliteTexture: THREE.Texture;
}

function frameCameraForWorld(
  camera: THREE.PerspectiveCamera,
  controls: MapControls,
  manifest: WorldManifest,
): void {
  const worldSpanMeters =
    Math.max(manifest.gridCols, manifest.gridRows) * manifest.chunkSizeMeters;
  const scale = worldSpanMeters / CAMERA_FRAMING.referenceSpanMeters;
  camera.position.set(
    CAMERA_DEFAULTS.position.x * scale,
    CAMERA_DEFAULTS.position.y * scale,
    CAMERA_DEFAULTS.position.z * scale,
  );
  const referenceDistance = Math.hypot(
    CAMERA_DEFAULTS.position.x,
    CAMERA_DEFAULTS.position.y,
    CAMERA_DEFAULTS.position.z,
  );
  controls.maxDistance = Math.max(
    CAMERA_DEFAULTS.maxDistance,
    referenceDistance * scale * CAMERA_FRAMING.maxDistanceHeadroom,
  );
  controls.update();
}

export async function mountSandboxApp(
  options: SandboxAppOptions,
): Promise<SandboxAppController> {
  const worldId = resolveWorldId(window.location.search);
  const baseDebug: Omit<SandboxDebugHandle, "error"> = {
    ready: false,
    worldId,
    threeRevision: THREE.REVISION,
    activeChunks: [],
    drawCalls: 0,
    triangles: 0,
    fps: 0,
    cameraLatLon: null,
    cameraAltitudeMeters: 0,
  };
  publishDebug({ ...baseDebug, error: null });

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(
    Math.min(window.devicePixelRatio || 1, MAX_RENDERER_PIXEL_RATIO),
  );
  renderer.setSize(window.innerWidth, Math.max(window.innerHeight, 1), false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = RENDERER_DEFAULTS.toneMappingExposure;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.classList.add("viewport-canvas");
  options.container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SCENE_COLORS.skyBackground);

  const camera = new THREE.PerspectiveCamera(
    CAMERA_DEFAULTS.fov,
    window.innerWidth / Math.max(window.innerHeight, 1),
    CAMERA_DEFAULTS.near,
    CAMERA_DEFAULTS.far,
  );
  camera.position.set(
    CAMERA_DEFAULTS.position.x,
    CAMERA_DEFAULTS.position.y,
    CAMERA_DEFAULTS.position.z,
  );

  const controls = new MapControls(camera, renderer.domElement);
  controls.target.set(
    CAMERA_DEFAULTS.target.x,
    CAMERA_DEFAULTS.target.y,
    CAMERA_DEFAULTS.target.z,
  );
  controls.enableDamping = true;
  controls.dampingFactor = CAMERA_DEFAULTS.dampingFactor;
  controls.minPolarAngle = CAMERA_DEFAULTS.minPolarAngle;
  controls.maxPolarAngle = CAMERA_DEFAULTS.maxPolarAngle;
  controls.minDistance = CAMERA_DEFAULTS.minDistance;
  controls.maxDistance = CAMERA_DEFAULTS.maxDistance;
  controls.update();

  const hemisphere = new THREE.HemisphereLight(
    SCENE_COLORS.hemisphereSky,
    SCENE_COLORS.hemisphereGround,
    LIGHTING_DEFAULTS.hemisphereIntensity,
  );
  const sun = new THREE.DirectionalLight(
    SCENE_COLORS.sunColor,
    LIGHTING_DEFAULTS.sunIntensity,
  );
  sun.position.set(
    LIGHTING_DEFAULTS.sunPosition.x,
    LIGHTING_DEFAULTS.sunPosition.y,
    LIGHTING_DEFAULTS.sunPosition.z,
  );
  scene.add(hemisphere, sun);

  const terrainGroup = new THREE.Group();
  terrainGroup.name = "terrain-group";
  scene.add(terrainGroup);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  let disposed = false;
  let animationFrameId = 0;

  const onResize = (): void => {
    const width = window.innerWidth;
    const height = Math.max(window.innerHeight, 1);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
  };
  window.addEventListener("resize", onResize);

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    cancelAnimationFrame(animationFrameId);
    window.removeEventListener("resize", onResize);
    controls.dispose();
    for (const geometry of geometries) {
      geometry.dispose();
    }
    for (const material of materials) {
      material.dispose();
    }
    for (const texture of textures) {
      texture.dispose();
    }
    renderer.dispose();
    renderer.domElement.remove();
  };

  try {
    const manifest: WorldManifest = await loadWorldManifest(worldId);
    options.onWorldName?.(manifest.name);
    frameCameraForWorld(camera, controls, manifest);

    const textureLoader = new THREE.TextureLoader();
    const loadedChunks: LoadedChunk[] = await Promise.all(
      manifest.chunks.map(async (entry) => {
        const [elevation, satelliteTexture] = await Promise.all([
          loadChunkElevation(worldId, entry.id, defaultFetcher),
          textureLoader.loadAsync(chunkFileUrl(worldId, entry.files.satellite)),
        ]);
        satelliteTexture.colorSpace = THREE.SRGBColorSpace;
        satelliteTexture.wrapS = THREE.ClampToEdgeWrapping;
        satelliteTexture.wrapT = THREE.ClampToEdgeWrapping;
        satelliteTexture.needsUpdate = true;
        return { entry, elevation, satelliteTexture };
      }),
    );

    const activeChunks: string[] = [];
    for (const chunk of loadedChunks) {
      textures.push(chunk.satelliteTexture);
      const bounds = chunkGridToLocalBounds(
        chunk.entry.gx,
        chunk.entry.gz,
        manifest,
      );
      const mesh = createTerrainMesh(
        chunk.elevation,
        chunk.satelliteTexture,
        bounds.centerX,
        bounds.centerZ,
      );
      geometries.push(mesh.geometry);
      materials.push(mesh.material);
      terrainGroup.add(mesh);
      activeChunks.push(chunk.entry.id);
    }

    let frameCount = 0;
    let fpsWindowStart = performance.now();
    let fps = 0;
    let lastTelemetryTime = 0;
    let ready = false;

    const publishState = (): void => {
      const local = { x: camera.position.x, z: camera.position.z };
      const latLon = localToLatLon(local, manifest.origin);
      const drawCalls = renderer.info.render.calls;
      const triangles = renderer.info.render.triangles;
      publishDebug({
        ready,
        worldId,
        threeRevision: THREE.REVISION,
        activeChunks: [...activeChunks],
        drawCalls,
        triangles,
        fps,
        cameraLatLon: latLon,
        cameraAltitudeMeters: camera.position.y,
        error: null,
      });
      options.onTelemetry?.({
        fps,
        drawCalls,
        triangles,
        cameraLat: latLon.lat,
        cameraLon: latLon.lon,
        cameraAltitudeMeters: camera.position.y,
        activeChunks: [...activeChunks],
        totalChunks: manifest.chunks.length,
      });
    };

    const animate = (now: number): void => {
      if (disposed) {
        return;
      }
      animationFrameId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);

      frameCount += 1;
      if (now - fpsWindowStart >= FPS_SAMPLE_WINDOW_MS) {
        fps = (frameCount * 1000) / (now - fpsWindowStart);
        frameCount = 0;
        fpsWindowStart = now;
      }

      if (!ready) {
        ready = true;
        lastTelemetryTime = now;
        publishState();
      } else if (now - lastTelemetryTime >= TELEMETRY_INTERVAL_MS) {
        lastTelemetryTime = now;
        publishState();
      }
    };

    animationFrameId = requestAnimationFrame(animate);
    return { dispose };
  } catch (error) {
    dispose();
    const message = error instanceof Error ? error.message : String(error);
    publishDebug({ ...baseDebug, error: message });
    throw error;
  }
}
