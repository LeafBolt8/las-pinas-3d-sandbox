import type { BuildingArchetype, GeoOrigin } from "../../types/world";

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
  hemisphereIntensity: 1.25,
  sunIntensity: 2.5,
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

/** Pass 3 building engine constants. */
export const BUILDING_CONSTANTS = {
  FOUNDATION_SKIRT_METERS: 1.2,
  PARAPET_HEIGHT_METERS: 0.45,
  PARAPET_THICKNESS_METERS: 0.35,
  BASE_AO_BOTTOM_FACTOR: 0.56,
  BASE_AO_TOP_HEIGHT_METERS: 2.6,
  EAVE_AO_FACTOR: 0.88,
  MAX_GABLE_RIDGE_METERS: 3.2,
  GABLE_SLOPE_RATIO: 0.24,
  HIP_RIDGE_INSET_RATIO: 0.32,
  RECTANGULARITY_THRESHOLD: 0.78,
  CONCAVE_ROOF_CROWN_METERS: 0.9,
  FACADE_BAY_WIDTH_METERS: 6.0,
  DEFAULT_STORY_HEIGHT_METERS: 3.2,
  PILOT_PASS3_DRAW_CALL_BUDGET: 36,
  FIXTURE_PASS3_DRAW_CALL_BUDGET: 4,
  MIN_EDGE_LENGTH_METERS: 0.05,
  MIN_ROOF_RIDGE_METERS: 0.7,
  MAX_GABLE_VERTICES: 8,
  COMMERCIAL_STRIP_UPPER_BAND_FRACTION: 0.5,
  SKIRT_BAND_FRACTION: 0.2,
  GABLE_BASE_BAND_FRACTION: 0.45,
  PARAPET_TOP_BRIGHTEN: 1.04,
  MAX_STORIES: 14,
  FACADE_ATLAS_SIZE_PX: 1024,
  FACADE_BAND_HEIGHT_PX: 256,
  FACADE_BAND_COUNT: 4,
  FACADE_UV_MARGIN_PX: 2,
  FACADE_ANISOTROPY: 4,
  ROOF_TEXTURE_SIZE_PX: 512,
  ROOF_TEXTURE_TILE_METERS: 2.5,
  ROOF_RIDGE_BRIGHTEN: 1.06,
  ROOF_EAVE_DARKEN: 0.9,
  ROOF_FASCIA_DARKEN: 0.95,
  PARAPET_DARKEN_FACTOR: 0.82,
  FACET_SHADE_MIN_FACTOR: 0.9,
  FACET_SHADE_MAX_FACTOR: 1.0,
  SATELLITE_UV_MIN: 0.001,
  SATELLITE_UV_MAX: 0.999,
  WALLS_ROUGHNESS: 0.88,
  WALLS_METALNESS: 0.02,
  PITCHED_ROOFS_ROUGHNESS: 0.62,
  PITCHED_ROOFS_METALNESS: 0.18,
  FLAT_ROOFS_ROUGHNESS: 0.9,
  FLAT_ROOFS_METALNESS: 0.0,
  ROOFTOP_MIN_AREA_SQ_M: 450,
  ROOFTOP_BOX_MIN_HEIGHT_METERS: 1.8,
  ROOFTOP_BOX_MAX_HEIGHT_METERS: 3.2,
  ROOFTOP_BOX_INSET_METERS: 4.0,
  ROOFTOP_BOX_MIN_HALF_EXTENT_METERS: 2.5,
  ROOFTOP_BOX_MAX_HALF_EXTENT_METERS: 7.0,
  ROOFTOP_BOX_COUNT_MODULUS: 3,
  ROOFTOP_BOX_HALF_EXTENT_RATIO: 0.09,
  ROOFTOP_BOX_SPACING_METERS: 2.0,
  ROOFTOP_SHADE_FACTOR: 0.92,
  WORLD_SATELLITE_ATLAS_MAX_PX: 2048,
  SATELLITE_ATLAS_ANISOTROPY: 4,
} as const;

export type BuildingArchetypeBandIndex = 0 | 1 | 2 | 3;

export const ARCHETYPE_BAND_INDEX: Readonly<Record<BuildingArchetype, BuildingArchetypeBandIndex>> = {
  residential_house: 0,
  commercial_strip: 1,
  commercial_large: 2,
  midrise_condo: 3,
};
