import type { ThemeConfig, ThemePresetId } from "../types/scylla";

export interface ThemePalette {
  id: ThemePresetId;
  name: string;
  subtitle: string;
  canvas: string;
  sidebar: string;
  surface: string;
  surfaceHover: string;
  border: string;
  text: string;
  muted: string;
  accent: string;
  accentHover: string;
  accentSoft: string;
  accentText: string;
  secondary: string;
}

/**
 * Exact approved Scylla Aurora brand palette tokens:
 * Background:           #000000
 * Deep teal shadow:     #0D4A4B (16%)
 * Teal back strands:    #205E73 (16%)
 * Teal-blue transition: #2A89A0 (9%)  — Secondary accent (links, running locally dot)
 * Indigo transition:    #544BC8 (11%)
 * Violet front strands: #8162E8 (23%) — Primary (buttons, active tab)
 * Violet highlight:     #A688F3 (24%) — Hover or glow
 * Source build pair:    Teal #0F766E (back) + Violet #8B5CF6 (front)
 */
export const SCYLLA_AURORA_TOKENS = {
  background: "#000000",
  deepTealShadow: "#0D4A4B",
  tealBackStrands: "#205E73",
  tealBlueTransition: "#2A89A0",
  indigoTransition: "#544BC8",
  violetFrontStrands: "#8162E8",
  violetHighlight: "#A688F3",
  sourceTeal: "#0F766E",
  sourceViolet: "#8B5CF6",
} as const;

/** Backwards-compatible alias kept for any existing imports */
export const SCYLLA_RIBBON_TOKENS = {
  deepestShadow: SCYLLA_AURORA_TOKENS.deepTealShadow,
  insideFaces: SCYLLA_AURORA_TOKENS.tealBackStrands,
  outerFaces: SCYLLA_AURORA_TOKENS.indigoTransition,
  frontFace: SCYLLA_AURORA_TOKENS.violetFrontStrands,
  lightestHighlight: SCYLLA_AURORA_TOKENS.violetHighlight,
} as const;

export const THEME_PRESETS: Record<ThemePresetId, ThemePalette> = {
  stealth: {
    id: "stealth",
    name: "Stealth Monochrome",
    subtitle: "Clean carbon & silver (Default)",
    canvas: "#0C0D10",
    sidebar: "#101216",
    surface: "#15171C",
    surfaceHover: "#1B1E25",
    border: "#23262F",
    text: "#E4E4E7",
    muted: "#8E93A0",
    accent: "#E4E4E7",
    accentHover: "#FFFFFF",
    accentSoft: "rgba(228, 228, 231, 0.10)",
    accentText: "#0C0D10",
    secondary: SCYLLA_AURORA_TOKENS.tealBlueTransition,
  },
  "scylla-violet": {
    id: "scylla-violet",
    name: "Scylla Aurora",
    subtitle: "Signature OLED + #8162E8 Violet & #2A89A0 Teal",
    canvas: "#06080D",
    sidebar: "#0A0D14",
    surface: "#101520",
    surfaceHover: "#161D2C",
    border: "#205E73",
    text: "#F2F0FA",
    muted: "#95A2B5",
    accent: SCYLLA_AURORA_TOKENS.violetFrontStrands,
    accentHover: SCYLLA_AURORA_TOKENS.violetHighlight,
    accentSoft: "rgba(129, 98, 232, 0.18)",
    accentText: "#FFFFFF",
    secondary: SCYLLA_AURORA_TOKENS.tealBlueTransition,
  },
  "obsidian-cyan": {
    id: "obsidian-cyan",
    name: "Aurora Deep Teal",
    subtitle: "Deep #0D4A4B & #2A89A0 telemetry contrast",
    canvas: "#050B0E",
    sidebar: "#081216",
    surface: "#0D1A20",
    surfaceHover: "#13242C",
    border: "#205E73",
    text: "#E8F4F7",
    muted: "#88A4B0",
    accent: SCYLLA_AURORA_TOKENS.tealBlueTransition,
    accentHover: "#46ACC4",
    accentSoft: "rgba(42, 137, 160, 0.18)",
    accentText: "#041014",
    secondary: SCYLLA_AURORA_TOKENS.violetHighlight,
  },
};

export function resolveTheme(config: ThemeConfig): ThemePalette {
  const base = THEME_PRESETS[config.preset] ?? THEME_PRESETS.stealth;
  if (!config.customAccent) return base;
  return {
    ...base,
    accent: config.customAccent,
    accentHover: config.customAccent,
    accentSoft: `${config.customAccent}24`,
    accentText: "#FFFFFF",
  };
}

export function applyThemeCssVars(config: ThemeConfig): void {
  const palette = resolveTheme(config);
  const root = document.documentElement;
  root.style.setProperty("--scylla-canvas", palette.canvas);
  root.style.setProperty("--scylla-sidebar", palette.sidebar);
  root.style.setProperty("--scylla-surface", palette.surface);
  root.style.setProperty("--scylla-surface-hover", palette.surfaceHover);
  root.style.setProperty("--scylla-border", palette.border);
  root.style.setProperty("--scylla-text", palette.text);
  root.style.setProperty("--scylla-muted", palette.muted);
  root.style.setProperty("--scylla-accent", palette.accent);
  root.style.setProperty("--scylla-accent-hover", palette.accentHover);
  root.style.setProperty("--scylla-accent-soft", palette.accentSoft);
  root.style.setProperty("--scylla-accent-text", palette.accentText);
  root.style.setProperty("--scylla-secondary", palette.secondary);
}
