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
  accentSoft: string;
  accentText: string;
}

/**
 * Approved Scylla brand ribbon palette tokens (exact):
 * Deepest shadow: #1E0B5C
 * Inside faces:   #3519A6
 * Outer faces:    #5328D6
 * Front face:     #7440EC
 * Highlight:      #9466F4
 */
export const SCYLLA_RIBBON_TOKENS = {
  deepestShadow: "#1E0B5C",
  insideFaces: "#3519A6",
  outerFaces: "#5328D6",
  frontFace: "#7440EC",
  lightestHighlight: "#9466F4",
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
    accentSoft: "rgba(228, 228, 231, 0.10)",
    accentText: "#0C0D10",
  },
  "scylla-violet": {
    id: "scylla-violet",
    name: "Scylla Violet",
    subtitle: "Signature Scylla OLED + #7440EC ribbon palette",
    canvas: "#090910",
    sidebar: "#0D0C17",
    surface: "#141224",
    surfaceHover: "#1B1830",
    border: "#2A2444",
    text: "#F1EFFA",
    muted: "#9890B3",
    accent: SCYLLA_RIBBON_TOKENS.frontFace,
    accentSoft: "rgba(116, 64, 236, 0.16)",
    accentText: "#FFFFFF",
  },
  "obsidian-cyan": {
    id: "obsidian-cyan",
    name: "Obsidian Cyan",
    subtitle: "High-contrast Antigravity telemetry vibe",
    canvas: "#090D14",
    sidebar: "#0C121D",
    surface: "#111827",
    surfaceHover: "#182235",
    border: "#1F2D42",
    text: "#E6EEF8",
    muted: "#8899B0",
    accent: "#22D3EE",
    accentSoft: "rgba(34, 211, 238, 0.14)",
    accentText: "#06131A",
  },
};

export function resolveTheme(config: ThemeConfig): ThemePalette {
  const base = THEME_PRESETS[config.preset] ?? THEME_PRESETS.stealth;
  if (!config.customAccent) return base;
  return {
    ...base,
    accent: config.customAccent,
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
  root.style.setProperty("--scylla-accent-soft", palette.accentSoft);
  root.style.setProperty("--scylla-accent-text", palette.accentText);
}
