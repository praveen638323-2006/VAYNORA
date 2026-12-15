import test from "node:test";
import assert from "node:assert/strict";
import {
  filterConversations,
  formatConversation,
  formatDateDivider,
  getOtherParticipant,
  groupMessagesByDate,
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
