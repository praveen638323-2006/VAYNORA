export function getOtherParticipant(conversation, currentUserId) {
  if (!conversation || currentUserId == null) return null;
  return (
    conversation.participants?.find(
      (participant) => Number(participant.id) !== Number(currentUserId)
    ) || null
  );
}

export function formatConversation(conversation, currentUserId) {
  const otherUser = getOtherParticipant(conversation, currentUserId);
  const name =
    conversation.conversation_type === "group"
      ? conversation.name || "Group Conversation"
      : otherUser?.full_name || "Unknown User";

  return {
    ...conversation,
    name,
    avatar: name.trim().charAt(0).toUpperCase() || "V",
    type: conversation.conversation_type,
    otherUser,
  };
}

export function filterConversations(conversations, searchQuery = "", tab = "All") {
  const normalizedQuery = searchQuery.trim().toLowerCase();

  return conversations.filter((chat) => {
    const matchesSearch =
      !normalizedQuery ||
      (chat.name || "").toLowerCase().includes(normalizedQuery);

    const matchesTab =
      tab === "All" ||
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
