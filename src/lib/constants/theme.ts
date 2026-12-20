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
