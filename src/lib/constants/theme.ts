/**
 * "Manila Glass HUD" semantic theme tokens.
 * This is the ONLY file in src/ that may contain CSS hex color literals.
 */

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
