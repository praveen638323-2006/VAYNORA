import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import API from "../api";
import { useToast } from "../hooks/useToast";
import {
  filterConversations,
  formatConversation,
} from "../utils/chatHelpers";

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

function Dashboard() {
  const navigate = useNavigate();
  const toast = useToast();

  const [user, setUser] = useState(null);
  const [conversations, setConversations] = useState([]);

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

  const handleLogout = useCallback(() => {
    localStorage.removeItem("access_token");
    localStorage.removeItem("user");
    sessionStorage.removeItem("access_token");
    sessionStorage.removeItem("user");
    navigate("/", { replace: true });
  }, [navigate]);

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

        setUser(profileResponse.data.user);

        const conversationData =
          conversationsResponse.data.conversations || [];
        setConversations(conversationData);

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
        formatConversation(conversation, user?.id)
      ),
    [conversations, user?.id]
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

  // MESSAGE HISTORY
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
          setMessagesByChat((prev) => ({
            ...prev,
            [activeChat]: response.data.messages || [],
          }));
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
  }, [activeChat]);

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
    setActiveChat(id);
    setShowMobileChat(true);
    setEditingMessageId(null);
    setEditMessageText("");
    setError("");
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
      const conversationsResponse = await API.get("/conversations/");
      setConversations(conversationsResponse.data.conversations || []);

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
    if (!message.trim() || !activeChat || sending) return;

    try {
      setSending(true);
      setError("");

      const response = await API.post(
        `/conversations/${activeChat}/messages`,
        { content: message.trim() }
      );

      const newMessage = {
        ...response.data.data,
        sender_name: user?.full_name,
      };

      setMessagesByChat((prev) => ({
        ...prev,
        [activeChat]: [...(prev[activeChat] || []), newMessage],
      }));
      setMessage("");
    } catch (err) {
      const msg = err.response?.data?.message || "Unable to send message.";
      setError(msg);
      toast.error(msg);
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
    if (!editMessageText.trim() || updatingMessage) return;

    try {
      setUpdatingMessage(true);
      setError("");

      const response = await API.put(
        `/conversations/${activeChat}/messages/${messageId}`,
        { content: editMessageText.trim() }
      );

      const updatedMessage = response.data.data || {};
      setMessagesByChat((prev) => ({
        ...prev,
        [activeChat]: (prev[activeChat] || []).map((item) =>
          item.id === messageId
            ? {
                ...item,
                ...updatedMessage,
                content: editMessageText.trim(),
              }
            : item
        ),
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
    setConfirmState({
      title: "Delete Message",
      message: "Are you sure you want to delete this message? This action cannot be undone.",
      confirmLabel: "Delete",
      danger: true,
      action: async () => {
        await API.delete(
          `/conversations/${activeChat}/messages/${item.id}`
        );
        setMessagesByChat((prev) => ({
          ...prev,
          [activeChat]: (prev[activeChat] || []).filter(
            (msg) => msg.id !== item.id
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
      const conversationsResponse = await API.get("/conversations/");
      setConversations(conversationsResponse.data.conversations || []);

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
        err.response?.data?.message || "Action could not be completed.";
      setError(msg);
      toast.error(msg);
    } finally {
      setConfirmLoading(false);
    }
  };

  const isChatView = activeNav === "personal" || activeNav === "groups";
  const currentMessages = messagesByChat[activeChat] || [];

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
            messageInput={message}
            onMessageInputChange={setMessage}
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
