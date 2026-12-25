import type {
  BuildingArchetype,
  GeoOrigin,
  LandmarkPreset,
  LayerVisibility,
  TimeOfDayPreset,
} from "../../types/world";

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
  FACADE_ATLAS_SIZE_PX: 2048,
  FACADE_BAND_HEIGHT_PX: 432,
  FACADE_BAND_COUNT: 4,
  FACADE_UV_MARGIN_PX: 4,
  FACADE_ANISOTROPY: 8,
  ROOF_TEXTURE_SIZE_PX: 1024,
  ROOF_TEXTURE_TILE_METERS: 2.5,
  TRIM_BAND_TOP_Y_PX: 1728,
  TRIM_BAND_HEIGHT_PX: 320,
  TRIM_SWATCH_WIDTH_PX: 512,
  TRIM_SWATCH_COUNT: 4,
  TRIM_SWATCH_INSET_PX: 6,
  ROOF_EAVE_OVERHANG_METERS: 0.38,
  ROOF_FASCIA_DROP_METERS: 0.18,
  ROOF_RIDGE_CAP_WIDTH_METERS: 0.24,
  ROOF_RIDGE_CAP_HEIGHT_METERS: 0.1,
  COMMERCIAL_AWNING_MIN_HEIGHT_METERS: 5.2,
  COMMERCIAL_AWNING_HEIGHT_METERS: 3.8,
  COMMERCIAL_AWNING_OVERHANG_METERS: 0.85,
  COMMERCIAL_AWNING_THICKNESS_METERS: 0.22,
  COMMERCIAL_AWNING_MIN_EDGE_METERS: 3.0,
  PARAPET_COPING_OVERHANG_METERS: 0.14,
  PARAPET_COPING_HEIGHT_METERS: 0.16,
  CONDO_PENTHOUSE_MIN_AREA_SQM: 280,
  CONDO_PENTHOUSE_HEIGHT_MIN: 3.4,
  CONDO_PENTHOUSE_HEIGHT_MAX: 5.2,
  CONDO_LOBBY_BAND_FRACTION: 0.22,
  CONDO_UPPER_TIER_HEIGHT_METERS: 1.8,
  CONDO_WATER_TANK_SIDES: 8,
  CONDO_WATER_TANK_RADIUS_MIN: 1.2,
  CONDO_WATER_TANK_RADIUS_MAX: 1.9,
  CONDO_WATER_TANK_HEIGHT_MIN: 2.4,
  CONDO_WATER_TANK_HEIGHT_MAX: 3.6,
  CONDO_TANK_COUNT: 2,
  MALL_MECH_MIN_AREA_SQM: 450,
  MALL_MECH_SOLAR_AVOID_AREA_SQM: 20_000,
  MALL_MECH_EDGE_MIN_METERS: 5.0,
  MALL_MECH_EDGE_MAX_METERS: 18.0,
  MALL_MECH_UNIT_MIN_HALF_METERS: 1.4,
  MALL_MECH_UNIT_MAX_HALF_METERS: 3.2,
  MALL_MECH_BULKHEAD_MIN_HALF_METERS: 2.4,
  MALL_MECH_BULKHEAD_MAX_HALF_METERS: 4.4,
  MALL_MECH_BULKHEAD_HEIGHT_MIN: 3.0,
  MALL_MECH_BULKHEAD_HEIGHT_MAX: 4.8,
  MALL_MECH_CHILLER_HEIGHT_MIN: 1.6,
  MALL_MECH_CHILLER_HEIGHT_MAX: 2.6,
  MALL_MECH_VENT_HALF_METERS: 0.7,
  MALL_MECH_VENT_HEIGHT_MIN: 1.4,
  MALL_MECH_VENT_HEIGHT_MAX: 2.4,
  MALL_MECH_MAX_CLUSTERS: 9,
  MALL_MECH_MIN_CLUSTERS: 2,
  HOUSE_TINT_LUMINANCE_SWING: 0.05,
  HOUSE_TINT_WARM_SWING: 0.03,
  WALLS_BUMP_SCALE: 0.28,
  WALLS_ROUGHNESS_MULTIPLIER: 1.0,
  PITCHED_ROOFS_BUMP_SCALE: 0.35,
  PITCHED_ROOFS_ROUGHNESS_MULTIPLIER: 1.0,
  PILOT_PASS3_2_TRIANGLE_BUDGET: 650_000,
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
  FLAT_ROOFS_ROUGHNESS: 0.86,
  FLAT_ROOFS_METALNESS: 0.04,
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

/** Pass 4 time-of-day, atmosphere, shadow, vegetation and water constants. */
export const TIME_OF_DAY_MIN_HOURS = 5.5;
export const TIME_OF_DAY_MAX_HOURS = 19.5;
export const TIME_OF_DAY_DEFAULT_HOURS = 9.5;
export const TIME_OF_DAY_PRESETS: readonly TimeOfDayPreset[] = [
  { id: "morning", label: "Morning", hours: 7.5 },
  { id: "midday", label: "Midday", hours: 12.5 },
  { id: "golden", label: "Golden Hour", hours: 17.25 },
  { id: "twilight", label: "Twilight", hours: 18.6 },
];
export const TIME_OF_DAY_EVENT = "sandbox:time-of-day";
export const TIME_OF_DAY_PRESET_TOLERANCE_HOURS = 0.01;
export const PHILIPPINE_LATITUDE_DEG = 14.4328;
export const SOLAR_NOON_HOURS = 12.0;
export const MIN_SUN_Y = 0.05;
export const SHADOW_CONSTANTS = {
  mapSize: 2048,
  frustumHalfExtent: 420,
  cameraNear: 20,
  cameraFar: 1800,
  sunDistance: 750,
  bias: -0.0005,
  normalBias: 0.08,
} as const;
export const SHADOW_REFOCUS_DISTANCE_METERS = 8.0;
export const VEGETATION_CONSTANTS = {
  ROOT_ANCHOR_SINK_METERS: 0.35,
  MIN_TREE_HEIGHT: 2.0,
  MAX_TREE_HEIGHT: 22.0,
  MIN_CANOPY_RADIUS: 1.0,
  MAX_CANOPY_RADIUS: 10.0,
  MAX_TEMPLATE_TRIANGLES: 96,
} as const;
export const WATER_CONSTANTS = {
  SURFACE_OFFSET_METERS: 0.18,
  RIPPLE_SPEED: 0.65,
  RIPPLE_SCALE: 0.14,
} as const;
export const SKY_DOME_RADIUS_METERS = 4200;
export const SKY_DOME_SEGMENTS = { width: 32, height: 16 } as const;
export const FIXTURE_PASS4_DRAW_CALL_BUDGET = 10;
export const PILOT_PASS4_TRIANGLE_BUDGET = 950_000;
export const PILOT_PASS4_1_TRIANGLE_BUDGET = 1_450_000;

/** Pass 4.3 roads, landmarks, sway and budget constants. */
export const ROAD_RENDER_CONSTANTS = {
  SURFACE_LIFT_METERS: 0.02,
  CROSSWALK_LIFT_METERS: 0.035,
  PARKING_LIFT_METERS: 0.045,
  SIDEWALK_WIDTH_METERS: 2.2,
  SIDEWALK_HEIGHT_METERS: 0.16,
  MEDIAN_WIDTH_METERS: 1.2,
  MEDIAN_HEIGHT_METERS: 0.18,
  CROSSWALK_BAR_WIDTH_METERS: 0.45,
  CROSSWALK_BAR_SPACING_METERS: 0.92,
  CROSSWALK_BAR_INSET_METERS: 0.35,
  PARKING_STALL_WIDTH_METERS: 5.6,
  PARKING_STALL_DEPTH_METERS: 5.2,
  ROAD_TEXTURE_WIDTH_PX: 128,
  ROAD_TEXTURE_HEIGHT_PX: 512,
  ROAD_TEXTURE_ANISOTROPY: 8,
  ROAD_TILE_LENGTH_METERS: {
    arterial_4lane: 12.0,
    collector_2lane: 10.0,
    local_2lane: 8.0,
  },
  POLYGON_OFFSET_FACTOR: -2,
  POLYGON_OFFSET_UNITS: -2,
  SURFACE_ROUGHNESS: 1.0,
  SIDEWALK_ROUGHNESS: 0.92,
  CROSSWALK_ROUGHNESS: 0.82,
  PARKING_ROUGHNESS: 1.0,
  MiterLimit: 2.0,
  MIN_SEGMENT_METERS: 0.05,
  CROSSWALK_MIN_BAR_COUNT: 1,
} as const;

export const CANOPY_SWAY_CONSTANTS = {
  MAX_SWAY_METERS: 0.24,
  LOCAL_AMPLITUDE: 0.024,
  HEIGHT_WEIGHT_START: 0.22,
  HEIGHT_WEIGHT_END: 0.9,
  FREQUENCY_PRIMARY: 1.15,
  FREQUENCY_SECONDARY: 0.73,
  PHASE_SCALE_X: 0.071,
  PHASE_SCALE_Z: 0.113,
  AMPLITUDE: 0.015,
} as const;

export const LANDMARK_V2_CONSTANTS = {
  CANOPY_WIDTH_METERS: 16.0,
  CANOPY_DEPTH_METERS: 9.0,
  CANOPY_CLEARANCE_METERS: 4.8,
  CANOPY_DECK_HEIGHT_METERS: 0.62,
  CANOPY_ROOF_HEIGHT_METERS: 0.32,
  CANOPY_COLUMN_SIZE_METERS: 0.46,
  CANOPY_COLUMN_INSET_X_METERS: 5.6,
  CANOPY_COLUMN_INSET_Z_METERS: 3.2,
  CANOPY_PLINTH_HEIGHT_METERS: 0.16,
  COURT_LENGTH_METERS: 28.0,
  COURT_WIDTH_METERS: 16.0,
  COURT_SLAB_HEIGHT_METERS: 0.2,
  COURT_EAVE_HEIGHT_METERS: 5.2,
  COURT_ARCH_RISE_METERS: 2.6,
  COURT_ROOF_OVERHANG_METERS: 0.6,
  COURT_ARCH_SEGMENTS: 6,
  COURT_ROOF_LENGTH_SEGMENTS: 2,
  COURT_COLUMN_SIZE_METERS: 0.26,
  COURT_COLUMN_BAYS: 4,
  COURT_COLUMN_INSET_Z_METERS: 7.2,
  COURT_LINE_WIDTH_METERS: 0.18,
  COURT_LINE_OFFSET_X_METERS: 12.2,
  COURT_LINE_OFFSET_Z_METERS: 6.2,
} as const;

export const PILOT_PASS4_3_DRAW_CALL_BUDGET = 72;
export const PILOT_PASS4_3_TRIANGLE_BUDGET = 2_200_000;
export const FIXTURE_PASS4_3_DRAW_CALL_BUDGET = 12;

/** Pass 4.4 street props, live traffic, signage, dusk glow and clouds. */
export const PILOT_PASS4_4_DRAW_CALL_BUDGET = 90;
export const PILOT_PASS4_4_TRIANGLE_BUDGET = 2_250_000;
export const FIXTURE_PASS4_4_DRAW_CALL_BUDGET = 14;
export const TRAFFIC_SIGNAL_CYCLE_SECONDS = 24.0;
export const TRAFFIC_SIGNAL_GREEN_SECONDS = 10.0;
export const TRAFFIC_SIGNAL_AMBER_SECONDS = 2.5;
export const TRAFFIC_SIGNAL_RED_SECONDS = 11.5;
export const TRAFFIC_MAX_VEHICLES = 240;
export const TRAFFIC_MIN_HEADWAY_METERS = 9.0;
export const TRAFFIC_MIN_LANE_LENGTH_METERS = 35.0;
export const TRAFFIC_STOP_LOOKAHEAD_METERS = 18.0;
export const TRAFFIC_INTERSECTION_MATCH_RADIUS_METERS = 18.0;
export const CLOUD_LAYER_HEIGHT_METERS = 520;
export const CLOUD_DRIFT_SPEED = 0.008;
export const CLOUD_DOME_RADIUS_METERS = 3800;
export const CLOUD_DOME_SEGMENTS = { width: 64, height: 14 } as const;
export const CLOUD_DOME_FLATTEN = 0.05;
export const DUSK_FACTOR_START_HOURS = 16.0;
export const DUSK_GOLDEN_HOURS = 17.25;
export const DUSK_GOLDEN_FACTOR = 0.48;
export const DUSK_TWILIGHT_HOURS = 18.6;
export const DUSK_TWILIGHT_FACTOR = 1.0;
export const WINDOW_GLOW_GOLDEN_INTENSITY = 0.35;
export const WINDOW_GLOW_TWILIGHT_INTENSITY = 0.85;
export const STREETLIGHT_HEIGHT_METERS = 8.6;
export const STREETLIGHT_ARM_REACH_METERS = 2.8;
export const STREETLIGHT_POOL_OPACITY = 0.42;
export const STREETLIGHT_POOL_SIZE_METERS = 7.6;
export const TRAFFIC_LIGHT_HEIGHT_METERS = 6.8;
export const TRAFFIC_LIGHT_ARM_REACH_METERS = 4.2;
export const UTILITY_POLE_MAX_CABLE_SPAN_METERS = 65.0;
export const UTILITY_POLE_CABLE_SAG_RATIO = 0.035;
export const UTILITY_POLE_CABLE_MIN_SAG_METERS = 0.25;
export const UTILITY_POLE_CABLE_MAX_SAG_METERS = 1.4;
export const UTILITY_POLE_CABLE_SEGMENTS = 8;
export const SIGN_FASCIA_ELEVATION_METERS = 3.35;
export const SIGN_BLADE_ELEVATION_METERS = 3.65;
export const SIGN_FASCIA_DEFAULT_WIDTH_METERS = 4.2;
export const SIGN_BLADE_DEFAULT_WIDTH_METERS = 0.95;
export const SIGN_FASCIA_HEIGHT_METERS = 0.86;
export const SIGN_BLADE_HEIGHT_METERS = 1.3;
export const BILLBOARD_DEFAULT_WIDTH_METERS = 8.0;
export const BILLBOARD_HEIGHT_METERS = 4.5;
export const BILLBOARD_BASE_HEIGHT_METERS = 4.0;
export const SIGN_ATLAS_SIZE = { width: 1024, height: 512, columns: 4, rows: 4 } as const;
export const BILLBOARD_ATLAS_SIZE = { width: 1024, height: 512, columns: 2, rows: 2 } as const;
export const SIGN_EMISSIVE_DAY_INTENSITY = 0.0;
export const SIGN_EMISSIVE_DUSK_INTENSITY = 0.9;
export const BILLBOARD_EMISSIVE_DUSK_INTENSITY = 0.85;

/** Pass 5 dual camera controller, layer toggles and telemetry drawer. */
export const TELEMETRY_EXPANDED_EVENT = "sandbox:telemetry-expanded";
export const CAMERA_CONTROLLER_CONSTANTS = {
  FREE_FLY_BASE_SPEED_MPS: 55,
  FREE_FLY_BOOST_MULTIPLIER: 2.6,
  FREE_FLY_VERTICAL_SPEED_MPS: 32,
  FREE_FLY_LOOK_SENSITIVITY: 0.0032,
  FREE_FLY_MIN_PITCH_RAD: -1.42,
  FREE_FLY_MAX_PITCH_RAD: 1.42,
  GROUND_CLEARANCE_METERS: 3.0,
  MAX_ALTITUDE_METERS: 1600,
  FLY_TO_DURATION_MS: 950,
  ORBIT_HANDOFF_LOOK_DISTANCE: 180,
  WORLD_BOUNDS_MARGIN_METERS: 450,
  ORBIT_MIN_HANDOFF_DISTANCE_METERS: 40,
  ORBIT_MAX_HANDOFF_DISTANCE_METERS: 450,
  MAX_STEP_SECONDS: 0.1,
  MIN_HORIZONTAL_LOOK_LENGTH: 0.001,
  GROUND_PROJECTION_PROBES: 8,
} as const;

export const PILOT_PASS5_DRAW_CALL_BUDGET = 90;
export const PILOT_PASS5_TRIANGLE_BUDGET = 2_250_000;
export const FIXTURE_PASS5_DRAW_CALL_BUDGET = 14;

export const DEFAULT_LAYER_VISIBILITY: LayerVisibility = {
  buildings: true,
  roads: true,
  trees: true,
  water: true,
  props: true,
  traffic: true,
  clouds: true,
  shadows: true,
};

export const PILOT_LANDMARK_PRESETS: readonly LandmarkPreset[] = [
  {
    id: "overview",
    label: "Overview",
    hotkey: "1",
    position: [620, 360, 640],
    target: [-40, 20, 0],
    description: "Wide scenic oblique over SM Southmall, SMDC South Residences, Pilar Village and rain-tree groves.",
  },
  {
    id: "sm_southmall",
    label: "SM Southmall",
    hotkey: "2",
    position: [430, 130, 210],
    target: [250, 14, -10],
    description: "Crisp oblique of SM Southmall's solar roof, HVAC boxes, entrance arcade and marked parking apron.",
  },
  {
    id: "south_residences",
    label: "South Residences",
    hotkey: "3",
    position: [400, 90, 420],
    target: [130, 30, 175],
    description: "Mid-level view of the bright grid-mullioned SMDC condo towers, balconies, penthouses and dusk window glow.",
  },
  {
    id: "alabang_zapote",
    label: "Alabang-Zapote",
    hotkey: "4",
    position: [-346, 48, -547],
    target: [-130, 18, -425],
    description: "Street-corridor view down the 4-lane arterial with moving traffic, signals, crosswalks, poles and warehouses.",
  },
  {
    id: "bf_resort",
    label: "BF Resort",
    hotkey: "5",
    position: [-180, 110, 640],
    target: [-540, 10, 420],
    description: "Neighborhood rooftop angle over pastel Filipino houses, mixed roofs, subdivision streets and rain-tree groves.",
  },
  {
    id: "creek_groves",
    label: "Creek & Groves",
    hotkey: "6",
    position: [120, 60, 160],
    target: [-160, 6, 40],
    description: "Scenic low oblique centered on a carved Las Piñas creek corridor with reflective water and dense banks.",
  },
];

export const FIXTURE_LANDMARK_PRESETS: readonly LandmarkPreset[] = [
  {
    id: "fixture_overview",
    label: "Overview",
    hotkey: "1",
    position: [380, 420, 520],
    target: [0, 0, 0],
    description: "Wide view of the deterministic one-chunk dev fixture.",
  },
  {
    id: "fixture_creek",
    label: "Fixture Creek",
    hotkey: "2",
    position: [90, 55, 120],
    target: [0, 4, 0],
    description: "Close oblique of the fixture creek channel, trees and sample buildings.",
  },
];

export type BuildingArchetypeBandIndex = 0 | 1 | 2 | 3;

export const ARCHETYPE_BAND_INDEX: Readonly<Record<BuildingArchetype, BuildingArchetypeBandIndex>> = {
  residential_house: 0,
  commercial_strip: 1,
  commercial_large: 2,
  midrise_condo: 3,
};
