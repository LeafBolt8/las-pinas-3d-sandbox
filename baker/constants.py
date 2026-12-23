"""Named constants for the Las Piñas geospatial baker. No magic numbers elsewhere."""

from __future__ import annotations

import math

# ---------------------------------------------------------------------------
# Schema and exit codes
# ---------------------------------------------------------------------------
SCHEMA_VERSION = "1.0.0"
MANIFEST_VERSION = 1
EXIT_OK = 0
EXIT_DATA_ERROR = 1
EXIT_CLI_ERROR = 2

REGION_ID_PATTERN = r"^[a-z0-9-]+$"
CHUNK_ID_TEMPLATE = "c_{gx}_{gz}"

# ---------------------------------------------------------------------------
# Coordinate contract (mirrors src/lib/geo/projection.ts)
# ---------------------------------------------------------------------------
METERS_PER_DEG_LAT = 111_320.0
PILOT_ORIGIN_LAT = 14.4328
PILOT_ORIGIN_LON = 121.0085
DEFAULT_CHUNK_SIZE_METERS = 500.0
ELEVATION_GRID_SIZE = 33
CHUNK_IMAGE_SIZE_PX = 1024
SATELLITE_ZOOM = 18
TERRARIUM_ZOOM = 15
SATELLITE_JPEG_QUALITY = 82
MAX_MERCATOR_LAT = 85.05112878
WEB_MERCATOR_TILE_PX = 256.0

# Pilot bounding box (1.5 km x 1.5 km centered on the origin).
PILOT_BOUNDS = {
    "min_lat": 14.42606,
    "max_lat": 14.43954,
    "min_lon": 121.00154,
    "max_lon": 121.01546,
}

# ---------------------------------------------------------------------------
# Atomic persistence
# ---------------------------------------------------------------------------
ATOMIC_RENAME_MAX_RETRIES = 5
ATOMIC_RENAME_BACKOFF_SECONDS = 0.05

# ---------------------------------------------------------------------------
# Network (free public endpoints only)
# ---------------------------------------------------------------------------
HTTP_TIMEOUT_SECONDS = 90
HTTP_MAX_RETRIES = 2
HTTP_BACKOFF_SECONDS = 1.5
HTTP_USER_AGENT = (
    "las-pinas-3d-sandbox-baker/1.0 (offline local bake; polite cached client)"
)
ESRI_TILE_URL_TEMPLATE = (
    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
)
TERRARIUM_TILE_URL_TEMPLATE = (
    "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
)
OVERPASS_ENDPOINTS = (
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
)
OVERPASS_TIMEOUT_SECONDS = 60

# Optional Overture Maps GeoParquet path through duckdb.
OVERTURE_STAC_CATALOG_URL = "https://stac.overturemaps.org/catalog.json"
OVERTURE_S3_BUILDING_TEMPLATE = (
    "s3://overturemaps-us-west-2/release/{release}/theme=buildings/type=building/*.parquet"
)
OVERTURE_AZURE_BUILDING_TEMPLATE = (
    "https://overturemapswestus2.blob.core.windows.net/release/{release}/"
    "theme=buildings/type=building/*.parquet"
)
OVERTURE_S3_REGION = "us-west-2"
OVERTURE_BBOX_CACHE_DECIMALS = 6
OVERTURE_IOU_THRESHOLD = 0.25
OVERTURE_ROOF_SHAPE_MAP = {
    "gabled": "gabled",
    "hipped": "hipped",
}

# ---------------------------------------------------------------------------
# Elevation
# ---------------------------------------------------------------------------
TERRARIUM_OFFSET = 32768.0
ELEVATION_DATUM_PERCENTILE = 5.0
ELEVATION_DECIMALS = 2
ELEVATION_DATUM_DECIMALS = 1
TILE_FETCH_MARGIN = 1
# Urban bare-earth DEM smoothing (removes SRTM/ALOS roof and canopy wobbles).
TERRAIN_OUTLIER_LOW_PCT = 5.0
TERRAIN_OUTLIER_HIGH_PCT = 95.0
TERRAIN_OUTLIER_MARGIN_METERS = 1.5
TERRAIN_SMOOTH_SIGMA_METERS = 55.0
# Flat pad leveling beneath malls, schools and large warehouse footprints.
TERRAIN_PAD_MIN_AREA_SQM = 1200.0
TERRAIN_PAD_BLEND_METERS = 28.0

# ---------------------------------------------------------------------------
# Imagery
# ---------------------------------------------------------------------------
SATELLITE_RESAMPLE = "LANCZOS"
ROOF_SAMPLE_INSET_METERS = 1.2
ROOF_SAMPLE_MAX_POINTS = 512
ROOF_SAMPLE_TARGET_POINTS = 24
ROOF_SHADOW_MIN_LUMA = 35.0
ROOF_SHADOW_MAX_LUMA = 235.0
ROOF_SHADOW_MIN_SUM = 95.0
DEFAULT_ROOF_RGB = (168, 98, 82)

# ---------------------------------------------------------------------------
# Las Piñas 8-color stucco/concrete wall palette
# ---------------------------------------------------------------------------
WALL_PALETTE_NAMES = (
    "stucco_cream",
    "stucco_white",
    "stucco_beige",
    "stucco_peach",
    "stucco_mint",
    "concrete_grey",
    "concrete_warm",
    "commercial_terracotta",
)
WALL_PALETTE = (
    (232, 224, 206),
    (238, 238, 232),
    (214, 198, 172),
    (226, 196, 168),
    (198, 214, 202),
    (176, 178, 176),
    (190, 182, 170),
    (186, 122, 96),
)

# Crisp light Manila condo/concrete tones (no dark brown towers).
CONDO_WALL_PALETTE_RGB = (
    (238, 238, 232),
    (232, 226, 212),
    (214, 216, 214),
    (242, 238, 228),
)

# ---------------------------------------------------------------------------
# Building archetypes, height fallbacks and classification
# ---------------------------------------------------------------------------
ARCHETYPE_RESIDENTIAL_HOUSE = "residential_house"
ARCHETYPE_COMMERCIAL_STRIP = "commercial_strip"
ARCHETYPE_COMMERCIAL_LARGE = "commercial_large"
ARCHETYPE_MIDRISE_CONDO = "midrise_condo"

# Each tuple is (area upper bound in m2, exclusive, height in meters).
HEIGHT_FALLBACKS = {
    ARCHETYPE_RESIDENTIAL_HOUSE: ((80.0, 4.5), (200.0, 6.0), (math.inf, 7.5)),
    ARCHETYPE_COMMERCIAL_STRIP: ((150.0, 4.5), (400.0, 6.5), (math.inf, 9.0)),
    ARCHETYPE_COMMERCIAL_LARGE: ((1500.0, 9.0), (5000.0, 12.0), (math.inf, 18.0)),
    ARCHETYPE_MIDRISE_CONDO: ((600.0, 21.0), (1200.0, 30.0), (math.inf, 42.0)),
}

DEFAULT_ROOF_STYLES = {
    ARCHETYPE_RESIDENTIAL_HOUSE: "gabled",
    ARCHETYPE_COMMERCIAL_STRIP: "flat_satellite",
    ARCHETYPE_COMMERCIAL_LARGE: "flat_satellite",
    ARCHETYPE_MIDRISE_CONDO: "flat_parapet",
}

ROOF_PITCH_DEGREES = {
    "gabled": 28.0,
    "hipped": 22.0,
    "flat_parapet": 0.0,
    "flat_satellite": 0.0,
}

STORY_HEIGHT_METERS = 3.1
MIN_BUILDING_AREA_M2 = 8.0
POLYGON_SIMPLIFY_TOLERANCE_M = 0.15
HEIGHT_VARIATION_MIN = 0.92
HEIGHT_VARIATION_MAX = 1.08
HEIGHT_ROUNDING_METERS = 0.5

NEAR_PRIMARY_ROAD_METERS = 45.0
MIDRISE_MIN_HEIGHT_METERS = 18.0
MIDRISE_MIN_LEVELS = 5
COMMERCIAL_LARGE_MIN_AREA_M2 = 900.0
COMMERCIAL_LARGE_MALL_MIN_AREA_M2 = 5000.0
COMMERCIAL_STRIP_MIN_AREA_M2 = 45.0
HIPPED_ROOF_HASH_MODULUS = 5
# Large non-residential footprints and hero mall height rules.
LARGE_NON_RESIDENTIAL_AREA_SQM = 400.0
MALL_MIN_AREA_SQM = 10_000.0
MALL_DEFAULT_HEIGHT_METERS = 18.0
MALL_DEFAULT_STORIES = 4
MALL_MIN_HEIGHT_METERS = 16.0
MALL_MAX_HEIGHT_METERS = 22.0
MALL_NAME_TOKENS = ("southmall", "mall")
WAREHOUSE_MIN_HEIGHT_METERS = 7.5
WAREHOUSE_MAX_HEIGHT_METERS = 11.5

RESIDENTIAL_BUILDING_TAGS = frozenset(
    {
        "house",
        "detached",
        "semidetached_house",
        "terrace",
        "bungalow",
        "residential",
        "hut",
        "shed",
        "garage",
        "garages",
        "roof",
        "kiosk",
        "yes",
    }
)
MIDRISE_BUILDING_TAGS = frozenset(
    {"apartments", "condominium", "dormitory", "hotel", "residential"}
)
COMMERCIAL_BUILDING_TAGS = frozenset(
    {
        "commercial",
        "retail",
        "office",
        "shop",
        "supermarket",
        "mall",
        "department_store",
        "wholesale",
        "mixed_use",
    }
)
INDUSTRIAL_BUILDING_TAGS = frozenset({"industrial", "warehouse", "factory", "hangar"})
ROAD_CLASSES_FOR_PROXIMITY = frozenset({"trunk", "primary", "secondary", "tertiary"})

# ---------------------------------------------------------------------------
# Water
# ---------------------------------------------------------------------------
WATERWAY_BUFFER_WIDTHS = {
    "river": 14.0,
    "canal": 8.0,
    "stream": 5.0,
    "drain": 3.0,
}
WATER_LEVEL_BELOW_BANK_METERS = 0.35
MIN_WATER_POLYGON_AREA_M2 = 2.0
# Pass 4.1: carved creek channels so water surfaces sit visibly above the bed.
CREEK_CARVE_DEPTH_METERS = 1.35
CREEK_CARVE_BANK_BLEND_METERS = 12.0
WATER_SURFACE_ABOVE_BED_METERS = 0.55
WATER_VISIBLE_CLEARANCE_METERS = 0.20
WATER_BANK_CLEARANCE_METERS = 0.20
WATER_CARVED_MIN_RELIEF_METERS = 0.20
WATER_BANK_PROBE_MARGIN_METERS = 4.0

# ---------------------------------------------------------------------------
# Vegetation
# ---------------------------------------------------------------------------
MAX_TREES_PER_CHUNK = 2200
EXG_MIN = 18.0
GREEN_RATIO_MIN = 0.36
CANOPY_LUMA_MIN = 25.0
CANOPY_LUMA_MAX = 200.0
CANOPY_BLOCK_PX = 8
CANOPY_BLOCK_FRACTION_MIN = 0.5
CANOPY_DOWNSAMPLE_TARGET_PX = 256
ROAD_EXCLUSION_BUFFER_METERS = 7.0
BUILDING_EXCLUSION_BUFFER_METERS = 1.0
WATER_EXCLUSION_BUFFER_METERS = 1.5
TREE_RADIUS_MIN_METERS = 1.6
TREE_RADIUS_MAX_METERS = 6.5
TREE_RADIUS_AREA_FACTOR = 1.15
BROADLEAF_HEIGHT_FACTOR = 2.35
BROADLEAF_HEIGHT_JITTER_METERS = 2.0
BROADLEAF_HEIGHT_MIN_METERS = 5.5
BROADLEAF_HEIGHT_MAX_METERS = 16.0
PALM_HASH_MODULUS = 5
PALM_RADIUS_SCALE = 0.6
PALM_RADIUS_MIN_METERS = 1.8
PALM_RADIUS_MAX_METERS = 3.2
PALM_HEIGHT_BASE_METERS = 7.0
PALM_HEIGHT_JITTER_METERS = 4.0
MANGROVE_WATER_DISTANCE_METERS = 18.0
MANGROVE_RADIUS_SCALE = 0.8
MANGROVE_HEIGHT_BASE_METERS = 4.5
MANGROVE_HEIGHT_JITTER_METERS = 3.5
CANOPY_RASTER_MIN_HEIGHT_METERS = 2.0
CANOPY_RASTER_METERS_PER_LEVEL = 0.85
CANOPY_RASTER_RADIUS_MIN_METERS = 2.0
CANOPY_RASTER_RADIUS_MAX_METERS = 6.0
# Pass 4.1: textured canopy mask separates real tropical groves from flat bright grass.
CANOPY_MIN_LUMINANCE = 16.0
CANOPY_MAX_LUMINANCE = 148.0
CANOPY_TEXTURE_MIN_STD = 11.5
CANOPY_TEXTURE_RADIUS_PX = 2
CANOPY_DARK_DENSE_MAX_LUMINANCE = 85.0
CANOPY_DARK_GREEN_RATIO_MIN = 0.355
CANOPY_DARK_EXG_MIN = 8.0
CANOPY_FLAT_GRASS_MIN_LUMINANCE = 118.0
CANOPY_FLAT_GRASS_MAX_STD = 14.0
# Pass 4.1: natural density-clumped grove placement.
CANOPY_DENSITY_BLUR_METERS = 12.0
CANOPY_CANDIDATE_STRIDE_METERS = 2.6
CANOPY_MIN_DENSITY = 0.14
CANOPY_EDGE_DENSITY_MIN = 0.18
CANOPY_GROVE_DENSITY_MIN = 0.45
CANOPY_GROVE_MIN_SPACING_METERS = 4.6
CANOPY_GROVE_MAX_SPACING_METERS = 6.2
CANOPY_EDGE_MIN_SPACING_METERS = 5.8
CANOPY_EDGE_MAX_SPACING_METERS = 6.8
CANOPY_SOLO_MIN_SPACING_METERS = 7.5
RIPARIAN_WATER_DISTANCE_METERS = 14.0
RIPARIAN_MIN_SPACING_METERS = 4.9
PALM_ROAD_BUFFER_METERS = 10.0
PALM_ROAD_EDGE_PROBABILITY = 0.18
PALM_GROVE_PROBABILITY = 0.04
PALM_EDGE_PROBABILITY = 0.12
PALM_SOLO_PROBABILITY = 0.25
GROVE_MATURE_TIER_MAX = 0.35
GROVE_MID_TIER_MAX = 0.80
GROVE_MATURE_HEIGHT_MIN = 9.5
GROVE_MATURE_HEIGHT_SPAN = 6.0
GROVE_MATURE_RADIUS_MIN = 4.2
GROVE_MATURE_RADIUS_SPAN = 2.4
GROVE_MID_HEIGHT_MIN = 5.5
GROVE_MID_HEIGHT_SPAN = 4.0
GROVE_MID_RADIUS_MIN = 2.8
GROVE_MID_RADIUS_SPAN = 1.8
GROVE_UNDERSTORY_HEIGHT_MIN = 4.0
GROVE_UNDERSTORY_HEIGHT_SPAN = 2.5
GROVE_UNDERSTORY_RADIUS_MIN = 2.2
GROVE_UNDERSTORY_RADIUS_SPAN = 1.2
EDGE_HEIGHT_MIN = 5.5
EDGE_HEIGHT_SPAN = 5.5
EDGE_RADIUS_MIN = 2.4
EDGE_RADIUS_SPAN = 2.2
SOLO_HEIGHT_MIN = 5.5
SOLO_HEIGHT_SPAN = 4.5
SOLO_RADIUS_MIN = 2.4
SOLO_RADIUS_SPAN = 1.8
PALM_HEIGHT_BASE_METERS = 7.0
PALM_HEIGHT_JITTER_METERS = 4.5
PALM_RADIUS_MIN_METERS = 1.9
PALM_RADIUS_MAX_METERS = 3.2
MANGROVE_HEIGHT_BASE_METERS = 3.5
MANGROVE_HEIGHT_JITTER_METERS = 3.5
MANGROVE_RADIUS_MIN_METERS = 2.6
MANGROVE_RADIUS_MAX_METERS = 4.2

# ---------------------------------------------------------------------------
# Landmark presets (lat/lon inside the pilot bbox)
# ---------------------------------------------------------------------------
LANDMARK_PRESETS = (
    {
        "id": "sm-southmall",
        "name": "SM Southmall",
        "lat": 14.4352,
        "lon": 121.0106,
        "altitudeMeters": 420,
        "headingDeg": 25,
        "pitchDeg": 42,
    },
    {
        "id": "alabang-zapote-strip",
        "name": "Alabang-Zapote Commercial Strip",
        "lat": 14.4328,
        "lon": 121.0085,
        "altitudeMeters": 360,
        "headingDeg": 0,
        "pitchDeg": 50,
    },
    {
        "id": "bf-resort",
        "name": "BF Resort Subdivision",
        "lat": 14.4290,
        "lon": 121.0030,
        "altitudeMeters": 380,
        "headingDeg": 315,
        "pitchDeg": 45,
    },
    {
        "id": "talon-creek",
        "name": "Talon Creek",
        "lat": 14.4306,
        "lon": 121.0068,
        "altitudeMeters": 240,
        "headingDeg": 70,
        "pitchDeg": 38,
    },
)

# ---------------------------------------------------------------------------
# Pass 4.2 — Citywide Baker Standard V2: roads, intersections, props & metadata
# ---------------------------------------------------------------------------
# OSM highway class -> Las Piñas street cross-section, furniture rhythm and speed.
ROAD_SPECS = {
    "trunk": {
        "widthMeters": 18.0,
        "lanes": 4,
        "hasMedian": True,
        "hasSidewalk": True,
        "streetlightSpacingM": 32.0,
        "utilityPoleSpacingM": 38.0,
        "speedLimitMps": 13.9,
    },
    "primary": {
        "widthMeters": 18.0,
        "lanes": 4,
        "hasMedian": True,
        "hasSidewalk": True,
        "streetlightSpacingM": 32.0,
        "utilityPoleSpacingM": 38.0,
        "speedLimitMps": 13.9,
    },
    "secondary": {
        "widthMeters": 13.0,
        "lanes": 4,
        "hasMedian": False,
        "hasSidewalk": True,
        "streetlightSpacingM": 34.0,
        "utilityPoleSpacingM": 42.0,
        "speedLimitMps": 11.1,
    },
    "tertiary": {
        "widthMeters": 9.5,
        "lanes": 2,
        "hasMedian": False,
        "hasSidewalk": True,
        "streetlightSpacingM": 36.0,
        "utilityPoleSpacingM": 46.0,
        "speedLimitMps": 9.7,
    },
    "unclassified": {
        "widthMeters": 6.4,
        "lanes": 2,
        "hasMedian": False,
        "hasSidewalk": False,
        "streetlightSpacingM": 45.0,
        "utilityPoleSpacingM": 58.0,
        "speedLimitMps": 6.9,
    },
    "residential": {
        "widthMeters": 6.4,
        "lanes": 2,
        "hasMedian": False,
        "hasSidewalk": False,
        "streetlightSpacingM": 45.0,
        "utilityPoleSpacingM": 58.0,
        "speedLimitMps": 6.9,
    },
    "service": {
        "widthMeters": 4.6,
        "lanes": 2,
        "hasMedian": False,
        "hasSidewalk": False,
        "streetlightSpacingM": 0.0,
        "utilityPoleSpacingM": 0.0,
        "speedLimitMps": 4.2,
    },
    "living_street": {
        "widthMeters": 4.6,
        "lanes": 2,
        "hasMedian": False,
        "hasSidewalk": False,
        "streetlightSpacingM": 0.0,
        "utilityPoleSpacingM": 0.0,
        "speedLimitMps": 4.2,
    },
}
ROAD_CLASS_ALIASES = {
    "trunk_link": "trunk",
    "primary_link": "primary",
    "secondary_link": "secondary",
    "tertiary_link": "tertiary",
    "unclassified": "residential",
}
ROAD_LINK_CLASSES = frozenset({"trunk_link", "primary_link", "secondary_link", "tertiary_link"})
ROAD_PARSE_CLASSES = frozenset(
    {
        "trunk",
        "primary",
        "secondary",
        "tertiary",
        "unclassified",
        "residential",
        "service",
        "living_street",
    }
)
ROAD_MAJOR_CLASSES = frozenset({"trunk", "primary", "secondary", "tertiary"})
ROAD_SIGNAL_MIN_CLASSES = frozenset({"primary", "secondary", "tertiary"})
ROAD_SURFACE_OFFSET_METERS = 0.06
ROAD_SIMPLIFY_TOLERANCE_M = 0.5
ROAD_MIN_SEGMENT_METERS = 0.5
ROAD_INTERSECTION_MERGE_METERS = 18.0
ROAD_CROSSWALK_OFFSET_METERS = 1.6
ROAD_CROSSWALK_WIDTH_METERS = 3.4
ROAD_CROSSWALK_EXTRA_LENGTH_METERS = 2.0
ROAD_TRAFFIC_LANE_MIN_CLASSES = frozenset({"trunk", "primary", "secondary", "tertiary"})
ROAD_LANE_COORD_DECIMALS = 2
ROAD_LANE_RIGHT_VECTOR_SIGN = 1
PARKING_APRON_SETBACK_METERS = 8.0
PARKING_APRON_MIN_BUILDING_AREA_M2 = 2500.0
PARKING_MIN_AREA_M2 = 40.0
PARKING_STALL_WIDTH_METERS = 2.6
PARKING_STALL_DEPTH_METERS = 5.0
PARKING_ROW_SPACING_METERS = 12.0

# Props: deterministic, collision-free street furniture, parked cars and signage.
PROP_BUILDING_CLEARANCE_METERS = 0.8
PROP_WATER_CLEARANCE_METERS = 0.3
STREETLIGHT_SIDEWALK_OFFSET_METERS = 0.9
UTILITY_POLE_SIDEWALK_OFFSET_METERS = 1.2
UTILITY_POLE_STREETLIGHT_MIN_GAP_METERS = 2.5
UTILITY_POLE_SIDE = 1
TRAFFIC_LIGHT_CORNER_OFFSET_METERS = 1.3
PARKED_CAR_SPACING_METERS = 6.2
PARKED_CAR_LENGTH_METERS = 4.5
PARKED_CAR_WIDTH_METERS = 1.9
PARKED_CAR_OCCUPANCY_MIN = 0.55
PARKED_CAR_OCCUPANCY_MAX = 0.80
PARKED_CAR_VARIANTS = ("sedan", "suv_van", "pickup", "truck_small")
PARKED_CAR_COLORS = ("white", "silver", "dark_gray", "black", "red", "blue", "maroon")
PARKED_CAR_VARIANT_WEIGHTS = (0.42, 0.28, 0.18, 0.12)
PARKED_CAR_COLOR_WEIGHTS = (0.24, 0.22, 0.18, 0.14, 0.09, 0.08, 0.05)
PARKED_CAR_CURB_MIN_ROAD_WIDTH_M = 6.0
PARKED_CAR_CURB_SPACING_MULTIPLIER = 2.0
PARKED_CAR_CURB_SIDE_OFFSET_METERS = 0.4
PARKED_CAR_CURB_PROBABILITY = 0.35
FRONT_APRON_OCCUPANCY = 0.62
MAX_PARKED_CARS_PER_CHUNK = 1500
MAX_PARKED_CARS_PER_AREA = 300
BILLBOARD_MAX_PER_CHUNK = 10
STREETLIGHT_RESIDENTIAL_SIGNAL_PROBABILITY = 0.5
BILLBOARD_MIN_SPACING_METERS = 140.0
BILLBOARD_MAX_SPACING_METERS = 220.0
BILLBOARD_SETBACK_METERS = 3.5
STOREFRONT_SIGN_SPACING_METERS = 9.0
STOREFRONT_SIGN_SLOT_COUNT = 16
STOREFRONT_SIGN_BLADE_PROBABILITY = 0.35
GAS_MARKER_OFFSET_METERS = 0.9
PROP_KINDS = (
    "streetlight",
    "traffic_light",
    "utility_pole",
    "parked_car",
    "billboard",
    "storefront_sign",
    "covered_court",
    "gas_station_canopy",
)
PROP_COLLISION_KINDS = frozenset(
    {
        "streetlight",
        "traffic_light",
        "utility_pole",
        "parked_car",
        "billboard",
        "storefront_sign",
        "covered_court",
        "gas_station_canopy",
    }
)

# Authentic Filipino stucco house wall tones drawn from Las Piñas aerials.
PHILIPPINE_HOUSE_WALL_TONES = (
    ("warm_cream", (238, 228, 206)),
    ("off_white", (240, 238, 232)),
    ("butter_yellow", (238, 218, 150)),
    ("dusty_peach", (228, 188, 160)),
    ("pale_sage", (198, 214, 196)),
    ("soft_sky_gray", (188, 200, 206)),
    ("terracotta_stucco", (188, 126, 98)),
)
ROOF_VARIANTS = ("gabled", "hipped", "shed", "flat_deck", "warehouse_bay", "multi_wing")
ROOF_CONDITIONS = ("fresh", "weathered", "rusted")
ROOF_CONDITION_THRESHOLDS = {
    ARCHETYPE_RESIDENTIAL_HOUSE: (0.06, 0.30),
    ARCHETYPE_COMMERCIAL_STRIP: (0.15, 0.45),
    ARCHETYPE_COMMERCIAL_LARGE: (0.30, 0.65),
    ARCHETYPE_MIDRISE_CONDO: (0.02, 0.14),
}
WATER_TANK_FLAT_PROBABILITY = 0.45
WATER_TANK_MIDRISE_PROBABILITY = 0.55
WATER_TANK_OTHER_PROBABILITY = 0.05
SOLAR_HEATER_RESIDENTIAL_MIN_AREA_M2 = 100.0
SOLAR_HEATER_RESIDENTIAL_PROBABILITY = 0.08
SOLAR_HEATER_CONDO_PROBABILITY = 0.15
PERIMETER_FENCE_RESIDENTIAL_PROBABILITY = 0.65

# Pass 4.2 vegetation: avenue rain trees and sparse flame-tree accents.
AVENUE_TREE_SPACING_METERS = 16.0
AVENUE_TREE_SETBACK_MIN_METERS = 2.5
AVENUE_TREE_SETBACK_MAX_METERS = 5.0
AVENUE_TREE_HEIGHT_MIN_METERS = 9.0
AVENUE_TREE_HEIGHT_SPAN_METERS = 5.0
AVENUE_TREE_RADIUS_MIN_METERS = 4.4
AVENUE_TREE_RADIUS_SPAN_METERS = 2.2
AVENUE_TREE_ROAD_CLASSES = frozenset({"primary", "secondary", "tertiary"})
AVENUE_TREE_MAX_PER_CHUNK = 140
FLAME_TREE_GROVE_PROBABILITY = 0.032
FLAME_TREE_HEIGHT_MULTIPLIER = 0.86
FLAME_TREE_RADIUS_MULTIPLIER = 1.05
RAIN_TREE_RADIUS_MULTIPLIER = 1.18
TREE_SPECIES = (
    "rain_tree",
    "mango_narra",
    "coconut_palm",
    "royal_palm",
    "mangrove",
    "flame_tree",
)
TREE_SPECIES_RAIN_BOULEVARD_PROBABILITY = 0.82
TREE_SPECIES_RAIN_GROVE_PROBABILITY = 0.55
TREE_SPECIES_ROYAL_PALM_PROBABILITY = 0.30
AVENUE_TREE_RGB_BASE = (56, 112, 56)
AVENUE_TREE_RGB_VARIATION = 16

# Overpass cache file prefix for the separate roads/POIs query.
OVERPASS_ROADS_POIS_CACHE_PREFIX = "osm_roads_pois_"

# ---------------------------------------------------------------------------
# Structured output formatting
# ---------------------------------------------------------------------------
COORDINATE_DECIMALS = 2


def fallback_height_meters(archetype: str, area_m2: float) -> float:
    """Returns the table fallback height for an archetype and footprint area."""
    bands = HEIGHT_FALLBACKS[archetype]
    for upper_bound, height in bands:
        if area_m2 < upper_bound:
            return height
    return bands[-1][1]
