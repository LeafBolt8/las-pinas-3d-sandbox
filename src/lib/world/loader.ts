import {
  CHUNK_ID_PATTERN,
  CHUNKS_DIRECTORY_NAME,
  DEFAULT_WORLD_ID,
  MANIFEST_FILE_NAME,
  MANIFEST_SCHEMA_VERSION,
  MIN_TERRAIN_GRID_SIZE,
  WORLD_DATA_ROOT,
  WORLD_ID_PATTERN,
} from "../constants/world";
import type {
  BakerV2Summary,
  BakedBuilding,
  BakedCrosswalk,
  BakedIntersection,
  BakedParkingArea,
  BakedProp,
  BakedRoad,
  BakedTrafficLane,
  BakedTree,
  BakedWaterPolygon,
  BuildingArchetype,
  ChunkBuildingsData,
  ChunkElevationData,
  ChunkManifestEntry,
  ChunkPropsData,
  ChunkRoadsData,
  ChunkVegetationData,
  ChunkWaterData,
  GeoOrigin,
  ManifestLandmark,
  ParkingAreaKind,
  PropKind,
  RgbTuple,
  RoadClass,
  RoofCondition,
  RoofStyle,
  RoofVariant,
  TrafficLaneDirection,
  TreeKind,
  TreeSpecies,
  WallTone,
  WaterKind,
  WorldBounds,
  WorldManifest,
} from "../../types/world";

export type FetchLike = (url: string) => Promise<Response>;

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireRecord(value: unknown, label: string): UnknownRecord {
  if (!isRecord(value)) {
    throw new Error(`${label} must be a JSON object`);
  }
  return value;
}

function requireString(record: UnknownRecord, key: string, label: string): string {
  const value = record[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${label}.${key} must be a non-empty string`);
  }
  return value;
}

function requireFiniteNumber(record: UnknownRecord, key: string, label: string): number {
  const value = record[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${label}.${key} must be a finite number`);
  }
  return value;
}

function requirePositiveInteger(record: UnknownRecord, key: string, label: string): number {
  const value = requireFiniteNumber(record, key, label);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${label}.${key} must be a positive integer`);
  }
  return value;
}

function requireBoolean(record: UnknownRecord, key: string, label: string): boolean {
  const value = record[key];
  if (typeof value !== "boolean") {
    throw new Error(`${label}.${key} must be a boolean`);
  }
  return value;
}

function optionalBoolean(record: UnknownRecord, key: string, label: string): boolean | undefined {
  const value = record[key];
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "boolean") {
    throw new Error(`${label}.${key} must be a boolean`);
  }
  return value;
}

function optionalString(record: UnknownRecord, key: string, label: string): string | undefined {
  const value = record[key];
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new Error(`${label}.${key} must be a string`);
  }
  return value;
}

function optionalFiniteNumber(
  record: UnknownRecord,
  key: string,
  label: string,
): number | undefined {
  const value = record[key];
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${label}.${key} must be a finite number`);
  }
  return value;
}

function optionalEnum<T extends string>(
  record: UnknownRecord,
  key: string,
  label: string,
  allowed: readonly T[],
  kindLabel: string,
): T | undefined {
  const value = record[key];
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new Error(`${label}.${key} "${String(value)}" is not a known ${kindLabel}`);
  }
  return value as T;
}

function requireStringArray(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new Error(`${label} must be an array of strings`);
  }
  return value as string[];
}

function requireFiniteNumberArray(value: unknown, label: string): number[] {
  if (
    !Array.isArray(value) ||
    value.some((item) => typeof item !== "number" || !Number.isFinite(item))
  ) {
    throw new Error(`${label} must be an array of finite numbers`);
  }
  return value as number[];
}

/** Reads ?world=<id>, validates it and falls back to the default pilot world. */
export function resolveWorldId(search: string): string {
  const requested = new URLSearchParams(search).get("world");
  if (requested !== null && WORLD_ID_PATTERN.test(requested)) {
    return requested;
  }
  return DEFAULT_WORLD_ID;
}

/** Public URL of a file inside a world folder, e.g. "chunks/c_0_0/satellite.jpg". */
export function chunkFileUrl(worldId: string, relativePath: string): string {
  return `${WORLD_DATA_ROOT}/${worldId}/${relativePath}`;
}

export function manifestUrl(worldId: string): string {
  return `${WORLD_DATA_ROOT}/${worldId}/${MANIFEST_FILE_NAME}`;
}

export function chunkElevationUrl(worldId: string, chunkId: string): string {
  return `${WORLD_DATA_ROOT}/${worldId}/${CHUNKS_DIRECTORY_NAME}/${chunkId}/elevation.json`;
}

export function chunkBuildingsUrl(worldId: string, chunkId: string): string {
  return `${WORLD_DATA_ROOT}/${worldId}/${CHUNKS_DIRECTORY_NAME}/${chunkId}/buildings.json`;
}

export function chunkVegetationUrl(worldId: string, chunkId: string): string {
  return `${WORLD_DATA_ROOT}/${worldId}/${CHUNKS_DIRECTORY_NAME}/${chunkId}/vegetation.json`;
}

export function chunkWaterUrl(worldId: string, chunkId: string): string {
  return `${WORLD_DATA_ROOT}/${worldId}/${CHUNKS_DIRECTORY_NAME}/${chunkId}/water.json`;
}

export function chunkRoadsUrl(worldId: string, chunkId: string): string {
  return `${WORLD_DATA_ROOT}/${worldId}/${CHUNKS_DIRECTORY_NAME}/${chunkId}/roads.json`;
}

export function chunkPropsUrl(worldId: string, chunkId: string): string {
  return `${WORLD_DATA_ROOT}/${worldId}/${CHUNKS_DIRECTORY_NAME}/${chunkId}/props.json`;
}

async function fetchJson(url: string, fetcher: FetchLike): Promise<{ value: unknown; error: string | null }> {
  let response: Response;
  try {
    response = await fetcher(url);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    return { value: null, error: `Request failed for ${url}: ${detail}` };
  }
  if (!response.ok) {
    return { value: null, error: `HTTP ${response.status} for ${url}` };
  }
  let text: string;
  try {
    text = await response.text();
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    return { value: null, error: `Could not read body of ${url}: ${detail}` };
  }
  try {
    return { value: JSON.parse(text) as unknown, error: null };
  } catch {
    return { value: null, error: `Response for ${url} is not valid JSON` };
  }
}

function parseOrigin(value: unknown, label: string): GeoOrigin {
  const record = requireRecord(value, label);
  return {
    originLat: requireFiniteNumber(record, "originLat", label),
    originLon: requireFiniteNumber(record, "originLon", label),
    baseElevationMeters: requireFiniteNumber(record, "baseElevationMeters", label),
  };
}

function parseBounds(value: unknown, label: string): WorldBounds {
  const record = requireRecord(value, label);
  const minLat = requireFiniteNumber(record, "minLat", label);
  const maxLat = requireFiniteNumber(record, "maxLat", label);
  const minLon = requireFiniteNumber(record, "minLon", label);
  const maxLon = requireFiniteNumber(record, "maxLon", label);
  if (minLat >= maxLat || minLon >= maxLon) {
    throw new Error(`${label} must have min < max for both latitude and longitude`);
  }
  return { minLat, maxLat, minLon, maxLon };
}

function parseChunkEntry(value: unknown, index: number): ChunkManifestEntry {
  const label = `manifest.chunks[${index}]`;
  const record = requireRecord(value, label);
  const id = requireString(record, "id", label);
  if (!CHUNK_ID_PATTERN.test(id)) {
    throw new Error(`${label}.id "${id}" does not match the chunk id pattern`);
  }
  const gx = requireFiniteNumber(record, "gx", label);
  const gz = requireFiniteNumber(record, "gz", label);
  if (!Number.isInteger(gx) || !Number.isInteger(gz) || gx < 0 || gz < 0) {
    throw new Error(`${label} must have non-negative integer gx and gz`);
  }
  const filesRecord = requireRecord(record["files"], `${label}.files`);
  const minX = requireFiniteNumber(record, "minX", label);
  const maxX = requireFiniteNumber(record, "maxX", label);
  const minZ = requireFiniteNumber(record, "minZ", label);
  const maxZ = requireFiniteNumber(record, "maxZ", label);
  if (minX >= maxX || minZ >= maxZ) {
    throw new Error(`${label} bounds must have min < max`);
  }
  const roadsFile = optionalString(filesRecord, "roads", `${label}.files`);
  const propsFile = optionalString(filesRecord, "props", `${label}.files`);
  return {
    id,
    gx,
    gz,
    minX,
    maxX,
    minZ,
    maxZ,
    files: {
      satellite: requireString(filesRecord, "satellite", `${label}.files`),
      elevation: requireString(filesRecord, "elevation", `${label}.files`),
      buildings: requireString(filesRecord, "buildings", `${label}.files`),
      vegetation: requireString(filesRecord, "vegetation", `${label}.files`),
      water: requireString(filesRecord, "water", `${label}.files`),
      ...(roadsFile === undefined ? {} : { roads: roadsFile }),
      ...(propsFile === undefined ? {} : { props: propsFile }),
    },
  };
}

function parseBakerV2(value: unknown): BakerV2Summary {
  const record = requireRecord(value, "manifest.bakerV2");
  const rawProps = requireRecord(record["propsByKind"], "manifest.bakerV2.propsByKind");
  const propsByKind: Record<string, number> = {};
  for (const [key, entry] of Object.entries(rawProps)) {
    if (typeof entry !== "number" || !Number.isFinite(entry)) {
      throw new Error(`manifest.bakerV2.propsByKind.${key} must be a finite number`);
    }
    propsByKind[key] = entry;
  }
  return {
    schemaVersion: requireString(record, "schemaVersion", "manifest.bakerV2"),
    roadsTotal: requireFiniteNumber(record, "roadsTotal", "manifest.bakerV2"),
    roadLengthKm: requireFiniteNumber(record, "roadLengthKm", "manifest.bakerV2"),
    intersectionsTotal: requireFiniteNumber(record, "intersectionsTotal", "manifest.bakerV2"),
    trafficSignalsTotal: requireFiniteNumber(record, "trafficSignalsTotal", "manifest.bakerV2"),
    crosswalksTotal: requireFiniteNumber(record, "crosswalksTotal", "manifest.bakerV2"),
    parkingAreasTotal: requireFiniteNumber(record, "parkingAreasTotal", "manifest.bakerV2"),
    propsByKind,
    totalMB: requireFiniteNumber(record, "totalMB", "manifest.bakerV2"),
  };
}

function parseLandmark(value: unknown, index: number): ManifestLandmark {
  const label = `manifest.landmarks[${index}]`;
  const record = requireRecord(value, label);
  return {
    id: requireString(record, "id", label),
    name: requireString(record, "name", label),
    lat: requireFiniteNumber(record, "lat", label),
    lon: requireFiniteNumber(record, "lon", label),
    altitudeMeters: requireFiniteNumber(record, "altitudeMeters", label),
    headingDeg: requireFiniteNumber(record, "headingDeg", label),
    pitchDeg: requireFiniteNumber(record, "pitchDeg", label),
  };
}

function parseManifest(value: unknown, expectedWorldId: string): WorldManifest {
  const record = requireRecord(value, "manifest");
  const schemaVersion = requireString(record, "schemaVersion", "manifest");
  if (schemaVersion !== MANIFEST_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported manifest schemaVersion "${schemaVersion}" (expected "${MANIFEST_SCHEMA_VERSION}")`,
    );
  }
  const regionId = requireString(record, "regionId", "manifest");
  if (regionId !== expectedWorldId) {
    throw new Error(
      `Manifest regionId "${regionId}" does not match requested world "${expectedWorldId}"`,
    );
  }
  const rawChunks = record["chunks"];
  if (!Array.isArray(rawChunks) || rawChunks.length === 0) {
    throw new Error("manifest.chunks must be a non-empty array");
  }
  const chunks = rawChunks.map((entry, index) => parseChunkEntry(entry, index));
  const rawLandmarks = record["landmarks"];
  if (!Array.isArray(rawLandmarks)) {
    throw new Error("manifest.landmarks must be an array");
  }
  const landmarks = rawLandmarks.map((entry, index) => parseLandmark(entry, index));
  const rawBakerV2 = record["bakerV2"];
  const bakerV2 =
    rawBakerV2 === undefined || rawBakerV2 === null ? undefined : parseBakerV2(rawBakerV2);
  return {
    schemaVersion,
    regionId,
    name: requireString(record, "name", "manifest"),
    version: requirePositiveInteger(record, "version", "manifest"),
    origin: parseOrigin(record["origin"], "manifest.origin"),
    bounds: parseBounds(record["bounds"], "manifest.bounds"),
    chunkSizeMeters: requirePositiveInteger(record, "chunkSizeMeters", "manifest"),
    gridCols: requirePositiveInteger(record, "gridCols", "manifest"),
    gridRows: requirePositiveInteger(record, "gridRows", "manifest"),
    chunks,
    landmarks,
    generatedFrom: requireStringArray(record["generatedFrom"], "manifest.generatedFrom"),
    ...(bakerV2 === undefined ? {} : { bakerV2 }),
  };
}

function parseElevation(
  value: unknown,
  expectedChunkId: string,
): ChunkElevationData {
  const record = requireRecord(value, "elevation");
  const schemaVersion = requireString(record, "schemaVersion", "elevation");
  if (schemaVersion !== MANIFEST_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported elevation schemaVersion "${schemaVersion}" (expected "${MANIFEST_SCHEMA_VERSION}")`,
    );
  }
  const chunkId = requireString(record, "chunkId", "elevation");
  if (chunkId !== expectedChunkId) {
    throw new Error(
      `Elevation chunkId "${chunkId}" does not match requested chunk "${expectedChunkId}"`,
    );
  }
  const gridSize = requirePositiveInteger(record, "gridSize", "elevation");
  if (gridSize < MIN_TERRAIN_GRID_SIZE) {
    throw new Error(`elevation.gridSize must be at least ${MIN_TERRAIN_GRID_SIZE}`);
  }
  const gridWidth = requirePositiveInteger(record, "gridWidth", "elevation");
  const gridHeight = requirePositiveInteger(record, "gridHeight", "elevation");
  if (gridWidth !== gridSize || gridHeight !== gridSize) {
    throw new Error(
      `elevation gridWidth/gridHeight (${gridWidth}/${gridHeight}) must both equal gridSize (${gridSize})`,
    );
  }
  const heightsMeters = requireFiniteNumberArray(record["heightsMeters"], "elevation.heightsMeters");
  const expectedHeightCount = gridSize * gridSize;
  if (heightsMeters.length !== expectedHeightCount) {
    throw new Error(
      `elevation.heightsMeters has ${heightsMeters.length} values, expected gridSize * gridSize = ${expectedHeightCount}`,
    );
  }
  return {
    schemaVersion,
    chunkId,
    gridSize,
    gridWidth,
    gridHeight,
    chunkSizeMeters: requirePositiveInteger(record, "chunkSizeMeters", "elevation"),
    baseElevationMeters: requireFiniteNumber(record, "baseElevationMeters", "elevation"),
    minElevationMeters: requireFiniteNumber(record, "minElevationMeters", "elevation"),
    maxElevationMeters: requireFiniteNumber(record, "maxElevationMeters", "elevation"),
    heightsMeters,
  };
}

const BUILDING_ARCHETYPES: readonly BuildingArchetype[] = [
  "residential_house",
  "commercial_strip",
  "commercial_large",
  "midrise_condo",
];
const ROOF_STYLES: readonly RoofStyle[] = ["gabled", "hipped", "flat_parapet", "flat_satellite"];
const BUILDING_SOURCES: readonly ("overture" | "osm")[] = ["overture", "osm"];
const ROOF_VARIANTS: readonly RoofVariant[] = [
  "gabled",
  "hipped",
  "flat_deck",
  "shed",
  "multi_wing",
  "warehouse_bay",
];
const ROOF_CONDITIONS: readonly RoofCondition[] = ["fresh", "weathered", "rusted"];
const WALL_TONES: readonly WallTone[] = [
  "warm_cream",
  "off_white",
  "butter_yellow",
  "dusty_peach",
  "pale_sage",
  "soft_sky_gray",
  "pale_sandstone",
  "terracotta_stucco",
];
const ROAD_CLASSES: readonly RoadClass[] = [
  "trunk",
  "primary",
  "secondary",
  "tertiary",
  "residential",
  "service",
  "unclassified",
  "living_street",
];
const PROP_KINDS: readonly PropKind[] = [
  "streetlight",
  "traffic_light",
  "utility_pole",
  "parked_car",
  "billboard",
  "storefront_sign",
  "gas_station_canopy",
  "covered_court",
];
const PARKING_AREA_KINDS: readonly ParkingAreaKind[] = ["osm", "apron"];
const TRAFFIC_LANE_DIRECTIONS: readonly TrafficLaneDirection[] = ["forward", "reverse"];
const TREE_SPECIES: readonly TreeSpecies[] = [
  "rain_tree",
  "mango_narra",
  "coconut_palm",
  "royal_palm",
  "mangrove",
  "flame_tree",
];

function parseBuildingPoint(value: unknown, label: string): readonly [number, number] {
  if (!Array.isArray(value) || value.length !== 2) {
    throw new Error(`${label} must be an [x, z] pair`);
  }
  const x = value[0];
  const z = value[1];
  if (typeof x !== "number" || !Number.isFinite(x) || typeof z !== "number" || !Number.isFinite(z)) {
    throw new Error(`${label} must contain two finite numbers`);
  }
  return [x, z];
}

function parseBuildingRing(value: unknown, label: string): readonly (readonly [number, number])[] {
  if (!Array.isArray(value) || value.length < 3) {
    throw new Error(`${label} must be a ring of at least 3 points`);
  }
  return value.map((point, index) => parseBuildingPoint(point, `${label}[${index}]`));
}

function parseRgbTuple(value: unknown, label: string): RgbTuple {
  if (!Array.isArray(value) || value.length !== 3) {
    throw new Error(`${label} must be an [r, g, b] tuple`);
  }
  const channels = value.map((channel) => {
    if (typeof channel !== "number" || !Number.isFinite(channel)) {
      throw new Error(`${label} must contain three finite numbers`);
    }
    return channel;
  });
  const first = channels[0];
  const second = channels[1];
  const third = channels[2];
  if (first === undefined || second === undefined || third === undefined) {
    throw new Error(`${label} must contain three finite numbers`);
  }
  return [first, second, third];
}

function parseBakedBuilding(value: unknown, index: number): BakedBuilding {
  const label = `buildings[${index}]`;
  const record = requireRecord(value, label);
  const archetype = requireString(record, "archetype", label);
  if (!BUILDING_ARCHETYPES.includes(archetype as BuildingArchetype)) {
    throw new Error(`${label}.archetype "${archetype}" is not a known archetype`);
  }
  const roofStyle = requireString(record, "roofStyle", label);
  if (!ROOF_STYLES.includes(roofStyle as RoofStyle)) {
    throw new Error(`${label}.roofStyle "${roofStyle}" is not a known roof style`);
  }
  const source = requireString(record, "source", label);
  if (!BUILDING_SOURCES.includes(source as "overture" | "osm")) {
    throw new Error(`${label}.source "${source}" is not a known source`);
  }
  const heightMeters = requireFiniteNumber(record, "heightMeters", label);
  if (heightMeters <= 0) {
    throw new Error(`${label}.heightMeters must be positive`);
  }
  const wallRgbIndex = requireFiniteNumber(record, "wallRgbIndex", label);
  if (!Number.isInteger(wallRgbIndex) || wallRgbIndex < 0) {
    throw new Error(`${label}.wallRgbIndex must be a non-negative integer`);
  }
  const rawHoles = record["holes"];
  if (!Array.isArray(rawHoles)) {
    throw new Error(`${label}.holes must be an array`);
  }
  return {
    id: requireString(record, "id", label),
    archetype: archetype as BuildingArchetype,
    roofStyle: roofStyle as RoofStyle,
    footprint: parseBuildingRing(record["footprint"], `${label}.footprint`),
    holes: rawHoles.map((hole, holeIndex) =>
      parseBuildingRing(hole, `${label}.holes[${holeIndex}]`),
    ),
    heightMeters,
    baseElevationMeters: requireFiniteNumber(record, "baseElevationMeters", label),
    roofRgb: parseRgbTuple(record["roofRgb"], `${label}.roofRgb`),
    wallRgb: parseRgbTuple(record["wallRgb"], `${label}.wallRgb`),
    wallRgbIndex,
    roofPitchDeg: requireFiniteNumber(record, "roofPitchDeg", label),
    source: source as "overture" | "osm",
    roofVariant: optionalEnum(record, "roofVariant", label, ROOF_VARIANTS, "roof variant"),
    roofCondition: optionalEnum(record, "roofCondition", label, ROOF_CONDITIONS, "roof condition"),
    wallTone: optionalEnum(record, "wallTone", label, WALL_TONES, "wall tone"),
    hasRooftopWaterTank: optionalBoolean(record, "hasRooftopWaterTank", label),
    hasSolarHeater: optionalBoolean(record, "hasSolarHeater", label),
    hasPerimeterFence: optionalBoolean(record, "hasPerimeterFence", label),
    isFuelCanopy: optionalBoolean(record, "isFuelCanopy", label),
    isCoveredCourt: optionalBoolean(record, "isCoveredCourt", label),
  };
}

function parseBuildings(value: unknown, expectedChunkId: string): ChunkBuildingsData {
  const record = requireRecord(value, "buildings");
  const schemaVersion = requireString(record, "schemaVersion", "buildings");
  if (schemaVersion !== MANIFEST_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported buildings schemaVersion "${schemaVersion}" (expected "${MANIFEST_SCHEMA_VERSION}")`,
    );
  }
  const chunkId = requireString(record, "chunkId", "buildings");
  if (chunkId !== expectedChunkId) {
    throw new Error(
      `Buildings chunkId "${chunkId}" does not match requested chunk "${expectedChunkId}"`,
    );
  }
  const rawBuildings = record["buildings"];
  if (!Array.isArray(rawBuildings)) {
    throw new Error("buildings.buildings must be an array");
  }
  return {
    chunkId,
    buildings: rawBuildings.map((building, index) => parseBakedBuilding(building, index)),
  };
}

const TREE_KINDS: readonly TreeKind[] = ["tropical_broadleaf", "palm", "mangrove_cluster"];
const WATER_KINDS: readonly WaterKind[] = ["river", "creek", "pond", "coastal"];

function parseBakedTree(value: unknown, index: number): BakedTree {
  const label = `trees[${index}]`;
  const record = requireRecord(value, label);
  const kind = requireString(record, "kind", label);
  if (!TREE_KINDS.includes(kind as TreeKind)) {
    throw new Error(`${label}.kind "${kind}" is not a known tree kind`);
  }
  const heightMeters = requireFiniteNumber(record, "heightMeters", label);
  if (heightMeters <= 0) {
    throw new Error(`${label}.heightMeters must be positive`);
  }
  const canopyRadiusMeters = requireFiniteNumber(record, "canopyRadiusMeters", label);
  if (canopyRadiusMeters <= 0) {
    throw new Error(`${label}.canopyRadiusMeters must be positive`);
  }
  return {
    id: requireString(record, "id", label),
    kind: kind as TreeKind,
    x: requireFiniteNumber(record, "x", label),
    z: requireFiniteNumber(record, "z", label),
    elevationMeters: requireFiniteNumber(record, "elevationMeters", label),
    heightMeters,
    canopyRadiusMeters,
    rotationDeg: requireFiniteNumber(record, "rotationDeg", label),
    rgb: parseRgbTuple(record["rgb"], `${label}.rgb`),
    species: optionalEnum(record, "species", label, TREE_SPECIES, "tree species"),
  };
}

function parseVegetation(value: unknown, expectedChunkId: string): ChunkVegetationData {
  const record = requireRecord(value, "vegetation");
  const schemaVersion = requireString(record, "schemaVersion", "vegetation");
  if (schemaVersion !== MANIFEST_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported vegetation schemaVersion "${schemaVersion}" (expected "${MANIFEST_SCHEMA_VERSION}")`,
    );
  }
  const chunkId = requireString(record, "chunkId", "vegetation");
  if (chunkId !== expectedChunkId) {
    throw new Error(
      `Vegetation chunkId "${chunkId}" does not match requested chunk "${expectedChunkId}"`,
    );
  }
  const rawTrees = record["trees"];
  if (!Array.isArray(rawTrees)) {
    throw new Error("vegetation.trees must be an array");
  }
  return {
    chunkId,
    trees: rawTrees.map((tree, index) => parseBakedTree(tree, index)),
  };
}

function parseWaterRing(value: unknown, label: string): readonly (readonly [number, number])[] {
  if (!Array.isArray(value) || value.length < 3) {
    throw new Error(`${label} must be a ring of at least 3 points`);
  }
  return value.map((point, index) => parseBuildingPoint(point, `${label}[${index}]`));
}

function parseBakedWaterPolygon(value: unknown, index: number): BakedWaterPolygon {
  const label = `polygons[${index}]`;
  const record = requireRecord(value, label);
  const kind = requireString(record, "kind", label);
  if (!WATER_KINDS.includes(kind as WaterKind)) {
    throw new Error(`${label}.kind "${kind}" is not a known water kind`);
  }
  const rawRings = record["rings"];
  if (!Array.isArray(rawRings) || rawRings.length === 0) {
    throw new Error(`${label}.rings must be a non-empty array with an outer ring`);
  }
  return {
    id: requireString(record, "id", label),
    kind: kind as WaterKind,
    rings: rawRings.map((ring, ringIndex) => parseWaterRing(ring, `${label}.rings[${ringIndex}]`)),
    waterLevelMeters: requireFiniteNumber(record, "waterLevelMeters", label),
  };
}

function parseWater(value: unknown, expectedChunkId: string): ChunkWaterData {
  const record = requireRecord(value, "water");
  const schemaVersion = requireString(record, "schemaVersion", "water");
  if (schemaVersion !== MANIFEST_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported water schemaVersion "${schemaVersion}" (expected "${MANIFEST_SCHEMA_VERSION}")`,
    );
  }
  const chunkId = requireString(record, "chunkId", "water");
  if (chunkId !== expectedChunkId) {
    throw new Error(
      `Water chunkId "${chunkId}" does not match requested chunk "${expectedChunkId}"`,
    );
  }
  const rawPolygons = record["polygons"];
  if (!Array.isArray(rawPolygons)) {
    throw new Error("water.polygons must be an array");
  }
  return {
    chunkId,
    polygons: rawPolygons.map((polygon, index) => parseBakedWaterPolygon(polygon, index)),
  };
}

function parsePoint3(value: unknown, label: string): readonly [number, number, number] {
  if (!Array.isArray(value) || value.length !== 3) {
    throw new Error(`${label} must be an [x, y, z] triple`);
  }
  const x = value[0];
  const y = value[1];
  const z = value[2];
  if (
    typeof x !== "number" || !Number.isFinite(x) ||
    typeof y !== "number" || !Number.isFinite(y) ||
    typeof z !== "number" || !Number.isFinite(z)
  ) {
    throw new Error(`${label} must contain three finite numbers`);
  }
  return [x, y, z];
}

function requireRoadClass(record: UnknownRecord, key: string, label: string): RoadClass {
  const value = requireString(record, key, label);
  if (!ROAD_CLASSES.includes(value as RoadClass)) {
    throw new Error(`${label}.${key} "${value}" is not a known road class`);
  }
  return value as RoadClass;
}

function parseBakedRoad(value: unknown, index: number): BakedRoad {
  const label = `roads[${index}]`;
  const record = requireRecord(value, label);
  const widthMeters = requireFiniteNumber(record, "widthMeters", label);
  if (widthMeters <= 0) {
    throw new Error(`${label}.widthMeters must be positive`);
  }
  const partIndex = requireFiniteNumber(record, "part_index", label);
  if (!Number.isInteger(partIndex) || partIndex < 0) {
    throw new Error(`${label}.part_index must be a non-negative integer`);
  }
  const rawPoints = record["points"];
  if (!Array.isArray(rawPoints) || rawPoints.length < 2) {
    throw new Error(`${label}.points must be an array of at least 2 points`);
  }
  const points = rawPoints.map((point, pointIndex) =>
    parseBuildingPoint(point, `${label}.points[${pointIndex}]`),
  );
  const elevationMeters = requireFiniteNumberArray(
    record["elevationMeters"],
    `${label}.elevationMeters`,
  );
  if (elevationMeters.length !== points.length) {
    throw new Error(`${label}.elevationMeters must match points length`);
  }
  const nameRaw = record["name"];
  if (nameRaw !== undefined && nameRaw !== null && typeof nameRaw !== "string") {
    throw new Error(`${label}.name must be a string or null`);
  }
  return {
    id: requireString(record, "id", label),
    source_id: requireString(record, "source_id", label),
    part_index: partIndex,
    class: requireRoadClass(record, "class", label),
    name: typeof nameRaw === "string" ? nameRaw : null,
    widthMeters,
    lanes: requirePositiveInteger(record, "lanes", label),
    hasMedian: requireBoolean(record, "hasMedian", label),
    hasSidewalk: requireBoolean(record, "hasSidewalk", label),
    speedLimitMps: requireFiniteNumber(record, "speedLimitMps", label),
    points,
    elevationMeters,
  };
}

function parseBakedTrafficLane(value: unknown, index: number): BakedTrafficLane {
  const label = `trafficLanes[${index}]`;
  const record = requireRecord(value, label);
  const direction = requireString(record, "direction", label);
  if (!TRAFFIC_LANE_DIRECTIONS.includes(direction as TrafficLaneDirection)) {
    throw new Error(`${label}.direction "${direction}" is not a known lane direction`);
  }
  const rawPoints = record["points"];
  if (!Array.isArray(rawPoints) || rawPoints.length < 2) {
    throw new Error(`${label}.points must be an array of at least 2 triples`);
  }
  const speedLimitMps = requireFiniteNumber(record, "speedLimitMps", label);
  const laneIndex = requireFiniteNumber(record, "laneIndex", label);
  if (!Number.isInteger(laneIndex) || laneIndex < 0) {
    throw new Error(`${label}.laneIndex must be a non-negative integer`);
  }
  return {
    id: requireString(record, "id", label),
    roadId: requireString(record, "roadId", label),
    class: requireRoadClass(record, "class", label),
    direction: direction as TrafficLaneDirection,
    laneIndex,
    speedLimitMps,
    points: rawPoints.map((point, pointIndex) =>
      parsePoint3(point, `${label}.points[${pointIndex}]`),
    ),
  };
}

function parseBakedIntersection(value: unknown, index: number): BakedIntersection {
  const label = `intersections[${index}]`;
  const record = requireRecord(value, label);
  const rawClasses = record["roadClasses"];
  if (!Array.isArray(rawClasses)) {
    throw new Error(`${label}.roadClasses must be an array`);
  }
  const roadClasses = rawClasses.map((entry, classIndex) => {
    if (typeof entry !== "string" || !ROAD_CLASSES.includes(entry as RoadClass)) {
      throw new Error(`${label}.roadClasses[${classIndex}] is not a known road class`);
    }
    return entry as RoadClass;
  });
  return {
    id: requireString(record, "id", label),
    x: requireFiniteNumber(record, "x", label),
    z: requireFiniteNumber(record, "z", label),
    y: requireFiniteNumber(record, "y", label),
    hasTrafficSignal: requireBoolean(record, "hasTrafficSignal", label),
    radiusMeters: requireFiniteNumber(record, "radiusMeters", label),
    roadClasses,
  };
}

function parseBakedCrosswalk(value: unknown, index: number): BakedCrosswalk {
  const label = `crosswalks[${index}]`;
  const record = requireRecord(value, label);
  const widthMeters = requireFiniteNumber(record, "widthMeters", label);
  const lengthMeters = requireFiniteNumber(record, "lengthMeters", label);
  if (widthMeters <= 0 || lengthMeters <= 0) {
    throw new Error(`${label}.widthMeters and lengthMeters must be positive`);
  }
  return {
    id: requireString(record, "id", label),
    roadId: requireString(record, "roadId", label),
    roadSourceId: requireString(record, "roadSourceId", label),
    x: requireFiniteNumber(record, "x", label),
    z: requireFiniteNumber(record, "z", label),
    y: requireFiniteNumber(record, "y", label),
    yawRad: requireFiniteNumber(record, "yawRad", label),
    widthMeters,
    lengthMeters,
  };
}

function parseBakedParkingArea(value: unknown, index: number): BakedParkingArea {
  const label = `parkingAreas[${index}]`;
  const record = requireRecord(value, label);
  const kind = requireString(record, "kind", label);
  if (!PARKING_AREA_KINDS.includes(kind as ParkingAreaKind)) {
    throw new Error(`${label}.kind "${kind}" is not a known parking area kind`);
  }
  const rawRings = record["rings"];
  if (!Array.isArray(rawRings) || rawRings.length === 0) {
    throw new Error(`${label}.rings must be a non-empty array with an outer ring`);
  }
  const areaM2 = requireFiniteNumber(record, "areaM2", label);
  if (areaM2 < 0) {
    throw new Error(`${label}.areaM2 must be non-negative`);
  }
  return {
    id: requireString(record, "id", label),
    kind: kind as ParkingAreaKind,
    sourceId: requireString(record, "sourceId", label),
    areaM2,
    rings: rawRings.map((ring, ringIndex) =>
      parseBuildingRing(ring, `${label}.rings[${ringIndex}]`),
    ),
  };
}

function parseRoads(value: unknown, expectedChunkId: string): ChunkRoadsData {
  const record = requireRecord(value, "roads");
  const schemaVersion = requireString(record, "schemaVersion", "roads");
  if (schemaVersion !== MANIFEST_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported roads schemaVersion "${schemaVersion}" (expected "${MANIFEST_SCHEMA_VERSION}")`,
    );
  }
  const chunkId = requireString(record, "chunkId", "roads");
  if (chunkId !== expectedChunkId) {
    throw new Error(
      `Roads chunkId "${chunkId}" does not match requested chunk "${expectedChunkId}"`,
    );
  }
  const requireArray = (key: string): unknown[] => {
    const raw = record[key];
    if (!Array.isArray(raw)) {
      throw new Error(`roads.${key} must be an array`);
    }
    return raw;
  };
  return {
    chunkId,
    roads: requireArray("roads").map((entry, index) => parseBakedRoad(entry, index)),
    trafficLanes: requireArray("trafficLanes").map((entry, index) =>
      parseBakedTrafficLane(entry, index),
    ),
    intersections: requireArray("intersections").map((entry, index) =>
      parseBakedIntersection(entry, index),
    ),
    crosswalks: requireArray("crosswalks").map((entry, index) =>
      parseBakedCrosswalk(entry, index),
    ),
    parkingAreas: requireArray("parkingAreas").map((entry, index) =>
      parseBakedParkingArea(entry, index),
    ),
  };
}

function parseBakedProp(value: unknown, index: number): BakedProp {
  const label = `props[${index}]`;
  const record = requireRecord(value, label);
  const kind = requireString(record, "kind", label);
  if (!PROP_KINDS.includes(kind as PropKind)) {
    throw new Error(`${label}.kind "${kind}" is not a known prop kind`);
  }
  const variant = optionalString(record, "variant", label);
  const name = optionalString(record, "name", label);
  const colorKey = optionalString(record, "colorKey", label);
  const areaId = optionalString(record, "areaId", label);
  const sport = optionalString(record, "sport", label);
  const lengthMeters = optionalFiniteNumber(record, "lengthMeters", label);
  const widthMeters = optionalFiniteNumber(record, "widthMeters", label);
  return {
    id: requireString(record, "id", label),
    kind: kind as PropKind,
    x: requireFiniteNumber(record, "x", label),
    z: requireFiniteNumber(record, "z", label),
    groundElevation: requireFiniteNumber(record, "groundElevation", label),
    yawRad: requireFiniteNumber(record, "yawRad", label),
    ...(variant === undefined ? {} : { variant }),
    ...(name === undefined ? {} : { name }),
    ...(colorKey === undefined ? {} : { colorKey }),
    ...(areaId === undefined ? {} : { areaId }),
    ...(sport === undefined ? {} : { sport }),
    ...(lengthMeters === undefined ? {} : { lengthMeters }),
    ...(widthMeters === undefined ? {} : { widthMeters }),
  };
}

function parseProps(value: unknown, expectedChunkId: string): ChunkPropsData {
  const record = requireRecord(value, "props");
  const schemaVersion = requireString(record, "schemaVersion", "props");
  if (schemaVersion !== MANIFEST_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported props schemaVersion "${schemaVersion}" (expected "${MANIFEST_SCHEMA_VERSION}")`,
    );
  }
  const chunkId = requireString(record, "chunkId", "props");
  if (chunkId !== expectedChunkId) {
    throw new Error(
      `Props chunkId "${chunkId}" does not match requested chunk "${expectedChunkId}"`,
    );
  }
  const rawProps = record["props"];
  if (!Array.isArray(rawProps)) {
    throw new Error("props.props must be an array");
  }
  return {
    chunkId,
    props: rawProps.map((entry, index) => parseBakedProp(entry, index)),
  };
}

function defaultFetcher(url: string): Promise<Response> {
  return fetch(url);
}

export async function loadWorldManifest(
  worldId: string,
  fetcher: FetchLike = defaultFetcher,
): Promise<WorldManifest> {
  if (!WORLD_ID_PATTERN.test(worldId)) {
    throw new Error(`Invalid world id "${worldId}"`);
  }
  const url = manifestUrl(worldId);
  const { value, error } = await fetchJson(url, fetcher);
  if (error !== null) {
    throw new Error(`Failed to load manifest for world "${worldId}": ${error}`);
  }
  return parseManifest(value, worldId);
}

export async function loadChunkElevation(
  worldId: string,
  chunkId: string,
  fetcher: FetchLike = defaultFetcher,
): Promise<ChunkElevationData> {
  if (!WORLD_ID_PATTERN.test(worldId)) {
    throw new Error(`Invalid world id "${worldId}"`);
  }
  if (!CHUNK_ID_PATTERN.test(chunkId)) {
    throw new Error(`Invalid chunk id "${chunkId}"`);
  }
  const url = chunkElevationUrl(worldId, chunkId);
  const { value, error } = await fetchJson(url, fetcher);
  if (error !== null) {
    throw new Error(`Failed to load elevation for chunk "${chunkId}": ${error}`);
  }
  return parseElevation(value, chunkId);
}

export async function loadChunkBuildings(
  worldId: string,
  chunkId: string,
  fetcher: FetchLike = defaultFetcher,
): Promise<ChunkBuildingsData> {
  if (!WORLD_ID_PATTERN.test(worldId)) {
    throw new Error(`Invalid world id "${worldId}"`);
  }
  if (!CHUNK_ID_PATTERN.test(chunkId)) {
    throw new Error(`Invalid chunk id "${chunkId}"`);
  }
  const url = chunkBuildingsUrl(worldId, chunkId);
  const { value, error } = await fetchJson(url, fetcher);
  if (error !== null) {
    throw new Error(`Failed to load buildings for chunk "${chunkId}": ${error}`);
  }
  return parseBuildings(value, chunkId);
}

export async function loadChunkVegetation(
  worldId: string,
  chunkId: string,
  fetcher: FetchLike = defaultFetcher,
): Promise<ChunkVegetationData> {
  if (!WORLD_ID_PATTERN.test(worldId)) {
    throw new Error(`Invalid world id "${worldId}"`);
  }
  if (!CHUNK_ID_PATTERN.test(chunkId)) {
    throw new Error(`Invalid chunk id "${chunkId}"`);
  }
  const url = chunkVegetationUrl(worldId, chunkId);
  const { value, error } = await fetchJson(url, fetcher);
  if (error !== null) {
    throw new Error(`Failed to load vegetation for chunk "${chunkId}": ${error}`);
  }
  return parseVegetation(value, chunkId);
}

export async function loadChunkWater(
  worldId: string,
  chunkId: string,
  fetcher: FetchLike = defaultFetcher,
): Promise<ChunkWaterData> {
  if (!WORLD_ID_PATTERN.test(worldId)) {
    throw new Error(`Invalid world id "${worldId}"`);
  }
  if (!CHUNK_ID_PATTERN.test(chunkId)) {
    throw new Error(`Invalid chunk id "${chunkId}"`);
  }
  const url = chunkWaterUrl(worldId, chunkId);
  const { value, error } = await fetchJson(url, fetcher);
  if (error !== null) {
    throw new Error(`Failed to load water for chunk "${chunkId}": ${error}`);
  }
  return parseWater(value, chunkId);
}

export async function loadChunkRoads(
  worldId: string,
  chunkId: string,
  fetcher: FetchLike = defaultFetcher,
): Promise<ChunkRoadsData> {
  if (!WORLD_ID_PATTERN.test(worldId)) {
    throw new Error(`Invalid world id "${worldId}"`);
  }
  if (!CHUNK_ID_PATTERN.test(chunkId)) {
    throw new Error(`Invalid chunk id "${chunkId}"`);
  }
  const url = chunkRoadsUrl(worldId, chunkId);
  const { value, error } = await fetchJson(url, fetcher);
  if (error !== null) {
    throw new Error(`Failed to load roads for chunk "${chunkId}": ${error}`);
  }
  return parseRoads(value, chunkId);
}

export async function loadChunkProps(
  worldId: string,
  chunkId: string,
  fetcher: FetchLike = defaultFetcher,
): Promise<ChunkPropsData> {
  if (!WORLD_ID_PATTERN.test(worldId)) {
    throw new Error(`Invalid world id "${worldId}"`);
  }
  if (!CHUNK_ID_PATTERN.test(chunkId)) {
    throw new Error(`Invalid chunk id "${chunkId}"`);
  }
  const url = chunkPropsUrl(worldId, chunkId);
  const { value, error } = await fetchJson(url, fetcher);
  if (error !== null) {
    throw new Error(`Failed to load props for chunk "${chunkId}": ${error}`);
  }
  return parseProps(value, chunkId);
}
