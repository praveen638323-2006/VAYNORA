import test from "node:test";
import assert from "node:assert/strict";
import {
  applyDeliveredReceipt,
  applyMessageDelete,
  applyMessageUpdate,
  applyReadReceipt,
  filterConversations,
  formatConversation,
  formatDateDivider,
  formatLastSeen,
  formatTypingLabel,
  generateClientMessageId,
  getOtherParticipant,
  groupMessagesByDate,
  mergeServerMessages,
  sortConversationsByActivity,
  upsertMessage,
} from "../src/utils/chatHelpers.js";

test("getOtherParticipant and formatConversation resolve personal and group chats", () => {
  const personal = {
    conversation_id: 10,
    conversation_type: "personal",
    name: null,
    participants: [
      { id: 1, full_name: "Alice", email: "alice@test.com" },
      { id: 2, full_name: "Bob", email: "bob@test.com" },
    ],
  };

  assert.equal(getOtherParticipant(personal, 1)?.full_name, "Bob");
  const formattedPersonal = formatConversation(personal, 1);
  assert.equal(formattedPersonal.name, "Bob");
  assert.equal(formattedPersonal.avatar, "B");
  assert.equal(formattedPersonal.type, "personal");

  const group = {
    conversation_id: 11,
    conversation_type: "group",
    name: "VAYNORA Core",
    participants: [{ id: 1 }, { id: 2 }, { id: 3 }],
  };
  const formattedGroup = formatConversation(group, 1);
  assert.equal(formattedGroup.name, "VAYNORA Core");
  assert.equal(formattedGroup.avatar, "V");
  assert.equal(formattedGroup.type, "group");
});

test("filterConversations filters by query and All/Personal/Groups tabs", () => {
  const items = [
    { conversation_id: 1, name: "Bob", type: "personal" },
    { conversation_id: 2, name: "Engineering Team", type: "group" },
  ];

  assert.equal(filterConversations(items, "", "All").length, 2);
  assert.deepEqual(
    filterConversations(items, "", "Personal").map((c) => c.conversation_id),
    [1]
  );
  assert.deepEqual(
    filterConversations(items, "", "Groups").map((c) => c.conversation_id),
    [2]
  );
  assert.deepEqual(
    filterConversations(items, "eng", "All").map((c) => c.conversation_id),
    [2]
  );
});

test("formatDateDivider and groupMessagesByDate compute Today, Yesterday, and older buckets", () => {
  const ref = new Date(2026, 11, 15, 18, 0, 0); // Dec 15, 2026
  const todayIso = new Date(2026, 11, 15, 10, 0, 0).toISOString();
  const yesterdayIso = new Date(2026, 11, 14, 15, 0, 0).toISOString();
  const olderIso = new Date(2026, 10, 20, 9, 0, 0).toISOString();

  assert.equal(formatDateDivider(todayIso, ref), "Today");
  assert.equal(formatDateDivider(yesterdayIso, ref), "Yesterday");

  const groups = groupMessagesByDate(
    [
      { id: 1, created_at: olderIso },
      { id: 2, created_at: yesterdayIso },
      { id: 3, created_at: todayIso },
      { id: 4, created_at: todayIso },
    ],
    ref
  );

  assert.equal(groups.length, 3);
  assert.equal(groups[1].label, "Yesterday");
  assert.equal(groups[2].label, "Today");
  assert.equal(groups[2].items.length, 2);
});

test("upsertMessage prevents duplicates by id and client_message_id and preserves chronological order", () => {
  const cid = generateClientMessageId();
  assert.ok(cid.length > 8);

  let list = upsertMessage([], {
    id: null,
    client_message_id: cid,
    content: "Pending msg",
    created_at: "2026-12-15T10:00:02.000Z",
    deliveryState: "sending",
  });
  assert.equal(list.length, 1);

  // Older message arrives -> sorted before pending
  list = upsertMessage(list, {
    id: 40,
    client_message_id: "other-cid",
    content: "Earlier msg",
    created_at: "2026-12-15T10:00:01.000Z",
  });
  assert.equal(list.length, 2);
  assert.equal(list[0].id, 40);

  // Server confirms pending message with id 41 -> replaces without duplicating
  list = upsertMessage(list, {
    id: 41,
    client_message_id: cid,
    content: "Pending msg",
    created_at: "2026-12-15T10:00:02.000Z",
  });
  assert.equal(list.length, 2);
  assert.equal(list[1].id, 41);
  assert.equal(list[1].deliveryState, "sent");

  // Duplicate broadcast by id 41 -> no duplicate added
  list = upsertMessage(list, {
    id: 41,
    content: "Pending msg",
    created_at: "2026-12-15T10:00:02.000Z",
  });
  assert.equal(list.length, 2);
});

test("applyMessageUpdate, applyMessageDelete, and mergeServerMessages sync cleanly", () => {
  const local = [
    { id: 1, content: "One", created_at: "2026-12-15T10:00:00Z", deliveryState: "sent" },
    { id: null, client_message_id: "q-1", content: "Queued", created_at: "2026-12-15T10:02:00Z", deliveryState: "queued" },
  ];

  const merged = mergeServerMessages(local, [
    { id: 1, content: "One", created_at: "2026-12-15T10:00:00Z" },
    { id: 2, content: "Missed while offline", created_at: "2026-12-15T10:01:00Z" },
  ]);

  assert.equal(merged.length, 3);
  assert.equal(merged[1].id, 2);
  assert.equal(merged[2].client_message_id, "q-1");

  const updated = applyMessageUpdate(merged, {
    id: 2,
    content: "Edited",
    updated_at: "2026-12-15T10:03:00Z",
  });
  assert.equal(updated[1].content, "Edited");

  const deleted = applyMessageDelete(updated, 1);
  assert.equal(deleted.length, 2);
  assert.equal(deleted[0].id, 2);
});

test("presence, typing labels, unread filter, sorting, and delivery/read receipts work accurately", () => {
  const convs = [
    { conversation_id: 1, name: "Bob", type: "personal", unread_count: 0, last_message_at: "2026-12-15T10:00:00Z" },
    { conversation_id: 2, name: "Core Team", type: "group", unread_count: 3, last_message_at: "2026-12-15T12:00:00Z" },
  ];
  const sorted = sortConversationsByActivity(convs);
  assert.equal(sorted[0].conversation_id, 2);
  assert.deepEqual(
    filterConversations(sorted, "", "Unread").map((c) => c.conversation_id),
    [2]
  );

  const ref = new Date("2026-12-15T18:00:00.000Z");
  assert.equal(formatLastSeen(true, null, ref), "Online");
  assert.equal(formatLastSeen(false, null, ref), "Offline");
  assert.equal(formatLastSeen(false, "2026-12-15T17:59:45.000Z", ref), "Last seen just now");

  assert.equal(formatTypingLabel([]), "");
  assert.equal(formatTypingLabel(["Alice"]), "Alice is typing...");
  assert.equal(formatTypingLabel(["Alice", "Bob"]), "Alice and Bob are typing...");
  assert.equal(formatTypingLabel(["Alice", "Bob", "Charlie"]), "Alice, Bob and 1 more are typing...");

  let msgs = [{ id: 10, delivery_status: "sent", delivered_to: [], read_by: [] }];
  msgs = applyDeliveredReceipt(msgs, {
    message_ids: [10],
    recipient_id: 2,
    delivered_at: "2026-12-15T18:01:00.000Z",
  });
  assert.equal(msgs[0].delivery_status, "delivered");
  assert.equal(msgs[0].delivered_to.length, 1);

  msgs = applyReadReceipt(msgs, {
    message_ids: [10],
    reader_id: 2,
    reader_name: "Bob",
    read_at: "2026-12-15T18:02:00.000Z",
  });
  assert.equal(msgs[0].delivery_status, "read");
  assert.equal(msgs[0].read_by[0].full_name, "Bob");
});
