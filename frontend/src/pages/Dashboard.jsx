import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

import API from "../api";
import { useSocket } from "../hooks/useSocket";
import { useToast } from "../hooks/useToast";
import {
  applyDeliveredReceipt,
  applyMessageDelete,
  applyMessageUpdate,
  applyReadReceipt,
  filterConversations,
  formatConversation,
  generateClientMessageId,
  mergeServerMessages,
  sortConversationsByActivity,
  upsertMessage,
} from "../utils/chatHelpers";
import {
  clearOutbox,
  computeRetryDelayMs,
  enqueueOutboxItem,
  readOutbox,
  removeOutboxItem,
} from "../utils/outboxStorage";

import Sidebar from "../components/layout/Sidebar";
import ConversationList from "../components/chat/ConversationList";
import ChatWindow from "../components/chat/ChatWindow";
import DetailsPanel from "../components/chat/DetailsPanel";
import NewChatModal from "../components/chat/NewChatModal";
import CreateGroupModal from "../components/chat/CreateGroupModal";
import AddGroupMembersModal from "../components/chat/AddGroupMembersModal";
import HomeView from "../components/views/HomeView";
import SettingsView from "../components/views/SettingsView";
import WorkspaceModuleView from "../components/views/WorkspaceModuleView";
import ConfirmDialog from "../components/ui/ConfirmDialog";

function extractPresenceMap(conversationList = []) {
  const map = {};
  for (const conv of conversationList) {
    for (const participant of conv.participants || []) {
      map[participant.id] = {
        is_online: Boolean(participant.is_online),
        last_seen_at: participant.last_seen_at || null,
      };
    }
  }
  return map;
}

function Dashboard() {
  const navigate = useNavigate();
  const toast = useToast();
  const {
    socket,
    connectionStatus,
    joinConversation,
    leaveConversation,
    sendMessageRealtime,
    editMessageRealtime,
    deleteMessageRealtime,
    emitTyping,
    markConversationReadRealtime,
  } = useSocket();

  const [user, setUser] = useState(null);
  const [conversations, setConversations] = useState([]);
  const [presenceByUser, setPresenceByUser] = useState({});
  const [typingByChat, setTypingByChat] = useState({});

  const [activeChat, setActiveChat] = useState(null);
  const [activeNav, setActiveNav] = useState("personal");
  const [activeTab, setActiveTab] = useState("All");

  const [search, setSearch] = useState("");
  const [message, setMessage] = useState("");
  const [messagesByChat, setMessagesByChat] = useState({});

  const [showDetails, setShowDetails] = useState(true);
  const [showMobileChat, setShowMobileChat] = useState(false);

  const [loading, setLoading] = useState(true);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  const [editingMessageId, setEditingMessageId] = useState(null);
  const [editMessageText, setEditMessageText] = useState("");
  const [updatingMessage, setUpdatingMessage] = useState(false);

  const [showNewChat, setShowNewChat] = useState(false);
  const [contacts, setContacts] = useState([]);
  const [contactSearch, setContactSearch] = useState("");
  const [contactsLoading, setContactsLoading] = useState(false);
  const [creatingChat, setCreatingChat] = useState(false);

  const [showGroupModal, setShowGroupModal] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [selectedMembers, setSelectedMembers] = useState([]);
  const [groupLoading, setGroupLoading] = useState(false);

  const [groupMembers, setGroupMembers] = useState([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [showAddMembers, setShowAddMembers] = useState(false);
  const [addingMembers, setAddingMembers] = useState([]);

  const [confirmState, setConfirmState] = useState(null);
  const [confirmLoading, setConfirmLoading] = useState(false);

  const outboxRef = useRef([]);
  const flushingOutboxRef = useRef(false);
  const outboxAttemptRef = useRef(0);
  const outboxRetryTimerRef = useRef(null);
  const messagesByChatRef = useRef(messagesByChat);
  const prevConnectionStatusRef = useRef(connectionStatus);
  const conversationsRef = useRef(conversations);
  const activeChatRef = useRef(activeChat);
  const activeNavRef = useRef(activeNav);
  const userRef = useRef(user);
  const typingEmitStateRef = useRef({ convId: null, isTyping: false, timer: null });
  const remoteTypingTimersRef = useRef({});

  useEffect(() => {
    messagesByChatRef.current = messagesByChat;
  }, [messagesByChat]);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  useEffect(() => {
    activeChatRef.current = activeChat;
  }, [activeChat]);

  useEffect(() => {
    activeNavRef.current = activeNav;
  }, [activeNav]);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  const handleLogout = useCallback(() => {
    if (outboxRetryTimerRef.current) {
      clearTimeout(outboxRetryTimerRef.current);
      outboxRetryTimerRef.current = null;
    }
    clearOutbox(userRef.current?.id);
    outboxRef.current = [];
    localStorage.removeItem("access_token");
    localStorage.removeItem("user");
    sessionStorage.removeItem("access_token");
    sessionStorage.removeItem("user");
    navigate("/", { replace: true });
  }, [navigate]);

  const syncConversationsFromServer = useCallback(async () => {
    const response = await API.get("/conversations/");
    const list = sortConversationsByActivity(response.data.conversations || []);
    setConversations(list);
    setPresenceByUser((prev) => ({
      ...prev,
      ...extractPresenceMap(list),
    }));
    return list;
  }, []);

  // INITIAL DATA FETCH
  useEffect(() => {
    const fetchDashboard = async () => {
      try {
        setLoading(true);
        setError("");

        const [profileResponse, conversationsResponse] = await Promise.all([
          API.get("/auth/me"),
          API.get("/conversations/"),
        ]);

        const profileUser = profileResponse.data.user;
        setUser(profileUser);

        const conversationData = sortConversationsByActivity(
          conversationsResponse.data.conversations || []
        );
        setConversations(conversationData);
        setPresenceByUser(extractPresenceMap(conversationData));

        // Restore any persisted offline queued messages for this user
        const storedOutbox = readOutbox(profileUser?.id).filter((item) =>
          conversationData.some(
            (c) => Number(c.conversation_id) === Number(item.conversationId)
          )
        );
        if (storedOutbox.length > 0) {
          outboxRef.current = storedOutbox;
          setMessagesByChat((prev) => {
            const next = { ...prev };
            for (const item of storedOutbox) {
              next[item.conversationId] = upsertMessage(
                next[item.conversationId] || [],
                {
                  id: null,
                  conversation_id: item.conversationId,
                  sender_id: profileUser?.id,
                  sender_name: profileUser?.full_name,
                  content: item.content,
                  message_type: "text",
                  client_message_id: item.clientMessageId,
                  created_at: item.createdAt || new Date().toISOString(),
                  updated_at: null,
                  deliveryState: "queued",
                }
              );
            }
            return next;
          });
        }

        if (conversationData.length > 0) {
          setActiveChat(conversationData[0].conversation_id);
        }
      } catch (err) {
        if (err.response?.status === 401) {
          handleLogout();
          return;
        }
        const msg =
          err.response?.data?.message ||
          "Unable to load dashboard. Please try again.";
        setError(msg);
      } finally {
        setLoading(false);
      }
    };

    fetchDashboard();
  }, [handleLogout]);

  const formattedConversations = useMemo(
    () =>
      conversations.map((conversation) =>
        formatConversation(conversation, user?.id, presenceByUser)
      ),
    [conversations, user?.id, presenceByUser]
  );

  const selectedChat = useMemo(
    () =>
      formattedConversations.find(
        (chat) => chat.conversation_id === activeChat
      ) || null,
    [formattedConversations, activeChat]
  );

  const filteredChats = useMemo(
    () => filterConversations(formattedConversations, search, activeTab),
    [formattedConversations, search, activeTab]
  );

  const isAuthorizedActiveChat = useMemo(
    () =>
      Boolean(activeChat) &&
      conversations.some(
        (c) => Number(c.conversation_id) === Number(activeChat)
      ),
    [conversations, activeChat]
  );

  const markChatAsRead = useCallback(
    async (conversationId, upToMessageId = null) => {
      if (!conversationId) return;

      if (connectionStatus === "connected" && socket?.connected) {
        const ack = await markConversationReadRealtime({
          conversation_id: conversationId,
          up_to_message_id: upToMessageId,
        });
        if (ack?.success) {
          setConversations((prev) =>
            prev.map((c) =>
              Number(c.conversation_id) === Number(conversationId)
                ? { ...c, unread_count: ack.data?.unread_count ?? 0 }
                : c
            )
          );
          return;
        }
      }

      try {
        const res = await API.post(`/conversations/${conversationId}/read`, {
          ...(upToMessageId ? { up_to_message_id: upToMessageId } : {}),
        });
        setConversations((prev) =>
          prev.map((c) =>
            Number(c.conversation_id) === Number(conversationId)
              ? { ...c, unread_count: res.data?.data?.unread_count ?? 0 }
              : c
          )
        );
      } catch {
        // Ignore transient read sync failures; next open or reconnect retries
      }
    },
    [connectionStatus, socket, markConversationReadRealtime]
  );

  // AUTHORIZED CONVERSATION ROOM MEMBERSHIP
  useEffect(() => {
    if (!isAuthorizedActiveChat || connectionStatus !== "connected") {
      return undefined;
    }

    let cancelled = false;

    joinConversation(activeChat).then((ack) => {
      if (!cancelled && ack && !ack.success) {
        setError(ack.message || "Unable to join conversation room.");
      }
    });

    return () => {
      cancelled = true;
      leaveConversation(activeChat);
    };
  }, [
    activeChat,
    isAuthorizedActiveChat,
    connectionStatus,
    joinConversation,
    leaveConversation,
  ]);

  // MESSAGE HISTORY + MARK READ ON OPEN
  useEffect(() => {
    if (!activeChat) return undefined;

    let cancelled = false;

    const fetchMessages = async () => {
      try {
        setMessagesLoading(true);
        const response = await API.get(
          `/conversations/${activeChat}/messages`
        );
        if (!cancelled) {
          const serverMessages = response.data.messages || [];
          setMessagesByChat((prev) => ({
            ...prev,
            [activeChat]: mergeServerMessages(
              prev[activeChat] || [],
              serverMessages
            ),
          }));

          const isViewingChat =
            activeNavRef.current === "personal" ||
            activeNavRef.current === "groups";
          if (isViewingChat && serverMessages.length > 0) {
            const latestId = serverMessages[serverMessages.length - 1]?.id;
            markChatAsRead(activeChat, latestId);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err.response?.data?.message || "Unable to load messages."
          );
        }
      } finally {
        if (!cancelled) {
          setMessagesLoading(false);
        }
      }
    };

    fetchMessages();

    return () => {
      cancelled = true;
    };
  }, [activeChat, markChatAsRead]);

  const stopLocalTyping = useCallback(
    (convId = typingEmitStateRef.current.convId) => {
      if (typingEmitStateRef.current.timer) {
        clearTimeout(typingEmitStateRef.current.timer);
        typingEmitStateRef.current.timer = null;
      }
      if (typingEmitStateRef.current.isTyping && convId) {
        emitTyping({ conversation_id: convId, is_typing: false });
      }
      typingEmitStateRef.current.isTyping = false;
      typingEmitStateRef.current.convId = null;
    },
    [emitTyping]
  );

  const handleMessageInputChange = useCallback(
    (nextValue) => {
      setMessage(nextValue);
      if (!activeChat) return;

      const hasText = Boolean(nextValue.trim());
      if (!hasText) {
        stopLocalTyping(activeChat);
        return;
      }

      if (
        !typingEmitStateRef.current.isTyping ||
        typingEmitStateRef.current.convId !== activeChat
      ) {
        if (
          typingEmitStateRef.current.isTyping &&
          typingEmitStateRef.current.convId &&
          typingEmitStateRef.current.convId !== activeChat
        ) {
          stopLocalTyping(typingEmitStateRef.current.convId);
        }
        emitTyping({ conversation_id: activeChat, is_typing: true });
        typingEmitStateRef.current.isTyping = true;
        typingEmitStateRef.current.convId = activeChat;
      }

      if (typingEmitStateRef.current.timer) {
        clearTimeout(typingEmitStateRef.current.timer);
      }
      typingEmitStateRef.current.timer = setTimeout(() => {
        stopLocalTyping(activeChat);
      }, 2000);
    },
    [activeChat, emitTyping, stopLocalTyping]
  );

  useEffect(() => {
    const timersMap = remoteTypingTimersRef.current;
    return () => {
      stopLocalTyping();
      Object.values(timersMap).forEach((t) => clearTimeout(t));
      if (outboxRetryTimerRef.current) {
        clearTimeout(outboxRetryTimerRef.current);
        outboxRetryTimerRef.current = null;
      }
    };
  }, [stopLocalTyping]);

  const deliverMessage = useCallback(
    async ({ conversationId, content, clientMessageId }) => {
      if (connectionStatus === "connected" && socket?.connected) {
        const ack = await sendMessageRealtime({
          conversation_id: conversationId,
          content,
          client_message_id: clientMessageId,
        });

        if (ack?.success && ack.data) {
          removeOutboxItem(userRef.current?.id, clientMessageId);
          setMessagesByChat((prev) => ({
            ...prev,
            [conversationId]: upsertMessage(prev[conversationId] || [], {
              ...ack.data,
              deliveryState: "sent",
            }),
          }));
          return { delivered: true };
        }

        if (ack && !ack.success && !ack.timeout && !ack.disconnected) {
          removeOutboxItem(userRef.current?.id, clientMessageId);
          return { delivered: false, permanent: true, message: ack.message };
        }
      }

      try {
        const response = await API.post(
          `/conversations/${conversationId}/messages`,
          { content, client_message_id: clientMessageId }
        );
        removeOutboxItem(userRef.current?.id, clientMessageId);
        const persisted = {
          ...response.data.data,
          sender_name:
            response.data.data?.sender_name || userRef.current?.full_name,
          deliveryState: "sent",
        };
        setMessagesByChat((prev) => ({
          ...prev,
          [conversationId]: upsertMessage(
            prev[conversationId] || [],
            persisted
          ),
        }));
        return { delivered: true };
      } catch (err) {
        if (err.response) {
          removeOutboxItem(userRef.current?.id, clientMessageId);
          return {
            delivered: false,
            permanent: true,
            message:
              err.response?.data?.message || "Unable to send message.",
          };
        }
        return {
          delivered: false,
          permanent: false,
          message: "Network unavailable.",
        };
      }
    },
    [connectionStatus, socket, sendMessageRealtime]
  );

  const flushOutbox = useCallback(async () => {
    if (flushingOutboxRef.current || outboxRef.current.length === 0) {
      return;
    }

    if (outboxRetryTimerRef.current) {
      clearTimeout(outboxRetryTimerRef.current);
      outboxRetryTimerRef.current = null;
    }

    flushingOutboxRef.current = true;
    try {
      const remaining = [];
      for (const item of outboxRef.current) {
        const result = await deliverMessage(item);
        if (!result.delivered) {
          if (result.permanent) {
            setMessagesByChat((prev) => ({
              ...prev,
              [item.conversationId]: (
                prev[item.conversationId] || []
              ).filter(
                (msg) => msg.client_message_id !== item.clientMessageId
              ),
            }));
            toast.error(result.message || "Queued message failed to send.");
          } else {
            remaining.push(item);
          }
        }
      }
      outboxRef.current = remaining;
      if (remaining.length === 0) {
        outboxAttemptRef.current = 0;
      } else {
        const delayMs = computeRetryDelayMs(outboxAttemptRef.current);
        outboxAttemptRef.current += 1;
        outboxRetryTimerRef.current = setTimeout(() => {
          flushOutbox();
        }, delayMs);
      }
    } finally {
      flushingOutboxRef.current = false;
    }
  }, [deliverMessage, toast]);

  // REAL-TIME SOCKET LISTENERS (messages, presence, typing, receipts, unread sync)
  useEffect(() => {
    if (!socket) return undefined;

    const handleNewMessage = (incoming) => {
      if (!incoming?.conversation_id) return;
      const convId = Number(incoming.conversation_id);
      const currentUserId = userRef.current?.id;
      const isFromOther = Number(incoming.sender_id) !== Number(currentUserId);
      const isViewingThisChat =
        (activeNavRef.current === "personal" ||
          activeNavRef.current === "groups") &&
        Number(activeChatRef.current) === convId;

      setMessagesByChat((prev) => ({
        ...prev,
        [convId]: upsertMessage(prev[convId] || [], {
          ...incoming,
          deliveryState: "sent",
        }),
      }));

      // Clear sender's typing indicator immediately on message arrival
      setTypingByChat((prev) => {
        const chatTyping = prev[convId];
        if (!chatTyping || !chatTyping[incoming.sender_id]) return prev;
        const nextChatTyping = { ...chatTyping };
        delete nextChatTyping[incoming.sender_id];
        return { ...prev, [convId]: nextChatTyping };
      });

      const alreadyKnown = conversationsRef.current.some(
        (c) => Number(c.conversation_id) === convId
      );

      if (!alreadyKnown) {
        syncConversationsFromServer().catch(() => {});
      } else {
        setConversations((prev) =>
          sortConversationsByActivity(
            prev.map((c) => {
              if (Number(c.conversation_id) !== convId) return c;
              const nextUnread =
                isFromOther && !isViewingThisChat
                  ? Number(c.unread_count || 0) + 1
                  : Number(c.unread_count || 0);
              return {
                ...c,
                last_message: incoming,
                last_message_at: incoming.created_at,
                unread_count: nextUnread,
              };
            })
          )
        );
      }

      if (isFromOther && isViewingThisChat) {
        markChatAsRead(convId, incoming.id);
      }
    };

    const handleMessageUpdated = (updated) => {
      if (!updated?.conversation_id) return;
      const convId = Number(updated.conversation_id);
      setMessagesByChat((prev) => ({
        ...prev,
        [convId]: applyMessageUpdate(prev[convId] || [], updated),
      }));
      setConversations((prev) =>
        prev.map((c) =>
          Number(c.conversation_id) === convId &&
          Number(c.last_message?.id) === Number(updated.id)
            ? { ...c, last_message: { ...c.last_message, ...updated } }
            : c
        )
      );
    };

    const handleMessageDeleted = (deleted) => {
      if (!deleted?.conversation_id) return;
      const convId = Number(deleted.conversation_id);
      setMessagesByChat((prev) => ({
        ...prev,
        [convId]: applyMessageDelete(prev[convId] || [], deleted.id),
      }));
      setConversations((prev) =>
        prev.map((c) =>
          Number(c.conversation_id) === convId &&
          Number(c.last_message?.id) === Number(deleted.id)
            ? { ...c, last_message: null }
            : c
        )
      );
    };

    const handlePresenceUpdate = (payload) => {
      if (!payload?.user_id) return;
      setPresenceByUser((prev) => ({
        ...prev,
        [payload.user_id]: {
          is_online: Boolean(payload.is_online),
          last_seen_at:
            payload.last_seen_at ?? prev[payload.user_id]?.last_seen_at ?? null,
        },
      }));
    };

    const handleUserTyping = (payload) => {
      if (!payload?.conversation_id || !payload?.user_id) return;
      if (Number(payload.user_id) === Number(userRef.current?.id)) return;

      const convId = Number(payload.conversation_id);
      const uid = Number(payload.user_id);
      const timerKey = `${convId}:${uid}`;

      if (remoteTypingTimersRef.current[timerKey]) {
        clearTimeout(remoteTypingTimersRef.current[timerKey]);
        delete remoteTypingTimersRef.current[timerKey];
      }

      if (!payload.is_typing) {
        setTypingByChat((prev) => {
          const existing = prev[convId];
          if (!existing || !existing[uid]) return prev;
          const next = { ...existing };
          delete next[uid];
          return { ...prev, [convId]: next };
        });
        return;
      }

      setTypingByChat((prev) => ({
        ...prev,
        [convId]: {
          ...(prev[convId] || {}),
          [uid]: payload.full_name || "Someone",
        },
      }));

      remoteTypingTimersRef.current[timerKey] = setTimeout(() => {
        setTypingByChat((prev) => {
          const existing = prev[convId];
          if (!existing || !existing[uid]) return prev;
          const next = { ...existing };
          delete next[uid];
          return { ...prev, [convId]: next };
        });
      }, 4500);
    };

    const handleMessagesDelivered = (receipt) => {
      if (!receipt?.conversation_id) return;
      const convId = Number(receipt.conversation_id);
      setMessagesByChat((prev) => ({
        ...prev,
        [convId]: applyDeliveredReceipt(prev[convId] || [], receipt),
      }));
    };

    const handleMessagesRead = (receipt) => {
      if (!receipt?.conversation_id) return;
      const convId = Number(receipt.conversation_id);
      setMessagesByChat((prev) => ({
        ...prev,
        [convId]: applyReadReceipt(prev[convId] || [], receipt),
      }));
    };

    const handleUnreadUpdated = (payload) => {
      if (!payload?.conversation_id) return;
      const convId = Number(payload.conversation_id);
      setConversations((prev) =>
        prev.map((c) =>
          Number(c.conversation_id) === convId
            ? { ...c, unread_count: Number(payload.unread_count || 0) }
            : c
        )
      );
    };

    socket.on("new_message", handleNewMessage);
    socket.on("message_updated", handleMessageUpdated);
    socket.on("message_deleted", handleMessageDeleted);
    socket.on("presence_update", handlePresenceUpdate);
    socket.on("user_typing", handleUserTyping);
    socket.on("messages_delivered", handleMessagesDelivered);
    socket.on("messages_read", handleMessagesRead);
    socket.on("unread_updated", handleUnreadUpdated);

    return () => {
      socket.off("new_message", handleNewMessage);
      socket.off("message_updated", handleMessageUpdated);
      socket.off("message_deleted", handleMessageDeleted);
      socket.off("presence_update", handlePresenceUpdate);
      socket.off("user_typing", handleUserTyping);
      socket.off("messages_delivered", handleMessagesDelivered);
      socket.off("messages_read", handleMessagesRead);
      socket.off("unread_updated", handleUnreadUpdated);
    };
  }, [socket, markChatAsRead, syncConversationsFromServer]);

  // RECONNECT SYNC: flush queued messages + incremental missed-message recovery
  useEffect(() => {
    const prevStatus = prevConnectionStatusRef.current;
    prevConnectionStatusRef.current = connectionStatus;

    if (connectionStatus !== "connected") return undefined;

    outboxAttemptRef.current = 0;
    flushOutbox();

    if (prevStatus === "reconnecting" || prevStatus === "error") {
      let cancelled = false;
      syncConversationsFromServer().catch(() => {});

      if (activeChat) {
        const cached = messagesByChatRef.current[activeChat] || [];
        const maxServerId = cached.reduce(
          (maxId, msg) =>
            typeof msg?.id === "number" && msg.id > maxId ? msg.id : maxId,
          0
        );

        const params = maxServerId > 0 ? { after_id: maxServerId } : undefined;
        API.get(`/conversations/${activeChat}/messages`, { params })
          .then((response) => {
            if (cancelled) return;
            const fetched = response.data.messages || [];
            setMessagesByChat((prev) => {
              const existing = prev[activeChat] || [];
              if (maxServerId > 0) {
                let updatedList = existing;
                for (const item of fetched) {
                  updatedList = upsertMessage(updatedList, {
                    ...item,
                    deliveryState: "sent",
                  });
                }
                return { ...prev, [activeChat]: updatedList };
              }
              return {
                ...prev,
                [activeChat]: mergeServerMessages(existing, fetched),
              };
            });

            if (fetched.length > 0) {
              const latestId = fetched[fetched.length - 1]?.id;
              markChatAsRead(activeChat, latestId);
            }
          })
          .catch(() => {});
      }

      return () => {
        cancelled = true;
      };
    }

    return undefined;
  }, [
    connectionStatus,
    activeChat,
    flushOutbox,
    markChatAsRead,
    syncConversationsFromServer,
  ]);

  // GROUP MEMBERS
  const loadGroupMembers = useCallback(async (conversationId) => {
    try {
      setMembersLoading(true);
      const response = await API.get(
        `/conversations/${conversationId}/members`
      );
      setGroupMembers(response.data.members || []);
    } catch {
      setGroupMembers([]);
    } finally {
      setMembersLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedChat?.type !== "group" || !selectedChat.conversation_id) {
      return undefined;
    }

    let cancelled = false;

    const fetchGroupMembers = async () => {
      try {
        setMembersLoading(true);
        const response = await API.get(
          `/conversations/${selectedChat.conversation_id}/members`
        );
        if (!cancelled) {
          setGroupMembers(response.data.members || []);
        }
      } catch {
        if (!cancelled) {
          setGroupMembers([]);
        }
      } finally {
        if (!cancelled) {
          setMembersLoading(false);
        }
      }
    };

    fetchGroupMembers();

    return () => {
      cancelled = true;
    };
  }, [selectedChat?.type, selectedChat?.conversation_id]);

  // CONTACTS
  const loadContacts = useCallback(
    async (searchValue = "") => {
      try {
        setContactsLoading(true);
        const response = await API.get("/conversations/contacts", {
          params: { q: searchValue },
        });
        const allContacts = response.data.contacts || [];
        setContacts(
          allContacts.filter(
            (contact) => Number(contact.id) !== Number(user?.id)
          )
        );
      } catch (err) {
        toast.error(
          err.response?.data?.message || "Unable to load contacts."
        );
      } finally {
        setContactsLoading(false);
      }
    },
    [user?.id, toast]
  );

  // NAVIGATION HANDLER
  const handleSelectNav = (navId) => {
    stopLocalTyping();
    setActiveNav(navId);
    setShowMobileChat(false);
    setError("");

    if (navId === "groups") {
      setActiveTab("Groups");
    } else if (navId === "personal") {
      setActiveTab("All");
    }
  };

  // OPEN CHAT
  const openChat = (id) => {
    if (Number(id) !== Number(activeChat)) {
      stopLocalTyping();
    }
    setActiveChat(id);
    setShowMobileChat(true);
    setEditingMessageId(null);
    setEditMessageText("");
    setError("");
    markChatAsRead(id);
  };

  // NEW PERSONAL CHAT
  const handleOpenNewChat = () => {
    setShowNewChat(true);
    setContactSearch("");
    setContacts([]);
    loadContacts("");
  };

  const createPersonalChat = async (receiverId) => {
    if (creatingChat) return;

    try {
      setCreatingChat(true);
      setError("");

      const response = await API.post("/conversations/personal", {
        receiver_id: receiverId,
      });

      const conversationId = response.data.conversation_id;
      await syncConversationsFromServer();

      setActiveNav("personal");
      setActiveTab("All");
      setActiveChat(conversationId);
      setShowMobileChat(true);
      setShowNewChat(false);
      setContactSearch("");
    } catch (err) {
      const msg =
        err.response?.data?.message || "Unable to create conversation.";
      setError(msg);
      toast.error(msg);
    } finally {
      setCreatingChat(false);
    }
  };

  // MESSAGE ACTIONS
  const sendMessage = async (e) => {
    e.preventDefault();
    const trimmed = message.trim();
    if (!trimmed || !activeChat || sending) return;

    const targetChatId = activeChat;
    const clientMessageId = generateClientMessageId();
    stopLocalTyping(targetChatId);

    const optimistic = {
      id: null,
      conversation_id: targetChatId,
      sender_id: user?.id,
      sender_name: user?.full_name,
      content: trimmed,
      message_type: "text",
      client_message_id: clientMessageId,
      created_at: new Date().toISOString(),
      updated_at: null,
      deliveryState: "sending",
    };

    setError("");
    setMessage("");
    setMessagesByChat((prev) => ({
      ...prev,
      [targetChatId]: upsertMessage(prev[targetChatId] || [], optimistic),
    }));

    try {
      setSending(true);
      const result = await deliverMessage({
        conversationId: targetChatId,
        content: trimmed,
        clientMessageId,
      });

      if (!result.delivered) {
        if (result.permanent) {
          setMessagesByChat((prev) => ({
            ...prev,
            [targetChatId]: (prev[targetChatId] || []).filter(
              (msg) => msg.client_message_id !== clientMessageId
            ),
          }));
          setError(result.message || "Unable to send message.");
          toast.error(result.message || "Unable to send message.");
        } else {
          const queuedItem = {
            conversationId: targetChatId,
            content: trimmed,
            clientMessageId,
            createdAt: optimistic.created_at,
          };
          outboxRef.current = [...outboxRef.current, queuedItem];
          enqueueOutboxItem(userRef.current?.id, queuedItem);
          setMessagesByChat((prev) => ({
            ...prev,
            [targetChatId]: (prev[targetChatId] || []).map((msg) =>
              msg.client_message_id === clientMessageId
                ? { ...msg, deliveryState: "queued" }
                : msg
            ),
          }));
          toast.info("Connection unavailable — message queued and will retry automatically.");
        }
      }
    } finally {
      setSending(false);
    }
  };

  const startEditing = (item) => {
    setEditingMessageId(item.id);
    setEditMessageText(item.content);
    setError("");
  };

  const cancelEditing = () => {
    setEditingMessageId(null);
    setEditMessageText("");
  };

  const updateMessage = async (messageId) => {
    const trimmed = editMessageText.trim();
    if (!trimmed || updatingMessage || !activeChat) return;

    const targetChatId = activeChat;

    try {
      setUpdatingMessage(true);
      setError("");

      if (connectionStatus === "connected" && socket?.connected) {
        const ack = await editMessageRealtime({
          conversation_id: targetChatId,
          message_id: messageId,
          content: trimmed,
        });

        if (ack?.success && ack.data) {
          setMessagesByChat((prev) => ({
            ...prev,
            [targetChatId]: applyMessageUpdate(
              prev[targetChatId] || [],
              ack.data
            ),
          }));
          cancelEditing();
          return;
        }

        if (ack && !ack.success && !ack.timeout && !ack.disconnected) {
          const msg = ack.message || "Unable to update message.";
          setError(msg);
          toast.error(msg);
          return;
        }
      }

      const response = await API.put(
        `/conversations/${targetChatId}/messages/${messageId}`,
        { content: trimmed }
      );

      const updatedMessage = response.data.data || {};
      setMessagesByChat((prev) => ({
        ...prev,
        [targetChatId]: applyMessageUpdate(prev[targetChatId] || [], {
          ...updatedMessage,
          id: messageId,
          content: trimmed,
        }),
      }));
      cancelEditing();
    } catch (err) {
      const msg = err.response?.data?.message || "Unable to update message.";
      setError(msg);
      toast.error(msg);
    } finally {
      setUpdatingMessage(false);
    }
  };

  const requestDeleteMessage = (item) => {
    const targetChatId = activeChat;
    setConfirmState({
      title: "Delete Message",
      message: "Are you sure you want to delete this message? This action cannot be undone.",
      confirmLabel: "Delete",
      danger: true,
      action: async () => {
        if (connectionStatus === "connected" && socket?.connected) {
          const ack = await deleteMessageRealtime({
            conversation_id: targetChatId,
            message_id: item.id,
          });
          if (ack?.success) {
            setMessagesByChat((prev) => ({
              ...prev,
              [targetChatId]: applyMessageDelete(
                prev[targetChatId] || [],
                item.id
              ),
            }));
            if (editingMessageId === item.id) {
              cancelEditing();
            }
            toast.info("Message deleted.");
            return;
          }
          if (ack && !ack.success && !ack.timeout && !ack.disconnected) {
            throw new Error(ack.message || "Unable to delete message.");
          }
        }

        await API.delete(
          `/conversations/${targetChatId}/messages/${item.id}`
        );
        setMessagesByChat((prev) => ({
          ...prev,
          [targetChatId]: applyMessageDelete(
            prev[targetChatId] || [],
            item.id
          ),
        }));
        if (editingMessageId === item.id) {
          cancelEditing();
        }
        toast.info("Message deleted.");
      },
    });
  };

  // GROUP ACTIONS
  const openGroupModal = () => {
    setGroupName("");
    setSelectedMembers([]);
    setContactSearch("");
    setContacts([]);
    setShowGroupModal(true);
    loadContacts("");
  };

  const toggleMember = (id) => {
    setSelectedMembers((prev) =>
      prev.includes(id)
        ? prev.filter((memberId) => memberId !== id)
        : [...prev, id]
    );
  };

  const createGroup = async (e) => {
    e.preventDefault();
    if (!groupName.trim() || selectedMembers.length === 0) return;

    try {
      setGroupLoading(true);
      setError("");

      const response = await API.post("/conversations/groups", {
        name: groupName.trim(),
        member_ids: selectedMembers,
      });

      const conversationId = response.data.conversation_id;
      await syncConversationsFromServer();

      setActiveNav("groups");
      setActiveTab("Groups");
      setActiveChat(conversationId);
      setShowMobileChat(true);
      setShowGroupModal(false);
      setGroupName("");
      setSelectedMembers([]);
      toast.success("Group created.");
    } catch (err) {
      const msg = err.response?.data?.message || "Unable to create group.";
      setError(msg);
      toast.error(msg);
    } finally {
      setGroupLoading(false);
    }
  };

  const addGroupMembers = async () => {
    if (!selectedChat || addingMembers.length === 0) return;

    try {
      setGroupLoading(true);
      await API.post(
        `/conversations/${selectedChat.conversation_id}/members`,
        { member_ids: addingMembers }
      );
      await loadGroupMembers(selectedChat.conversation_id);
      setAddingMembers([]);
      setShowAddMembers(false);
      toast.success("Members added to group.");
    } catch (err) {
      const msg = err.response?.data?.message || "Unable to add members.";
      setError(msg);
      toast.error(msg);
    } finally {
      setGroupLoading(false);
    }
  };

  const requestRemoveGroupMember = (member) => {
    if (!selectedChat) return;
    setConfirmState({
      title: "Remove Group Member",
      message: `Remove ${member.full_name} from ${selectedChat.name}?`,
      confirmLabel: "Remove",
      danger: true,
      action: async () => {
        await API.delete(
          `/conversations/${selectedChat.conversation_id}/members/${member.id}`
        );
        await loadGroupMembers(selectedChat.conversation_id);
        toast.info(`${member.full_name} removed from group.`);
      },
    });
  };

  const handleConfirmAction = async () => {
    if (!confirmState?.action || confirmLoading) return;
    try {
      setConfirmLoading(true);
      await confirmState.action();
      setConfirmState(null);
    } catch (err) {
      const msg =
        err.response?.data?.message ||
        err.message ||
        "Action could not be completed.";
      setError(msg);
      toast.error(msg);
    } finally {
      setConfirmLoading(false);
    }
  };

  const isChatView = activeNav === "personal" || activeNav === "groups";
  const currentMessages = messagesByChat[activeChat] || [];
  const activeTypingUsers = Object.values(typingByChat[activeChat] || {});

  return (
    <div
      className={`vn-dashboard ${
        isChatView ? "vn-layout-chat" : "vn-layout-page"
      } ${showDetails && isChatView && selectedChat ? "vn-with-details" : ""} ${
        showMobileChat && isChatView ? "vn-mobile-chat" : ""
      }`}
    >
      <Sidebar
        activeNav={activeNav}
        onSelectNav={handleSelectNav}
        user={user}
        onLogout={handleLogout}
        connectionStatus={connectionStatus}
      />

      {activeNav === "home" && (
        <HomeView
          user={user}
          conversations={formattedConversations}
          onOpenChat={openChat}
          onOpenNewChat={handleOpenNewChat}
          onOpenNewGroup={openGroupModal}
          onNavigate={handleSelectNav}
        />
      )}

      {activeNav === "settings" && (
        <SettingsView
          user={user}
          onUserUpdated={setUser}
          onLogout={handleLogout}
        />
      )}

      {(activeNav === "business" ||
        activeNav === "ai" ||
        activeNav === "knowledge") && (
        <WorkspaceModuleView
          moduleKey={activeNav}
          onReturnToChats={() => handleSelectNav("personal")}
        />
      )}

      {isChatView && (
        <>
          <ConversationList
            title={activeNav === "groups" ? "Groups" : "Messages"}
            conversations={filteredChats}
            activeChatId={activeChat}
            currentUserId={user?.id}
            typingByChat={typingByChat}
            search={search}
            onSearchChange={setSearch}
            activeTab={activeTab}
            onTabChange={setActiveTab}
            onSelectChat={openChat}
            onOpenNewChat={handleOpenNewChat}
            onOpenNewGroup={openGroupModal}
            loading={loading}
          />

          <ChatWindow
            selectedChat={selectedChat}
            currentUserId={user?.id}
            messages={currentMessages}
            messagesLoading={messagesLoading}
            typingUsers={activeTypingUsers}
            messageInput={message}
            onMessageInputChange={handleMessageInputChange}
            onSendMessage={sendMessage}
            sending={sending}
            error={error}
            showDetails={showDetails}
            onToggleDetails={() => setShowDetails((prev) => !prev)}
            onMobileBack={() => setShowMobileChat(false)}
            editingMessageId={editingMessageId}
            editMessageText={editMessageText}
            updatingMessage={updatingMessage}
            onEditMessageTextChange={setEditMessageText}
            onStartEditing={startEditing}
            onCancelEditing={cancelEditing}
            onUpdateMessage={updateMessage}
            onRequestDeleteMessage={requestDeleteMessage}
            onOpenNewChat={handleOpenNewChat}
          />

          {showDetails && selectedChat && (
            <DetailsPanel
              selectedChat={selectedChat}
              currentUserId={user?.id}
              presenceByUser={presenceByUser}
              groupMembers={groupMembers}
              membersLoading={membersLoading}
              onClose={() => setShowDetails(false)}
              onOpenAddMembers={() => {
                setAddingMembers([]);
                setContactSearch("");
                setShowAddMembers(true);
                loadContacts("");
              }}
              onRequestRemoveMember={requestRemoveGroupMember}
            />
          )}
        </>
      )}

      <NewChatModal
        open={showNewChat}
        onClose={() => setShowNewChat(false)}
        contactSearch={contactSearch}
        onContactSearchChange={(value) => {
          setContactSearch(value);
          loadContacts(value);
        }}
        contacts={contacts}
        contactsLoading={contactsLoading}
        creatingChat={creatingChat}
        onSelectContact={createPersonalChat}
      />

      <CreateGroupModal
        open={showGroupModal}
        onClose={() => setShowGroupModal(false)}
        groupName={groupName}
        onGroupNameChange={setGroupName}
        contactSearch={contactSearch}
        onContactSearchChange={(value) => {
          setContactSearch(value);
          loadContacts(value);
        }}
        contacts={contacts}
        contactsLoading={contactsLoading}
        selectedMembers={selectedMembers}
        onToggleMember={toggleMember}
        groupLoading={groupLoading}
        onSubmit={createGroup}
      />

      {selectedChat?.type === "group" && (
        <AddGroupMembersModal
          open={showAddMembers}
          onClose={() => setShowAddMembers(false)}
          groupName={selectedChat.name}
          contacts={contacts}
          groupMembers={groupMembers}
          contactSearch={contactSearch}
          onContactSearchChange={setContactSearch}
          addingMembers={addingMembers}
          onToggleAddMember={(id) =>
            setAddingMembers((prev) =>
              prev.includes(id)
                ? prev.filter((item) => item !== id)
                : [...prev, id]
            )
          }
          groupLoading={groupLoading}
          onConfirmAdd={addGroupMembers}
        />
      )}

      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title}
        message={confirmState?.message}
        confirmLabel={confirmState?.confirmLabel}
        danger={Boolean(confirmState?.danger)}
        loading={confirmLoading}
        onConfirm={handleConfirmAction}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
}

export default Dashboard;
