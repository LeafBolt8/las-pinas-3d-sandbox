/**
 * "Manila Glass HUD" semantic theme tokens.
 * This is the ONLY file in src/ that may contain CSS hex color literals.
 */

export const HUD_THEME = {
  BG_HUD_SURFACE: "#0E141B",
  BG_HUD_ELEVATED: "#17212B",
  BG_HUD_CONTROL: "#202E3C",
  BORDER_SUBTLE: "#2A3A4A",
  BORDER_ACTIVE: "#4DA3FF",
  TEXT_PRIMARY: "#F0F5FA",
  TEXT_SECONDARY: "#A9BACB",
  TEXT_MUTED: "#6E8296",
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
  stuccoBase: [228, 224, 214],
  stuccoLight: [242, 239, 231],
  stuccoShade: [200, 196, 186],
  slabBand: [176, 172, 162],
  windowGlass: [46, 58, 68],
  windowGlassLight: [92, 114, 132],
  windowFrame: [228, 226, 218],
  louver: [138, 140, 138],
  storefrontGlass: [38, 56, 68],
  storefrontReflection: [86, 122, 146],
  rollupShutter: [150, 154, 154],
  rollupShutterDark: [108, 112, 112],
  awning: [150, 62, 48],
  awningShade: [104, 42, 34],
  concreteBase: [206, 202, 192],
  concreteLight: [230, 227, 220],
  concreteJoint: [150, 148, 140],
  concreteTrim: [188, 178, 158],
  clerestoryGlass: [58, 78, 96],
  balconyShadow: [52, 50, 48],
  balconySlab: [222, 218, 208],
  railingLight: [236, 234, 228],
  condoGlass: [48, 66, 82],
  condoGlassLight: [96, 124, 146],
  mortarShadow: [0, 0, 0],
} as const satisfies Readonly<Record<string, readonly [number, number, number]>>;

/** Procedural corrugated galvanized-iron roof texture colors. */
export const PITCHED_ROOF_PALETTE = {
  base: [222, 222, 220],
  ribHighlight: [242, 242, 240],
  ribShadow: [178, 180, 182],
  lapSeam: [152, 154, 156],
  weathering: [198, 196, 190],
} as const satisfies Readonly<Record<string, readonly [number, number, number]>>;
