import * as THREE from "three";
import {
  BUILDING_CONSTANTS,
  CAMERA_DEFAULTS,
  CAMERA_FRAMING,
  DEFAULT_LAYER_VISIBILITY,
  DUSK_FACTOR_START_HOURS,
  DUSK_GOLDEN_FACTOR,
  DUSK_GOLDEN_HOURS,
  DUSK_TWILIGHT_FACTOR,
  DUSK_TWILIGHT_HOURS,
  FPS_SAMPLE_WINDOW_MS,
  FIXTURE_LANDMARK_PRESETS,
  MAX_RENDERER_PIXEL_RATIO,
  PILOT_LANDMARK_PRESETS,
  TELEMETRY_EXPANDED_EVENT,
  TELEMETRY_INTERVAL_MS,
  TIME_OF_DAY_DEFAULT_HOURS,
  TIME_OF_DAY_EVENT,
  WINDOW_GLOW_GOLDEN_INTENSITY,
  WINDOW_GLOW_TWILIGHT_INTENSITY,
} from "../constants/world";
import { WINDOW_EMISSIVE_TINT, srgbTupleToLinear } from "../constants/theme";
import { chunkGridToLocalBounds, localToLatLon } from "../geo/projection";
import {
  chunkFileUrl,
  loadChunkBuildings,
  loadChunkElevation,
  loadChunkProps,
  loadChunkRoads,
  loadChunkVegetation,
  loadChunkWater,
  loadWorldManifest,
  resolveWorldId,
} from "../world/loader";
import { createLasPinasFacadeTextureSet, createPitchedRoofTextureSet } from "./facade-atlas";
import { buildChunkBuildingBatches, createChunkBuildingMeshes } from "./buildings";
import { createAtmosphereRig, type AtmosphereRig } from "./atmosphere";
import { createVegetationInstancedGroup, updateVegetationTime, type VegetationInstancedGroup } from "./vegetation";
import { createRoadGroup, type RoadGroupResult } from "./roads";
import { createLandmarksV2Group, type LandmarksV2Group } from "./landmarks-v2";
import { buildChunkWaterGeometry, createWaterMaterial, updateWaterAtmosphere } from "./water";
import { createTerrainMesh } from "./terrain";
import {
  createStreetPropsGroup,
  type StreetPropsResult,
} from "./street-props";
import { createTrafficSystem, type TrafficSystem } from "./traffic";
import { createCloudsSystem, type CloudsSystem } from "./clouds";
import { DualCameraController } from "./camera-controller";
import type {
  AtmosphereState,
  BuildingArchetype,
  CameraMode,
  ChunkBuildingsData,
  ChunkElevationData,
  ChunkManifestEntry,
  ChunkPropsData,
  ChunkRoadsData,
  ChunkVegetationData,
  ChunkWaterData,
  LandmarkPreset,
  LayerKey,
  LayerVisibility,
  SandboxDebugHandle,
  TrafficSamplePosition,
  TreeKind,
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
  readonly buildingsTotal: number;
  readonly buildingsByArchetype: Record<BuildingArchetype, number>;
  readonly treesTotal: number;
  readonly treesByKind: Record<TreeKind, number>;
  readonly treesBySpecies: Record<string, number>;
  readonly waterPolygonsTotal: number;
  readonly roadsTotal: number;
  readonly parkingAreasTotal: number;
  readonly propsTotal: number;
  readonly propsByKind: Record<string, number>;
  readonly trafficVehiclesTotal: number;
  readonly trafficTimeSeconds: number;
  readonly timeOfDayHours: number;
  readonly cameraMode: CameraMode;
  readonly activePresetId: string | null;
  readonly layers: LayerVisibility;
  readonly telemetryExpanded: boolean;
  readonly landmarks: readonly LandmarkPreset[];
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
  readonly buildings: ChunkBuildingsData;
  readonly vegetation: ChunkVegetationData;
  readonly water: ChunkWaterData;
  readonly roads: ChunkRoadsData | null;
  readonly props: ChunkPropsData | null;
  readonly satelliteTexture: THREE.Texture;
}

function elevationSampleFromGrid(
  elevation: ChunkElevationData,
  bounds: WorldRect,
  x: number,
  z: number,
): number | null {
  if (elevation.gridSize < 2) {
    return null;
  }
  const spanX = bounds.maxX - bounds.minX;
  const spanZ = bounds.maxZ - bounds.minZ;
  if (spanX <= 0 || spanZ <= 0) {
    return null;
  }
  const last = elevation.gridSize - 1;
  const fx = Math.min(1, Math.max(0, (x - bounds.minX) / spanX)) * last;
  const fz = Math.min(1, Math.max(0, (z - bounds.minZ) / spanZ)) * last;
  const x0 = Math.min(Math.floor(fx), last - 1);
  const z0 = Math.min(Math.floor(fz), last - 1);
  const tx = fx - x0;
  const tz = fz - z0;
  const width = elevation.gridWidth;
  const h00 = elevation.heightsMeters[z0 * width + x0];
  const h10 = elevation.heightsMeters[z0 * width + x0 + 1];
  const h01 = elevation.heightsMeters[(z0 + 1) * width + x0];
  const h11 = elevation.heightsMeters[(z0 + 1) * width + x0 + 1];
  if (h00 === undefined || h10 === undefined || h01 === undefined || h11 === undefined) {
    return null;
  }
  const top = h00 + (h10 - h00) * tx;
  const bottom = h01 + (h11 - h01) * tx;
  return top + (bottom - top) * tz;
}

function createWorldElevationSampler(
  chunks: readonly LoadedChunk[],
  manifest: WorldManifest,
): (x: number, z: number) => number {
  return (x: number, z: number): number => {
    let nearestDistance = Number.POSITIVE_INFINITY;
    let nearestHeight = 0;
    for (const chunk of chunks) {
      const bounds = chunkGridToLocalBounds(chunk.entry.gx, chunk.entry.gz, manifest);
      if (x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ) {
        const sample = elevationSampleFromGrid(chunk.elevation, bounds, x, z);
        if (sample !== null) {
          return sample;
        }
      }
      const cx = (bounds.minX + bounds.maxX) / 2;
      const cz = (bounds.minZ + bounds.maxZ) / 2;
      const distance = Math.hypot(x - cx, z - cz);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestHeight = chunk.elevation.baseElevationMeters;
      }
    }
    return nearestHeight;
  };
}

const BUILDING_ARCHETYPES: readonly BuildingArchetype[] = [
  "residential_house",
  "commercial_strip",
  "commercial_large",
  "midrise_condo",
];

interface WorldRect {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

function computeWorldRect(chunks: readonly LoadedChunk[]): WorldRect {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (const chunk of chunks) {
    minX = Math.min(minX, chunk.entry.minX);
    maxX = Math.max(maxX, chunk.entry.maxX);
    minZ = Math.min(minZ, chunk.entry.minZ);
    maxZ = Math.max(maxZ, chunk.entry.maxZ);
  }
  return { minX, maxX, minZ, maxZ };
}

/** One seamless world-composite satellite atlas so cross-chunk flat roofs never streak. */
export function createWorldSatelliteAtlas(
  chunks: readonly LoadedChunk[],
  worldRect: WorldRect,
): THREE.CanvasTexture {
  const maxPx = BUILDING_CONSTANTS.WORLD_SATELLITE_ATLAS_MAX_PX;
  const spanX = Math.max(worldRect.maxX - worldRect.minX, 1);
  const spanZ = Math.max(worldRect.maxZ - worldRect.minZ, 1);
  const scale = Math.min(maxPx / spanX, maxPx / spanZ);
  const width = Math.max(1, Math.round(spanX * scale));
  const height = Math.max(1, Math.round(spanZ * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (context === null) {
    throw new Error("Could not create 2D canvas context for world satellite atlas");
  }
  context.clearRect(0, 0, width, height);
  for (const chunk of chunks) {
    const image = chunk.satelliteTexture.image as CanvasImageSource | undefined;
    if (image === undefined || image === null) {
      continue;
    }
    const dx = ((chunk.entry.minX - worldRect.minX) / spanX) * width;
    const dy = ((chunk.entry.minZ - worldRect.minZ) / spanZ) * height;
    const dw = ((chunk.entry.maxX - chunk.entry.minX) / spanX) * width;
    const dh = ((chunk.entry.maxZ - chunk.entry.minZ) / spanZ) * height;
    context.drawImage(image, dx, dy, dw + 0.5, dh + 0.5);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.name = "world-satellite-atlas";
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = BUILDING_CONSTANTS.SATELLITE_ATLAS_ANISOTROPY;
  texture.needsUpdate = true;
  return texture;
}

function emptyArchetypeCounts(): Record<BuildingArchetype, number> {
  return {
    residential_house: 0,
    commercial_strip: 0,
    commercial_large: 0,
    midrise_condo: 0,
  };
}

function emptyTreeCounts(): Record<TreeKind, number> {
  return {
    tropical_broadleaf: 0,
    palm: 0,
    mangrove_cluster: 0,
  };
}

function smoothStep01(value: number): number {
  const clamped = Math.min(1, Math.max(0, value));
  return clamped * clamped * (3 - 2 * clamped);
}

/** 0 through bright daytime, ~0.48 at Golden Hour and 1.0 at Twilight 18:36. */
export function computeDuskFactor(hours: number): number {
  if (!Number.isFinite(hours) || hours <= DUSK_FACTOR_START_HOURS) {
    return 0;
  }
  if (hours <= DUSK_GOLDEN_HOURS) {
    const t = smoothStep01(
      (hours - DUSK_FACTOR_START_HOURS) / (DUSK_GOLDEN_HOURS - DUSK_FACTOR_START_HOURS),
    );
    return t * DUSK_GOLDEN_FACTOR;
  }
  if (hours < DUSK_TWILIGHT_HOURS) {
    const t = smoothStep01(
      (hours - DUSK_GOLDEN_HOURS) / (DUSK_TWILIGHT_HOURS - DUSK_GOLDEN_HOURS),
    );
    return DUSK_GOLDEN_FACTOR + t * (DUSK_TWILIGHT_FACTOR - DUSK_GOLDEN_FACTOR);
  }
  return DUSK_TWILIGHT_FACTOR;
}

function computeWindowGlowIntensity(hours: number): number {
  if (!Number.isFinite(hours) || hours <= DUSK_FACTOR_START_HOURS) {
    return 0;
  }
  if (hours <= DUSK_GOLDEN_HOURS) {
    const t = smoothStep01(
      (hours - DUSK_FACTOR_START_HOURS) / (DUSK_GOLDEN_HOURS - DUSK_FACTOR_START_HOURS),
    );
    return t * WINDOW_GLOW_GOLDEN_INTENSITY;
  }
  if (hours < DUSK_TWILIGHT_HOURS) {
    const t = smoothStep01(
      (hours - DUSK_GOLDEN_HOURS) / (DUSK_TWILIGHT_HOURS - DUSK_GOLDEN_HOURS),
    );
    return (
      WINDOW_GLOW_GOLDEN_INTENSITY +
      t * (WINDOW_GLOW_TWILIGHT_INTENSITY - WINDOW_GLOW_GOLDEN_INTENSITY)
    );
  }
  return WINDOW_GLOW_TWILIGHT_INTENSITY;
}

function frameCameraForWorld(
  cameraController: DualCameraController,
  manifest: WorldManifest,
): void {
  const worldSpanMeters =
    Math.max(manifest.gridCols, manifest.gridRows) * manifest.chunkSizeMeters;
  const scale = worldSpanMeters / CAMERA_FRAMING.referenceSpanMeters;
  const position: readonly [number, number, number] = [
    CAMERA_DEFAULTS.position.x * scale,
    CAMERA_DEFAULTS.position.y * scale,
    CAMERA_DEFAULTS.position.z * scale,
  ];
  const referenceDistance = Math.hypot(
    CAMERA_DEFAULTS.position.x,
    CAMERA_DEFAULTS.position.y,
    CAMERA_DEFAULTS.position.z,
  );
  const maxDistance = Math.max(
    CAMERA_DEFAULTS.maxDistance,
    referenceDistance * scale * CAMERA_FRAMING.maxDistanceHeadroom,
  );
  cameraController.setOrbitView(
    position,
    [CAMERA_DEFAULTS.target.x, CAMERA_DEFAULTS.target.y, CAMERA_DEFAULTS.target.z],
    maxDistance,
  );
}

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (target === null || typeof target !== "object") {
    return false;
  }
  const element = target as { tagName?: unknown; isContentEditable?: unknown };
  const tag = typeof element.tagName === "string" ? element.tagName.toUpperCase() : "";
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || element.isContentEditable === true;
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
    buildingsTotal: 0,
    buildingsByArchetype: emptyArchetypeCounts(),
    treesTotal: 0,
    treesByKind: emptyTreeCounts(),
    treesBySpecies: {},
    waterPolygonsTotal: 0,
    roadsTotal: 0,
    parkingAreasTotal: 0,
    propsTotal: 0,
    propsByKind: {},
    trafficVehiclesTotal: 0,
    trafficTimeSeconds: 0,
    timeOfDayHours: TIME_OF_DAY_DEFAULT_HOURS,
    cameraMode: "orbit",
    activePresetId: null,
    layers: { ...DEFAULT_LAYER_VISIBILITY },
    telemetryExpanded: false,
    landmarks: [],
    getSampleTrafficPositions: () => [],
    setCameraView: () => {
      return;
    },
    setTimeOfDay: () => {
      return;
    },
    setCameraMode: () => {
      return;
    },
    flyToPreset: () => false,
    setLayerVisibility: () => {
      return;
    },
    setTelemetryExpanded: () => {
      return;
    },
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
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.domElement.classList.add("viewport-canvas");
  options.container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();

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

  camera.lookAt(
    CAMERA_DEFAULTS.target.x,
    CAMERA_DEFAULTS.target.y,
    CAMERA_DEFAULTS.target.z,
  );

  let activePresetId: string | null = null;
  let layers: LayerVisibility = { ...DEFAULT_LAYER_VISIBILITY };
  let telemetryExpanded = false;
  let landmarkPresets: readonly LandmarkPreset[] = [];
  let groundSampler: (x: number, z: number) => number = () => 0;

  const cameraController = new DualCameraController({
    camera,
    domElement: renderer.domElement,
    keyboardTarget: window,
    sampleGroundElevation: (x, z) => groundSampler(x, z),
    onCancelFlyTo: () => {
      activePresetId = null;
    },
  });

  let atmosphereRig: AtmosphereRig | null = null;
  let vegetationInstances: VegetationInstancedGroup | null = null;
  let roadsResult: RoadGroupResult | null = null;
  let landmarksV2Result: LandmarksV2Group | null = null;
  let streetPropsResult: StreetPropsResult | null = null;
  let trafficSystem: TrafficSystem | null = null;
  let cloudsSystem: CloudsSystem | null = null;
  let timeOfDayHours = TIME_OF_DAY_DEFAULT_HOURS;
  let timeOfDayListener: ((event: Event) => void) | null = null;
  let globalKeyDownListener: ((event: KeyboardEvent) => void) | null = null;
  const shadowFocusScratch = new THREE.Vector3();

  const setCameraView = (
    pos: [number, number, number],
    target: [number, number, number],
  ): void => {
    cameraController.setView(pos, target);
    activePresetId = null;
    atmosphereRig?.update(camera.position, cameraController.getShadowFocusTarget(shadowFocusScratch));
    if (cloudsSystem !== null && atmosphereRig !== null) {
      cloudsSystem.update(0, camera.position, atmosphereRig.getState());
    }
    renderer.render(scene, camera);
  };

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
    if (timeOfDayListener !== null) {
      window.removeEventListener(TIME_OF_DAY_EVENT, timeOfDayListener);
      timeOfDayListener = null;
    }
    if (globalKeyDownListener !== null) {
      window.removeEventListener("keydown", globalKeyDownListener);
      globalKeyDownListener = null;
    }
    cameraController.dispose();
    roadsResult?.dispose();
    landmarksV2Result?.dispose();
    streetPropsResult?.dispose();
    trafficSystem?.dispose();
    cloudsSystem?.dispose();
    vegetationInstances?.dispose();
    atmosphereRig?.dispose();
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
    landmarkPresets =
      manifest.regionId === "pilot" ? PILOT_LANDMARK_PRESETS : FIXTURE_LANDMARK_PRESETS;
    frameCameraForWorld(cameraController, manifest);

    const rig = createAtmosphereRig(scene, renderer, TIME_OF_DAY_DEFAULT_HOURS);
    atmosphereRig = rig;

    const facadeTextureSet = createLasPinasFacadeTextureSet();
    const pitchedRoofTextureSet = createPitchedRoofTextureSet();
    textures.push(
      facadeTextureSet.map,
      facadeTextureSet.bumpMap,
      facadeTextureSet.roughnessMap,
      facadeTextureSet.emissiveMap,
      pitchedRoofTextureSet.map,
      pitchedRoofTextureSet.bumpMap,
      pitchedRoofTextureSet.roughnessMap,
    );
    const windowEmissiveLinear = srgbTupleToLinear(WINDOW_EMISSIVE_TINT);
    const wallsMaterial = new THREE.MeshStandardMaterial({
      map: facadeTextureSet.map,
      bumpMap: facadeTextureSet.bumpMap,
      bumpScale: BUILDING_CONSTANTS.WALLS_BUMP_SCALE,
      roughnessMap: facadeTextureSet.roughnessMap,
      roughness: BUILDING_CONSTANTS.WALLS_ROUGHNESS_MULTIPLIER,
      metalness: BUILDING_CONSTANTS.WALLS_METALNESS,
      vertexColors: true,
      side: THREE.FrontSide,
      emissive: new THREE.Color(
        windowEmissiveLinear.r,
        windowEmissiveLinear.g,
        windowEmissiveLinear.b,
      ),
      emissiveMap: facadeTextureSet.emissiveMap,
      emissiveIntensity: 0,
    });
    wallsMaterial.name = "building-walls-material";
    const pitchedRoofsMaterial = new THREE.MeshStandardMaterial({
      map: pitchedRoofTextureSet.map,
      bumpMap: pitchedRoofTextureSet.bumpMap,
      bumpScale: BUILDING_CONSTANTS.PITCHED_ROOFS_BUMP_SCALE,
      roughnessMap: pitchedRoofTextureSet.roughnessMap,
      roughness: BUILDING_CONSTANTS.PITCHED_ROOFS_ROUGHNESS_MULTIPLIER,
      metalness: BUILDING_CONSTANTS.PITCHED_ROOFS_METALNESS,
      vertexColors: true,
      side: THREE.FrontSide,
    });
    pitchedRoofsMaterial.name = "building-pitched-roofs-material";
    const waterShaderMaterial = createWaterMaterial(rig.getState());
    materials.push(wallsMaterial, pitchedRoofsMaterial, waterShaderMaterial);

    const buildingsGroup = new THREE.Group();
    buildingsGroup.name = "buildings-group";
    scene.add(buildingsGroup);
    const waterGroup = new THREE.Group();
    waterGroup.name = "water-group";
    scene.add(waterGroup);

    const textureLoader = new THREE.TextureLoader();
    const hasV2WorldData = manifest.bakerV2 !== undefined;
    const loadedChunks: LoadedChunk[] = await Promise.all(
      manifest.chunks.map(async (entry) => {
        const [elevation, buildings, vegetation, water, roads, props, satelliteTexture] = await Promise.all([
          loadChunkElevation(worldId, entry.id, defaultFetcher),
          loadChunkBuildings(worldId, entry.id, defaultFetcher),
          loadChunkVegetation(worldId, entry.id, defaultFetcher),
          loadChunkWater(worldId, entry.id, defaultFetcher),
          hasV2WorldData && entry.files.roads !== undefined
            ? loadChunkRoads(worldId, entry.id, defaultFetcher)
            : Promise.resolve(null),
          hasV2WorldData && entry.files.props !== undefined
            ? loadChunkProps(worldId, entry.id, defaultFetcher)
            : Promise.resolve(null),
          textureLoader.loadAsync(chunkFileUrl(worldId, entry.files.satellite)),
        ]);
        satelliteTexture.colorSpace = THREE.SRGBColorSpace;
        satelliteTexture.wrapS = THREE.ClampToEdgeWrapping;
        satelliteTexture.wrapT = THREE.ClampToEdgeWrapping;
        satelliteTexture.needsUpdate = true;
        return { entry, elevation, buildings, vegetation, water, roads, props, satelliteTexture };
      }),
    );

    const worldRect = computeWorldRect(loadedChunks);
    groundSampler = createWorldElevationSampler(loadedChunks, manifest);
    cameraController.setBounds(worldRect);
    cameraController.setGroundSampler(groundSampler);
    const worldSatelliteAtlas = createWorldSatelliteAtlas(loadedChunks, worldRect);
    textures.push(worldSatelliteAtlas);
    const flatSatelliteRoofsMaterial = new THREE.MeshStandardMaterial({
      map: worldSatelliteAtlas,
      roughness: BUILDING_CONSTANTS.FLAT_ROOFS_ROUGHNESS,
      metalness: BUILDING_CONSTANTS.FLAT_ROOFS_METALNESS,
      side: THREE.FrontSide,
    });
    flatSatelliteRoofsMaterial.name = "building-flat-satellite-roofs-material";
    materials.push(flatSatelliteRoofsMaterial);

    const allTrees = loadedChunks.flatMap((chunk) => chunk.vegetation.trees);
    const vegetation = createVegetationInstancedGroup(allTrees);
    vegetationInstances = vegetation;
    scene.add(vegetation.group);
    const treesByKind: Record<TreeKind, number> = { ...vegetation.countsByKind };
    const treesBySpecies: Record<string, number> = { ...vegetation.countsBySpecies };
    const treesTotal =
      treesByKind.tropical_broadleaf + treesByKind.palm + treesByKind.mangrove_cluster;

    const allRoads = loadedChunks.flatMap((chunk) => chunk.roads?.roads ?? []);
    const allCrosswalks = loadedChunks.flatMap((chunk) => chunk.roads?.crosswalks ?? []);
    const allParkingAreas = loadedChunks.flatMap((chunk) => chunk.roads?.parkingAreas ?? []);
    const roadsTotal = allRoads.length;
    const parkingAreasTotal = allParkingAreas.length;
    if (roadsTotal > 0 || allCrosswalks.length > 0 || parkingAreasTotal > 0) {
      const roads = createRoadGroup({
        roads: allRoads,
        crosswalks: allCrosswalks,
        parkingAreas: allParkingAreas,
        sampleElevation: createWorldElevationSampler(loadedChunks, manifest),
      });
      if (roads !== null) {
        roadsResult = roads;
        scene.add(roads.group);
      }
    }

    const allProps = loadedChunks.flatMap((chunk) => chunk.props?.props ?? []);
    const allIntersections = loadedChunks.flatMap((chunk) => chunk.roads?.intersections ?? []);
    const allTrafficLanes = loadedChunks.flatMap((chunk) => chunk.roads?.trafficLanes ?? []);
    const propsByKind: Record<string, number> = {};
    for (const prop of allProps) {
      propsByKind[prop.kind] = (propsByKind[prop.kind] ?? 0) + 1;
    }
    const propsTotal = allProps.length;
    const landmarks = createLandmarksV2Group(allProps);
    if (landmarks !== null) {
      landmarksV2Result = landmarks;
      scene.add(landmarks.group);
    }

    const streetProps = createStreetPropsGroup({
      props: allProps,
      intersections: allIntersections,
    });
    streetPropsResult = streetProps;
    scene.add(streetProps.group);

    const traffic = createTrafficSystem({
      lanes: allTrafficLanes,
      intersections: allIntersections,
    });
    trafficSystem = traffic;
    scene.add(traffic.group);

    const clouds = createCloudsSystem();
    cloudsSystem = clouds;
    scene.add(clouds.mesh);

    const activeChunks: string[] = [];
    let buildingsTotal = 0;
    const buildingsByArchetype = emptyArchetypeCounts();
    let waterPolygonsTotal = 0;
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
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      geometries.push(mesh.geometry);
      materials.push(mesh.material);
      terrainGroup.add(mesh);

      const batches = buildChunkBuildingBatches(
        chunk.buildings.buildings,
        {
          minX: bounds.minX,
          maxX: bounds.maxX,
          minZ: bounds.minZ,
          maxZ: bounds.maxZ,
        },
        chunk.elevation,
        worldRect,
      );
      buildingsTotal += batches.buildingCount;
      for (const archetype of BUILDING_ARCHETYPES) {
        buildingsByArchetype[archetype] += batches.buildingsByArchetype[archetype];
      }
      const buildingMeshes = createChunkBuildingMeshes(
        chunk.entry.id,
        batches,
        chunk.satelliteTexture,
        wallsMaterial,
        pitchedRoofsMaterial,
        flatSatelliteRoofsMaterial,
      );
      for (const geometry of buildingMeshes.geometries) {
        geometries.push(geometry);
      }
      if (buildingMeshes.flatRoofMaterial !== null) {
        materials.push(buildingMeshes.flatRoofMaterial);
      }
      buildingMeshes.group.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.castShadow = true;
          child.receiveShadow = true;
        }
      });
      buildingsGroup.add(buildingMeshes.group);

      const waterGeometry = buildChunkWaterGeometry(chunk.water);
      if (waterGeometry !== null) {
        waterPolygonsTotal += chunk.water.polygons.length;
        geometries.push(waterGeometry);
        const waterMesh = new THREE.Mesh(waterGeometry, waterShaderMaterial);
        waterMesh.name = `water-${chunk.entry.id}`;
        waterMesh.castShadow = false;
        waterMesh.receiveShadow = false;
        waterGroup.add(waterMesh);
      }

      activeChunks.push(chunk.entry.id);
    }

    const waterTimeUniform = waterShaderMaterial.uniforms["uTime"];
    const animationStartTime = performance.now();
    let frameCount = 0;
    let fpsWindowStart = performance.now();
    let fps = 0;
    let lastTelemetryTime = 0;
    let ready = false;
    let trafficTimeSeconds = 0;
    let lastTrafficFrameNow: number | null = null;

    const applyAtmosphereDependent = (
      dtSeconds: number,
      timeSeconds: number,
      state: AtmosphereState,
    ): void => {
      const duskFactor = computeDuskFactor(state.hours);
      wallsMaterial.emissiveIntensity = computeWindowGlowIntensity(state.hours);
      streetProps.update(timeSeconds, duskFactor);
      if (layers.traffic) {
        traffic.update(dtSeconds, timeSeconds, duskFactor);
      }
      clouds.update(timeSeconds, camera.position, state);
    };
    applyAtmosphereDependent(0, 0, rig.getState());

    const applyLayerVisibility = (): void => {
      buildingsGroup.visible = layers.buildings;
      if (landmarksV2Result !== null) {
        landmarksV2Result.group.visible = layers.buildings;
      }
      if (roadsResult !== null) {
        roadsResult.group.visible = layers.roads;
      }
      if (vegetationInstances !== null) {
        vegetationInstances.group.visible = layers.trees;
      }
      waterGroup.visible = layers.water;
      if (streetPropsResult !== null) {
        streetPropsResult.group.visible = layers.props;
      }
      traffic.group.visible = layers.traffic;
      clouds.mesh.visible = layers.clouds;
      renderer.shadowMap.enabled = layers.shadows;
      rig.sunLight.castShadow = layers.shadows;
      renderer.shadowMap.needsUpdate = true;
    };
    applyLayerVisibility();

    function publishState(): void {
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
        buildingsTotal,
        buildingsByArchetype: { ...buildingsByArchetype },
        treesTotal,
        treesByKind: { ...treesByKind },
        treesBySpecies: { ...treesBySpecies },
        waterPolygonsTotal,
        roadsTotal,
        parkingAreasTotal,
        propsTotal,
        propsByKind: { ...propsByKind },
        trafficVehiclesTotal: traffic.vehiclesTotal,
        trafficTimeSeconds,
        timeOfDayHours,
        cameraMode: cameraController.mode,
        activePresetId,
        layers: { ...layers },
        telemetryExpanded,
        landmarks: landmarkPresets,
        getSampleTrafficPositions: (): TrafficSamplePosition[] => traffic.getSamplePositions(8),
        setCameraView,
        setTimeOfDay,
        setCameraMode,
        flyToPreset,
        setLayerVisibility,
        setTelemetryExpanded,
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
        buildingsTotal,
        buildingsByArchetype: { ...buildingsByArchetype },
        treesTotal,
        treesByKind: { ...treesByKind },
        treesBySpecies: { ...treesBySpecies },
        waterPolygonsTotal,
        roadsTotal,
        parkingAreasTotal,
        propsTotal,
        propsByKind: { ...propsByKind },
        trafficVehiclesTotal: traffic.vehiclesTotal,
        trafficTimeSeconds,
        timeOfDayHours,
        cameraMode: cameraController.mode,
        activePresetId,
        layers: { ...layers },
        telemetryExpanded,
        landmarks: landmarkPresets,
      });
    }

    function setCameraMode(mode: CameraMode): void {
      if (disposed) {
        return;
      }
      if (mode !== "orbit" && mode !== "free-fly") {
        return;
      }
      if (cameraController.mode !== mode) {
        cameraController.setMode(mode);
        activePresetId = null;
      }
      renderer.render(scene, camera);
      publishState();
    }

    function flyToPreset(presetId: string, options: { instant?: boolean } = {}): boolean {
      if (disposed) {
        return false;
      }
      const preset = landmarkPresets.find((candidate) => candidate.id === presetId);
      if (preset === undefined) {
        return false;
      }
      const started = cameraController.flyTo(
        preset.position,
        preset.target,
        options.instant === true ? { instant: true } : {},
      );
      if (!started) {
        return false;
      }
      activePresetId = preset.id;
      publishState();
      return true;
    }

    function setLayerVisibility(layer: LayerKey, visible: boolean): void {
      if (disposed) {
        return;
      }
      if (!(layer in layers)) {
        return;
      }
      layers = { ...layers, [layer]: visible };
      applyLayerVisibility();
      renderer.render(scene, camera);
      publishState();
    }

    function setTelemetryExpanded(expanded: boolean): void {
      if (disposed) {
        return;
      }
      telemetryExpanded = expanded;
      publishState();
      window.dispatchEvent(
        new CustomEvent<{ expanded: boolean }>(TELEMETRY_EXPANDED_EVENT, {
          detail: { expanded },
        }),
      );
    }

    globalKeyDownListener = (event: KeyboardEvent): void => {
      if (isEditableKeyboardTarget(event.target)) {
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (event.code === "KeyF") {
        event.preventDefault();
        setCameraMode(cameraController.mode === "orbit" ? "free-fly" : "orbit");
        return;
      }
      if (event.code === "KeyT") {
        event.preventDefault();
        setTelemetryExpanded(!telemetryExpanded);
        return;
      }
      if (event.code.startsWith("Digit")) {
        const hotkey = event.code.slice("Digit".length);
        const preset = landmarkPresets.find((candidate) => candidate.hotkey === hotkey);
        if (preset !== undefined) {
          event.preventDefault();
          flyToPreset(preset.id);
        }
      }
    };
    window.addEventListener("keydown", globalKeyDownListener);

    function setTimeOfDay(hours: number): void {
      if (disposed) {
        return;
      }
      const next = rig.setTimeOfDay(hours);
      timeOfDayHours = next.hours;
      updateWaterAtmosphere(waterShaderMaterial, next);
      applyAtmosphereDependent(0, trafficTimeSeconds, next);
      rig.update(camera.position, cameraController.getShadowFocusTarget(shadowFocusScratch));
      renderer.render(scene, camera);
      renderer.render(scene, camera);
      publishState();
    }

    timeOfDayListener = (event: Event): void => {
      const detail = (event as CustomEvent<{ hours?: unknown }>).detail;
      if (typeof detail?.hours === "number" && Number.isFinite(detail.hours)) {
        setTimeOfDay(detail.hours);
      }
    };
    window.addEventListener(TIME_OF_DAY_EVENT, timeOfDayListener);

    const animate = (now: number): void => {
      if (disposed) {
        return;
      }
      animationFrameId = requestAnimationFrame(animate);
      const elapsedSeconds = (now - animationStartTime) / 1000;
      if (lastTrafficFrameNow === null) {
        lastTrafficFrameNow = now;
      }
      const dtSeconds = Math.min(0.1, Math.max(0, (now - lastTrafficFrameNow) / 1000));
      lastTrafficFrameNow = now;
      cameraController.step(dtSeconds);
      trafficTimeSeconds += dtSeconds;
      if (waterTimeUniform !== undefined) {
        waterTimeUniform.value = elapsedSeconds;
      }
      updateVegetationTime(elapsedSeconds);
      applyAtmosphereDependent(dtSeconds, trafficTimeSeconds, rig.getState());
      rig.update(camera.position, cameraController.getShadowFocusTarget(shadowFocusScratch));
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
