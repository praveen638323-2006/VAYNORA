/**
 * VAYNORA Creative Moments Studio — Fonts, Effects, Backgrounds, Stickers & Templates
 */

export const FONT_FAMILIES = [
  { id: "modern", label: "Modern Sans", stack: "'Inter', 'Segoe UI', system-ui, sans-serif" },
  { id: "classic-serif", label: "Classic Serif", stack: "Georgia, 'Times New Roman', serif" },
  { id: "elegant-serif", label: "Elegant Serif", stack: "'Palatino Linotype', 'Book Antiqua', Palatino, serif" },
  { id: "handwritten", label: "Handwritten", stack: "'Segoe Print', 'Bradley Hand', 'Comic Sans MS', cursive" },
  { id: "script", label: "Script", stack: "'Brush Script MT', 'Apple Chancery', cursive" },
  { id: "monospace", label: "Monospace", stack: "'JetBrains Mono', 'Cascadia Code', ui-monospace, monospace" },
  { id: "rounded", label: "Rounded", stack: "'Trebuchet MS', 'Nunito', ui-rounded, sans-serif" },
  { id: "display", label: "Bold Display", stack: "Impact, 'Arial Black', sans-serif" },
  { id: "retro", label: "Retro", stack: "'Courier New', 'Lucida Console', monospace" },
  { id: "minimal", label: "Minimal", stack: "Helvetica, Arial, sans-serif" },
];

export const TEXT_EFFECTS = [
  { id: "none", label: "None" },
  { id: "neon", label: "Neon Glow" },
  { id: "shadow", label: "Soft Shadow" },
  { id: "outline", label: "Outline" },
  { id: "retro", label: "Retro" },
  { id: "highlight", label: "Highlight" },
  { id: "glass", label: "Glass Effect" },
];

export const SOLID_SWATCHES = [
  "#0f172a", "#1e1b4b", "#4c1d95", "#be123c", "#065f46", "#1d4ed8", "#c2410c", "#18181b",
];

export const GRADIENT_PRESETS = [
  "linear-gradient(135deg, #4c1d95 0%, #7c3aed 55%, #0ea5e9 100%)",
  "linear-gradient(135deg, #0f172a 0%, #1e293b 55%, #334155 100%)",
  "linear-gradient(135deg, #064e3b 0%, #059669 55%, #06b6d4 100%)",
  "linear-gradient(135deg, #701a75 0%, #c026d3 55%, #f43f5e 100%)",
  "linear-gradient(135deg, #7c2d12 0%, #ea580c 55%, #f59e0b 100%)",
  "linear-gradient(135deg, #1e1b4b 0%, #4338ca 55%, #8b5cf6 100%)",
];

export const BACKGROUND_PATTERNS = [
  { id: "none", label: "None" },
  { id: "stars", label: "Stars" },
  { id: "hearts", label: "Hearts" },
  { id: "dots", label: "Dots" },
  { id: "waves", label: "Waves" },
  { id: "abstract", label: "Abstract" },
];

export const STICKER_CATEGORIES = [
  { id: "emoji", label: "Emojis", items: ["😀", "😎", "🤩", "🥰", "🔥", "✨", "💫", "🌟", "💯", "🙌"] },
  { id: "birthday", label: "Birthday", items: ["🎂", "🎈", "🎁", "🎉", "🥳", "🕯️", "🎊", "🧁"] },
  { id: "love", label: "Love", items: ["❤️", "💖", "💕", "💘", "🌹", "😍", "💋", "🫶"] },
  { id: "travel", label: "Travel", items: ["✈️", "🌍", "🏖️", "🏔️", "🗺️", "📸", "🌅", "🚀"] },
  { id: "celebration", label: "Celebrate", items: ["🥂", "🎆", "🎇", "🏆", "👑", "🎶", "💃", "🪩"] },
  { id: "shapes", label: "Shapes", items: ["◆", "●", "▲", "★", "✦", "⬟", "♡", "◈"] },
  { id: "arrows", label: "Symbols", items: ["➜", "↗", "↘", "⚡", "♻", "♾", "♪", "♫"] },
];

export const STORY_TEMPLATES = [
  {
    id: "birthday",
    label: "Birthday",
    text: "Happy Birthday! Wishing you joy & magic ✨",
    design: {
      fontId: "display",
      fontSize: 28,
      bold: true,
      italic: false,
      align: "center",
      textColor: "#ffffff",
      effect: "shadow",
      bgType: "gradient3",
      bgAngle: 135,
      color1: "#ec4899",
      color2: "#8b5cf6",
      color3: "#f59e0b",
      pattern: "stars",
      animatedBg: false,
      stickers: [
        { id: "tpl-b1", glyph: "🎂", x: 50, y: 20, size: 42, rotation: -6 },
        { id: "tpl-b2", glyph: "🎈", x: 18, y: 28, size: 34, rotation: -12 },
        { id: "tpl-b3", glyph: "🎉", x: 82, y: 76, size: 36, rotation: 10 },
      ],
    },
  },
  {
    id: "love",
    label: "Love",
    text: "Every moment with you feels like home ❤️",
    design: {
      fontId: "script",
      fontSize: 30,
      bold: false,
      italic: true,
      align: "center",
      textColor: "#fff1f2",
      effect: "neon",
      bgType: "gradient2",
      bgAngle: 145,
      color1: "#881337",
      color2: "#ec4899",
      color3: "#fb7185",
      pattern: "hearts",
      animatedBg: false,
      stickers: [
        { id: "tpl-l1", glyph: "💖", x: 22, y: 22, size: 32, rotation: -10 },
        { id: "tpl-l2", glyph: "🌹", x: 80, y: 78, size: 34, rotation: 12 },
      ],
    },
  },
  {
    id: "friendship",
    label: "Friendship",
    text: "Good vibes & best friends forever 🙌",
    design: {
      fontId: "rounded",
      fontSize: 26,
      bold: true,
      italic: false,
      align: "center",
      textColor: "#fef9c3",
      effect: "soft",
      bgType: "gradient2",
      bgAngle: 120,
      color1: "#0284c7",
      color2: "#7c3aed",
      color3: "#22d3ee",
      pattern: "dots",
      animatedBg: false,
      stickers: [{ id: "tpl-f1", glyph: "✨", x: 80, y: 22, size: 32, rotation: 0 }],
    },
  },
  {
    id: "travel",
    label: "Travel",
    text: "Chasing sunsets & new horizons 🌅",
    design: {
      fontId: "elegant-serif",
      fontSize: 26,
      bold: false,
      italic: true,
      align: "center",
      textColor: "#ffffff",
      effect: "glass",
      bgType: "gradient3",
      bgAngle: 160,
      color1: "#0f766e",
      color2: "#0ea5e9",
      color3: "#f97316",
      pattern: "waves",
      animatedBg: false,
      stickers: [
        { id: "tpl-t1", glyph: "✈️", x: 80, y: 22, size: 32, rotation: -15 },
        { id: "tpl-t2", glyph: "🌍", x: 20, y: 78, size: 32, rotation: 0 },
      ],
    },
  },
  {
    id: "motivation",
    label: "Motivation",
    text: "DISCIPLINE BEATS MOTIVATION. STAY FOCUSED.",
    design: {
      fontId: "display",
      fontSize: 26,
      bold: true,
      italic: false,
      align: "center",
      textColor: "#f8fafc",
      effect: "outline",
      bgType: "gradient2",
      bgAngle: 135,
      color1: "#09090b",
      color2: "#4c1d95",
      color3: "#6366f1",
      pattern: "abstract",
      animatedBg: true,
      stickers: [{ id: "tpl-m1", glyph: "⚡", x: 50, y: 18, size: 34, rotation: 0 }],
    },
  },
  {
    id: "festival",
    label: "Festival",
    text: "Celebrating light, music & togetherness 🪔",
    design: {
      fontId: "classic-serif",
      fontSize: 27,
      bold: true,
      italic: false,
      align: "center",
      textColor: "#fef08a",
      effect: "retro",
      bgType: "gradient3",
      bgAngle: 135,
      color1: "#7c2d12",
      color2: "#b45309",
      color3: "#7e22ce",
      pattern: "stars",
      animatedBg: false,
      stickers: [
        { id: "tpl-fs1", glyph: "🎆", x: 20, y: 22, size: 36, rotation: -8 },
        { id: "tpl-fs2", glyph: "✨", x: 82, y: 24, size: 30, rotation: 10 },
      ],
    },
  },
  {
    id: "quotes",
    label: "Quotes",
    text: "“Create the life you can’t wait to wake up to.”",
    design: {
      fontId: "classic-serif",
      fontSize: 24,
      bold: false,
      italic: true,
      align: "center",
      textColor: "#f1f5f9",
      effect: "highlight",
      bgType: "solid",
      bgAngle: 135,
      color1: "#1e1b4b",
      color2: "#4c1d95",
      color3: "#0ea5e9",
      pattern: "none",
      animatedBg: false,
      stickers: [],
    },
  },
  {
    id: "celebration",
    label: "Celebration",
    text: "Cheers to the next big milestone! 🏆",
    design: {
      fontId: "modern",
      fontSize: 26,
      bold: true,
      italic: false,
      align: "center",
      textColor: "#ffffff",
      effect: "neon",
      bgType: "gradient3",
      bgAngle: 120,
      color1: "#1d4ed8",
      color2: "#7c3aed",
      color3: "#db2777",
      pattern: "stars",
      animatedBg: true,
      stickers: [
        { id: "tpl-c1", glyph: "🥂", x: 20, y: 78, size: 34, rotation: -10 },
        { id: "tpl-c2", glyph: "🎊", x: 80, y: 20, size: 34, rotation: 8 },
      ],
    },
  },
];

export const DEFAULT_DESIGN = {
  fontId: "modern",
  fontSize: 24,
  bold: true,
  italic: false,
  underline: false,
  strikethrough: false,
  align: "center",
  letterSpacing: 0,
  lineHeight: 1.35,
  textColor: "#ffffff",
  effect: "shadow",
  bgType: "gradient2", // solid | gradient2 | gradient3 | image
  bgAngle: 135,
  color1: "#4c1d95",
  color2: "#7c3aed",
  color3: "#0ea5e9",
  pattern: "none",
  animatedBg: false,
  bgImageDataUrl: null,
  stickers: [],
};

export function resolveFontStack(fontId) {
  return FONT_FAMILIES.find((f) => f.id === fontId)?.stack || FONT_FAMILIES[0].stack;
}

export function buildBackgroundStyle(design = DEFAULT_DESIGN) {
  const angle = Number(design.bgAngle) || 135;
  if (design.bgType === "solid") {
    return design.color1 || "#4c1d95";
  }
  if (design.bgType === "gradient3") {
    return `linear-gradient(${angle}deg, ${design.color1 || "#4c1d95"} 0%, ${design.color2 || "#7c3aed"} 50%, ${design.color3 || "#0ea5e9"} 100%)`;
  }
  return `linear-gradient(${angle}deg, ${design.color1 || "#4c1d95"} 0%, ${design.color2 || "#0ea5e9"} 100%)`;
}

export function buildTextEffectStyle(design = DEFAULT_DESIGN) {
  const color = design.textColor || "#ffffff";
  switch (design.effect) {
    case "neon":
      return {
        color,
        textShadow: `0 0 8px ${color}, 0 0 18px #a855f7, 0 0 32px #22d3ee`,
      };
    case "shadow":
      return { color, textShadow: "0 4px 16px rgba(0, 0, 0, 0.55)" };
    case "outline":
      return {
        color,
        WebkitTextStroke: "1.2px #09090f",
        textShadow: "0 2px 6px rgba(0, 0, 0, 0.6)",
      };
    case "retro":
      return {
        color,
        textShadow: "3px 3px 0px #ec4899, 6px 6px 0px rgba(15, 23, 42, 0.85)",
      };
    case "highlight":
      return {
        color,
        background: "rgba(15, 23, 42, 0.72)",
        padding: "6px 14px",
        borderRadius: "10px",
        display: "inline-block",
      };
    case "glass":
      return {
        color,
        background: "rgba(255, 255, 255, 0.16)",
        border: "1px solid rgba(255, 255, 255, 0.28)",
        backdropFilter: "blur(8px)",
        padding: "8px 16px",
        borderRadius: "14px",
        display: "inline-block",
      };
    default:
      return { color };
  }
}

export function clampStickerCoord(val, min = 8, max = 92) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 50;
  return Math.max(min, Math.min(max, num));
}
