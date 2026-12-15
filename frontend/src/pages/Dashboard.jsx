import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import {
  ArrowLeft,
  MessageCircle,
  Users,
  BriefcaseBusiness,
  Settings,
  Search,
  Plus,
  MoreHorizontal,
  Phone,
  Video,
  Paperclip,
  Smile,
  Send,
  ShieldCheck,
  PanelRightClose,
  CheckCheck,
  UserRound,
  LogOut,
  Pencil,
  Trash2,
  UserPlus,
  UserMinus,
  X,
  Check,
} from "lucide-react";

import API from "../api";
import "./GroupChat.css";

function Dashboard() {
  const navigate = useNavigate();

  const [user, setUser] = useState(null);
  const [conversations, setConversations] = useState([]);

  const [activeChat, setActiveChat] = useState(null);
  const [activeNav, setActiveNav] = useState("Messages");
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

  // GROUP MANAGEMENT

const [showGroupModal, setShowGroupModal] = useState(false);
const [groupName, setGroupName] = useState("");

const [selectedMembers, setSelectedMembers] = useState([]);

const [groupLoading, setGroupLoading] = useState(false);

const [groupMembers, setGroupMembers] = useState([]);
const [membersLoading, setMembersLoading] = useState(false);

const [showAddMembers, setShowAddMembers] = useState(false);
const [addingMembers, setAddingMembers] = useState([]);
  // INITIAL DATA FETCH

  useEffect(() => {
    const fetchDashboard = async () => {
      try {
        setLoading(true);
        setError("");

        const [profileResponse, conversationsResponse] =
          await Promise.all([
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
        console.error("Dashboard loading error:", err);

        if (err.response?.status === 401) {
          localStorage.removeItem("access_token");
          localStorage.removeItem("user");

          sessionStorage.removeItem("access_token");
          sessionStorage.removeItem("user");

          navigate("/", { replace: true });
          return;
        }

        setError(
          err.response?.data?.message ||
          "Unable to load dashboard. Please try again."
        );
      } finally {
        setLoading(false);
      }
    };

    fetchDashboard();
  }, [navigate]);

  // LOGOUT

  const handleLogout = () => {
    localStorage.removeItem("access_token");
    localStorage.removeItem("user");

    sessionStorage.removeItem("access_token");
    sessionStorage.removeItem("user");

    navigate("/", { replace: true });
  };

  // CONVERSATION DISPLAY DATA

  const formattedConversations = useMemo(() => {
    return conversations.map((conversation) => {
      const otherUser =
        user && conversation
          ? conversation.participants?.find(
              (participant) => participant.id !== user.id
            ) || null
          : null;

      const name =
        conversation.conversation_type === "group"
          ? conversation.name || "Group Conversation"
          : otherUser?.full_name || "Unknown User";

      return {
        ...conversation,
        name,
        avatar: name.charAt(0).toUpperCase(),
        color: "violet",
        type: conversation.conversation_type,
        otherUser,
      };
    });
  }, [conversations, user]);

  const selectedChat = formattedConversations.find(
    (chat) => chat.conversation_id === activeChat
  );

  // FILTER CONVERSATIONS

  const filteredChats = useMemo(() => {
    return formattedConversations.filter((chat) => {
      const matchesSearch = chat.name
        .toLowerCase()
        .includes(search.toLowerCase());

      const matchesTab =
        activeTab === "All" ||
        (activeTab === "Groups" && chat.type === "group");

      return matchesSearch && matchesTab;
    });
  }, [formattedConversations, search, activeTab]);

  // GET MESSAGE HISTORY

  useEffect(() => {
    if (!activeChat) return;

    let cancelled = false;

    const fetchMessages = async () => {
      try {
        setMessagesLoading(true);

        const response = await API.get(
          `/conversations/${activeChat}/messages`
        );

        if (cancelled) return;

        const messages = response.data.messages || [];

        setMessagesByChat((prev) => ({
          ...prev,
          [activeChat]: messages,
        }));
      } catch (err) {
        console.error("Message history error:", err);

        if (!cancelled) {
          setError(
            err.response?.data?.message ||
            "Unable to load messages."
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
  // LOAD GROUP MEMBERS

  const loadGroupMembers = useCallback(async (conversationId) => {
    try {
      setMembersLoading(true);

      const response = await API.get(
        `/conversations/${conversationId}/members`
      );

      setGroupMembers(response.data.members || []);
    } catch (err) {
      console.error("Group members error:", err);
      setGroupMembers([]);
    } finally {
      setMembersLoading(false);
    }
  }, []);

  useEffect(() => {
    if (
      selectedChat?.type !== "group" ||
      !selectedChat.conversation_id
    ) {
      return;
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
      } catch (err) {
        console.error("Group members error:", err);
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
  const currentMessages = messagesByChat[activeChat] || [];


// OPEN NEW CHAT

const handleNewChat = () => {
  setShowNewChat(true);
  setContactSearch("");
  setContacts([]);
  loadContacts("");
};

// CREATE PERSONAL CHAT

const createPersonalChat = async (receiverId) => {
  if (creatingChat) return;

  try {
    setCreatingChat(true);
    setError("");

    const response = await API.post(
      "/conversations/personal",
      {
        receiver_id: receiverId
      }
    );

    const conversationId = response.data.conversation_id;

    // Refresh conversations
    const conversationsResponse = await API.get(
      "/conversations/"
    );

    const updatedConversations =
      conversationsResponse.data.conversations || [];

    setConversations(updatedConversations);

    // Open selected conversation
    setActiveChat(conversationId);
    setShowMobileChat(true);
    setShowNewChat(false);

    setContactSearch("");

  } catch (err) {
    console.error("Create chat error:", err);

    setError(
      err.response?.data?.message ||
      "Unable to create conversation."
    );
  } finally {
    setCreatingChat(false);
  }
};

  // OPEN CHAT

  const openChat = (id) => {
    setActiveChat(id);
    setShowMobileChat(true);
    setError("");
  };
  
  // EDIT MESSAGE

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
      {
        content: editMessageText.trim(),
      }
    );

    const updatedMessage =
      response.data.data || response.data.message;

    setMessagesByChat((prev) => ({
      ...prev,
      [activeChat]: prev[activeChat].map((item) =>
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
    console.error("Update message error:", err);

    setError(
      err.response?.data?.message ||
      "Unable to update message."
    );
  } finally {
    setUpdatingMessage(false);
  }
};

// DELETE MESSAGE

const deleteMessage = async (messageId) => {
  const confirmed = window.confirm(
    "Are you sure you want to delete this message?"
  );

  if (!confirmed) return;

  try {
    setError("");

    await API.delete(
      `/conversations/${activeChat}/messages/${messageId}`
    );

    setMessagesByChat((prev) => ({
      ...prev,
      [activeChat]: prev[activeChat].filter(
        (item) => item.id !== messageId
      ),
    }));

    if (editingMessageId === messageId) {
      cancelEditing();
    }
  } catch (err) {
    console.error("Delete message error:", err);

    setError(
      err.response?.data?.message ||
      "Unable to delete message."
    );
  }
};

  // SEND MESSAGE

  const sendMessage = async (e) => {
    e.preventDefault();

    if (!message.trim() || !activeChat || sending) return;

    try {
      setSending(true);
      setError("");

      const response = await API.post(
        `/conversations/${activeChat}/messages`,
        {
          content: message.trim(),
        }
      );

      const newMessage = {
        ...response.data.data,
        sender_name: user?.full_name,
      };

      setMessagesByChat((prev) => ({
        ...prev,
        [activeChat]: [
          ...(prev[activeChat] || []),
          newMessage,
        ],
      }));

      setMessage("");
    } catch (err) {
      console.error("Send message error:", err);

      setError(
        err.response?.data?.message ||
        "Unable to send message."
      );
    } finally {
      setSending(false);
    }
  };

  // LOAD CONTACTS (shared by New Chat and Group Chat)

const loadContacts = async (searchValue = "") => {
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
    console.error("Contacts loading error:", err);
    setError(
      err.response?.data?.message || "Unable to load contacts."
    );
  } finally {
    setContactsLoading(false);
  }
};


// OPEN CREATE GROUP MODAL

const openGroupModal = () => {
  setGroupName("");
  setSelectedMembers([]);
  setContactSearch("");
  setContacts([]);
  setShowGroupModal(true);

  loadContacts("");
};


// SELECT / UNSELECT MEMBERS

const toggleMember = (id) => {
  setSelectedMembers((prev) =>
    prev.includes(id)
      ? prev.filter((memberId) => memberId !== id)
      : [...prev, id]
  );
};


// CREATE GROUP

const createGroup = async (e) => {
  e.preventDefault();

  if (!groupName.trim()) {
    setError("Please enter a group name.");
    return;
  }

  if (selectedMembers.length === 0) {
    setError("Please select at least one member.");
    return;
  }

  try {
    setGroupLoading(true);
    setError("");

    const response = await API.post("/conversations/groups", {
      name: groupName.trim(),
      member_ids: selectedMembers,
    });

    const conversationId = response.data.conversation_id;

    // Refresh conversations
    const conversationsResponse = await API.get("/conversations/");

    const updatedConversations =
      conversationsResponse.data.conversations || [];

    setConversations(updatedConversations);

    // Open newly created group
    setActiveChat(conversationId);
    setShowMobileChat(true);

    setShowGroupModal(false);

    setGroupName("");
    setSelectedMembers([]);

  } catch (err) {
    console.error("Group creation error:", err);

    setError(
      err.response?.data?.message || "Unable to create group."
    );
  } finally {
    setGroupLoading(false);
  }
};


// ADD GROUP MEMBERS

const addGroupMembers = async () => {
  if (!selectedChat || addingMembers.length === 0) return;

  try {
    setGroupLoading(true);

    await API.post(
      `/conversations/${selectedChat.conversation_id}/members`,
      {
        member_ids: addingMembers,
      }
    );

    await loadGroupMembers(selectedChat.conversation_id);

    setAddingMembers([]);
    setShowAddMembers(false);

  } catch (err) {
    setError(
      err.response?.data?.message || "Unable to add members."
    );
  } finally {
    setGroupLoading(false);
  }
};


// REMOVE GROUP MEMBER

const removeGroupMember = async (memberId) => {
  if (!selectedChat) return;

  const confirmed = window.confirm(
    "Are you sure you want to remove this member?"
  );

  if (!confirmed) return;

  try {
    await API.delete(
      `/conversations/${selectedChat.conversation_id}/members/${memberId}`
    );

    await loadGroupMembers(selectedChat.conversation_id);

  } catch (err) {
    setError(
      err.response?.data?.message || "Unable to remove member."
    );
  }
};

  // NAVIGATION

  const navigation = [
    { label: "Messages", icon: MessageCircle },
    { label: "Contacts", icon: Users },
    { label: "Groups", icon: UserRound },
    { label: "Business", icon: BriefcaseBusiness },
  ];

  // LOADING SCREEN

  if (loading) {
    return (
      <div className="dashboard-loading">
        <h2>VAYNORA</h2>
        <p>Loading your conversations...</p>
      </div>
    );
  }

  return (
    <div
      className={`dashboard ${
        showMobileChat ? "mobile-chat" : ""
      }`}
    >
      {/* SIDEBAR */}

      <aside className="dashboard-sidebar">
        <div className="dashboard-logo">
          <div className="dashboard-logo-icon">V</div>
          <span>VAYNORA</span>
        </div>

        <div className="workspace-switcher">
          <div className="workspace-avatar">
            {user?.full_name?.charAt(0) || "V"}
          </div>

          <div>
            <strong>Personal Space</strong>
            <small>Personal account</small>
          </div>

          <MoreHorizontal size={17} />
        </div>

        <p className="sidebar-label">WORKSPACE</p>

        <nav className="sidebar-navigation">
          {navigation.map(({ label, icon: Icon }) => (
            <button
              key={label}
              className={`nav-item ${
                activeNav === label ? "active" : ""
              }`}
              onClick={() => setActiveNav(label)}
            >
              <Icon size={18} strokeWidth={1.8} />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <button
            className={`nav-item ${
              activeNav === "Settings" ? "active" : ""
            }`}
            onClick={() => setActiveNav("Settings")}
          >
            <Settings size={18} />
            <span>Settings</span>
          </button>

          <div className="sidebar-profile">
            <div className="profile-avatar">
              {user?.full_name?.charAt(0) || "V"}
            </div>

            <div>
              <strong>{user?.full_name || "User"}</strong>
              <small>Personal Account</small>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              title="Logout"
              aria-label="Logout"
              className="logout-button"
            >
              <LogOut size={18} />
            </button>
          </div>
        </div>
      </aside>

      {/* CONVERSATION LIST */}

      <section className="conversation-panel">
        <div className="conversation-header">
          <div>
            <p className="dashboard-eyebrow">
              YOUR CONNECTIONS
            </p>

            <h1>Messages</h1>
          </div>

          <div className="conversation-header-actions">
            <button
              className="new-chat-button"
              aria-label="New chat"
              title="New personal chat"
              onClick={handleNewChat}
            >
              <Plus size={19} />
            </button>
            <button
              className="new-group-button"
              aria-label="Create group"
              title="Create group"
              onClick={openGroupModal}
            >
              <Users size={18} />
            </button>
          </div>
        </div>

        <div className="search-box">
          <Search size={17} />

          <input
            type="text"
            placeholder="Search conversations..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="conversation-tabs">
          {["All", "Unread", "Groups"].map((tab) => (
            <button
              key={tab}
              className={
                activeTab === tab ? "tab-active" : ""
              }
              onClick={() => setActiveTab(tab)}
            >
              {tab}
            </button>
          ))}
        </div>

        <div className="conversation-list">
          {filteredChats.map((chat) => (
            <button
              key={chat.conversation_id}
              className={`conversation-item ${
                activeChat === chat.conversation_id
                  ? "selected"
                  : ""
              }`}
              onClick={() =>
                openChat(chat.conversation_id)
              }
            >
              <div className={`chat-avatar ${chat.color}`}>
                {chat.avatar}
              </div>

              <div className="conversation-details">
                <div className="conversation-name-row">
                  <strong>{chat.name}</strong>
                </div>

                <div className="conversation-message-row">
                  <p>
                    {chat.type === "group"
                      ? "Group conversation"
                      : "Personal conversation"}
                  </p>
                </div>
              </div>
            </button>
          ))}

          {filteredChats.length === 0 && (
            <p className="empty-search">
              No conversations found.
            </p>
          )}
        </div>
      </section>

      {/* MAIN CHAT */}

      <main className="chat-panel">
        {selectedChat ? (
          <>
            <header className="chat-header">
              <button
                className="mobile-back-button"
                onClick={() => setShowMobileChat(false)}
                aria-label="Back to conversations"
              >
                <ArrowLeft size={20} />
              </button>

              <div className="chat-contact">
                <div className={`chat-avatar ${selectedChat.color}`}>
                  {selectedChat.avatar}
                </div>

                <div>
                  <h2>{selectedChat.name}</h2>
                  <small>
                    {selectedChat.type === "group"
                      ? "Group conversation"
                      : "Personal conversation"}
                  </small>
                </div>
              </div>

              <div className="chat-actions">
                <button aria-label="Voice call">
                  <Phone size={17} />
                </button>

                <button aria-label="Video call">
                  <Video size={18} />
                </button>

                <button
                  aria-label="Toggle contact details"
                  onClick={() => setShowDetails(!showDetails)}
                >
                  <PanelRightClose size={18} />
                </button>

                <button aria-label="More options">
                  <MoreHorizontal size={19} />
                </button>
              </div>
            </header>

            <div className="chat-date">
              <span>TODAY</span>
            </div>

            {error && (
              <div className="chat-error">
                {error}
              </div>
            )}

            <div className="message-list">
              {messagesLoading ? (
                <p className="empty-search">
                  Loading messages...
                </p>
              ) : (
                currentMessages.map((item) => {
                  const isMine =
                    Number(item.sender_id) === Number(user?.id);

                  const time = item.created_at
                    ? new Date(item.created_at).toLocaleTimeString(
                        [],
                        {
                          hour: "2-digit",
                          minute: "2-digit",
                        }
                      )
                    : "";

                  return (
                    <div
                      key={item.id}
                      className={`message-row ${
                        isMine ? "sent" : "received"
                      }`}
                    >
                      <div className="message-bubble">
                        {editingMessageId === item.id ? (
                          <div className="message-edit-box">
                            <input
                              type="text"
                              value={editMessageText}
                              onChange={(e) =>
                                setEditMessageText(e.target.value)
                              }
                              autoFocus
                            />

                            <div className="message-edit-actions">
                              <button
                                type="button"
                                onClick={cancelEditing}
                              >
                                Cancel
                              </button>

                              <button
                                type="button"
                                disabled={updatingMessage || !editMessageText.trim()}
                                onClick={() => updateMessage(item.id)}
                              >
                                {updatingMessage ? "Saving..." : "Save"}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <p>{item.content}</p>

                            <small>
                              {time}

                              {isMine && (
                                <CheckCheck size={13} />
                              )}
                            </small>

                            {isMine && (
                              <div className="message-actions">
                                <button
                                  type="button"
                                  title="Edit message"
                                  onClick={() => startEditing(item)}
                                >
                                  <Pencil size={14} />
                                </button>

                                <button
                                  type="button"
                                  title="Delete message"
                                  onClick={() => deleteMessage(item.id)}
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })
              )}

              {!messagesLoading &&
                currentMessages.length === 0 && (
                  <p className="empty-search">
                    No messages yet. Start a conversation!
                  </p>
                )}
            </div>

            <form
              className="message-composer"
              onSubmit={sendMessage}
            >
              <button type="button" aria-label="Attach file">
                <Paperclip size={19} />
              </button>

              <input
                type="text"
                placeholder="Write your message..."
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />

              <button type="button" aria-label="Add emoji">
                <Smile size={19} />
              </button>

              <button
                type="submit"
                className="send-button"
                aria-label="Send message"
                disabled={sending}
              >
                <Send size={17} />
              </button>
            </form>
          </>
        ) : (
          <div className="empty-search">
            <MessageCircle size={35} />
            <h2>No conversations yet</h2>
            <p>Create a conversation to start messaging.</p>
          </div>
        )}
      </main>

{/* NEW CHAT MODAL */}

{showNewChat && (
  <div className="new-chat-overlay">

    <div className="new-chat-modal">

      <div className="new-chat-modal-header">

        <div>
          <h2>New Conversation</h2>
          <p>Find people and start connecting.</p>
        </div>

        <button
          type="button"
          onClick={() => setShowNewChat(false)}
          aria-label="Close"
        >
          ×
        </button>

      </div>

      <div className="new-chat-search">

        <Search size={18} />

        <input
          type="text"
          placeholder="Search by name or email..."
          value={contactSearch}
          onChange={(e) => {
            const value = e.target.value;
            setContactSearch(value);
            loadContacts(value);
          }}
        />

      </div>

      <div className="new-chat-contact-list">

        {contactsLoading ? (
          <p className="new-chat-empty">
            Loading contacts...
          </p>
        ) : contacts.length > 0 ? (

          contacts.map((contact) => (

            <button
              type="button"
              className="new-chat-contact"
              key={contact.id}
              onClick={() => createPersonalChat(contact.id)}
              disabled={creatingChat}
            >

              <div className="new-chat-avatar">
                {contact.full_name?.charAt(0).toUpperCase()}
              </div>

              <div className="new-chat-contact-info">
                <strong>{contact.full_name}</strong>
                <small>{contact.email}</small>
              </div>

              <MessageCircle size={19} />

            </button>

          ))

        ) : (

          <p className="new-chat-empty">
            {contactSearch
              ? "No matching contacts found."
              : "No contacts available."}
          </p>

        )}

        {creatingChat && (
          <p className="new-chat-empty">
            Opening conversation...
          </p>
        )}

      </div>

      <div className="new-chat-modal-footer">
        <span>VAYNORA · Beyond Every Connection</span>
      </div>

    </div>

  </div>
)}

      {/* CREATE GROUP MODAL */}
      {showGroupModal && (
        <div className="group-modal-overlay" onMouseDown={(e) => {
          if (e.target === e.currentTarget) setShowGroupModal(false);
        }}>
          <div className="group-modal" role="dialog" aria-modal="true" aria-labelledby="create-group-title">
            <div className="group-modal-header">
              <div>
                <h2 id="create-group-title">Create New Group</h2>
                <p>Bring your connections together.</p>
              </div>
              <button type="button" onClick={() => setShowGroupModal(false)} aria-label="Close">
                <X size={19} />
              </button>
            </div>

            <form onSubmit={createGroup}>
              <label className="group-field-label" htmlFor="group-name">Group name</label>
              <input
                id="group-name"
                className="group-name-input"
                type="text"
                placeholder="e.g. VAYNORA Developers"
                value={groupName}
                maxLength={80}
                onChange={(e) => setGroupName(e.target.value)}
                autoFocus
              />

              <label className="group-field-label" htmlFor="group-contact-search">Select members ({selectedMembers.length})</label>
              <div className="group-search">
                <Search size={17} />
                <input
                  id="group-contact-search"
                  type="text"
                  placeholder="Search contacts by name or email..."
                  value={contactSearch}
                  onChange={(e) => {
                    const value = e.target.value;
                    setContactSearch(value);
                    loadContacts(value);
                  }}
                />
              </div>

              <div className="group-contact-list">
                {contactsLoading ? (
                  <p className="group-muted">Loading contacts...</p>
                ) : contacts.filter((contact) =>
                  `${contact.full_name || ""} ${contact.email || ""}`.toLowerCase().includes(contactSearch.toLowerCase())
                ).length === 0 ? (
                  <p className="group-muted">No contacts found.</p>
                ) : (
                  contacts.filter((contact) =>
                    `${contact.full_name || ""} ${contact.email || ""}`.toLowerCase().includes(contactSearch.toLowerCase())
                  ).map((contact) => {
                    const isSelected = selectedMembers.includes(Number(contact.id));
                    return (
                      <button
                        type="button"
                        key={contact.id}
                        className={`group-contact-item ${isSelected ? "selected" : ""}`}
                        onClick={() => toggleMember(Number(contact.id))}
                      >
                        <span className="group-contact-avatar">
                          {contact.full_name?.charAt(0)?.toUpperCase() || "U"}
                        </span>
                        <span className="group-contact-info">
                          <strong>{contact.full_name}</strong>
                          <small>{contact.email}</small>
                        </span>
                        <span className="group-check">{isSelected && <Check size={15} />}</span>
                      </button>
                    );
                  })
                )}
              </div>

              <div className="group-modal-actions">
                <button type="button" className="group-cancel-button" onClick={() => setShowGroupModal(false)}>Cancel</button>
                <button type="submit" className="group-submit-button" disabled={groupLoading || contactsLoading || !groupName.trim() || selectedMembers.length === 0}>
                  {groupLoading ? "Creating..." : "Create group"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ADD GROUP MEMBERS MODAL */}
      {showAddMembers && selectedChat?.type === "group" && (
        <div className="group-modal-overlay" onMouseDown={(e) => {
          if (e.target === e.currentTarget) setShowAddMembers(false);
        }}>
          <div className="group-modal" role="dialog" aria-modal="true" aria-labelledby="add-group-members-title">
            <div className="group-modal-header">
              <div>
                <h2 id="add-group-members-title">Add members</h2>
                <p>Choose people to add to {selectedChat.name}.</p>
              </div>
              <button type="button" onClick={() => setShowAddMembers(false)} aria-label="Close"><X size={19} /></button>
            </div>

            <div className="group-contact-list">
              {contacts.filter((contact) =>
                !groupMembers.some((member) => Number(member.id) === Number(contact.id)) &&
                `${contact.full_name || ""} ${contact.email || ""}`.toLowerCase().includes(contactSearch.toLowerCase())
              ).length === 0 ? (
                <p className="group-muted">No available contacts to add.</p>
              ) : contacts.filter((contact) =>
                !groupMembers.some((member) => Number(member.id) === Number(contact.id)) &&
                `${contact.full_name || ""} ${contact.email || ""}`.toLowerCase().includes(contactSearch.toLowerCase())
              ).map((contact) => {
                const id = Number(contact.id);
                const isSelected = addingMembers.includes(id);
                return (
                  <button
                    type="button"
                    key={contact.id}
                    className={`group-contact-item ${isSelected ? "selected" : ""}`}
                    onClick={() => setAddingMembers((prev) =>
                      isSelected ? prev.filter((memberId) => memberId !== id) : [...prev, id]
                    )}
                  >
                    <span className="group-contact-avatar">{contact.full_name?.charAt(0)?.toUpperCase() || "U"}</span>
                    <span className="group-contact-info"><strong>{contact.full_name}</strong><small>{contact.email}</small></span>
                    <span className="group-check">{isSelected && <Check size={15} />}</span>
                  </button>
                );
              })}
            </div>

            <div className="group-modal-actions">
              <button type="button" className="group-cancel-button" onClick={() => setShowAddMembers(false)}>Cancel</button>
              <button type="button" className="group-submit-button" disabled={groupLoading || addingMembers.length === 0} onClick={addGroupMembers}>
                {groupLoading ? "Adding..." : `Add ${addingMembers.length || ""} member${addingMembers.length === 1 ? "" : "s"}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CONTACT INFORMATION */}

      {showDetails && selectedChat && (
        <aside className="information-panel">
          <div className="information-heading">
            <span>CONNECTION DETAILS</span>

            <button
              aria-label="Close details"
              onClick={() => setShowDetails(false)}
            >
              ×
            </button>
          </div>

          <div className="contact-profile">
            <div
              className={`large-avatar ${selectedChat.color}`}
            >
              {selectedChat.avatar}
            </div>

            <h2>{selectedChat.name}</h2>

            <p>
              {selectedChat.type === "group"
                ? "Group conversation"
                : selectedChat.otherUser?.email || ""}
            </p>

            <div className="contact-actions">
              <button>Message</button>
              <button>Profile</button>
            </div>
          </div>

          {selectedChat.type === "group" && (
            <div className="detail-section">
              <div className="group-members-heading">
                <h3>MEMBERS ({groupMembers.length})</h3>
                {groupMembers.some(
                  (member) =>
                    Number(member.id) === Number(user?.id) &&
                    member.role === "admin"
                ) && (
                  <button
                    type="button"
                    onClick={() => {
                      setAddingMembers([]);
                      setContactSearch("");
                      setShowAddMembers(true);
                      loadContacts("");
                    }}
                  >
                    <UserPlus size={15} /> Add
                  </button>
                )}
              </div>

              {membersLoading ? (
                <p className="group-muted">Loading members...</p>
              ) : (
                groupMembers.map((member) => {
                  const isAdmin = member.role === "admin";
                  const currentUserIsAdmin = groupMembers.some(
                    (item) =>
                      Number(item.id) === Number(user?.id) &&
                      item.role === "admin"
                  );

                  return (
                    <div className="group-member-row" key={member.id}>
                      <div className="group-contact-avatar">
                        {member.full_name?.charAt(0)?.toUpperCase() || "U"}
                      </div>
                      <div className="group-contact-info">
                        <strong>
                          {member.full_name}
                          {Number(member.id) === Number(user?.id) ? " (You)" : ""}
                        </strong>
                        <small>{isAdmin ? "Group Admin" : "Member"}</small>
                      </div>
                      {currentUserIsAdmin && !isAdmin &&
                        Number(member.id) !== Number(user?.id) && (
                          <button
                            type="button"
                            className="remove-member-button"
                            title="Remove member"
                            onClick={() => removeGroupMember(member.id)}
                          >
                            <UserMinus size={15} />
                          </button>
                        )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          <div className="detail-section">
            <h3>ABOUT</h3>

            <p>
              Your conversations bring people and ideas together.
            </p>
          </div>

          <div className="detail-section">
            <h3>PRIVACY</h3>

            <div className="privacy-card">
              <ShieldCheck size={20} />

              <div>
                <strong>Secure connection</strong>
                <small>Security features coming soon</small>
              </div>
            </div>
          </div>

          <div className="detail-section">
            <h3>SHARED CONTENT</h3>

            <div className="shared-placeholder">
              <Paperclip size={23} />
              <p>Shared files will appear here.</p>
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}

export default Dashboard;