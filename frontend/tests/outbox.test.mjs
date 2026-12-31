import test from "node:test";
import assert from "node:assert/strict";
import {
  clearOutbox,
  computeRetryDelayMs,
  enqueueOutboxItem,
  enqueueOutboxItemEncrypted,
  outboxKeyStorageKey,
  outboxStorageKey,
  readOutbox,
  readOutboxEncrypted,
  removeOutboxItem,
  removeOutboxItemEncrypted,
} from "../src/utils/outboxStorage.js";

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test("persistent outbox queues, deduplicates, isolates per user, and removes cleanly", () => {
  const storage = createMemoryStorage();

  enqueueOutboxItem(
    1,
    { conversationId: 10, content: "Hello offline", clientMessageId: "cid-1" },
    storage
  );
  // Duplicate clientMessageId ignored
  enqueueOutboxItem(
    1,
    { conversationId: 10, content: "Hello offline", clientMessageId: "cid-1" },
    storage
  );
  enqueueOutboxItem(
    2,
    { conversationId: 20, content: "Other user msg", clientMessageId: "cid-2" },
    storage
  );

  assert.equal(readOutbox(1, storage).length, 1);
  assert.equal(readOutbox(2, storage).length, 1);

  removeOutboxItem(1, "cid-1", storage);
  assert.equal(readOutbox(1, storage).length, 0);
  assert.equal(storage.getItem(outboxStorageKey(1)), null);
  assert.equal(readOutbox(2, storage).length, 1);

  clearOutbox(2, storage);
  assert.equal(readOutbox(2, storage).length, 0);
});

test("readOutbox handles corrupted storage safely and computeRetryDelayMs backs off", () => {
  const storage = createMemoryStorage();
  storage.setItem(outboxStorageKey(7), "{not-valid-json");
  assert.deepEqual(readOutbox(7, storage), []);

  assert.equal(computeRetryDelayMs(0), 1000);
  assert.equal(computeRetryDelayMs(1), 2000);
  assert.equal(computeRetryDelayMs(2), 4000);
  assert.equal(computeRetryDelayMs(4), 16000);
  assert.equal(computeRetryDelayMs(99), 16000);
});

test("encrypted offline outbox stores AES-256-GCM ciphertext, isolates accounts, and wipes key on logout", async () => {
  const localStore = createMemoryStorage();
  const sessionStore = createMemoryStorage();

  await enqueueOutboxItemEncrypted(
    11,
    { conversationId: 55, content: "Top secret offline draft", clientMessageId: "enc-1" },
    localStore,
    sessionStore
  );

  const rawStored = localStore.getItem(outboxStorageKey(11));
  assert.ok(rawStored);
  assert.equal(rawStored.includes("Top secret offline draft"), false);

  const envelope = JSON.parse(rawStored);
  assert.equal(envelope.v, 2);
  assert.equal(envelope.alg, "AES-256-GCM");
  assert.ok(sessionStore.getItem(outboxKeyStorageKey(11)));

  // Authorized user + matching session key decrypts cleanly
  const items = await readOutboxEncrypted(11, localStore, sessionStore);
  assert.equal(items.length, 1);
  assert.equal(items[0].content, "Top secret offline draft");

  // Other user cannot decrypt or read user 11's outbox
  assert.deepEqual(await readOutboxEncrypted(22, localStore, sessionStore), []);

  // Tampered ciphertext fails closed
  const tampered = { ...envelope, ciphertext: "AAAA" + envelope.ciphertext.slice(4) };
  localStore.setItem(outboxStorageKey(11), JSON.stringify(tampered));
  assert.deepEqual(await readOutboxEncrypted(11, localStore, sessionStore), []);

  // Restore valid item then remove + clear on logout
  await enqueueOutboxItemEncrypted(
    11,
    { conversationId: 55, content: "Retry payload", clientMessageId: "enc-2" },
    localStore,
    sessionStore
  );
  await removeOutboxItemEncrypted(11, "enc-2", localStore, sessionStore);
  assert.equal((await readOutboxEncrypted(11, localStore, sessionStore)).length, 0);

  await enqueueOutboxItemEncrypted(
    11,
    { conversationId: 55, content: "Logout wipe check", clientMessageId: "enc-3" },
    localStore,
    sessionStore
  );
  clearOutbox(11, localStore, sessionStore);
  assert.equal(localStore.getItem(outboxStorageKey(11)), null);
  assert.equal(sessionStore.getItem(outboxKeyStorageKey(11)), null);
});
