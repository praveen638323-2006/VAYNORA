import test from "node:test";
import assert from "node:assert/strict";
import {
  clearOutbox,
  computeRetryDelayMs,
  enqueueOutboxItem,
  outboxStorageKey,
  readOutbox,
  removeOutboxItem,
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
