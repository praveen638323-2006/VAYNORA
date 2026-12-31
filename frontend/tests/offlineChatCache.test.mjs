import test from "node:test";
import assert from "node:assert/strict";
import {
  clearOfflineChatCache,
  readCachedConversations,
  readCachedMessages,
  readLastSyncedAt,
  saveCachedConversations,
  saveCachedMessages,
  searchCachedMessages,
} from "../src/utils/offlineChatCache.js";

function createMockStorage() {
  const map = new Map();
  return {
    get length() {
      return map.size;
    },
    key: (i) => Array.from(map.keys())[i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test("offline chat cache encrypts conversations, excludes Lock Vault, and isolates accounts", async () => {
  const storage = createMockStorage();
  const keyStorage = createMockStorage();

  const syncedAt = await saveCachedConversations(
    1,
    [
      { conversation_id: 10, conversation_type: "personal", name: "Alice", is_locked: false },
      { conversation_id: 11, conversation_type: "personal", name: "Secret Vault", is_locked: true },
    ],
    storage,
    keyStorage
  );
  assert.ok(syncedAt);
  assert.equal(readLastSyncedAt(1, storage), syncedAt);

  // Raw stored value must be AES-256-GCM ciphertext, NOT plaintext
  const raw = storage.getItem("vaynora_offline_convs:1");
  assert.ok(raw.includes("AES-256-GCM"));
  assert.ok(!raw.includes("Secret Vault"));
  assert.ok(!raw.includes("Alice"));

  // Reading back returns only unlocked conversations
  const convs = await readCachedConversations(1, storage, keyStorage);
  assert.equal(convs.length, 1);
  assert.equal(convs[0].conversation_id, 10);

  // Different user cannot decrypt user 1 cache
  const user2Convs = await readCachedConversations(2, storage, keyStorage);
  assert.deepEqual(user2Convs, []);

  // Logout wipes cache & session key completely
  clearOfflineChatCache(1, storage, keyStorage);
  assert.equal(storage.getItem("vaynora_offline_convs:1"), null);
  assert.equal(keyStorage.getItem("vaynora_offline_key:1"), null);
});

test("offline message cache deduplicates, refuses locked chats, and supports local search", async () => {
  const storage = createMockStorage();
  const keyStorage = createMockStorage();

  const ok = await saveCachedMessages(
    5,
    42,
    [
      { id: 1, content: "Hello offline world", sender_id: 5 },
      { id: 1, content: "Hello offline world", sender_id: 5 }, // duplicate
      { id: 2, content: "Meeting at 3pm", sender_id: 6 },
    ],
    false,
    storage,
    keyStorage
  );
  assert.equal(ok, true);

  const msgs = await readCachedMessages(5, 42, storage, keyStorage);
  assert.equal(msgs.length, 2);

  const hits = searchCachedMessages(msgs, "meeting");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, 2);

  // Saving with isLocked=true refuses and purges any prior cache
  const lockedSave = await saveCachedMessages(
    5,
    42,
    [{ id: 99, content: "Vault secret", sender_id: 5 }],
    true,
    storage,
    keyStorage
  );
  assert.equal(lockedSave, false);
  const afterPurge = await readCachedMessages(5, 42, storage, keyStorage);
  assert.deepEqual(afterPurge, []);
});
