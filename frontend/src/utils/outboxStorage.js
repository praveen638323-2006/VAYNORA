export function outboxStorageKey(userId) {
  return `vaynora_outbox:${userId}`;
}

export function outboxKeyStorageKey(userId) {
  return `vaynora_outbox_key:${userId}`;
}

function bytesToBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return globalThis.btoa(binary);
}

function base64ToBytes(b64) {
  const binary = globalThis.atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function filterValidOutboxItems(parsed) {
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
}

async function getOrCreateSessionOutboxKey(
  userId,
  createIfMissing = false,
  keyStorage = globalThis?.sessionStorage
) {
  const cryptoApi = globalThis?.crypto?.subtle;
  if (!cryptoApi || userId == null) return null;

  const keyName = outboxKeyStorageKey(userId);
  try {
    const existingB64 = keyStorage?.getItem?.(keyName);
    if (existingB64) {
      const rawBytes = base64ToBytes(existingB64);
      if (rawBytes.length === 32) {
        return await cryptoApi.importKey(
          "raw",
          rawBytes,
          { name: "AES-GCM" },
          false,
          ["encrypt", "decrypt"]
        );
      }
    }
  } catch {
    return null;
  }

  if (!createIfMissing) return null;

  const rawKey = new Uint8Array(32);
  globalThis.crypto.getRandomValues(rawKey);
  try {
    keyStorage?.setItem?.(keyName, bytesToBase64(rawKey));
  } catch {
    return null;
  }
  return cryptoApi.importKey(
    "raw",
    rawKey,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function readOutboxEncrypted(
  userId,
  storage = globalThis?.localStorage,
  keyStorage = globalThis?.sessionStorage
) {
  if (userId == null) return [];
  try {
    const raw = storage?.getItem?.(outboxStorageKey(userId));
    if (!raw) return [];
    const envelope = JSON.parse(raw);

    // Reject plaintext envelopes cleanly instead of exposing stale/unprotected drafts
    if (
      !envelope ||
      Array.isArray(envelope) ||
      envelope.v !== 2 ||
      envelope.alg !== "AES-256-GCM" ||
      typeof envelope.iv !== "string" ||
      typeof envelope.ciphertext !== "string"
    ) {
      return [];
    }

    const cryptoKey = await getOrCreateSessionOutboxKey(
      userId,
      false,
      keyStorage
    );
    if (!cryptoKey) return [];

    const iv = base64ToBytes(envelope.iv);
    const ciphertext = base64ToBytes(envelope.ciphertext);
    const aad = new TextEncoder().encode(`vaynora:outbox:v2:${userId}`);
    const decryptedBuf = await globalThis.crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: aad },
      cryptoKey,
      ciphertext
    );
    const decoded = new TextDecoder().decode(decryptedBuf);
    return filterValidOutboxItems(JSON.parse(decoded));
  } catch {
    return [];
  }
}

export async function writeOutboxEncrypted(
  userId,
  items = [],
  storage = globalThis?.localStorage,
  keyStorage = globalThis?.sessionStorage
) {
  if (userId == null) return false;
  const keyName = outboxStorageKey(userId);

  if (!items || items.length === 0) {
    try {
      storage?.removeItem?.(keyName);
    } catch {
      // Ignore storage error
    }
    return true;
  }

  try {
    const cryptoKey = await getOrCreateSessionOutboxKey(
      userId,
      true,
      keyStorage
    );
    if (!cryptoKey) return false;

    const iv = new Uint8Array(12);
    globalThis.crypto.getRandomValues(iv);
    const aad = new TextEncoder().encode(`vaynora:outbox:v2:${userId}`);
    const encoded = new TextEncoder().encode(JSON.stringify(items));

    const cipherBuf = await globalThis.crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: aad },
      cryptoKey,
      encoded
    );

    const envelope = {
      v: 2,
      alg: "AES-256-GCM",
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
    };
    storage?.setItem?.(keyName, JSON.stringify(envelope));
    return true;
  } catch {
    return false;
  }
}

export async function enqueueOutboxItemEncrypted(
  userId,
  item,
  storage = globalThis?.localStorage,
  keyStorage = globalThis?.sessionStorage
) {
  const current = await readOutboxEncrypted(userId, storage, keyStorage);
  if (
    current.some((existing) => existing.clientMessageId === item.clientMessageId)
  ) {
    return current;
  }
  const next = [...current, item];
  await writeOutboxEncrypted(userId, next, storage, keyStorage);
  return next;
}

export async function removeOutboxItemEncrypted(
  userId,
  clientMessageId,
  storage = globalThis?.localStorage,
  keyStorage = globalThis?.sessionStorage
) {
  const current = await readOutboxEncrypted(userId, storage, keyStorage);
  const next = current.filter(
    (item) => item.clientMessageId !== clientMessageId
  );
  await writeOutboxEncrypted(userId, next, storage, keyStorage);
  return next;
}

export function readOutbox(userId, storage = globalThis?.localStorage) {
  if (userId == null) return [];
  try {
    const raw = storage?.getItem?.(outboxStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return filterValidOutboxItems(parsed);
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

export function clearOutbox(
  userId,
  storage = globalThis?.localStorage,
  keyStorage = globalThis?.sessionStorage
) {
  if (userId == null) return;
  try {
    storage?.removeItem?.(outboxStorageKey(userId));
  } catch {
    // Ignore
  }
  try {
    keyStorage?.removeItem?.(outboxKeyStorageKey(userId));
  } catch {
    // Ignore
  }
}

export function computeRetryDelayMs(attempt = 0) {
  const clamped = Math.max(0, Math.min(Number(attempt) || 0, 4));
  return 1000 * 2 ** clamped;
}
