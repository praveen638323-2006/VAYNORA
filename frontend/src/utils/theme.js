export const THEME_STORAGE_KEY = "vaynora_theme";
export const DEFAULT_THEME = "midnight-violet";

export const THEMES = [
  {
    id: "midnight-violet",
    name: "Midnight Violet",
    description: "Official VAYNORA dark workspace with electric violet and cyan highlights.",
    mode: "dark",
    swatches: ["#0B1020", "#151B2E", "#8B5CF6", "#22D3EE"],
  },
  {
    id: "ocean-blue",
    name: "Ocean Blue",
    description: "Deep slate navy surfaces paired with crisp cobalt accents.",
    mode: "dark",
    swatches: ["#071224", "#0F1E36", "#3B82F6", "#22D3EE"],
  },
  {
    id: "emerald-dark",
    name: "Emerald Dark",
    description: "Calm forest dark surfaces with balanced emerald clarity.",
    mode: "dark",
    swatches: ["#061512", "#0D231E", "#10B981", "#22D3EE"],
  },
  {
    id: "warm-light",
    name: "Warm Light",
    description: "High-contrast warm ivory workspace engineered for daylight focus.",
    mode: "light",
    swatches: ["#F6F5F1", "#FFFFFF", "#7C3AED", "#0891B2"],
  },
];

const VALID_THEME_IDS = new Set(THEMES.map((theme) => theme.id));

export function resolveValidTheme(candidate) {
  if (typeof candidate === "string" && VALID_THEME_IDS.has(candidate)) {
    return candidate;
  }
  return DEFAULT_THEME;
}

export function readStoredTheme(storage = globalThis?.localStorage) {
  try {
    return resolveValidTheme(storage?.getItem?.(THEME_STORAGE_KEY));
  } catch {
    return DEFAULT_THEME;
  }
}

export function saveStoredTheme(themeId, storage = globalThis?.localStorage) {
  const validTheme = resolveValidTheme(themeId);
  try {
    storage?.setItem?.(THEME_STORAGE_KEY, validTheme);
  } catch {
    // Ignore storage quota or private mode restrictions
  }
  return validTheme;
}
