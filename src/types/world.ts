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

export type RoofVariant =
  | "gabled"
  | "hipped"
  | "flat_deck"
  | "shed"
  | "multi_wing"
  | "warehouse_bay";

export type RoofCondition = "fresh" | "weathered" | "rusted";

export type WallTone =
  | "warm_cream"
  | "off_white"
  | "butter_yellow"
  | "dusty_peach"
  | "pale_sage"
  | "soft_sky_gray"
  | "pale_sandstone"
  | "terracotta_stucco";

export type TreeKind = "tropical_broadleaf" | "palm" | "mangrove_cluster";

export type TreeSpecies =
  | "rain_tree"
  | "mango_narra"
  | "coconut_palm"
  | "royal_palm"
  | "mangrove"
  | "flame_tree";

export type RoadClass =
  | "trunk"
  | "primary"
  | "secondary"
  | "tertiary"
  | "residential"
  | "service"
  | "unclassified"
  | "living_street";

export type RoadSurfaceTier = "arterial_4lane" | "collector_2lane" | "local_2lane";

export type PropKind =
  | "streetlight"
  | "traffic_light"
  | "utility_pole"
  | "parked_car"
  | "billboard"
  | "storefront_sign"
  | "gas_station_canopy"
  | "covered_court";

export type ParkingAreaKind = "osm" | "apron";
export type TrafficLaneDirection = "forward" | "reverse";
export type TrafficSignalState = "green" | "amber" | "red";

export interface TrafficSamplePosition {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yawRad: number;
}

export type WaterKind = "river" | "creek" | "pond" | "coastal";

export type CameraMode = "orbit" | "free-fly";

export type LayerKey =
  | "buildings"
  | "roads"
  | "trees"
  | "water"
  | "props"
  | "traffic"
  | "clouds"
  | "shadows";

export type LayerVisibility = Record<LayerKey, boolean>;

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

export interface BakerV2Summary {
  readonly schemaVersion: string;
  readonly roadsTotal: number;
  readonly roadLengthKm: number;
  readonly intersectionsTotal: number;
  readonly trafficSignalsTotal: number;
  readonly crosswalksTotal: number;
  readonly parkingAreasTotal: number;
  readonly propsByKind: Readonly<Record<string, number>>;
  readonly totalMB: number;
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
  readonly landmarks: readonly ManifestLandmark[];
  readonly generatedFrom: readonly string[];
  readonly bakerV2?: BakerV2Summary;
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
    readonly roads?: string;
    readonly props?: string;
  };
}

/** Manifest landmark from the baked world metadata (Pass 2 schema). */
export interface ManifestLandmark {
  readonly id: string;
  readonly name: string;
  readonly lat: number;
  readonly lon: number;
  readonly altitudeMeters: number;
  readonly headingDeg: number;
  readonly pitchDeg: number;
}

/** Pass 5 camera landmark preset (hotkey selectable view). */
export interface LandmarkPreset {
  readonly id: string;
  readonly label: string;
  readonly hotkey: string;
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  readonly description: string;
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
  readonly roofVariant?: RoofVariant;
  readonly roofCondition?: RoofCondition;
  readonly wallTone?: WallTone;
  readonly hasRooftopWaterTank?: boolean;
  readonly hasSolarHeater?: boolean;
  readonly hasPerimeterFence?: boolean;
  readonly isFuelCanopy?: boolean;
  readonly isCoveredCourt?: boolean;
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
  readonly species?: TreeSpecies;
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

export interface BakedRoad {
  readonly id: string;
  readonly source_id: string;
  readonly part_index: number;
  readonly class: RoadClass;
  readonly name: string | null;
  readonly widthMeters: number;
  readonly lanes: number;
  readonly hasMedian: boolean;
  readonly hasSidewalk: boolean;
  readonly speedLimitMps: number;
  readonly points: readonly (readonly [x: number, z: number])[];
  readonly elevationMeters: readonly number[];
}

export interface BakedTrafficLane {
  readonly id: string;
  readonly roadId: string;
  readonly class: RoadClass;
  readonly direction: TrafficLaneDirection;
  readonly laneIndex: number;
  readonly speedLimitMps: number;
  readonly points: readonly (readonly [x: number, y: number, z: number])[];
}

export interface BakedIntersection {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly y: number;
  readonly hasTrafficSignal: boolean;
  readonly radiusMeters: number;
  readonly roadClasses: readonly RoadClass[];
}

export interface BakedCrosswalk {
  readonly id: string;
  readonly roadId: string;
  readonly roadSourceId: string;
  readonly x: number;
  readonly z: number;
  readonly y: number;
  readonly yawRad: number;
  readonly widthMeters: number;
  readonly lengthMeters: number;
}

export interface BakedParkingArea {
  readonly id: string;
  readonly kind: ParkingAreaKind;
  readonly sourceId: string;
  readonly areaM2: number;
  readonly rings: readonly (readonly (readonly [x: number, z: number])[])[];
}

export interface ChunkRoadsData {
  readonly chunkId: string;
  readonly roads: readonly BakedRoad[];
  readonly trafficLanes: readonly BakedTrafficLane[];
  readonly intersections: readonly BakedIntersection[];
  readonly crosswalks: readonly BakedCrosswalk[];
  readonly parkingAreas: readonly BakedParkingArea[];
}

export interface BakedProp {
  readonly id: string;
  readonly kind: PropKind;
  readonly x: number;
  readonly z: number;
  readonly groundElevation: number;
  readonly yawRad: number;
  readonly variant?: string;
  readonly name?: string;
  readonly colorKey?: string;
  readonly lengthMeters?: number;
  readonly widthMeters?: number;
  readonly areaId?: string;
  readonly sport?: string;
}

export interface ChunkPropsData {
  readonly chunkId: string;
  readonly props: readonly BakedProp[];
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
  readonly treesBySpecies: Record<string, number>;
  readonly waterPolygonsTotal: number;
  readonly roadsTotal: number;
  readonly parkingAreasTotal: number;
  readonly propsTotal: number;
  readonly propsByKind: Record<string, number>;
  readonly trafficVehiclesTotal: number;
  readonly trafficTimeSeconds: number;
  readonly timeOfDayHours: number;
  readonly activePresetId: string | null;
  readonly layers: LayerVisibility;
  readonly telemetryExpanded: boolean;
  readonly landmarks: readonly LandmarkPreset[];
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
  readonly getSampleTrafficPositions: () => TrafficSamplePosition[];
  readonly setCameraView: (
    pos: [number, number, number],
    target: [number, number, number],
  ) => void;
  readonly setTimeOfDay: (hours: number) => void;
  readonly setCameraMode: (mode: CameraMode) => void;
  readonly flyToPreset: (presetId: string, options?: { instant?: boolean }) => boolean;
  readonly setLayerVisibility: (layer: LayerKey, visible: boolean) => void;
  readonly setTelemetryExpanded: (expanded: boolean) => void;
}

declare global {
  interface Window {
    __SANDBOX_DEBUG__?: SandboxDebugHandle;
  }
}
