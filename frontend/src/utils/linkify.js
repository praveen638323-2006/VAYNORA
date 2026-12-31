const URL_PATTERN = /((?:https?:\/\/|www\.)[^\s<>"{}|\\^`[\]]+)/gi;
const TRAILING_PUNCT_PATTERN = /[.,;:!?)]+$/;

/**
 * Validate that a candidate URL resolves cleanly to http: or https: only.
 * Explicitly blocks javascript:, data:, vbscript:, file:, and malformed URLs.
 */
export function getSafeHttpHref(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const candidate = /^www\./i.test(trimmed) ? `https://${trimmed}` : trimmed;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Split message text into safe renderable segments without using HTML injection.
 * Preserves exact original text, spacing, and newlines.
 */
export function parseMessageLinks(text) {
  if (typeof text !== "string" || !text) {
    return [];
  }

  const segments = [];
  let lastIndex = 0;

  for (const match of text.matchAll(URL_PATTERN)) {
    const matchIndex = match.index ?? 0;
    const rawMatch = match[0];

    if (matchIndex > lastIndex) {
      segments.push({ type: "text", value: text.slice(lastIndex, matchIndex) });
    }

    // Separate common trailing sentence punctuation (e.g. "Visit https://a.com.")
    const trailingMatch = rawMatch.match(TRAILING_PUNCT_PATTERN);
    const trailing = trailingMatch ? trailingMatch[0] : "";
    const urlText = trailing ? rawMatch.slice(0, -trailing.length) : rawMatch;
    const href = getSafeHttpHref(urlText);

    if (href) {
      segments.push({ type: "link", value: urlText, href });
    } else {
      segments.push({ type: "text", value: urlText });
    }

    if (trailing) {
      segments.push({ type: "text", value: trailing });
    }

    lastIndex = matchIndex + rawMatch.length;
  }

  if (lastIndex < text.length) {
    segments.push({ type: "text", value: text.slice(lastIndex) });
  }

  return segments;
}
