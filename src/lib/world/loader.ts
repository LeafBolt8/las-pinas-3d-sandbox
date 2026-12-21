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
  BakedBuilding,
  BakedTree,
  BakedWaterPolygon,
  BuildingArchetype,
  ChunkBuildingsData,
  ChunkElevationData,
  ChunkManifestEntry,
  ChunkVegetationData,
  ChunkWaterData,
  GeoOrigin,
  LandmarkPreset,
  RgbTuple,
  RoofStyle,
  TreeKind,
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
    },
  };
}

function parseLandmark(value: unknown, index: number): LandmarkPreset {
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
