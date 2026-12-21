export interface GeoOrigin {
  readonly originLat: number;
  readonly originLon: number;
  readonly baseElevationMeters: number;
}

export interface LatLon {
  readonly lat: number;
  readonly lon: number;
}

export interface LocalXZ {
  readonly x: number;
  readonly z: number;
}

export type BuildingArchetype =
  | "residential_house"
  | "commercial_strip"
  | "commercial_large"
  | "midrise_condo";

export type RoofStyle = "gabled" | "hipped" | "flat_parapet" | "flat_satellite";

export type TreeKind = "tropical_broadleaf" | "palm" | "mangrove_cluster";

export type WaterKind = "river" | "creek" | "pond" | "coastal";

export type CameraMode = "orbit" | "freefly";

export type RgbTuple = readonly [r: number, g: number, b: number];

export type TimeOfDayPresetId = "morning" | "midday" | "golden" | "twilight";

export interface TimeOfDayPreset {
  readonly id: TimeOfDayPresetId;
  readonly label: string;
  readonly hours: number;
}

export interface Direction3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface LinearRgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export interface AtmosphereState {
  readonly hours: number;
  readonly sunDirection: Direction3;
  readonly sunElevationDeg: number;
  readonly sunIntensity: number;
  readonly sunColor: LinearRgb;
  readonly hemiIntensity: number;
  readonly hemiSkyColor: LinearRgb;
  readonly hemiGroundColor: LinearRgb;
  readonly skyZenithColor: LinearRgb;
  readonly skyHorizonColor: LinearRgb;
  readonly fogColor: LinearRgb;
  readonly fogDensity: number;
  readonly exposure: number;
}

export interface WorldBounds {
  readonly minLat: number;
  readonly maxLat: number;
  readonly minLon: number;
  readonly maxLon: number;
}

export interface WorldManifest {
  readonly schemaVersion: string;
  readonly regionId: string;
  readonly name: string;
  readonly version: number;
  readonly origin: GeoOrigin;
  readonly bounds: WorldBounds;
  readonly chunkSizeMeters: number;
  readonly gridCols: number;
  readonly gridRows: number;
  readonly chunks: readonly ChunkManifestEntry[];
  readonly landmarks: readonly LandmarkPreset[];
  readonly generatedFrom: readonly string[];
}

export interface ChunkManifestEntry {
  readonly id: string;
  readonly gx: number;
  readonly gz: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly files: {
    readonly satellite: string;
    readonly elevation: string;
    readonly buildings: string;
    readonly vegetation: string;
    readonly water: string;
  };
}

export interface LandmarkPreset {
  readonly id: string;
  readonly name: string;
  readonly lat: number;
  readonly lon: number;
  readonly altitudeMeters: number;
  readonly headingDeg: number;
  readonly pitchDeg: number;
}

export interface ChunkElevationData {
  readonly schemaVersion: string;
  readonly chunkId: string;
  readonly gridSize: number;
  readonly gridWidth: number;
  readonly gridHeight: number;
  readonly chunkSizeMeters: number;
  readonly baseElevationMeters: number;
  readonly minElevationMeters: number;
  readonly maxElevationMeters: number;
  readonly heightsMeters: readonly number[];
}

export interface BakedBuilding {
  readonly id: string;
  readonly archetype: BuildingArchetype;
  readonly roofStyle: RoofStyle;
  readonly footprint: readonly (readonly [x: number, z: number])[];
  readonly holes: readonly (readonly (readonly [x: number, z: number])[])[];
  readonly heightMeters: number;
  readonly baseElevationMeters: number;
  readonly roofRgb: RgbTuple;
  readonly wallRgb: RgbTuple;
  readonly wallRgbIndex: number;
  readonly roofPitchDeg: number;
  readonly source: "overture" | "osm";
}

export interface ChunkBuildingsData {
  readonly chunkId: string;
  readonly buildings: readonly BakedBuilding[];
}

export interface BakedTree {
  readonly id: string;
  readonly kind: TreeKind;
  readonly x: number;
  readonly z: number;
  readonly elevationMeters: number;
  readonly heightMeters: number;
  readonly canopyRadiusMeters: number;
  readonly rotationDeg: number;
  readonly rgb: RgbTuple;
}

export interface ChunkVegetationData {
  readonly chunkId: string;
  readonly trees: readonly BakedTree[];
}

export interface BakedWaterPolygon {
  readonly id: string;
  readonly kind: WaterKind;
  readonly rings: readonly (readonly (readonly [x: number, z: number])[])[];
  readonly waterLevelMeters: number;
}

export interface ChunkWaterData {
  readonly chunkId: string;
  readonly polygons: readonly BakedWaterPolygon[];
}

export interface TelemetrySnapshot {
  readonly fps: number;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly activeChunks: number;
  readonly buildingCount: number;
  readonly treeCount: number;
  readonly cameraMode: CameraMode;
  readonly cameraLat: number;
  readonly cameraLon: number;
  readonly cameraAltitudeMeters: number;
  readonly timeOfDayMinutes: number;
  readonly buildingsTotal: number;
  readonly buildingsByArchetype: Record<BuildingArchetype, number>;
  readonly treesTotal: number;
  readonly treesByKind: Record<TreeKind, number>;
  readonly waterPolygonsTotal: number;
  readonly timeOfDayHours: number;
}

/** Read-only handle exposed on window.__SANDBOX_DEBUG__ for automated checks. */
export interface SandboxDebugHandle {
  readonly ready: boolean;
  readonly worldId: string;
  readonly threeRevision: string;
  readonly activeChunks: readonly string[];
  readonly drawCalls: number;
  readonly triangles: number;
  readonly fps: number;
  readonly cameraLatLon: LatLon | null;
  readonly cameraAltitudeMeters: number;
  readonly error: string | null;
  readonly buildingsTotal: number;
  readonly buildingsByArchetype: Record<BuildingArchetype, number>;
  readonly treesTotal: number;
  readonly treesByKind: Record<TreeKind, number>;
  readonly waterPolygonsTotal: number;
  readonly timeOfDayHours: number;
  readonly setCameraView: (
    pos: [number, number, number],
    target: [number, number, number],
  ) => void;
  readonly setTimeOfDay: (hours: number) => void;
}

declare global {
  interface Window {
    __SANDBOX_DEBUG__?: SandboxDebugHandle;
  }
}
