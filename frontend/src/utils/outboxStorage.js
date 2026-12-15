export function outboxStorageKey(userId) {
  return `vaynora_outbox:${userId}`;
}

export function readOutbox(userId, storage = globalThis?.localStorage) {
  if (userId == null) return [];
  try {
    const raw = storage?.getItem?.(outboxStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item) =>
        item &&
        item.conversationId != null &&
        typeof item.content === "string" &&
        item.content.trim().length > 0 &&
        typeof item.clientMessageId === "string" &&
        item.clientMessageId.length > 0
    );
  } catch {
    return [];
  }
}

export function writeOutbox(userId, items = [], storage = globalThis?.localStorage) {
  if (userId == null) return;
  try {
    const key = outboxStorageKey(userId);
    if (!items || items.length === 0) {
      storage?.removeItem?.(key);
      return;
    }
    storage?.setItem?.(key, JSON.stringify(items));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function enqueueOutboxItem(userId, item, storage = globalThis?.localStorage) {
  const current = readOutbox(userId, storage);
  if (
    current.some((existing) => existing.clientMessageId === item.clientMessageId)
  ) {
    return current;
  }
  const next = [...current, item];
  writeOutbox(userId, next, storage);
  return next;
}

export function removeOutboxItem(
  userId,
  clientMessageId,
  storage = globalThis?.localStorage
) {
  const current = readOutbox(userId, storage);
  const next = current.filter(
    (item) => item.clientMessageId !== clientMessageId
  );
  writeOutbox(userId, next, storage);
  return next;
}

export function clearOutbox(userId, storage = globalThis?.localStorage) {
  if (userId == null) return;
  try {
    storage?.removeItem?.(outboxStorageKey(userId));
  } catch {
    // Ignore
  }
}

export function computeRetryDelayMs(attempt = 0) {
  const clamped = Math.max(0, Math.min(Number(attempt) || 0, 4));
  return 1000 * 2 ** clamped;
}
