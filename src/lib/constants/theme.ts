/**
 * "Manila Glass HUD" semantic theme tokens.
 * This is the ONLY file in src/ that may contain CSS hex color literals.
 */

import type { LinearRgb, RgbTuple, WallTone } from "../../types/world";

export const HUD_THEME = {
  BG_HUD_SURFACE: "#0A1017",
  BG_HUD_ELEVATED: "#121C27",
  BG_HUD_CONTROL: "#223345",
  BORDER_SUBTLE: "#36506A",
  BORDER_ACTIVE: "#4DA3FF",
  TEXT_PRIMARY: "#F7FAFD",
  TEXT_SECONDARY: "#C9D9E9",
  TEXT_MUTED: "#9CB1C6",
  ACCENT_PRIMARY: "#3B9EFF",
  ACCENT_WARM: "#F5A623",
  STATUS_OK: "#34D399",
  STATUS_WARN: "#FBBF24",
  STATUS_ERROR: "#F87171",
} as const;

export type HudThemeToken = keyof typeof HUD_THEME;

const HUD_CSS_VAR_NAMES: Readonly<Record<HudThemeToken, string>> = {
  BG_HUD_SURFACE: "--hud-bg-surface",
  BG_HUD_ELEVATED: "--hud-bg-elevated",
  BG_HUD_CONTROL: "--hud-bg-control",
  BORDER_SUBTLE: "--hud-border-subtle",
  BORDER_ACTIVE: "--hud-border-active",
  TEXT_PRIMARY: "--hud-text-primary",
  TEXT_SECONDARY: "--hud-text-secondary",
  TEXT_MUTED: "--hud-text-muted",
  ACCENT_PRIMARY: "--hud-accent-primary",
  ACCENT_WARM: "--hud-accent-warm",
  STATUS_OK: "--hud-status-ok",
  STATUS_WARN: "--hud-status-warn",
  STATUS_ERROR: "--hud-status-error",
};

export const HUD_THEME_TOKENS: readonly HudThemeToken[] = Object.keys(
  HUD_THEME,
) as HudThemeToken[];

/** Writes every semantic HUD token onto the root element as a --hud-* custom property. */
export function applyHudTheme(root: HTMLElement): void {
  for (const token of HUD_THEME_TOKENS) {
    root.style.setProperty(HUD_CSS_VAR_NAMES[token], HUD_THEME[token]);
  }
}

/**
 * Scene colors owned only by this file. Pass 1 uses them for the flat sky
 * background and the two baseline lights. Later passes replace the sky with a
 * procedural dome and tune the sun per time of day.
 */
export const SCENE_COLORS = {
  skyBackground: "#B7CFE0",
  groundFallback: "#6F7D58",
  sunColor: "#FFF2D8",
  hemisphereSky: "#D6E8F7",
  hemisphereGround: "#55613F",
} as const;

/** Converts an sRGB 0..255 tuple into linear working-space channels. */
export function srgbTupleToLinear(tuple: RgbTuple): LinearRgb {
  const convert = (channel: number): number => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
  };
  return { r: convert(tuple[0]), g: convert(tuple[1]), b: convert(tuple[2]) };
}

/**
 * Pass 3 procedural building palette (numeric RGB tuples, never CSS hex).
 * The eight wall colors match the baked `wallRgb` palette in `baker/constants.py`.
 */
export const BUILDING_WALL_PALETTE: readonly (readonly [number, number, number])[] = [
  [232, 224, 206],
  [238, 238, 232],
  [214, 198, 172],
  [226, 196, 168],
  [198, 214, 202],
  [176, 178, 176],
  [190, 182, 170],
  [186, 122, 96],
];

/** Procedural facade atlas painting colors as numeric RGB tuples. */
export const FACADE_ATLAS_PALETTE = {
  stuccoBase: [232, 228, 218],
  stuccoLight: [246, 243, 236],
  stuccoShade: [208, 204, 194],
  slabBand: [184, 180, 170],
  windowGlass: [52, 66, 78],
  windowGlassLight: [106, 132, 152],
  windowFrame: [236, 234, 226],
  louver: [146, 148, 146],
  storefrontGlass: [46, 68, 84],
  storefrontReflection: [112, 152, 180],
  rollupShutter: [164, 168, 168],
  rollupShutterDark: [122, 126, 126],
  awning: [160, 68, 52],
  awningShade: [112, 46, 36],
  concreteBase: [226, 222, 212],
  concreteLight: [246, 243, 236],
  concreteJoint: [170, 168, 160],
  concreteTrim: [208, 198, 178],
  clerestoryGlass: [74, 98, 118],
  balconyShadow: [96, 98, 100],
  balconySlab: [242, 238, 228],
  railingLight: [250, 248, 244],
  condoGlass: [62, 88, 110],
  condoGlassLight: [136, 166, 190],
  mortarShadow: [0, 0, 0],
  stuccoDrip: [176, 172, 162],
  windowBlind: [204, 198, 184],
  aluminumFrame: [214, 218, 220],
  lintelConcrete: [226, 222, 212],
  signageHeader: [190, 192, 190],
  acLouver: [154, 158, 160],
  precastBase: [232, 228, 218],
  precastLight: [244, 240, 230],
  precastJoint: [176, 172, 162],
  precastWarm: [221, 214, 198],
  arcadeGlass: [92, 124, 148],
  arcadeGlassLight: [148, 184, 208],
  shearWallPier: [236, 232, 222],
  lobbyGlass: [70, 102, 128],
  lobbyGlassLight: [142, 180, 204],
  acLedgeDark: [118, 122, 124],
  trimStucco: [232, 228, 218],
  trimConcrete: [222, 218, 208],
  trimConcreteLight: [240, 236, 228],
  trimConcreteJoint: [170, 166, 158],
  trimMetalBase: [196, 202, 206],
  trimMetalLight: [228, 232, 235],
  trimMetalDark: [128, 136, 142],
  trimMetalLouverShadow: [92, 100, 108],
  trimSoffitBase: [86, 88, 90],
  trimSoffitDark: [56, 58, 60],
  trimSoffitLouver: [110, 112, 114],
  condoMullion: [246, 242, 232],
  condoRecess: [58, 70, 82],
  condoRecessLight: [104, 132, 154],
  condoRail: [214, 220, 218],
  condoSlabHighlight: [252, 248, 238],
  windowGrille: [188, 194, 196],
  stuccoRainDrip: [176, 170, 158],
} as const satisfies Readonly<Record<string, readonly [number, number, number]>>;

/** Pass 4.3 road, sidewalk, paint and parking palette (numeric sRGB tuples). */
export const ROAD_PALETTE = {
  arterialAsphalt: [52, 55, 58],
  collectorAsphalt: [62, 65, 68],
  localAsphalt: [92, 91, 86],
  asphaltGrainDark: [36, 38, 40],
  asphaltGrainLight: [118, 120, 120],
  tireWear: [42, 44, 46],
  sidewalkConcrete: [178, 176, 168],
  curbConcrete: [154, 152, 145],
  medianConcrete: [188, 184, 174],
  trafficWhite: [238, 238, 230],
  trafficYellow: [222, 180, 52],
  crosswalkPaint: [242, 242, 234],
  parkingAsphalt: [64, 66, 68],
  parkingStripe: [236, 236, 228],
} as const satisfies Readonly<Record<string, RgbTuple>>;

/** Pass 4.3 roof weathering and rust patina palette. */
export const ROOF_WEATHERING_PALETTE = {
  rustBrown: [134, 72, 42],
  rustSienna: [154, 86, 52],
  oxidizedPatina: [146, 142, 128],
  darkSeamGrime: [68, 62, 52],
  weatheredDust: [160, 154, 140],
} as const satisfies Readonly<Record<string, RgbTuple>>;

/** Pass 4.3 grounded Filipino stucco and pastel wall tones. */
export const PHILIPPINE_WALL_TONES = {
  warm_cream: [232, 224, 206],
  off_white: [238, 238, 232],
  butter_yellow: [236, 214, 142],
  dusty_peach: [226, 190, 166],
  pale_sage: [202, 214, 198],
  soft_sky_gray: [196, 204, 210],
  pale_sandstone: [222, 210, 186],
  terracotta_stucco: [204, 158, 128],
} as const satisfies Readonly<Record<WallTone, RgbTuple>>;

/** Pass 4.3 landmark, canopy, court and rooftop hardware palette. */
export const LANDMARK_V2_PALETTE = {
  gasCanopyGreen: [28, 122, 76],
  gasCanopyRed: [178, 46, 42],
  canopyWhite: [242, 242, 236],
  canopyTrim: [224, 224, 216],
  canopyColumn: [214, 214, 206],
  canopyPlinth: [164, 162, 154],
  courtFloorBlue: [46, 92, 146],
  courtFloorGreen: [54, 124, 86],
  courtLineWhite: [236, 236, 228],
  courtSteel: [176, 182, 186],
  courtSteelDark: [118, 126, 132],
  courtRoof: [190, 194, 196],
  courtRoofRib: [224, 228, 230],
  rooftopTankBlue: [58, 112, 166],
  rooftopTankStainless: [176, 182, 188],
  rooftopTankWhite: [234, 234, 228],
  solarPanelBlue: [26, 46, 82],
} as const satisfies Readonly<Record<string, RgbTuple>>;

/** Procedural corrugated galvanized-iron roof texture colors. */
/** Pass 4 low-poly tropical vegetation colors (numeric sRGB tuples). */
export const VEGETATION_PALETTE = {
  broadleafTrunk: [88, 64, 44],
  broadleafTrunkDark: [66, 48, 34],
  broadleafCanopy: [46, 84, 34],
  broadleafCanopyLight: [72, 108, 44],
  broadleafCanopyDark: [26, 54, 26],
  palmTrunk: [112, 96, 72],
  palmTrunkDark: [86, 74, 56],
  palmFrond: [42, 92, 36],
  palmFrondLight: [70, 116, 46],
  palmFrondDark: [26, 62, 32],
  mangroveRoot: [76, 58, 44],
  mangroveRootDark: [54, 42, 34],
  mangroveCanopy: [34, 72, 44],
  mangroveCanopyLight: [58, 98, 54],
  mangroveCanopyDark: [22, 48, 34],
  rainTreeTrunk: [80, 66, 48],
  rainTreeTrunkDark: [58, 48, 36],
  rainTreeCanopy: [42, 78, 42],
  rainTreeCanopyLight: [66, 100, 52],
  rainTreeCanopyDark: [24, 52, 32],
  flameTreeCanopy: [176, 64, 30],
  flameTreeCanopyHot: [198, 84, 38],
  flameTreeCanopyDark: [122, 44, 26],
  flameTreeTrunk: [82, 62, 46],
} as const satisfies Readonly<Record<string, RgbTuple>>;

/** Pass 4.4 Manila vehicle fleet paint, trim, glass, tire and lamp palette. */
export const VEHICLE_PAINT_PALETTE = {
  white: [238, 238, 234],
  pearl_silver: [196, 202, 206],
  silver: [186, 192, 196],
  dark_charcoal: [66, 70, 74],
  dark_gray: [60, 64, 68],
  black: [28, 30, 32],
  crimson_red: [178, 38, 34],
  red: [170, 42, 36],
  navy_blue: [42, 72, 136],
  blue: [38, 78, 148],
  maroon: [104, 36, 40],
  jeepney_yellow_orange: [232, 166, 40],
  taxi_yellow: [240, 196, 54],
  teal_green: [44, 120, 108],
  fleet_orange: [216, 108, 42],
  fleet_cream: [228, 218, 190],
} as const satisfies Readonly<Record<string, RgbTuple>>;

export const VEHICLE_TEMPLATE_SHADES = {
  paint: [255, 255, 255],
  glass: [34, 44, 54],
  glassLight: [92, 118, 140],
  tire: [26, 26, 28],
  tireHub: [118, 122, 124],
  bumper: [92, 96, 100],
  chrome: [190, 196, 198],
  bedLiner: [46, 48, 50],
  headlight: [252, 244, 214],
  taillight: [206, 40, 34],
  roofRack: [150, 156, 160],
} as const satisfies Readonly<Record<string, RgbTuple>>;

/** Pass 4.4 street prop, lamp, signal, concrete pole and cable palette. */
export const STREET_PROP_PALETTE = {
  galvanizedSteel: [164, 172, 176],
  steelShade: [112, 120, 126],
  steelDark: [66, 72, 76],
  agedConcretePole: [166, 162, 150],
  concretePoleShade: [122, 118, 108],
  crossArm: [74, 76, 78],
  insulator: [214, 220, 222],
  cable: [42, 44, 46],
  lampGlow: [255, 214, 132],
  lampGlassDay: [198, 206, 210],
  lampPool: [255, 198, 104],
  signalHousing: [36, 40, 42],
  signalHousingTrim: [82, 88, 90],
  signalRed: [240, 58, 44],
  signalRedDim: [82, 26, 24],
  signalAmber: [248, 170, 40],
  signalAmberDim: [84, 58, 18],
  signalGreen: [46, 214, 118],
  signalGreenDim: [20, 74, 44],
  billboardFrame: [74, 80, 84],
  billboardTruss: [116, 124, 128],
  lampPoolGradient: [255, 255, 255],
} as const satisfies Readonly<Record<string, RgbTuple>>;

/** Pass 4.4 neutral fictional Filipino sign palette: 16 slots (background, accent, text). */
export interface SignSlotPalette {
  readonly background: RgbTuple;
  readonly accent: RgbTuple;
  readonly text: RgbTuple;
}

export const SIGNAGE_PALETTE: readonly SignSlotPalette[] = [
  { background: [176, 38, 34], accent: [248, 218, 128], text: [255, 246, 224] },
  { background: [26, 104, 92], accent: [244, 224, 146], text: [250, 246, 232] },
  { background: [238, 196, 46], accent: [128, 40, 32], text: [58, 34, 24] },
  { background: [34, 74, 128], accent: [238, 190, 74], text: [250, 246, 234] },
  { background: [228, 224, 208], accent: [34, 104, 84], text: [38, 58, 52] },
  { background: [42, 122, 164], accent: [244, 220, 128], text: [250, 248, 240] },
  { background: [222, 100, 38], accent: [248, 226, 140], text: [255, 246, 228] },
  { background: [124, 62, 110], accent: [240, 188, 194], text: [252, 240, 246] },
  { background: [166, 54, 46], accent: [242, 202, 116], text: [255, 244, 226] },
  { background: [48, 132, 110], accent: [230, 244, 224], text: [248, 252, 244] },
  { background: [30, 86, 132], accent: [220, 236, 244], text: [246, 250, 252] },
  { background: [224, 170, 48], accent: [126, 72, 34], text: [64, 42, 22] },
  { background: [70, 78, 86], accent: [240, 192, 72], text: [248, 244, 232] },
  { background: [196, 74, 116], accent: [250, 226, 188], text: [255, 246, 236] },
  { background: [38, 54, 86], accent: [86, 208, 210], text: [242, 248, 252] },
  { background: [112, 78, 48], accent: [238, 212, 152], text: [252, 242, 222] },
];

/** Pass 4.4 drifting Manila cumulus cloud palette. */
export const CLOUDS_PALETTE = {
  dayLit: [250, 252, 253],
  dayShade: [174, 190, 212],
  goldenLit: [255, 214, 170],
  goldenShade: [148, 126, 156],
  twilightLit: [216, 166, 160],
  twilightShade: [72, 72, 110],
  horizonHaze: [208, 220, 232],
} as const satisfies Readonly<Record<string, RgbTuple>>;

export const SIGNAGE_EMISSIVE_WHITE: RgbTuple = [255, 255, 255];

/** Pass 4.4 dusk window emissive tints. */
export const WINDOW_EMISSIVE_TINT: RgbTuple = [255, 214, 150];
export const WINDOW_EMISSIVE_COOL: RgbTuple = [222, 234, 250];
export const WINDOW_EMISSIVE_BLACK: RgbTuple = [0, 0, 0];

/** Pass 4 tropical river and creek water colors (numeric sRGB tuples). */
export const WATER_PALETTE = {
  deep: [24, 78, 96],
  shallow: [44, 112, 104],
  glint: [255, 244, 214],
} as const satisfies Readonly<Record<string, RgbTuple>>;

export interface AtmosphereKeyframe {
  readonly id: string;
  readonly hours: number;
  readonly skyZenith: RgbTuple;
  readonly skyHorizon: RgbTuple;
  readonly sunColor: RgbTuple;
  readonly hemiSky: RgbTuple;
  readonly hemiGround: RgbTuple;
  readonly fogColor: RgbTuple;
  readonly fogDensity: number;
  readonly sunIntensity: number;
  readonly hemiIntensity: number;
  readonly exposure: number;
}

/** Pass 4 Philippine sky, sun, hemisphere and humid haze keyframes. */
export const ATMOSPHERE_KEYFRAMES: readonly AtmosphereKeyframe[] = [
  {
    id: "dawn",
    hours: 5.75,
    skyZenith: [58, 86, 132],
    skyHorizon: [232, 160, 122],
    sunColor: [255, 186, 132],
    hemiSky: [150, 160, 190],
    hemiGround: [70, 62, 58],
    fogColor: [196, 158, 142],
    fogDensity: 0.00085,
    sunIntensity: 1.7,
    hemiIntensity: 1.15,
    exposure: 1.0,
  },
  {
    id: "morning",
    hours: 8.0,
    skyZenith: [60, 132, 220],
    skyHorizon: [190, 222, 246],
    sunColor: [255, 244, 224],
    hemiSky: [180, 212, 244],
    hemiGround: [86, 88, 72],
    fogColor: [198, 220, 238],
    fogDensity: 0.00042,
    sunIntensity: 2.7,
    hemiIntensity: 1.25,
    exposure: 1.05,
  },
  {
    id: "midday",
    hours: 12.5,
    skyZenith: [38, 112, 218],
    skyHorizon: [172, 216, 246],
    sunColor: [255, 252, 244],
    hemiSky: [194, 224, 250],
    hemiGround: [96, 98, 82],
    fogColor: [194, 220, 240],
    fogDensity: 0.00036,
    sunIntensity: 3.0,
    hemiIntensity: 1.3,
    exposure: 1.05,
  },
  {
    id: "golden",
    hours: 17.25,
    skyZenith: [74, 110, 170],
    skyHorizon: [246, 180, 122],
    sunColor: [255, 190, 120],
    hemiSky: [226, 192, 170],
    hemiGround: [92, 76, 64],
    fogColor: [232, 196, 164],
    fogDensity: 0.00072,
    sunIntensity: 2.4,
    hemiIntensity: 1.1,
    exposure: 1.0,
  },
  {
    id: "twilight",
    hours: 18.75,
    skyZenith: [34, 46, 86],
    skyHorizon: [206, 120, 108],
    sunColor: [255, 138, 104],
    hemiSky: [150, 146, 180],
    hemiGround: [56, 54, 62],
    fogColor: [160, 116, 124],
    fogDensity: 0.001,
    sunIntensity: 1.2,
    hemiIntensity: 0.95,
    exposure: 1.0,
  },
];

export const PITCHED_ROOF_PALETTE = {
  base: [222, 222, 220],
  ribHighlight: [242, 242, 240],
  ribShadow: [178, 180, 182],
  lapSeam: [152, 154, 156],
  weathering: [198, 196, 190],
  fastener: [132, 136, 140],
  rustStreak: [182, 164, 142],
  bumpRidge: [224, 224, 224],
  bumpValley: [58, 58, 58],
  roughRidge: [107, 107, 107],
  roughGroove: [173, 173, 173],
} as const satisfies Readonly<Record<string, readonly [number, number, number]>>;
