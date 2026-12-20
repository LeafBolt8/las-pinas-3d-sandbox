import type { GeoOrigin } from "../../types/world";

/** Geospatial contract. */
export const METERS_PER_DEG_LAT = 111_320;
export const PILOT_ORIGIN: GeoOrigin = {
  originLat: 14.4328,
  originLon: 121.0085,
  baseElevationMeters: 12,
};
export const CHUNK_SIZE_METERS = 500;
export const PILOT_GRID_COLS = 3;
export const PILOT_GRID_ROWS = 3;
export const PILOT_GRID_COUNT = PILOT_GRID_COLS * PILOT_GRID_ROWS;

/** World data plumbing. */
export const DEFAULT_WORLD_ID = "pilot";
export const WORLD_ID_PATTERN = /^[a-z0-9-]+$/;
export const CHUNK_ID_PATTERN = /^c_\d+_\d+$/;
export const MANIFEST_SCHEMA_VERSION = "1.0.0";
export const WORLD_DATA_ROOT = "/world";
export const MANIFEST_FILE_NAME = "manifest.json";
export const CHUNKS_DIRECTORY_NAME = "chunks";

/** Elevation grid limits. */
export const DEFAULT_TERRAIN_GRID_SIZE = 33;
export const MIN_TERRAIN_GRID_SIZE = 2;

/** Renderer and camera defaults. */
export const MAX_RENDERER_PIXEL_RATIO = 2;
export const RENDERER_DEFAULTS = {
  toneMappingExposure: 1.0,
} as const;

export const CAMERA_DEFAULTS = {
  fov: 50,
  near: 1,
  far: 12_000,
  position: { x: 380, y: 420, z: 520 },
  target: { x: 0, y: 0, z: 0 },
  minPolarAngle: 0.12,
  maxPolarAngle: Math.PI / 2 - 0.12,
  minDistance: 30,
  maxDistance: 2400,
  dampingFactor: 0.08,
} as const;

/** Camera framing for multi-chunk worlds relative to the 500 m reference chunk span. */
export const CAMERA_FRAMING = {
  referenceSpanMeters: CHUNK_SIZE_METERS,
  maxDistanceHeadroom: 1.25,
} as const;

/** Baseline lighting. Pass 4 tunes the sun and adds shadows and sky. */
export const LIGHTING_DEFAULTS = {
  hemisphereIntensity: 0.9,
  sunIntensity: 2.4,
  sunPosition: { x: -450, y: 780, z: 320 },
} as const;

/** Terrain material. */
export const TERRAIN_MATERIAL_DEFAULTS = {
  roughness: 0.92,
  metalness: 0.0,
} as const;

/** Performance budgets (WebGL draw calls per frame). */
export const FIXTURE_DRAW_CALL_BUDGET = 10;
export const PILOT_TERRAIN_DRAW_CALL_BUDGET = 15;
export const PILOT_DRAW_CALL_BUDGET = 65;

/** HUD telemetry cadence and formatting. */
export const TELEMETRY_INTERVAL_MS = 250;
export const FPS_SAMPLE_WINDOW_MS = 500;
export const HUD_LAT_LON_DECIMALS = 4;
export const HUD_ALTITUDE_DECIMALS = 1;
