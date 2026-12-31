/**
 * Encrypted AES-256-GCM Offline Chat Cache for VAYNORA.
 *
 * Security invariants:
 * - Uses a per-user random 256-bit AES-GCM key stored ONLY in sessionStorage.
 * - Authenticated Additional Data (AAD) binds ciphertext strictly to userId.
 * - Lock Vault conversations (`is_locked === true`) are NEVER persisted.
 * - Rejects plaintext envelopes.
 * - Wiped completely on logout via clearOfflineChatCache(userId).
 * - Handles storage quota errors gracefully by pruning oldest cached conversations.
 */

const MAX_CACHED_CONVERSATIONS = 100;
const MAX_CACHED_MESSAGES_PER_CONV = 150;

export function chatCacheConvsKey(userId) {
  return `vaynora_offline_convs:${userId}`;
}

export function chatCacheMessagesKey(userId, conversationId) {
  return `vaynora_offline_msgs:${userId}:${conversationId}`;
}

export function chatCacheMetaKey(userId) {
  return `vaynora_offline_meta:${userId}`;
}

export function chatCacheCryptoKeyName(userId) {
  return `vaynora_offline_key:${userId}`;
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

async function getOrCreateCacheKey(
  userId,
  createIfMissing = false,
  keyStorage = globalThis?.sessionStorage
) {
  const cryptoApi = globalThis?.crypto?.subtle;
  if (!cryptoApi || userId == null) return null;

  const keyName = chatCacheCryptoKeyName(userId);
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
  return cryptoApi.importKey("raw", rawKey, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

async function encryptPayload(
  userId,
  payload,
  scope,
  keyStorage = globalThis?.sessionStorage
) {
  const cryptoKey = await getOrCreateCacheKey(userId, true, keyStorage);
  if (!cryptoKey) return null;

  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);
  const aad = new TextEncoder().encode(`vaynora:chatcache:v1:${userId}:${scope}`);
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const cipherBuf = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad },
    cryptoKey,
    encoded
  );
  return JSON.stringify({
    v: 1,
    alg: "AES-256-GCM",
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
  });
}

async function decryptPayload(
  userId,
  rawString,
  scope,
  keyStorage = globalThis?.sessionStorage
) {
  if (!rawString || userId == null) return null;
  try {
    const envelope = JSON.parse(rawString);
    if (
      !envelope ||
      Array.isArray(envelope) ||
      envelope.v !== 1 ||
      envelope.alg !== "AES-256-GCM" ||
      typeof envelope.iv !== "string" ||
      typeof envelope.ciphertext !== "string"
    ) {
      return null;
    }
    const cryptoKey = await getOrCreateCacheKey(userId, false, keyStorage);
    if (!cryptoKey) return null;

    const iv = base64ToBytes(envelope.iv);
    const ciphertext = base64ToBytes(envelope.ciphertext);
    const aad = new TextEncoder().encode(`vaynora:chatcache:v1:${userId}:${scope}`);
    const decryptedBuf = await globalThis.crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: aad },
      cryptoKey,
      ciphertext
    );
    return JSON.parse(new TextDecoder().decode(decryptedBuf));
  } catch {
    return null;
  }
}

function stripSensitiveForCache(conv) {
  if (!conv || conv.is_locked) return null;
  return {
    conversation_id: conv.conversation_id,
    conversation_type: conv.conversation_type,
    name: conv.name || null,
    avatar_url: conv.avatar_url || null,
    participants: Array.isArray(conv.participants)
      ? conv.participants.map((p) => ({
          id: p.id,
          full_name: p.full_name,
          email: p.email,
          profile_picture: p.profile_picture || null,
          is_online: Boolean(p.is_online),
          last_seen_at: p.last_seen_at || null,
          role: p.role || "member",
        }))
      : [],
    last_message: conv.last_message || null,
    last_message_at: conv.last_message_at || null,
    unread_count: Number(conv.unread_count || 0),
    is_archived: Boolean(conv.is_archived),
    archived_at: conv.archived_at || null,
    is_muted: Boolean(conv.is_muted),
    is_locked: false,
    created_at: conv.created_at || null,
  };
}

function deduplicateMessages(messages = []) {
  const seen = new Set();
  const out = [];
  for (const m of messages) {
    if (!m) continue;
    const key =
      m.id != null
        ? `id:${m.id}`
        : m.client_message_id
          ? `cid:${m.client_message_id}`
          : null;
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    out.push(m);
  }
  return out.slice(-MAX_CACHED_MESSAGES_PER_CONV);
}

function pruneOldestMessageCaches(userId, storage) {
  try {
    const prefix = `vaynora_offline_msgs:${userId}:`;
    const keys = [];
    for (let i = 0; i < (storage?.length || 0); i += 1) {
      const k = storage.key(i);
      if (k && k.startsWith(prefix)) keys.push(k);
    }
    if (keys.length > 0) {
      storage.removeItem(keys[0]);
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

export async function saveCachedConversations(
  userId,
  conversations = [],
  storage = globalThis?.localStorage,
  keyStorage = globalThis?.sessionStorage
) {
  if (userId == null || !Array.isArray(conversations)) return false;
  // Strictly exclude Lock Vault conversations from offline cache
  const safeList = conversations
    .map(stripSensitiveForCache)
    .filter(Boolean)
    .slice(0, MAX_CACHED_CONVERSATIONS);

  try {
    const encrypted = await encryptPayload(userId, safeList, "convs", keyStorage);
    if (!encrypted) return false;
    try {
      storage?.setItem?.(chatCacheConvsKey(userId), encrypted);
    } catch {
      pruneOldestMessageCaches(userId, storage);
      storage?.setItem?.(chatCacheConvsKey(userId), encrypted);
    }
    const syncedAt = new Date().toISOString();
    storage?.setItem?.(
      chatCacheMetaKey(userId),
      JSON.stringify({ lastSyncedAt: syncedAt })
    );
    return syncedAt;
  } catch {
    return false;
  }
}

export async function readCachedConversations(
  userId,
  storage = globalThis?.localStorage,
  keyStorage = globalThis?.sessionStorage
) {
  if (userId == null) return [];
  const raw = storage?.getItem?.(chatCacheConvsKey(userId));
  const decoded = await decryptPayload(userId, raw, "convs", keyStorage);
  if (!Array.isArray(decoded)) return [];
  // Double-check Lock Vault exclusion on read
  return decoded.filter((c) => c && !c.is_locked);
}

export async function saveCachedMessages(
  userId,
  conversationId,
  messages = [],
  isLocked = false,
  storage = globalThis?.localStorage,
  keyStorage = globalThis?.sessionStorage
) {
  if (userId == null || conversationId == null) return false;
  if (isLocked) {
    // Never cache locked conversation messages; purge any prior cache
    try {
      storage?.removeItem?.(chatCacheMessagesKey(userId, conversationId));
    } catch {
      // ignore
    }
    return false;
  }
  const clean = deduplicateMessages(messages);
  try {
    const encrypted = await encryptPayload(
      userId,
      clean,
      `msgs:${conversationId}`,
      keyStorage
    );
    if (!encrypted) return false;
    try {
      storage?.setItem?.(chatCacheMessagesKey(userId, conversationId), encrypted);
    } catch {
      pruneOldestMessageCaches(userId, storage);
      storage?.setItem?.(chatCacheMessagesKey(userId, conversationId), encrypted);
    }
    return true;
  } catch {
    return false;
  }
}

export async function readCachedMessages(
  userId,
  conversationId,
  storage = globalThis?.localStorage,
  keyStorage = globalThis?.sessionStorage
) {
  if (userId == null || conversationId == null) return [];
  const raw = storage?.getItem?.(chatCacheMessagesKey(userId, conversationId));
  const decoded = await decryptPayload(
    userId,
    raw,
    `msgs:${conversationId}`,
    keyStorage
  );
  return Array.isArray(decoded) ? decoded : [];
}

export function readLastSyncedAt(userId, storage = globalThis?.localStorage) {
  if (userId == null) return null;
  try {
    const raw = storage?.getItem?.(chatCacheMetaKey(userId));
    if (!raw) return null;
    return JSON.parse(raw)?.lastSyncedAt || null;
  } catch {
    return null;
  }
}

export function clearOfflineChatCache(
  userId,
  storage = globalThis?.localStorage,
  keyStorage = globalThis?.sessionStorage
) {
  if (userId == null) return;
  try {
    const msgPrefix = `vaynora_offline_msgs:${userId}:`;
    const toRemove = [];
    for (let i = 0; i < (storage?.length || 0); i += 1) {
      const k = storage.key(i);
      if (k && k.startsWith(msgPrefix)) toRemove.push(k);
    }
    for (const k of toRemove) storage.removeItem(k);
    storage?.removeItem?.(chatCacheConvsKey(userId));
    storage?.removeItem?.(chatCacheMetaKey(userId));
  } catch {
    // ignore
  }
  try {
    keyStorage?.removeItem?.(chatCacheCryptoKeyName(userId));
  } catch {
    // ignore
  }
}

export function searchCachedMessages(messages = [], query = "") {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return [];
  return messages.filter((m) =>
    String(m?.content || "").toLowerCase().includes(q)
  );
}
