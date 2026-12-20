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
  ChunkElevationData,
  ChunkManifestEntry,
  GeoOrigin,
  LandmarkPreset,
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
