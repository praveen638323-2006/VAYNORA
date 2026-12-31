export const SEASONAL_THEMES = [
  {
    id: "new_year",
    name: "New Year 2027",
    periodKey: "new_year_2027",
    badge: "HAPPY NEW YEAR 2027",
    logoSubtext: "2027 EDITION",
    logoMark: "27",
    greetingTitle: "HAPPY NEW YEAR 2027",
    greetingTagline: "New Year. New Connections. New Possibilities.",
    greetingMessage:
      "Wishing you a year filled with meaningful conversations, lasting friendships, and effortless collaboration on VAYNORA.",
    ctaLabel: "Let's Celebrate",
    primaryColor: "#f5c451",
    secondaryColor: "#8b5cf6",
    accentGlow: "rgba(245, 196, 81, 0.34)",
    decorations: ["✦", "✧", "⋆", "✨"],
    hasHeroOverlay: true,
    matchesDate: (month, day) =>
      (month === 12 && day >= 31) || (month === 1 && day <= 7),
  },
  {
    id: "pongal",
    name: "Pongal",
    periodKey: "pongal",
    badge: "HAPPY PONGAL",
    logoSubtext: "HARVEST EDITION",
    logoMark: "V",
    greetingTitle: "Happy Pongal",
    greetingTagline: "May your days overflow with warmth, harvest, and joy.",
    greetingMessage: "Celebrating gratitude, togetherness, and new beginnings.",
    ctaLabel: "Let's Celebrate",
    primaryColor: "#f59e0b",
    secondaryColor: "#ef4444",
    accentGlow: "rgba(245, 158, 11, 0.30)",
    decorations: ["☀", "✦", "❖", "✧"],
    hasHeroOverlay: false,
    matchesDate: (month, day) => month === 1 && day >= 13 && day <= 17,
  },
  {
    id: "republic_day",
    name: "Republic Day",
    periodKey: "republic_day",
    badge: "HAPPY REPUBLIC DAY",
    logoSubtext: "INDIA EDITION",
    logoMark: "V",
    greetingTitle: "Happy Republic Day",
    greetingTagline: "Celebrating unity, integrity, and connected voices.",
    greetingMessage: "Honoring the spirit of India across every conversation.",
    ctaLabel: "Continue",
    primaryColor: "#ff9933",
    secondaryColor: "#138808",
    accentGlow: "rgba(255, 153, 51, 0.28)",
    decorations: ["✦", "◈", "✧", "⋆"],
    hasHeroOverlay: false,
    matchesDate: (month, day) => month === 1 && day >= 25 && day <= 27,
  },
  {
    id: "valentines",
    name: "Valentine's Day",
    periodKey: "valentines",
    badge: "HAPPY VALENTINE'S DAY",
    logoSubtext: "LOVE EDITION",
    logoMark: "V",
    greetingTitle: "Happy Valentine's Day",
    greetingTagline: "Closer conversations with the people who matter most.",
    greetingMessage: "Celebrating warmth, kindness, and genuine connections.",
    ctaLabel: "Continue",
    primaryColor: "#ec4899",
    secondaryColor: "#f43f5e",
    accentGlow: "rgba(236, 72, 153, 0.30)",
    decorations: ["♡", "✦", "♥", "✧"],
    hasHeroOverlay: false,
    matchesDate: (month, day) => month === 2 && day >= 12 && day <= 15,
  },
  {
    id: "holi",
    name: "Holi",
    periodKey: "holi",
    badge: "HAPPY HOLI",
    logoSubtext: "COLORS EDITION",
    logoMark: "V",
    greetingTitle: "Happy Holi",
    greetingTagline: "Wishing you a vibrant festival of colors and connection.",
    greetingMessage: "May every chat shine bright with joy and laughter.",
    ctaLabel: "Continue",
    primaryColor: "#e879f9",
    secondaryColor: "#22d3ee",
    accentGlow: "rgba(232, 121, 249, 0.32)",
    decorations: ["●", "✦", "◆", "✧"],
    hasHeroOverlay: false,
    matchesDate: (month, day) => month === 3 && day >= 2 && day <= 5,
  },
  {
    id: "womens_day",
    name: "Women's Day",
    periodKey: "womens_day",
    badge: "HAPPY WOMEN'S DAY",
    logoSubtext: "STRENGTH EDITION",
    logoMark: "V",
    greetingTitle: "Happy Women's Day",
    greetingTagline: "Honoring brilliance, resilience, and leadership everywhere.",
    greetingMessage: "Celebrating every voice shaping our connected world.",
    ctaLabel: "Continue",
    primaryColor: "#c084fc",
    secondaryColor: "#f472b6",
    accentGlow: "rgba(192, 132, 252, 0.30)",
    decorations: ["✦", "✧", "✿", "⋆"],
    hasHeroOverlay: false,
    matchesDate: (month, day) => month === 3 && day >= 7 && day <= 9,
  },
  {
    id: "tamil_new_year",
    name: "Tamil New Year",
    periodKey: "tamil_new_year",
    badge: "PUTHANDU VAZHTHUKAL",
    logoSubtext: "PUTHANDU EDITION",
    logoMark: "V",
    greetingTitle: "Puthandu Vazhthukal",
    greetingTagline: "New dawn, renewed hopes, and bright connections.",
    greetingMessage: "Wishing prosperity, peace, and happiness this Tamil New Year.",
    ctaLabel: "Continue",
    primaryColor: "#fbbf24",
    secondaryColor: "#f97316",
    accentGlow: "rgba(251, 191, 36, 0.30)",
    decorations: ["❀", "✦", "✧", "☀"],
    hasHeroOverlay: false,
    matchesDate: (month, day) => month === 4 && day >= 13 && day <= 15,
  },
  {
    id: "independence_day",
    name: "Independence Day",
    periodKey: "independence_day",
    badge: "HAPPY INDEPENDENCE DAY",
    logoSubtext: "FREEDOM EDITION",
    logoMark: "V",
    greetingTitle: "Happy Independence Day",
    greetingTagline: "Celebrating freedom, unity, and shared progress.",
    greetingMessage: "Wishing every citizen pride, peace, and prosperity.",
    ctaLabel: "Continue",
    primaryColor: "#ff9933",
    secondaryColor: "#138808",
    accentGlow: "rgba(255, 153, 51, 0.28)",
    decorations: ["✦", "◈", "✧", "⋆"],
    hasHeroOverlay: false,
    matchesDate: (month, day) => month === 8 && day >= 14 && day <= 16,
  },
  {
    id: "diwali",
    name: "Diwali",
    periodKey: "diwali",
    badge: "HAPPY DIWALI",
    logoSubtext: "FESTIVAL OF LIGHTS",
    logoMark: "V",
    greetingTitle: "Happy Diwali",
    greetingTagline: "May the glow of lights brighten every connection.",
    greetingMessage: "Wishing you warmth, sparkle, and joyful moments together.",
    ctaLabel: "Let's Celebrate",
    primaryColor: "#fbbf24",
    secondaryColor: "#f97316",
    accentGlow: "rgba(251, 191, 36, 0.34)",
    decorations: ["✦", "✧", "◈", "✨"],
    hasHeroOverlay: false,
    matchesDate: (month, day) =>
      (month === 10 && day >= 28) || (month === 11 && day <= 12),
  },
  {
    id: "christmas",
    name: "Christmas",
    periodKey: "christmas",
    badge: "MERRY CHRISTMAS",
    logoSubtext: "HOLIDAY EDITION",
    logoMark: "V",
    greetingTitle: "Merry Christmas",
    greetingTagline: "Warm wishes, festive cheer, and closer connections.",
    greetingMessage: "May your holidays sparkle with kindness and laughter.",
    ctaLabel: "Let's Celebrate",
    primaryColor: "#ef4444",
    secondaryColor: "#22c55e",
    accentGlow: "rgba(239, 68, 68, 0.28)",
    decorations: ["❄", "✦", "✧", "⋆"],
    hasHeroOverlay: false,
    matchesDate: (month, day) => month === 12 && day >= 20 && day <= 26,
  },
];

const SEASON_SEEN_PREFIX = "vaynora_login_season_seen_";

export function getSeasonById(id) {
  if (!id || typeof id !== "string") return null;
  const normalized = id.trim().toLowerCase();
  return SEASONAL_THEMES.find((t) => t.id === normalized) || null;
}

export function resolveActiveSeason(date = new Date(), search = "") {
  if (typeof search === "string" && search.includes("season=")) {
    try {
      const params = new URLSearchParams(search);
      const previewId = params.get("season");
      const previewTheme = getSeasonById(previewId);
      if (previewTheme) return previewTheme;
    } catch {
      // ignore malformed query strings
    }
  }

  const month = date.getMonth() + 1;
  const day = date.getDate();
  return SEASONAL_THEMES.find((t) => t.matchesDate(month, day)) || null;
}

export function hasSeenSeasonGreeting(periodKey, storage = globalThis?.localStorage) {
  if (!periodKey || !storage?.getItem) return false;
  try {
    return storage.getItem(`${SEASON_SEEN_PREFIX}${periodKey}`) === "1";
  } catch {
    return false;
  }
}

export function markSeasonGreetingSeen(periodKey, storage = globalThis?.localStorage) {
  if (!periodKey || !storage?.setItem) return;
  try {
    storage.setItem(`${SEASON_SEEN_PREFIX}${periodKey}`, "1");
  } catch {
    // ignore storage restriction errors
  }
}
