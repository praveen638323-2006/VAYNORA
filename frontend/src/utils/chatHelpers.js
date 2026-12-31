export function getOtherParticipant(conversation, currentUserId) {
  if (!conversation || currentUserId == null) return null;
  return (
    conversation.participants?.find(
      (participant) => Number(participant.id) !== Number(currentUserId)
    ) || null
  );
}

export function formatConversation(conversation, currentUserId, presenceByUser = {}) {
  const otherUser = getOtherParticipant(conversation, currentUserId);
  const otherPresence = otherUser ? presenceByUser[otherUser.id] : null;
  const resolvedOther = otherUser
    ? {
        ...otherUser,
        is_online:
          otherPresence?.is_online ?? Boolean(otherUser.is_online),
        last_seen_at:
          otherPresence?.last_seen_at ?? otherUser.last_seen_at ?? null,
      }
    : null;

  const name =
    conversation.conversation_type === "group"
      ? conversation.name || "Group Conversation"
      : resolvedOther?.full_name || "Unknown User";

  return {
    ...conversation,
    name,
    avatar: name.trim().charAt(0).toUpperCase() || "V",
    type: conversation.conversation_type,
    otherUser: resolvedOther,
    unread_count: Number(conversation.unread_count || 0),
    is_archived: Boolean(conversation.is_archived),
    archived_at: conversation.archived_at ?? null,
  };
}

export function sortConversationsByActivity(conversations = []) {
  return [...conversations].sort((a, b) => {
    const timeA = Date.parse(a?.last_message_at || a?.created_at || "") || 0;
    const timeB = Date.parse(b?.last_message_at || b?.created_at || "") || 0;
    if (timeB !== timeA) return timeB - timeA;
    return Number(b?.conversation_id || 0) - Number(a?.conversation_id || 0);
  });
}

export function filterConversations(conversations, searchQuery = "", tab = "All") {
  const normalizedQuery = searchQuery.trim().toLowerCase();

  return conversations.filter((chat) => {
    const matchesSearch =
      !normalizedQuery ||
      (chat.name || "").toLowerCase().includes(normalizedQuery);

    const matchesTab =
      tab === "All" ||
      (tab === "Unread" && Number(chat.unread_count || 0) > 0) ||
      (tab === "Personal" && chat.type === "personal") ||
      (tab === "Groups" && chat.type === "group");

    return matchesSearch && matchesTab;
  });
}

export function formatDateDivider(isoString, referenceDate = new Date()) {
  if (!isoString) return "Earlier";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "Earlier";

  const startOfDay = (d) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round(
    (startOfDay(referenceDate) - startOfDay(date)) / 86400000
  );

  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";

  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year:
      date.getFullYear() === referenceDate.getFullYear()
        ? undefined
        : "numeric",
  });
}

export function groupMessagesByDate(messages = [], referenceDate = new Date()) {
  const groups = [];
  let currentLabel = null;

  for (const message of messages) {
    const label = formatDateDivider(message.created_at, referenceDate);
    if (label !== currentLabel) {
      currentLabel = label;
      groups.push({ label, items: [message] });
    } else {
      groups[groups.length - 1].items.push(message);
    }
  }

  return groups;
}

export function formatMessageTime(isoString) {
  if (!isoString) return "";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatLastSeen(isOnline, lastSeenIso, referenceDate = new Date()) {
  if (isOnline) return "Online";
  if (!lastSeenIso) return "Offline";

  const date = new Date(lastSeenIso);
  if (Number.isNaN(date.getTime())) return "Offline";

  const diffSeconds = Math.floor((referenceDate.getTime() - date.getTime()) / 1000);
  if (diffSeconds >= 0 && diffSeconds < 60) {
    return "Last seen just now";
  }

  const dayLabel = formatDateDivider(lastSeenIso, referenceDate);
  const timeLabel = formatMessageTime(lastSeenIso);
  if (dayLabel === "Today" || dayLabel === "Yesterday") {
    return `Last seen ${dayLabel.toLowerCase()} at ${timeLabel}`;
  }
  return `Last seen ${dayLabel} at ${timeLabel}`;
}

export function formatTypingLabel(typingUsers = []) {
  if (!Array.isArray(typingUsers) || typingUsers.length === 0) return "";
  if (typingUsers.length === 1) return `${typingUsers[0]} is typing...`;
  if (typingUsers.length === 2) {
    return `${typingUsers[0]} and ${typingUsers[1]} are typing...`;
  }
  return `${typingUsers[0]}, ${typingUsers[1]} and ${typingUsers.length - 2} more are typing...`;
}

export function generateClientMessageId() {
  if (globalThis?.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  const rand = Math.random().toString(16).slice(2, 10);
  return `cid-${Date.now()}-${rand}`;
}

export function sortMessagesChronologically(messages = []) {
  return [...messages].sort((a, b) => {
    const timeA = Date.parse(a?.created_at || "") || 0;
    const timeB = Date.parse(b?.created_at || "") || 0;
    if (timeA !== timeB) return timeA - timeB;

    const idA = typeof a?.id === "number" ? a.id : Number.MAX_SAFE_INTEGER;
    const idB = typeof b?.id === "number" ? b.id : Number.MAX_SAFE_INTEGER;
    return idA - idB;
  });
}

export function upsertMessage(messages = [], incoming) {
  if (!incoming) return messages;

  const idx = messages.findIndex(
    (item) =>
      (item.id != null &&
        incoming.id != null &&
        Number(item.id) === Number(incoming.id)) ||
      (item.client_message_id &&
        incoming.client_message_id &&
        item.client_message_id === incoming.client_message_id)
  );

  if (idx !== -1) {
    const next = [...messages];
    next[idx] = {
      ...next[idx],
      ...incoming,
      deliveryState: incoming.deliveryState || "sent",
    };
    return sortMessagesChronologically(next);
  }

  return sortMessagesChronologically([
    ...messages,
    {
      ...incoming,
      deliveryState: incoming.deliveryState || "sent",
    },
  ]);
}

export function applyMessageUpdate(messages = [], updated) {
  if (!updated || updated.id == null) return messages;
  return messages.map((item) =>
    Number(item.id) === Number(updated.id)
      ? {
          ...item,
          ...updated,
          deliveryState: "sent",
        }
      : item
  );
}

export function applyMessageDelete(messages = [], messageId) {
  if (messageId == null) return messages;
  return messages.filter((item) => Number(item.id) !== Number(messageId));
}

export function applyDeliveredReceipt(messages = [], receipt) {
  const targetIds = new Set((receipt?.message_ids || []).map((id) => Number(id)));
  if (targetIds.size === 0) return messages;

  return messages.map((item) => {
    if (!targetIds.has(Number(item.id))) return item;
    const existingDelivered = item.delivered_to || [];
    const alreadyRecorded = existingDelivered.some(
      (entry) => Number(entry.user_id) === Number(receipt.recipient_id)
    );
    const nextDelivered = alreadyRecorded
      ? existingDelivered
      : [
          ...existingDelivered,
          {
            user_id: receipt.recipient_id,
            delivered_at: receipt.delivered_at,
          },
        ];

    return {
      ...item,
      delivered_to: nextDelivered,
      delivery_status:
        item.delivery_status === "read" ? "read" : "delivered",
    };
  });
}

export function applyReadReceipt(messages = [], receipt) {
  const targetIds = new Set((receipt?.message_ids || []).map((id) => Number(id)));
  if (targetIds.size === 0) return messages;

  return messages.map((item) => {
    if (!targetIds.has(Number(item.id))) return item;
    const existingReadBy = item.read_by || [];
    const alreadyRead = existingReadBy.some(
      (entry) => Number(entry.user_id) === Number(receipt.reader_id)
    );
    const nextReadBy = alreadyRead
      ? existingReadBy
      : [
          ...existingReadBy,
          {
            user_id: receipt.reader_id,
            full_name: receipt.reader_name || null,
            read_at: receipt.read_at,
          },
        ];

    return {
      ...item,
      read_by: nextReadBy,
      delivery_status: "read",
    };
  });
}

export function mergeServerMessages(existingMessages = [], serverMessages = []) {
  let merged = serverMessages.map((msg) => ({
    ...msg,
    deliveryState: "sent",
  }));

  for (const localMsg of existingMessages) {
    if (
      localMsg.deliveryState === "sending" ||
      localMsg.deliveryState === "queued"
    ) {
      const existsOnServer = merged.some(
        (srv) =>
          (srv.id != null &&
            localMsg.id != null &&
            Number(srv.id) === Number(localMsg.id)) ||
          (srv.client_message_id &&
            localMsg.client_message_id &&
            srv.client_message_id === localMsg.client_message_id)
      );
      if (!existsOnServer) {
        merged = upsertMessage(merged, localMsg);
      }
    }
  }

  return sortMessagesChronologically(merged);
}
