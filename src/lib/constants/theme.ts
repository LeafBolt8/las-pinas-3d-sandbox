/**
 * "Manila Glass HUD" semantic theme tokens.
 * This is the ONLY file in src/ that may contain CSS hex color literals.
 */

import type { LinearRgb, RgbTuple } from "../../types/world";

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
} as const satisfies Readonly<Record<string, readonly [number, number, number]>>;

/** Procedural corrugated galvanized-iron roof texture colors. */
/** Pass 4 low-poly tropical vegetation colors (numeric sRGB tuples). */
export const VEGETATION_PALETTE = {
  broadleafTrunk: [104, 76, 52],
  broadleafTrunkDark: [82, 60, 42],
  broadleafCanopy: [62, 116, 50],
  broadleafCanopyLight: [94, 146, 60],
  broadleafCanopyDark: [40, 82, 42],
  palmTrunk: [132, 112, 84],
  palmTrunkDark: [104, 88, 64],
  palmFrond: [58, 118, 48],
  palmFrondLight: [92, 146, 60],
  palmFrondDark: [38, 84, 42],
  mangroveRoot: [88, 66, 50],
  mangroveRootDark: [64, 48, 38],
  mangroveCanopy: [48, 94, 56],
  mangroveCanopyLight: [78, 122, 68],
  mangroveCanopyDark: [32, 66, 44],
} as const satisfies Readonly<Record<string, RgbTuple>>;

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
    skyZenith: [72, 134, 214],
    skyHorizon: [186, 214, 238],
    sunColor: [255, 244, 224],
    hemiSky: [176, 208, 240],
    hemiGround: [86, 88, 72],
    fogColor: [196, 216, 232],
    fogDensity: 0.00055,
    sunIntensity: 2.7,
    hemiIntensity: 1.25,
    exposure: 1.05,
  },
  {
    id: "midday",
    hours: 12.5,
    skyZenith: [48, 116, 210],
    skyHorizon: [168, 208, 238],
    sunColor: [255, 252, 244],
    hemiSky: [190, 220, 246],
    hemiGround: [96, 98, 82],
    fogColor: [190, 214, 234],
    fogDensity: 0.00048,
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
