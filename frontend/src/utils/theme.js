export const THEME_STORAGE_KEY = "vaynora_theme";
export const CHAT_BG_STORAGE_KEY = "vaynora_chat_bg";
export const DEFAULT_THEME = "midnight-violet";
export const MAX_CHAT_BG_BYTES = 2.5 * 1024 * 1024;
export const MAX_CHAT_BG_UPLOAD_BYTES = 5 * 1024 * 1024;
export const ALLOWED_CHAT_BG_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

export const DEFAULT_CHAT_BG = {
  mode: "default", // "default" | "preset" | "custom"
  imageDataUrl: "",
  imageUrl: "",
  presetId: "",
  opacity: 0.35,
  fit: "cover", // "cover" | "contain"
  overlay: "dark", // "dark" | "light" | "none"
};

export const CHAT_BG_PRESETS = [
  {
    id: "midnight-nebula",
    name: "Midnight Nebula",
    backgroundImage:
      "radial-gradient(circle at 18% 22%, rgba(139, 92, 246, 0.45), transparent 52%), radial-gradient(circle at 82% 78%, rgba(34, 211, 238, 0.35), transparent 50%), linear-gradient(135deg, #0b1020 0%, #161b33 50%, #0d1324 100%)",
  },
  {
    id: "ocean-breeze",
    name: "Ocean Breeze",
    backgroundImage:
      "radial-gradient(circle at 15% 80%, rgba(14, 165, 233, 0.42), transparent 52%), radial-gradient(circle at 85% 20%, rgba(20, 184, 166, 0.38), transparent 50%), linear-gradient(160deg, #051324 0%, #0c2640 52%, #07192d 100%)",
  },
  {
    id: "emerald-mist",
    name: "Emerald Mist",
    backgroundImage:
      "radial-gradient(circle at 20% 25%, rgba(16, 185, 129, 0.38), transparent 50%), radial-gradient(circle at 80% 75%, rgba(52, 211, 153, 0.25), transparent 48%), linear-gradient(145deg, #061512 0%, #0e2923 55%, #071a16 100%)",
  },
  {
    id: "sunset-dusk",
    name: "Sunset Dusk",
    backgroundImage:
      "radial-gradient(circle at 25% 20%, rgba(244, 114, 182, 0.42), transparent 52%), radial-gradient(circle at 75% 80%, rgba(251, 146, 60, 0.35), transparent 52%), linear-gradient(140deg, #1b0f26 0%, #32183b 48%, #211226 100%)",
  },
  {
    id: "royal-violet",
    name: "Royal Violet",
    backgroundImage:
      "radial-gradient(circle at 50% 10%, rgba(168, 85, 247, 0.42), transparent 55%), radial-gradient(circle at 85% 85%, rgba(99, 102, 241, 0.32), transparent 50%), linear-gradient(180deg, #120b24 0%, #1d1236 100%)",
  },
  {
    id: "subtle-grid",
    name: "Subtle Grid",
    backgroundImage:
      "linear-gradient(rgba(148, 163, 184, 0.08) 1px, transparent 1px), linear-gradient(90deg, rgba(148, 163, 184, 0.08) 1px, transparent 1px), linear-gradient(135deg, #0f172a 0%, #111827 100%)",
    backgroundSize: "26px 26px, 26px 26px, 100% 100%",
  },
  {
    id: "warm-sand",
    name: "Warm Sand",
    backgroundImage:
      "radial-gradient(circle at 20% 25%, rgba(251, 191, 36, 0.28), transparent 55%), radial-gradient(circle at 80% 75%, rgba(244, 114, 182, 0.18), transparent 52%), linear-gradient(145deg, #f6f1e7 0%, #ebe3d5 100%)",
    defaultOverlay: "light",
  },
  {
    id: "carbon-minimal",
    name: "Carbon Minimal",
    backgroundImage:
      "radial-gradient(circle at 50% 50%, rgba(255, 255, 255, 0.05), transparent 65%), linear-gradient(160deg, #09090b 0%, #18181b 50%, #0a0a0c 100%)",
  },
];

const VALID_PRESET_MAP = new Map(CHAT_BG_PRESETS.map((p) => [p.id, p]));

export function getChatBgPresetById(presetId) {
  return VALID_PRESET_MAP.get(presetId) || null;
}

export const THEMES = [
  {
    id: "midnight-violet",
    name: "VAYNORA Dark",
    description: "Official VAYNORA default dark workspace with violet and cyan highlights.",
    mode: "dark",
    swatches: ["#0B1020", "#151B2E", "#8B5CF6", "#22D3EE"],
  },
  {
    id: "amoled-black",
    name: "AMOLED Black",
    description: "Pure black minimal theme ideal for OLED displays and low-light use.",
    mode: "dark",
    swatches: ["#000000", "#0A0A0D", "#8B5CF6", "#22D3EE"],
  },
  {
    id: "warm-light",
    name: "Light Mode",
    description: "Clean high-contrast light workspace engineered for daylight clarity.",
    mode: "light",
    swatches: ["#F6F5F1", "#FFFFFF", "#7C3AED", "#0891B2"],
  },
  {
    id: "pastel-dream",
    name: "Pastel Dream",
    description: "Airy lavender, blush, and sky-pastel palette for a soft daylight feel.",
    mode: "light",
    swatches: ["#FBF7FF", "#FFFFFF", "#A78BFA", "#F472B6"],
  },
  {
    id: "ocean-blue",
    name: "Ocean",
    description: "Deep slate navy surfaces paired with crisp blue and teal accents.",
    mode: "dark",
    swatches: ["#071224", "#0F1E36", "#0EA5E9", "#14B8A6"],
  },
  {
    id: "emerald-dark",
    name: "Forest",
    description: "Calm forest green dark surfaces with balanced emerald clarity.",
    mode: "dark",
    swatches: ["#061512", "#0D231E", "#10B981", "#34D399"],
  },
  {
    id: "sunset-warm",
    name: "Sunset Warm",
    description: "Warm dusk plum and glowing amber-coral highlights for cozy evening chats.",
    mode: "dark",
    swatches: ["#1C0F14", "#2B171E", "#F97316", "#FB7185"],
  },
  {
    id: "cyber-neon",
    name: "Cyber Neon",
    description: "High-energy midnight grid lit with electric cyan and magenta accents.",
    mode: "dark",
    swatches: ["#070514", "#120D29", "#EC4899", "#00E5FF"],
  },
];

// Safe migration map for visually redundant themes removed during cleanup
export const LEGACY_THEME_MIGRATIONS = {
  "midnight-blue": "ocean-blue",
  "midnight-dark": "amoled-black",
  "purple-night": "midnight-violet",
  "forest-nature": "emerald-dark",
  "glass-ocean": "ocean-blue",
  "minimal-light": "warm-light",
};

const VALID_THEME_IDS = new Set(THEMES.map((theme) => theme.id));

export function resolveValidTheme(candidate) {
  if (typeof candidate === "string") {
    if (VALID_THEME_IDS.has(candidate)) {
      return candidate;
    }
    if (Object.prototype.hasOwnProperty.call(LEGACY_THEME_MIGRATIONS, candidate)) {
      return LEGACY_THEME_MIGRATIONS[candidate];
    }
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

export function sanitizeChatBackground(candidate) {
  if (!candidate || typeof candidate !== "object") {
    return { ...DEFAULT_CHAT_BG };
  }
  const opacityNum = Number(candidate.opacity);
  const opacity = Number.isFinite(opacityNum)
    ? Math.min(1, Math.max(0.05, opacityNum))
    : DEFAULT_CHAT_BG.opacity;
  const fit = candidate.fit === "contain" ? "contain" : "cover";
  const overlay =
    candidate.overlay === "light" || candidate.overlay === "none"
      ? candidate.overlay
      : "dark";

  const rawDataUrl = typeof candidate.imageDataUrl === "string" ? candidate.imageDataUrl : "";
  const isValidDataUrl = /^data:image\/(jpeg|jpg|png|webp);base64,/i.test(rawDataUrl);
  const rawImageUrl = typeof candidate.imageUrl === "string" ? candidate.imageUrl : typeof candidate.image_url === "string" ? candidate.image_url : "";
  const isValidServerUrl =
    /^\/(api\/)?conversations\/\d+\/background\/image/i.test(rawImageUrl) ||
    /^blob:/i.test(rawImageUrl);
  const rawPresetId = typeof candidate.presetId === "string" ? candidate.presetId : typeof candidate.preset_id === "string" ? candidate.preset_id : "";
  const isValidPreset = VALID_PRESET_MAP.has(rawPresetId);

  let mode = "default";
  if (candidate.mode === "preset" && isValidPreset) {
    mode = "preset";
  } else if (candidate.mode === "custom" && (isValidDataUrl || isValidServerUrl)) {
    mode = "custom";
  }

  return {
    mode,
    imageDataUrl: mode === "custom" && isValidDataUrl ? rawDataUrl : "",
    imageUrl: mode === "custom" && isValidServerUrl ? rawImageUrl : "",
    presetId: mode === "preset" ? rawPresetId : "",
    opacity,
    fit,
    overlay,
  };
}

export function resolveChatBgLayers(config, resolvedImageUrl = "") {
  const clean = sanitizeChatBackground(config);
  if (clean.mode === "default") {
    return { active: false, bgStyle: null, overlayColor: "" };
  }

  const opacity = Number.isFinite(clean.opacity) ? clean.opacity : 0.35;
  const overlayStrength = Math.max(0, Math.min(0.88, 1 - opacity));
  let overlayColor = "";
  if (clean.overlay === "dark") {
    overlayColor = `rgba(6, 9, 18, ${overlayStrength.toFixed(2)})`;
  } else if (clean.overlay === "light") {
    overlayColor = `rgba(248, 250, 252, ${overlayStrength.toFixed(2)})`;
  }

  if (clean.mode === "preset") {
    const preset = getChatBgPresetById(clean.presetId);
    if (!preset) {
      return { active: false, bgStyle: null, overlayColor: "" };
    }
    return {
      active: true,
      bgStyle: {
        backgroundImage: preset.backgroundImage,
        backgroundSize: preset.backgroundSize || "cover",
        backgroundPosition: "center",
        backgroundRepeat: preset.backgroundSize ? "repeat" : "no-repeat",
      },
      overlayColor,
    };
  }

  const imgSrc = resolvedImageUrl || clean.imageDataUrl || clean.imageUrl;
  if (!imgSrc) {
    return { active: false, bgStyle: null, overlayColor: "" };
  }
  return {
    active: true,
    bgStyle: {
      backgroundImage: `url("${imgSrc}")`,
      backgroundSize: clean.fit === "contain" ? "contain" : "cover",
      backgroundPosition: "center",
      backgroundRepeat: "no-repeat",
    },
    overlayColor,
  };
}

function bgStorageKeyForUser(userId) {
  return userId ? `${CHAT_BG_STORAGE_KEY}_${userId}` : CHAT_BG_STORAGE_KEY;
}

function bgStorageKeyForConversation(userId, conversationId) {
  return `${bgStorageKeyForUser(userId)}_conv_${conversationId}`;
}

export function readStoredChatBg(userId = null, storage = globalThis?.localStorage) {
  try {
    const raw =
      storage?.getItem?.(bgStorageKeyForUser(userId)) ??
      storage?.getItem?.(CHAT_BG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CHAT_BG };
    return sanitizeChatBackground(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_CHAT_BG };
  }
}

export function saveStoredChatBg(config, userId = null, storage = globalThis?.localStorage) {
  const clean = sanitizeChatBackground(config);
  try {
    storage?.setItem?.(bgStorageKeyForUser(userId), JSON.stringify(clean));
  } catch {
    return { ok: false, config: clean };
  }
  return { ok: true, config: clean };
}

export function readStoredConversationBg(
  userId,
  conversationId,
  storage = globalThis?.localStorage
) {
  if (!conversationId) return null;
  try {
    const raw = storage?.getItem?.(bgStorageKeyForConversation(userId, conversationId));
    if (!raw) return null;
    return sanitizeChatBackground(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveStoredConversationBg(
  config,
  userId,
  conversationId,
  storage = globalThis?.localStorage
) {
  const clean = sanitizeChatBackground(config);
  if (!conversationId) return { ok: false, config: clean };
  try {
    storage?.setItem?.(
      bgStorageKeyForConversation(userId, conversationId),
      JSON.stringify(clean)
    );
  } catch {
    return { ok: false, config: clean };
  }
  return { ok: true, config: clean };
}

export function removeStoredConversationBg(
  userId,
  conversationId,
  storage = globalThis?.localStorage
) {
  if (!conversationId) return;
  try {
    storage?.removeItem?.(bgStorageKeyForConversation(userId, conversationId));
  } catch {
    // Ignore storage restriction errors
  }
}
