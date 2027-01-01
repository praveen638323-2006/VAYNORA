import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

import API, { clearStoredAuthSession } from "../api";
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
  enqueueOutboxItemEncrypted,
  readOutboxEncrypted,
  removeOutboxItemEncrypted,
} from "../utils/outboxStorage";
import {
  clearOfflineChatCache,
  readCachedConversations,
  readCachedMessages,
  readLastSyncedAt,
  saveCachedConversations,
  saveCachedMessages,
} from "../utils/offlineChatCache";
import {
  hasWorkspacePermission,
  readStoredWorkspaceId,
  resolveActiveWorkspace,
  saveStoredWorkspaceId,
  separatePersonalConversations,
} from "../utils/workspaceHelpers";
import { buildIceServers } from "../utils/webrtcConfig";

import Sidebar from "../components/layout/Sidebar";
import ConversationList from "../components/chat/ConversationList";
import ChatWindow from "../components/chat/ChatWindow";
import CallModal from "../components/chat/CallModal";
import ForwardModal from "../components/chat/ForwardModal";
import {
  MessageActivityModal,
  ReminderModal,
  TaskCreateModal,
} from "../components/chat/MessageActionsModals";
import DetailsPanel from "../components/chat/DetailsPanel";
import NewChatModal from "../components/chat/NewChatModal";
import CreateGroupModal from "../components/chat/CreateGroupModal";
import AddGroupMembersModal from "../components/chat/AddGroupMembersModal";
import CreateWorkspaceModal from "../components/business/CreateWorkspaceModal";
import LockVaultSidebar from "../components/views/LockVaultSidebar";
import PersonalChatLockScreen from "../components/chat/PersonalChatLockScreen";
import PersonalChatPasswordModal from "../components/chat/PersonalChatPasswordModal";
import ConfirmDialog from "../components/ui/ConfirmDialog";

const GamesView = lazy(() => import("../components/views/GamesView"));
const HomeView = lazy(() => import("../components/views/HomeView"));
const SettingsView = lazy(() => import("../components/views/SettingsView"));
const WorkspaceModuleView = lazy(() => import("../components/views/WorkspaceModuleView"));
const KnowledgeSpaceView = lazy(() => import("../components/views/KnowledgeSpaceView"));
const ArchiveVaultView = lazy(() => import("../components/views/ArchiveVaultView"));
const DocumentStudioView = lazy(() => import("../components/views/DocumentStudioView"));
const BusinessWorkspaceView = lazy(() => import("../components/views/BusinessWorkspaceView"));
const MomentsView = lazy(() => import("../components/views/MomentsView"));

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

function Dashboard({ initialUser = null }) {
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

  const initialUserRef = useRef(initialUser);
  const [user, setUser] = useState(initialUser);
  const [conversations, setConversations] = useState([]);
  const [presenceByUser, setPresenceByUser] = useState({});
  const [typingByChat, setTypingByChat] = useState({});
  const [workspaceViewersByChat, setWorkspaceViewersByChat] = useState({});
  const lastWsNotifRef = useRef({ key: "", at: 0 });

  const [activeChat, setActiveChat] = useState(null);
  const [activeNav, setActiveNav] = useState("personal");
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine
  );
  const [lastSyncedAt, setLastSyncedAt] = useState(null);
  const [lockVaultUnlocked, setLockVaultUnlocked] = useState(true);
  const [lockVaultShowDashboard, setLockVaultShowDashboard] = useState(false);
  const [lockVaultResetOpen, setLockVaultResetOpen] = useState(false);
  const previousNavRef = useRef("home");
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
  const [replyingTo, setReplyingTo] = useState(null);
  const [updatingMessage, setUpdatingMessage] = useState(false);
  const [savedMessages, setSavedMessages] = useState([]);
  const [forwardingMessage, setForwardingMessage] = useState(null);
  const [searchOpenSignal, setSearchOpenSignal] = useState(0);
  const [reminderMessage, setReminderMessage] = useState(null);
  const [reminderBusy, setReminderBusy] = useState(false);
  const [taskMessage, setTaskMessage] = useState(null);
  const [taskBusy, setTaskBusy] = useState(false);
  const [activityModal, setActivityModal] = useState({
    open: false,
    loading: false,
    activity: null,
    error: "",
  });
  const [forwardingBusy, setForwardingBusy] = useState(false);

  // WebRTC 1:1 Voice & Video call state
  const [callState, setCallState] = useState(null);
  const [localStream, setLocalStream] = useState(null);
  const [remoteStream, setRemoteStream] = useState(null);
  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [callError, setCallError] = useState("");
  const pcRef = useRef(null);
  const localStreamRef = useRef(null);
  const pendingIceRef = useRef([]);
  const incomingOfferRef = useRef(null);
  const callStateRef = useRef(null);
  const facingModeRef = useRef("user");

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

  // Business Workspace state (strictly separated from personal conversations)
  const [workspaces, setWorkspaces] = useState([]);
  const [roleCatalog, setRoleCatalog] = useState([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(true);
  const [workspaceActionLoading, setWorkspaceActionLoading] = useState(false);
  const [showCreateWorkspace, setShowCreateWorkspace] = useState(false);
  const [workspaceConversations, setWorkspaceConversations] = useState([]);
  const [workspaceMembers, setWorkspaceMembers] = useState([]);
  const [workspaceInvitations, setWorkspaceInvitations] = useState([]);
  const [invitationCounts, setInvitationCounts] = useState({});
  const [workspaceActivities, setWorkspaceActivities] = useState([]);
  const [incomingInvitations, setIncomingInvitations] = useState([]);
  const [memberSearch, setMemberSearch] = useState("");
  const [memberRoleFilter, setMemberRoleFilter] = useState("");
  const [invitationStatusFilter, setInvitationStatusFilter] = useState("all");
  const [activeWorkspaceChannelId, setActiveWorkspaceChannelId] = useState(null);

  const outboxRef = useRef([]);
  const flushingOutboxRef = useRef(false);
  const outboxAttemptRef = useRef(0);
  const outboxRetryTimerRef = useRef(null);
  const messagesByChatRef = useRef(messagesByChat);
  const prevConnectionStatusRef = useRef(connectionStatus);
  const conversationsRef = useRef(conversations);
  const workspaceConversationsRef = useRef(workspaceConversations);
  const activeWorkspaceIdRef = useRef(activeWorkspaceId);
  const activeWorkspaceChannelIdRef = useRef(activeWorkspaceChannelId);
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
    workspaceConversationsRef.current = workspaceConversations;
  }, [workspaceConversations]);

  useEffect(() => {
    activeWorkspaceIdRef.current = activeWorkspaceId;
  }, [activeWorkspaceId]);

  useEffect(() => {
    activeWorkspaceChannelIdRef.current = activeWorkspaceChannelId;
  }, [activeWorkspaceChannelId]);

  useEffect(() => {
    activeChatRef.current = activeChat;
  }, [activeChat]);

  useEffect(() => {
    activeNavRef.current = activeNav;
  }, [activeNav]);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    callStateRef.current = callState;
  }, [callState]);

  const cleanupCallResources = useCallback(() => {
    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.onconnectionstatechange = null;
      try {
        pcRef.current.close();
      } catch {
        // Ignore close errors
      }
      pcRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => track.stop());
      localStreamRef.current = null;
    }
    pendingIceRef.current = [];
    incomingOfferRef.current = null;
    setLocalStream(null);
    setRemoteStream(null);
    setMicMuted(false);
    setCamOff(false);
    setCallError("");
  }, []);

  useEffect(() => {
    return () => {
      cleanupCallResources();
    };
  }, [cleanupCallResources]);

  const createPeerConnection = useCallback(
    (callId) => {
      const pc = new RTCPeerConnection({ iceServers: buildIceServers() });
      pc.onicecandidate = (event) => {
        if (event.candidate && socket?.connected) {
          socket.emit("call:ice-candidate", {
            call_id: callId,
            candidate: event.candidate.toJSON(),
          });
        }
      };
      pc.ontrack = (event) => {
        const stream = event.streams?.[0] || new MediaStream([event.track]);
        setRemoteStream(stream);
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed") {
          setCallError("Connection failed. Check network or TURN server settings.");
        } else if (pc.connectionState === "disconnected") {
          setCallError("Connection interrupted. Attempting to recover...");
        } else if (pc.connectionState === "connected") {
          setCallError("");
        }
      };
      pcRef.current = pc;
      return pc;
    },
    [socket]
  );

  const flushPendingIceCandidates = useCallback(async (pc) => {
    const queued = pendingIceRef.current;
    pendingIceRef.current = [];
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // Ignore late ICE candidates
      }
    }
  }, []);

  const startCall = useCallback(
    async (targetChat, callType = "audio") => {
      if (!targetChat || targetChat.type !== "personal") return;
      if (!socket?.connected) {
        toast.error("Realtime connection is offline. Please wait to reconnect.");
        return;
      }
      if (callStateRef.current) {
        toast.info("You already have an active call.");
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === "undefined") {
        toast.error("WebRTC calling is not supported in this browser.");
        return;
      }
      const callId = generateClientMessageId();
      try {
        setCallError("");
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: callType === "video" ? { facingMode: facingModeRef.current } : false,
        });
        localStreamRef.current = stream;
        setLocalStream(stream);
        setCallState({
          call_id: callId,
          conversation_id: targetChat.conversation_id,
          call_type: callType,
          status: "calling",
          peer: {
            id: targetChat.otherUser?.id,
            full_name: targetChat.name,
            profile_picture: targetChat.otherUser?.profile_picture,
          },
        });
        const pc = createPeerConnection(callId);
        stream.getTracks().forEach((track) => pc.addTrack(track, stream));
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit(
          "call:offer",
          {
            call_id: callId,
            conversation_id: targetChat.conversation_id,
            call_type: callType,
            offer: { type: offer.type, sdp: offer.sdp },
          },
          (ack) => {
            if (!ack?.success) {
              cleanupCallResources();
              setCallState(null);
              toast.error(ack?.message || "Unable to start call.");
            }
          }
        );
      } catch (err) {
        cleanupCallResources();
        setCallState(null);
        toast.error(
          err?.name === "NotAllowedError"
            ? "Microphone/camera permission denied."
            : "Unable to start call."
        );
      }
    },
    [cleanupCallResources, createPeerConnection, socket, toast]
  );

  const acceptIncomingCall = useCallback(async () => {
    const active = callStateRef.current;
    const offer = incomingOfferRef.current;
    if (!active || !offer || !socket?.connected) return;
    try {
      setCallError("");
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: active.call_type === "video" ? { facingMode: facingModeRef.current } : false,
      });
      localStreamRef.current = stream;
      setLocalStream(stream);
      const pc = createPeerConnection(active.call_id);
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      await pc.setRemoteDescription(new RTCSessionDescription(offer));
      await flushPendingIceCandidates(pc);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      socket.emit(
        "call:answer",
        {
          call_id: active.call_id,
          answer: { type: answer.type, sdp: answer.sdp },
        },
        (ack) => {
          if (!ack?.success) {
            cleanupCallResources();
            setCallState(null);
            toast.error(ack?.message || "Failed to accept call.");
          } else {
            setCallState((prev) => (prev ? { ...prev, status: "connected" } : prev));
          }
        }
      );
    } catch (err) {
      socket.emit("call:reject", { call_id: active.call_id, reason: "permission_denied" });
      cleanupCallResources();
      setCallState(null);
      toast.error(
        err?.name === "NotAllowedError"
          ? "Microphone/camera permission denied."
          : "Unable to accept call."
      );
    }
  }, [cleanupCallResources, createPeerConnection, flushPendingIceCandidates, socket, toast]);

  const rejectIncomingCall = useCallback(() => {
    const active = callStateRef.current;
    if (active && socket?.connected) {
      socket.emit("call:reject", { call_id: active.call_id, reason: "rejected" });
    }
    cleanupCallResources();
    setCallState(null);
  }, [cleanupCallResources, socket]);

  const endActiveCall = useCallback(() => {
    const active = callStateRef.current;
    if (active && socket?.connected) {
      socket.emit("call:end", { call_id: active.call_id, reason: "ended" });
    }
    cleanupCallResources();
    setCallState(null);
  }, [cleanupCallResources, socket]);

  const toggleCallMic = useCallback(() => {
    const tracks = localStreamRef.current?.getAudioTracks?.() || [];
    const nextMuted = !micMuted;
    tracks.forEach((t) => {
      t.enabled = !nextMuted;
    });
    setMicMuted(nextMuted);
  }, [micMuted]);

  const toggleCallCamera = useCallback(() => {
    const tracks = localStreamRef.current?.getVideoTracks?.() || [];
    const nextOff = !camOff;
    tracks.forEach((t) => {
      t.enabled = !nextOff;
    });
    setCamOff(nextOff);
  }, [camOff]);

  const switchCallCamera = useCallback(async () => {
    const pc = pcRef.current;
    const currentStream = localStreamRef.current;
    if (!pc || !currentStream) return;
    const nextFacing = facingModeRef.current === "user" ? "environment" : "user";
    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: nextFacing },
      });
      const newVideoTrack = nextStream.getVideoTracks()[0];
      const sender = pc.getSenders().find((s) => s.track?.kind === "video");
      if (sender && newVideoTrack) {
        await sender.replaceTrack(newVideoTrack);
      }
      currentStream.getVideoTracks().forEach((t) => {
        t.stop();
        currentStream.removeTrack(t);
      });
      currentStream.addTrack(newVideoTrack);
      facingModeRef.current = nextFacing;
      setLocalStream(new MediaStream(currentStream.getTracks()));
    } catch {
      toast.error("Unable to switch camera.");
    }
  }, [toast]);

  const handleLogout = useCallback(async () => {
    try {
      await API.post("/auth/logout");
    } catch {
      // Proceed with local cleanup even if token already expired
    }
    if (outboxRetryTimerRef.current) {
      clearTimeout(outboxRetryTimerRef.current);
      outboxRetryTimerRef.current = null;
    }
    clearOutbox(userRef.current?.id);
    clearOfflineChatCache(userRef.current?.id);
    outboxRef.current = [];
    clearStoredAuthSession();
    navigate("/", { replace: true });
  }, [navigate]);

  const handleLogoutAllSessions = useCallback(async () => {
    try {
      await API.post("/auth/logout-all");
    } catch {
      // Proceed with local cleanup cleanly
    }
    if (outboxRetryTimerRef.current) {
      clearTimeout(outboxRetryTimerRef.current);
      outboxRetryTimerRef.current = null;
    }
    clearOutbox(userRef.current?.id);
    clearOfflineChatCache(userRef.current?.id);
    outboxRef.current = [];
    clearStoredAuthSession();
    navigate("/", { replace: true });
  }, [navigate]);

  const syncConversationsFromServer = useCallback(async () => {
    const response = await API.get("/conversations/");
    const list = sortConversationsByActivity(
      separatePersonalConversations(response.data.conversations || [])
    );
    setConversations(list);
    if (userRef.current?.id) {
      saveCachedConversations(userRef.current.id, list).then((ts) => {
        if (ts) setLastSyncedAt(ts);
      });
    }
    setPresenceByUser((prev) => ({
      ...prev,
      ...extractPresenceMap(list),
    }));
    return list;
  }, []);

  const syncWorkspaceDetails = useCallback(async (workspaceId) => {
    if (!workspaceId) return;

    const [channelsRes, membersRes] = await Promise.all([
      API.get(`/workspaces/${workspaceId}/conversations`),
      API.get(`/workspaces/${workspaceId}/members`),
    ]);

    const channels = sortConversationsByActivity(
      channelsRes.data.conversations || []
    );
    setWorkspaceConversations(channels);
    setWorkspaceMembers(membersRes.data.members || []);
    setActiveWorkspaceChannelId((prevId) => {
      if (
        prevId &&
        channels.some((c) => Number(c.conversation_id) === Number(prevId))
      ) {
        return prevId;
      }
      return channels[0]?.conversation_id || null;
    });
  }, []);

  const refreshTeamData = useCallback(
    async (
      workspaceObj,
      {
        q = memberSearch,
        role = memberRoleFilter,
        invStatus = invitationStatusFilter,
      } = {}
    ) => {
      if (!workspaceObj?.id) return;
      const wsId = workspaceObj.id;

      const requests = [
        API.get(`/workspaces/${wsId}/members`, {
          params: {
            ...(q.trim() ? { q: q.trim() } : {}),
            ...(role ? { role } : {}),
          },
        }),
      ];

      const canReadInv = hasWorkspacePermission(
        workspaceObj,
        "workspace.invitations.read"
      );
      const canReadAct = hasWorkspacePermission(
        workspaceObj,
        "workspace.activity.read"
      );

      if (canReadInv) {
        requests.push(
          API.get(`/workspaces/${wsId}/invitations`, {
            params: { status: invStatus || "all" },
          })
        );
      }
      if (canReadAct) {
        requests.push(API.get(`/workspaces/${wsId}/activity`));
      }

      const results = await Promise.all(requests);
      let idx = 0;
      const membersRes = results[idx++];
      setWorkspaceMembers(membersRes.data.members || []);

      if (canReadInv) {
        const invRes = results[idx++];
        setWorkspaceInvitations(invRes.data.invitations || []);
        setInvitationCounts(invRes.data.counts || {});
      } else {
        setWorkspaceInvitations([]);
        setInvitationCounts({});
      }

      if (canReadAct) {
        const actRes = results[idx];
        setWorkspaceActivities(actRes.data.activities || []);
      } else {
        setWorkspaceActivities([]);
      }
    },
    [invitationStatusFilter, memberRoleFilter, memberSearch]
  );

  // INITIAL DATA FETCH
  useEffect(() => {
    const fetchDashboard = async () => {
      try {
        setLoading(true);
        setWorkspaceLoading(true);
        setError("");

        const [
          profileResponse,
          conversationsResponse,
          workspacesResponse,
          incomingInvResponse,
        ] = await Promise.all([
          initialUserRef.current
            ? Promise.resolve({ data: { user: initialUserRef.current } })
            : API.get("/auth/me"),
          API.get("/conversations/"),
          API.get("/workspaces/"),
          API.get("/workspaces/invitations/incoming"),
        ]);

        const profileUser = profileResponse.data.user;
        setUser(profileUser);

        const conversationData = sortConversationsByActivity(
          separatePersonalConversations(
            conversationsResponse.data.conversations || []
          )
        );
        setConversations(conversationData);
        setPresenceByUser(extractPresenceMap(conversationData));

        const workspaceList = workspacesResponse.data.workspaces || [];
        setWorkspaces(workspaceList);
        setRoleCatalog(workspacesResponse.data.role_catalog || []);
        setIncomingInvitations(incomingInvResponse.data.invitations || []);
        const storedWsId = readStoredWorkspaceId(profileUser?.id);
        const initialWs = resolveActiveWorkspace(workspaceList, storedWsId);
        setActiveWorkspaceId(initialWs?.id || null);

        // Restore any encrypted offline queued messages for this user
        const storedOutbox = (await readOutboxEncrypted(profileUser?.id)).filter(
          (item) =>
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
        setWorkspaceLoading(false);
      }
    };

    fetchDashboard();
  }, [handleLogout]);

  const activeWorkspace = useMemo(
    () => resolveActiveWorkspace(workspaces, activeWorkspaceId),
    [workspaces, activeWorkspaceId]
  );

  // Sync active business workspace channels and members whenever switched
  useEffect(() => {
    if (!activeWorkspace?.id) {
      return undefined;
    }

    let cancelled = false;
    const workspaceId = activeWorkspace.id;

    const loadWorkspaceDetails = async () => {
      try {
        const [channelsRes, membersRes] = await Promise.all([
          API.get(`/workspaces/${workspaceId}/conversations`),
          API.get(`/workspaces/${workspaceId}/members`),
        ]);
        if (cancelled) return;

        const channels = sortConversationsByActivity(
          channelsRes.data.conversations || []
        );
        setWorkspaceConversations(channels);
        setWorkspaceMembers(membersRes.data.members || []);
        setActiveWorkspaceChannelId((prevId) => {
          if (
            prevId &&
            channels.some((c) => Number(c.conversation_id) === Number(prevId))
          ) {
            return prevId;
          }
          return channels[0]?.conversation_id || null;
        });
      } catch {
        if (!cancelled) {
          setWorkspaceConversations([]);
          setWorkspaceMembers([]);
        }
      }
    };

    loadWorkspaceDetails();

    return () => {
      cancelled = true;
    };
  }, [activeWorkspace?.id]);

  // Sync filtered members, invitations, and audit activity for active workspace
  useEffect(() => {
    if (!activeWorkspace?.id) {
      return undefined;
    }

    let cancelled = false;
    const wsId = activeWorkspace.id;
    const canReadInv = hasWorkspacePermission(
      activeWorkspace,
      "workspace.invitations.read"
    );
    const canReadAct = hasWorkspacePermission(
      activeWorkspace,
      "workspace.activity.read"
    );

    const loadTeamAndActivity = async () => {
      try {
        const requests = [
          API.get(`/workspaces/${wsId}/members`, {
            params: {
              ...(memberSearch.trim() ? { q: memberSearch.trim() } : {}),
              ...(memberRoleFilter ? { role: memberRoleFilter } : {}),
            },
          }),
        ];
        if (canReadInv) {
          requests.push(
            API.get(`/workspaces/${wsId}/invitations`, {
              params: { status: invitationStatusFilter || "all" },
            })
          );
        }
        if (canReadAct) {
          requests.push(API.get(`/workspaces/${wsId}/activity`));
        }

        const results = await Promise.all(requests);
        if (cancelled) return;

        let idx = 0;
        const membersRes = results[idx++];
        setWorkspaceMembers(membersRes.data.members || []);

        if (canReadInv) {
          const invRes = results[idx++];
          setWorkspaceInvitations(invRes.data.invitations || []);
          setInvitationCounts(invRes.data.counts || {});
        } else {
          setWorkspaceInvitations([]);
          setInvitationCounts({});
        }

        if (canReadAct) {
          const actRes = results[idx];
          setWorkspaceActivities(actRes.data.activities || []);
        } else {
          setWorkspaceActivities([]);
        }
      } catch {
        if (!cancelled) {
          setWorkspaceInvitations([]);
          setWorkspaceActivities([]);
        }
      }
    };

    loadTeamAndActivity();

    return () => {
      cancelled = true;
    };
  }, [
    activeWorkspace,
    invitationStatusFilter,
    memberRoleFilter,
    memberSearch,
  ]);

  const formattedConversations = useMemo(
    () =>
      conversations.map((conversation) =>
        formatConversation(conversation, user?.id, presenceByUser)
      ),
    [conversations, user?.id, presenceByUser]
  );

  const activeConversations = useMemo(
    () => formattedConversations.filter((chat) => !chat.is_archived),
    [formattedConversations]
  );

  const selectedChat = useMemo(
    () =>
      formattedConversations.find(
        (chat) => chat.conversation_id === activeChat
      ) || null,
    [formattedConversations, activeChat]
  );

  const filteredChats = useMemo(
    () => filterConversations(activeConversations, search, activeTab),
    [activeConversations, search, activeTab]
  );

  const isAuthorizedActiveChat = useMemo(
    () =>
      Boolean(activeChat) &&
      conversations.some(
        (c) => Number(c.conversation_id) === Number(activeChat)
      ),
    [conversations, activeChat]
  );

  const observedConversationId = useMemo(() => {
    if (activeNav === "business") {
      const authorizedChannel = workspaceConversations.some(
        (c) => Number(c.conversation_id) === Number(activeWorkspaceChannelId)
      );
      return authorizedChannel ? activeWorkspaceChannelId : null;
    }
    return isAuthorizedActiveChat ? activeChat : null;
  }, [
    activeNav,
    activeChat,
    isAuthorizedActiveChat,
    activeWorkspaceChannelId,
    workspaceConversations,
  ]);

  const markChatAsRead = useCallback(
    async (conversationId, upToMessageId = null) => {
      if (!conversationId) return;

      const applyUnread = (unreadVal) => {
        setConversations((prev) =>
          prev.map((c) =>
            Number(c.conversation_id) === Number(conversationId)
              ? { ...c, unread_count: unreadVal }
              : c
          )
        );
        setWorkspaceConversations((prev) =>
          prev.map((c) =>
            Number(c.conversation_id) === Number(conversationId)
              ? { ...c, unread_count: unreadVal }
              : c
          )
        );
      };

      if (connectionStatus === "connected" && socket?.connected) {
        const ack = await markConversationReadRealtime({
          conversation_id: conversationId,
          up_to_message_id: upToMessageId,
        });
        if (ack?.success) {
          applyUnread(ack.data?.unread_count ?? 0);
          return;
        }
      }

      try {
        const res = await API.post(`/conversations/${conversationId}/read`, {
          ...(upToMessageId ? { up_to_message_id: upToMessageId } : {}),
        });
        applyUnread(res.data?.data?.unread_count ?? 0);
      } catch {
        // Ignore transient read sync failures; next open or reconnect retries
      }
    },
    [connectionStatus, socket, markConversationReadRealtime]
  );

  // AUTHORIZED CONVERSATION ROOM MEMBERSHIP (Personal & Business Channels)
  useEffect(() => {
    if (!observedConversationId || connectionStatus !== "connected") {
      return undefined;
    }

    let cancelled = false;

    joinConversation(observedConversationId).then((ack) => {
      if (!cancelled && ack && !ack.success) {
        setError(ack.message || "Unable to join conversation room.");
      }
    });

    return () => {
      cancelled = true;
      leaveConversation(observedConversationId);
    };
  }, [
    observedConversationId,
    connectionStatus,
    joinConversation,
    leaveConversation,
  ]);

  // MESSAGE HISTORY + MARK READ ON OPEN
  useEffect(() => {
    if (!observedConversationId) return undefined;

    let cancelled = false;

    const fetchMessages = async () => {
      try {
        setMessagesLoading(true);
        const response = await API.get(
          `/conversations/${observedConversationId}/messages`
        );
        if (!cancelled) {
          const serverMessages = response.data.messages || [];
          setMessagesByChat((prev) => {
            const merged = mergeServerMessages(
              prev[observedConversationId] || [],
              serverMessages
            );
            const activeConv = conversations.find(
              (c) => Number(c.conversation_id) === Number(observedConversationId)
            );
            if (userRef.current?.id) {
              saveCachedMessages(
                userRef.current.id,
                observedConversationId,
                merged,
                Boolean(activeConv?.is_locked)
              );
            }
            return {
              ...prev,
              [observedConversationId]: merged,
            };
          });

          const isViewingChat =
            activeNavRef.current === "personal" ||
            activeNavRef.current === "groups" ||
            activeNavRef.current === "business";
          if (isViewingChat && serverMessages.length > 0) {
            const latestId = serverMessages[serverMessages.length - 1]?.id;
            markChatAsRead(observedConversationId, latestId);
          }
        }
      } catch (err) {
        if (!cancelled) {
          const activeConv = conversations.find(
            (c) => Number(c.conversation_id) === Number(observedConversationId)
          );
          if (userRef.current?.id && !activeConv?.is_locked) {
            const cachedMsgs = await readCachedMessages(
              userRef.current.id,
              observedConversationId
            );
            if (!cancelled && cachedMsgs.length > 0) {
              setMessagesByChat((prev) => ({
                ...prev,
                [observedConversationId]: cachedMsgs,
              }));
              setError("");
              return;
            }
          }
          setError(
            err.response?.data?.message ||
              (typeof navigator !== "undefined" && !navigator.onLine
                ? "You are offline. No cached messages available for this conversation yet."
                : "Unable to load messages.")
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
  }, [observedConversationId, markChatAsRead]);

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
    async ({ conversationId, content, clientMessageId, replyToMessageId = null }) => {
      // Reply sends use REST so the reply reference is persisted atomically with
      // the encrypted message; the API broadcasts new_message to all members.
      if (!replyToMessageId && connectionStatus === "connected" && socket?.connected) {
        const ack = await sendMessageRealtime({
          conversation_id: conversationId,
          content,
          client_message_id: clientMessageId,
        });

        if (ack?.success && ack.data) {
          void removeOutboxItemEncrypted(userRef.current?.id, clientMessageId);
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
          void removeOutboxItemEncrypted(userRef.current?.id, clientMessageId);
          return { delivered: false, permanent: true, message: ack.message };
        }
      }

      try {
        const response = await API.post(
          `/conversations/${conversationId}/messages`,
          {
            content,
            client_message_id: clientMessageId,
            ...(replyToMessageId ? { reply_to_message_id: replyToMessageId } : {}),
          }
        );
        void removeOutboxItemEncrypted(userRef.current?.id, clientMessageId);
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
          void removeOutboxItemEncrypted(userRef.current?.id, clientMessageId);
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
      const isWorkspaceMsg = incoming.workspace_id != null;
      const isViewingThisChat = isWorkspaceMsg
        ? activeNavRef.current === "business" &&
        Number(activeWorkspaceChannelIdRef.current) === convId
        : (activeNavRef.current === "personal" ||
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

      if (isWorkspaceMsg) {
        if (Number(incoming.workspace_id) === Number(activeWorkspaceIdRef.current)) {
          const knownWsChannel = workspaceConversationsRef.current.some(
            (c) => Number(c.conversation_id) === convId
          );
          if (!knownWsChannel) {
            syncWorkspaceDetails(incoming.workspace_id).catch(() => { });
          } else {
            setWorkspaceConversations((prev) =>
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
        }
      } else {
        const alreadyKnown = conversationsRef.current.some(
          (c) => Number(c.conversation_id) === convId
        );

        if (!alreadyKnown) {
          syncConversationsFromServer().catch(() => { });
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
      const applyPreviewUpdate = (list) =>
        list.map((c) =>
          Number(c.conversation_id) === convId &&
            Number(c.last_message?.id) === Number(updated.id)
            ? { ...c, last_message: { ...c.last_message, ...updated } }
            : c
        );
      setConversations(applyPreviewUpdate);
      setWorkspaceConversations(applyPreviewUpdate);
    };

    const handleMessageDeleted = (deleted) => {
      if (!deleted?.conversation_id) return;
      const convId = Number(deleted.conversation_id);
      setMessagesByChat((prev) => ({
        ...prev,
        [convId]: applyMessageDelete(prev[convId] || [], deleted.id),
      }));
      const applyPreviewDelete = (list) =>
        list.map((c) =>
          Number(c.conversation_id) === convId &&
            Number(c.last_message?.id) === Number(deleted.id)
            ? { ...c, last_message: null }
            : c
        );
      setConversations(applyPreviewDelete);
      setWorkspaceConversations(applyPreviewDelete);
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
      const applyUnreadUpdate = (list) =>
        list.map((c) =>
          Number(c.conversation_id) === convId
            ? { ...c, unread_count: Number(payload.unread_count || 0) }
            : c
        );
      setConversations(applyUnreadUpdate);
      setWorkspaceConversations(applyUnreadUpdate);
    };

    const handleReactionUpdated = (payload) => {
      if (!payload?.conversation_id || !payload?.message_id) return;
      const conversationId = Number(payload.conversation_id);
      const grouped = (payload.reactions || []).reduce((acc, reaction) => {
        const found = acc.find((entry) => entry.emoji === reaction.emoji);
        if (found) {
          found.count += 1;
          found.user_ids.push(reaction.user_id);
        } else {
          acc.push({ emoji: reaction.emoji, count: 1, user_ids: [reaction.user_id] });
        }
        return acc;
      }, []);
      setMessagesByChat((prev) => ({
        ...prev,
        [conversationId]: (prev[conversationId] || []).map((msg) =>
          Number(msg.id) === Number(payload.message_id) ? { ...msg, reactions: grouped } : msg
        ),
      }));
    };

    const handlePinUpdated = (payload) => {
      if (!payload?.conversation_id || !payload?.message_id) return;
      const convId = Number(payload.conversation_id);
      setMessagesByChat((prev) => ({
        ...prev,
        [convId]: (prev[convId] || []).map((msg) =>
          Number(msg.id) === Number(payload.message_id)
            ? {
                ...msg,
                is_pinned: Boolean(payload.is_pinned),
                pinned_by: payload.pinned_by ?? null,
                pinned_at: payload.pinned_at ?? null,
              }
            : msg
        ),
      }));
    };

    const handleCallOffer = (payload) => {
      if (!payload?.call_id || !payload?.offer) return;
      if (callStateRef.current) {
        socket.emit("call:reject", { call_id: payload.call_id, reason: "busy" });
        return;
      }
      incomingOfferRef.current = payload.offer;
      pendingIceRef.current = [];
      setCallError("");
      setCallState({
        call_id: payload.call_id,
        conversation_id: payload.conversation_id,
        call_type: payload.call_type === "video" ? "video" : "audio",
        status: "ringing",
        peer: payload.caller || { full_name: "Incoming call" },
      });
    };

    const handleCallAnswer = async (payload) => {
      const active = callStateRef.current;
      const pc = pcRef.current;
      if (!active || !pc || payload?.call_id !== active.call_id || !payload?.answer) return;
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(payload.answer));
        await flushPendingIceCandidates(pc);
        setCallState((prev) => (prev ? { ...prev, status: "connected" } : prev));
      } catch {
        setCallError("Failed to establish call connection.");
      }
    };

    const handleCallIce = async (payload) => {
      const active = callStateRef.current;
      if (!active || payload?.call_id !== active.call_id || !payload?.candidate) return;
      const pc = pcRef.current;
      if (pc && pc.remoteDescription) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
        } catch {
          // Ignore stale ICE candidate
        }
      } else {
        pendingIceRef.current.push(payload.candidate);
      }
    };

    const handleCallRejected = (payload) => {
      const active = callStateRef.current;
      if (!active || payload?.call_id !== active.call_id) return;
      cleanupCallResources();
      setCallState(null);
      toast.info(payload?.reason === "busy" ? "User is busy on another call." : "Call was declined.");
    };

    const handleCallEnded = (payload) => {
      const active = callStateRef.current;
      if (!active || payload?.call_id !== active.call_id) return;
      cleanupCallResources();
      setCallState(null);
      toast.info(payload?.reason === "disconnected" ? "Call ended — user disconnected." : "Call ended.");
    };

    socket.on("new_message", handleNewMessage);
    socket.on("message_updated", handleMessageUpdated);
    socket.on("message_reactions_updated", handleReactionUpdated);
    socket.on("message_pin_updated", handlePinUpdated);
    socket.on("message_deleted", handleMessageDeleted);
    const handleMessageHidden = (payload) => {
      const convId = Number(payload?.conversation_id);
      const msgId = Number(payload?.message_id);
      if (!convId || !msgId) return;
      setMessagesByChat((prev) => ({
        ...prev,
        [convId]: (prev[convId] || []).filter((m) => Number(m.id) !== msgId),
      }));
      setSavedMessages((prev) =>
        (prev || []).filter((entry) => Number(entry?.message?.id ?? entry?.id) !== msgId)
      );
    };
    socket.on("message_hidden", handleMessageHidden);
    const handleConversationCleared = (payload) => {
      const convId = Number(payload?.conversation_id);
      if (!convId) return;
      setMessagesByChat((prev) => ({
        ...prev,
        [convId]: [],
      }));
    };
    const handleArchiveUpdated = (payload) => {
      const convId = Number(payload?.conversation_id);
      if (!convId) return;
      const nextArchived = Boolean(payload?.is_archived);
      setConversations((prev) =>
        prev.map((c) =>
          Number(c.conversation_id) === convId
            ? {
                ...c,
                is_archived: nextArchived,
                archived_at: nextArchived ? payload?.archived_at || c.archived_at : null,
              }
            : c
        )
      );
    };
    const handleWorkspaceNotification = (payload) => {
      if (!payload || !payload.type) return;
      const key = `${payload.type}:${payload.conversation_id || payload.task_id || payload.approval_id || ""}`;
      const now = Date.now();
      if (lastWsNotifRef.current.key === key && now - lastWsNotifRef.current.at < 2500) {
        return;
      }
      lastWsNotifRef.current = { key, at: now };
      if (payload.type === "conversation_assigned") {
        toast.info(`Assigned to you: #${payload.conversation_name || "channel"}`);
      } else if (payload.type === "task_assigned") {
        toast.info(`Task assigned: ${payload.title || "New task"}`);
      } else if (payload.type === "approval_requested") {
        toast.info(`Approval requested: ${payload.title || "Request"}`);
      } else if (payload.type === "approval_approved") {
        toast.success(`Approved: ${payload.title || "Request"}`);
      } else if (payload.type === "approval_rejected") {
        toast.error(`Rejected: ${payload.title || "Request"}`);
      }
    };
    const handleWorkspaceViewersUpdated = (payload) => {
      const convId = Number(payload?.conversation_id);
      if (!convId) return;
      setWorkspaceViewersByChat((prev) => ({
        ...prev,
        [convId]: Array.isArray(payload?.viewers) ? payload.viewers : [],
      }));
    };
    socket.on("conversation_cleared", handleConversationCleared);
    socket.on("conversation_archive_updated", handleArchiveUpdated);
    socket.on("workspace_notification", handleWorkspaceNotification);
    socket.on("workspace:viewers_updated", handleWorkspaceViewersUpdated);
    socket.on("presence_update", handlePresenceUpdate);
    socket.on("user_typing", handleUserTyping);
    socket.on("messages_delivered", handleMessagesDelivered);
    socket.on("messages_read", handleMessagesRead);
    socket.on("unread_updated", handleUnreadUpdated);
    socket.on("call:offer", handleCallOffer);
    socket.on("call:answer", handleCallAnswer);
    socket.on("call:ice-candidate", handleCallIce);
    socket.on("call:reject", handleCallRejected);
    socket.on("call:end", handleCallEnded);

    return () => {
      socket.off("new_message", handleNewMessage);
      socket.off("message_updated", handleMessageUpdated);
      socket.off("message_reactions_updated", handleReactionUpdated);
      socket.off("message_pin_updated", handlePinUpdated);
      socket.off("call:offer", handleCallOffer);
      socket.off("call:answer", handleCallAnswer);
      socket.off("call:ice-candidate", handleCallIce);
      socket.off("call:reject", handleCallRejected);
      socket.off("call:end", handleCallEnded);
      socket.off("message_deleted", handleMessageDeleted);
      socket.off("message_hidden", handleMessageHidden);
      socket.off("conversation_cleared", handleConversationCleared);
      socket.off("conversation_archive_updated", handleArchiveUpdated);
      socket.off("workspace_notification", handleWorkspaceNotification);
      socket.off("workspace:viewers_updated", handleWorkspaceViewersUpdated);
      socket.off("presence_update", handlePresenceUpdate);
      socket.off("user_typing", handleUserTyping);
      socket.off("messages_delivered", handleMessagesDelivered);
      socket.off("messages_read", handleMessagesRead);
      socket.off("unread_updated", handleUnreadUpdated);
    };
  }, [
    socket,
    markChatAsRead,
    syncConversationsFromServer,
    syncWorkspaceDetails,
    cleanupCallResources,
    flushPendingIceCandidates,
    toast,
  ]);

  // RECONNECT SYNC: flush queued messages + incremental missed-message recovery
  useEffect(() => {
    const prevStatus = prevConnectionStatusRef.current;
    prevConnectionStatusRef.current = connectionStatus;

    if (connectionStatus !== "connected") return undefined;

    outboxAttemptRef.current = 0;
    flushOutbox();

    if (prevStatus === "reconnecting" || prevStatus === "error") {
      let cancelled = false;
      syncConversationsFromServer().catch(() => { });
      if (activeWorkspaceIdRef.current) {
        syncWorkspaceDetails(activeWorkspaceIdRef.current).catch(() => { });
      }

      if (observedConversationId) {
        const cached = messagesByChatRef.current[observedConversationId] || [];
        const maxServerId = cached.reduce(
          (maxId, msg) =>
            typeof msg?.id === "number" && msg.id > maxId ? msg.id : maxId,
          0
        );

        const params = maxServerId > 0 ? { after_id: maxServerId } : undefined;
        API.get(`/conversations/${observedConversationId}/messages`, { params })
          .then((response) => {
            if (cancelled) return;
            const fetched = response.data.messages || [];
            setMessagesByChat((prev) => {
              const existing = prev[observedConversationId] || [];
              if (maxServerId > 0) {
                let updatedList = existing;
                for (const item of fetched) {
                  updatedList = upsertMessage(updatedList, {
                    ...item,
                    deliveryState: "sent",
                  });
                }
                return { ...prev, [observedConversationId]: updatedList };
              }
              return {
                ...prev,
                [observedConversationId]: mergeServerMessages(existing, fetched),
              };
            });

            if (fetched.length > 0) {
              const latestId = fetched[fetched.length - 1]?.id;
              markChatAsRead(observedConversationId, latestId);
            }
          })
          .catch(() => { });
      }

      return () => {
        cancelled = true;
      };
    }

    return undefined;
  }, [
    connectionStatus,
    observedConversationId,
    flushOutbox,
    markChatAsRead,
    syncConversationsFromServer,
    syncWorkspaceDetails,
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
  const VALID_NAV_IDS = useRef(new Set(["home", "personal", "groups", "business", "ai", "knowledge", "games", "settings"]));

  useEffect(() => {
    const onPopState = (event) => {
      const targetNav = event.state?.vnNav;
      if (typeof targetNav === "string" && VALID_NAV_IDS.current.has(targetNav)) {
        stopLocalTyping();
        setActiveNav(targetNav);
        setShowMobileChat(false);
        setError("");
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [stopLocalTyping]);

  const navigateBackFromSettings = () => {
    const fallback = previousNavRef.current;
    const target =
      fallback && fallback !== "settings" && VALID_NAV_IDS.current.has(fallback)
        ? fallback
        : "home";
    stopLocalTyping();
    setActiveNav(target);
    setShowMobileChat(false);
    setError("");
    if (window.history?.state?.vnNav !== target) {
      window.history.pushState({ vnNav: target }, "");
    }
  };

const handleSelectNav = (navId) => {
  if (navId === "contacts") {
    handleOpenNewChat();
    return;
  }

  // Toggle Settings / Profile closed when clicked again while active
  if (navId === "settings" && activeNav === "settings") {
    navigateBackFromSettings();
    return;
  }

  if (navId === "settings" && activeNav !== "settings") {
    previousNavRef.current = VALID_NAV_IDS.current.has(activeNav) ? activeNav : "home";
  }

  stopLocalTyping();
  setActiveNav(navId);
  setShowMobileChat(false);
  setError("");

  if (window.history?.state?.vnNav !== navId) {
    window.history.pushState({ vnNav: navId }, "");
  }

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
    setReplyingTo(null);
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
    const replyTarget = replyingTo && Number(replyingTo.conversation_id) === Number(targetChatId)
      ? replyingTo
      : null;
    const replyToMessageId = replyTarget?.id || null;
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
      reply_to_message_id: replyToMessageId,
      reply_to: replyTarget ? {
        id: replyTarget.id,
        sender_id: replyTarget.sender_id,
        sender_name: replyTarget.sender_name || "Message",
        content: replyTarget.content || "",
      } : null,
      deliveryState: "sending",
    };

    setError("");
    setMessage("");
    setReplyingTo(null);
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
        replyToMessageId,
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
            replyToMessageId,
          };
          outboxRef.current = [...outboxRef.current, queuedItem];
          void enqueueOutboxItemEncrypted(userRef.current?.id, queuedItem);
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

  const downloadAttachment = async (item, inline = false) => {
    if (!item?.id || !item?.conversation_id) return;
    try {
      const response = await API.get(`/conversations/${item.conversation_id}/messages/${item.id}/attachment`, { responseType: "blob" });
      const blobUrl = window.URL.createObjectURL(response.data);
      if (inline) return blobUrl;
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = item.attachment?.name || (item.message_type === "voice" ? "voice-message.webm" : "attachment");
      document.body.appendChild(link); link.click(); link.remove();
      window.URL.revokeObjectURL(blobUrl);
    } catch (err) {
      toast.error(err.response?.data?.message || "Unable to download attachment.");
    }
  };

  const uploadChatAttachment = async (file, messageType = "file", options = {}) => {
    if (!file || !activeChat) return;
    const targetChatId = activeChat;
    const clientMessageId = generateClientMessageId();
    const formData = new FormData();
    formData.append("file", file);
    formData.append("message_type", messageType);
    if (options.caption) formData.append("caption", options.caption);
    if (options.oneTime) formData.append("one_time_view", "true");
    formData.append("client_message_id", clientMessageId);
    if (replyingTo && Number(replyingTo.conversation_id) === Number(targetChatId) && replyingTo.id) {
      formData.append("reply_to_message_id", String(replyingTo.id));
    }
    try {
      setSending(true); setError("");
      const response = await API.post(`/conversations/${targetChatId}/attachments`, formData, {
        headers: { "Content-Type": undefined },
        timeout: 120000,
      });
      const persisted = { ...response.data.data, sender_name: response.data.data?.sender_name || userRef.current?.full_name, deliveryState: "sent" };
      setMessagesByChat((prev) => ({ ...prev, [targetChatId]: upsertMessage(prev[targetChatId] || [], persisted) }));
      setReplyingTo(null);
      return persisted;
    } catch (err) {
      const msg = err.response?.data?.message || "Unable to upload attachment.";
      setError(msg); toast.error(msg);
      throw new Error(msg, { cause: err });
    } finally { setSending(false); }
  };

  const handleAttachmentSelected = (file) => uploadChatAttachment(file, "file");
  const handlePreparedAttachment = (file, options) => uploadChatAttachment(file, "file", options);
  const handleVoiceMessageSend = (file) => uploadChatAttachment(file, "voice");

  const handleUploadBatchFile = async (conversationId, file, { signal, onProgress, caption, oneTime } = {}) => {
    const targetChatId = Number(conversationId);
    if (!targetChatId || !file) return null;
    const clientMessageId = generateClientMessageId();
    const formData = new FormData();
    formData.append("file", file);
    formData.append("message_type", "file");
    formData.append("client_message_id", clientMessageId);
    if (typeof caption === "string" && caption.trim()) {
      formData.append("caption", caption.trim());
    }
    if (oneTime) {
      formData.append("one_time_view", "true");
    }
    const response = await API.post(`/conversations/${targetChatId}/attachments`, formData, {
      headers: { "Content-Type": undefined },
      timeout: 120000,
      signal,
      onUploadProgress: (progressEvent) => {
        if (progressEvent.total && typeof onProgress === "function") {
          onProgress(Math.min(99, Math.round((progressEvent.loaded / progressEvent.total) * 100)));
        }
      },
    });
    const persisted = {
      ...response.data.data,
      sender_name: response.data.data?.sender_name || userRef.current?.full_name,
      deliveryState: "sent",
    };
    setMessagesByChat((prev) => ({
      ...prev,
      [targetChatId]: upsertMessage(prev[targetChatId] || [], persisted),
    }));
    if (typeof onProgress === "function") onProgress(100);
    return persisted;
  };

  const handleReply = (item) => {
    if (!item?.id || item.id == null) return;
    setReplyingTo(item);
    setEditingMessageId(null);
    setEditMessageText("");
  };

  const handleReact = async (item, emoji) => {
    if (!item?.id || !activeChat || !emoji) return;
    const conversationId = Number(item.conversation_id || activeChat);
    try {
      const response = await API.post(
        `/conversations/${conversationId}/messages/${item.id}/reactions`,
        { emoji }
      );
      const payload = response.data?.data;
      if (payload) {
        const grouped = (payload.reactions || []).reduce((acc, reaction) => {
          const found = acc.find((entry) => entry.emoji === reaction.emoji);
          if (found) {
            found.count += 1;
            found.user_ids.push(reaction.user_id);
          } else {
            acc.push({ emoji: reaction.emoji, count: 1, user_ids: [reaction.user_id] });
          }
          return acc;
        }, []);
        setMessagesByChat((prev) => ({
          ...prev,
          [conversationId]: (prev[conversationId] || []).map((msg) =>
            Number(msg.id) === Number(item.id) ? { ...msg, reactions: grouped } : msg
          ),
        }));
      }
    } catch (err) {
      toast.error(err.response?.data?.message || "Unable to update reaction.");
    }
  };

  const syncSavedMessages = useCallback(async () => {
    try {
      const res = await API.get("/conversations/saved");
      setSavedMessages(res.data?.saved_messages || []);
    } catch {
      // Non-blocking passive refresh
    }
  }, []);

  useEffect(() => {
    if (!user?.id) return undefined;
    let active = true;
    (async () => {
      try {
        const res = await API.get("/conversations/saved");
        if (active) setSavedMessages(res.data?.saved_messages || []);
      } catch {
        // Ignore passive offline load
      }
    })();
    return () => {
      active = false;
    };
  }, [user?.id]);

  const handlePinMessage = async (item) => {
    if (!item?.id) return;
    const convId = Number(item.conversation_id || activeChat);
    if (!convId) return;
    const nextPinned = !item.is_pinned;
    try {
      const res = nextPinned
        ? await API.put(`/conversations/${convId}/messages/${item.id}/pin`)
        : await API.delete(`/conversations/${convId}/messages/${item.id}/pin`);
      const pinData = res?.data?.data || {};
      setMessagesByChat((prev) => ({
        ...prev,
        [convId]: (prev[convId] || []).map((msg) =>
          Number(msg.id) === Number(item.id)
            ? {
                ...msg,
                is_pinned: nextPinned,
                pinned_by: nextPinned ? (pinData.pinned_by ?? user?.id ?? null) : null,
                pinned_at: nextPinned ? (pinData.pinned_at ?? new Date().toISOString()) : null,
              }
            : msg
        ),
      }));
      toast.success(nextPinned ? "Message pinned." : "Message unpinned.");
    } catch (err) {
      toast.error(err.response?.data?.message || "Unable to update pinned message.");
    }
  };

  const handleSaveMessage = async (item) => {
    if (!item?.id) return;
    const convId = Number(item.conversation_id || activeChat);
    if (!convId) return;
    const currentlySaved =
      Boolean(item.is_saved) ||
      savedMessages.some((entry) => Number(entry?.message?.id) === Number(item.id));
    try {
      if (currentlySaved) {
        await API.delete(`/conversations/${convId}/messages/${item.id}/save`);
      } else {
        await API.post(`/conversations/${convId}/messages/${item.id}/save`);
      }
      setMessagesByChat((prev) => ({
        ...prev,
        [convId]: (prev[convId] || []).map((msg) =>
          Number(msg.id) === Number(item.id)
            ? { ...msg, is_saved: !currentlySaved }
            : msg
        ),
      }));
      await syncSavedMessages();
      toast.success(currentlySaved ? "Removed from saved messages." : "Message saved.");
    } catch (err) {
      toast.error(err.response?.data?.message || "Unable to update saved message.");
    }
  };

  const handleTranslateMessage = async (item, targetLang) => {
    if (!item?.id) throw new Error("Cannot translate unsent message.");
    const convId = Number(item.conversation_id || activeChat);
    if (!convId) throw new Error("No active conversation.");
    try {
      const response = await API.post(
        `/conversations/${convId}/messages/${item.id}/translate`,
        { target_lang: targetLang }
      );
      return response.data?.data;
    } catch (err) {
      const msg = err.response?.data?.message || "Translation service unavailable.";
      toast.error(msg);
      throw new Error(msg, { cause: err });
    }
  };

  const handleJumpToMessage = (conversationId, messageId) => {
    if (!messageId) return;
    const convId = Number(conversationId || activeChat);
    const focusEl = () => {
      const el = document.getElementById(`vn-msg-${messageId}`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        el.classList.remove("vn-message-highlight");
        void el.offsetWidth;
        el.classList.add("vn-message-highlight");
      }
    };
    if (convId && Number(convId) !== Number(activeChat)) {
      openChat(convId);
      setTimeout(focusEl, 350);
    } else {
      focusEl();
    }
  };

  const handleCopyMessage = async (item) => {
    const text = item?.content || "";
    if (!text) {
      toast.error("Nothing to copy.");
      return;
    }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        toast.success("Copied!");
        return;
      }
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand("copy");
      document.body.removeChild(textarea);
      if (!copied) throw new Error("Copy failed");
      toast.success("Copied!");
    } catch {
      toast.error("Unable to copy text. Clipboard permission denied.");
    }
  };

  const handleConfirmForward = async (sourceMessage, targetIds) => {
    if (!sourceMessage?.id || !targetIds?.length) return;
    const sourceConvId = Number(sourceMessage.conversation_id || activeChat);
    if (!sourceConvId) return;
    setForwardingBusy(true);
    let sentCount = 0;
    try {
      for (const targetId of targetIds) {
        const res = await API.post(
          `/conversations/${sourceConvId}/messages/${sourceMessage.id}/forward`,
          {
            target_conversation_id: targetId,
            client_message_id: generateClientMessageId(),
          }
        );
        if (res.data?.data) {
          sentCount += 1;
          setMessagesByChat((prev) => ({
            ...prev,
            [targetId]: upsertMessage(prev[targetId] || [], res.data.data),
          }));
        }
      }
      setForwardingMessage(null);
      if (sentCount > 0) {
        toast.success(`Forwarded to ${sentCount} conversation(s).`);
      }
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to forward message.");
    } finally {
      setForwardingBusy(false);
    }
  };

  const handleDeleteForMe = async (item) => {
    const convId = Number(item?.conversation_id || activeChat);
    if (!convId || !item?.id) return;
    try {
      await API.delete(`/conversations/${convId}/messages/${item.id}/for-me`);
      setMessagesByChat((prev) => ({
        ...prev,
        [convId]: (prev[convId] || []).filter((m) => Number(m.id) !== Number(item.id)),
      }));
      setSavedMessages((prev) =>
        (prev || []).filter((entry) => Number(entry?.message?.id ?? entry?.id) !== Number(item.id))
      );
      toast.success("Message deleted for you.");
    } catch (err) {
      toast.error(err.response?.data?.message || "Unable to hide message.");
    }
  };

  const handleClearChats = async (conversationIds) => {
    const ids = Array.isArray(conversationIds)
      ? [...new Set(conversationIds.map((id) => Number(id)).filter(Boolean))]
      : [];
    if (!ids.length) return;
    let cleared = 0;
    try {
      for (const convId of ids) {
        await API.post(`/conversations/${convId}/clear`);
        setMessagesByChat((prev) => ({
          ...prev,
          [convId]: [],
        }));
        cleared += 1;
      }
      toast.success(`Cleared ${cleared} chat(s) for you.`);
    } catch (err) {
      toast.error(err.response?.data?.message || "Unable to clear selected chat.");
    }
  };

  const handleConfirmReminder = async (item, payload) => {
    const convId = Number(item?.conversation_id || activeChat);
    if (!convId || !item?.id) return false;
    setReminderBusy(true);
    try {
      await API.post(`/conversations/${convId}/messages/${item.id}/reminders`, payload);
      toast.success("Reminder saved privately.");
      return true;
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to save reminder.");
      return false;
    } finally {
      setReminderBusy(false);
    }
  };

  const handleConfirmCreateTask = async (payload) => {
    setTaskBusy(true);
    try {
      await API.post("/tasks/", payload);
      toast.success("Task created.");
      return true;
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to create task.");
      return false;
    } finally {
      setTaskBusy(false);
    }
  };

  const handlePrivateReply = async (item) => {
    const convId = Number(item?.conversation_id || activeChat);
    if (!convId || !item?.id) return;
    try {
      const res = await API.post(`/conversations/${convId}/messages/${item.id}/private-reply`);
      const targetConvId = res.data?.conversation_id;
      if (targetConvId) {
        await syncConversationsFromServer();
        await openChat(targetConvId);
        const snippet = res.data?.source_message?.snippet;
        if (snippet) {
          setMessage(`> ${snippet}\n`);
        }
        toast.success(`Opened private chat with ${res.data?.recipient?.full_name || "sender"}.`);
      }
    } catch (err) {
      toast.error(err.response?.data?.message || "Unable to open private reply.");
    }
  };

  const handleOpenMessageActivity = async (item) => {
    const convId = Number(item?.conversation_id || activeChat);
    if (!convId || !item?.id) return;
    setActivityModal({ open: true, loading: true, activity: null, error: "" });
    try {
      const res = await API.get(`/conversations/${convId}/messages/${item.id}/activity`);
      setActivityModal({
        open: true,
        loading: false,
        activity: res.data?.activity || null,
        error: "",
      });
    } catch (err) {
      setActivityModal({
        open: true,
        loading: false,
        activity: null,
        error: err.response?.data?.message || "Unable to load message activity.",
      });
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

  // BUSINESS WORKSPACE ACTIONS
  const handleSwitchWorkspace = useCallback(
    (workspaceId) => {
      if (!workspaceId) return;
      stopLocalTyping();
      setActiveWorkspaceId(Number(workspaceId));
      setActiveWorkspaceChannelId(null);
      setMemberSearch("");
      setMemberRoleFilter("");
      setInvitationStatusFilter("all");
      saveStoredWorkspaceId(userRef.current?.id, Number(workspaceId));
    },
    [stopLocalTyping]
  );

  const handleEnableBusinessAccount = useCallback(
    async (payload = {}) => {
      try {
        setWorkspaceActionLoading(true);
        const res = await API.post("/workspaces/account", payload);
        if (res.data?.user) {
          setUser(res.data.user);
          if (localStorage.getItem("user")) {
            localStorage.setItem("user", JSON.stringify(res.data.user));
          }
          if (sessionStorage.getItem("user")) {
            sessionStorage.setItem("user", JSON.stringify(res.data.user));
          }
        }
        if (res.data?.workspace) {
          const created = res.data.workspace;
          setWorkspaces((prev) => [...prev, created]);
          setActiveWorkspaceId(created.id);
          saveStoredWorkspaceId(userRef.current?.id, created.id);
          toast.success(`Business workspace "${created.name}" created.`);
        } else {
          toast.success("Business account enabled.");
        }
        return true;
      } catch (err) {
        const msg =
          err.response?.data?.message || "Unable to enable business account.";
        toast.error(msg);
        return false;
      } finally {
        setWorkspaceActionLoading(false);
      }
    },
    [toast]
  );

  const handleCreateWorkspace = useCallback(
    async (payload) => {
      try {
        setWorkspaceActionLoading(true);
        const res = await API.post("/workspaces/", payload);
        if (res.data?.user) {
          setUser(res.data.user);
        }
        if (res.data?.workspace) {
          const created = res.data.workspace;
          setWorkspaces((prev) => [...prev, created]);
          setActiveWorkspaceId(created.id);
          setActiveWorkspaceChannelId(null);
          saveStoredWorkspaceId(userRef.current?.id, created.id);
          setActiveNav("business");
          toast.success(`Workspace "${created.name}" created.`);
        }
        return true;
      } catch (err) {
        const msg =
          err.response?.data?.message || "Unable to create workspace.";
        toast.error(msg);
        return false;
      } finally {
        setWorkspaceActionLoading(false);
      }
    },
    [toast]
  );

  const handleSaveWorkspaceSettings = useCallback(
    async (workspaceId, payload) => {
      try {
        setWorkspaceActionLoading(true);
        const res = await API.put(
          `/workspaces/${workspaceId}/settings`,
          payload
        );
        const updated = res.data?.workspace;
        if (updated) {
          setWorkspaces((prev) =>
            prev.map((ws) => (Number(ws.id) === Number(workspaceId) ? updated : ws))
          );
          toast.success("Workspace settings updated.");
        }
        return true;
      } catch (err) {
        const msg =
          err.response?.data?.message || "Unable to update workspace settings.";
        toast.error(msg);
        return false;
      } finally {
        setWorkspaceActionLoading(false);
      }
    },
    [toast]
  );

  const handleCreateWorkspaceChannel = useCallback(
    async (workspaceId, channelName) => {
      try {
        setWorkspaceActionLoading(true);
        const res = await API.post(
          `/workspaces/${workspaceId}/conversations`,
          { name: channelName }
        );
        const createdConvId = res.data?.conversation?.conversation_id;
        await syncWorkspaceDetails(workspaceId);
        if (createdConvId) {
          setActiveWorkspaceChannelId(createdConvId);
        }
        setWorkspaces((prev) =>
          prev.map((ws) =>
            Number(ws.id) === Number(workspaceId)
              ? { ...ws, channel_count: Number(ws.channel_count || 0) + 1 }
              : ws
          )
        );
        toast.success(`Channel #${channelName} created.`);
        return true;
      } catch (err) {
        const msg =
          err.response?.data?.message || "Unable to create business channel.";
        toast.error(msg);
        return false;
      } finally {
        setWorkspaceActionLoading(false);
      }
    },
    [syncWorkspaceDetails, toast]
  );

  const handleSendWorkspaceMessage = useCallback(
    async (channelId, content) => {
      const trimmed = (content || "").trim();
      if (!trimmed || !channelId) return;

      const clientMessageId = generateClientMessageId();
      stopLocalTyping(channelId);

      const optimistic = {
        id: null,
        conversation_id: channelId,
        workspace_id: activeWorkspace?.id || null,
        sender_id: user?.id,
        sender_name: user?.full_name,
        content: trimmed,
        message_type: "text",
        client_message_id: clientMessageId,
        created_at: new Date().toISOString(),
        updated_at: null,
        deliveryState: "sending",
      };

      setMessagesByChat((prev) => ({
        ...prev,
        [channelId]: upsertMessage(prev[channelId] || [], optimistic),
      }));

      const result = await deliverMessage({
        conversationId: channelId,
        content: trimmed,
        clientMessageId,
      });

      if (!result.delivered) {
        if (result.permanent) {
          setMessagesByChat((prev) => ({
            ...prev,
            [channelId]: (prev[channelId] || []).filter(
              (msg) => msg.client_message_id !== clientMessageId
            ),
          }));
          toast.error(result.message || "Unable to send channel message.");
        } else {
          const queuedItem = {
            conversationId: channelId,
            content: trimmed,
            clientMessageId,
            createdAt: optimistic.created_at,
          };
          outboxRef.current = [...outboxRef.current, queuedItem];
          void enqueueOutboxItemEncrypted(userRef.current?.id, queuedItem);
          toast.info("Connection unavailable — channel message queued.");
        }
      }
    },
    [activeWorkspace?.id, deliverMessage, stopLocalTyping, toast, user?.full_name, user?.id]
  );

  const handleWorkspaceTyping = useCallback(
    (channelId, hasText) => {
      if (!channelId) return;
      if (!hasText) {
        stopLocalTyping(channelId);
        return;
      }

      if (
        !typingEmitStateRef.current.isTyping ||
        typingEmitStateRef.current.convId !== channelId
      ) {
        if (
          typingEmitStateRef.current.isTyping &&
          typingEmitStateRef.current.convId &&
          typingEmitStateRef.current.convId !== channelId
        ) {
          stopLocalTyping(typingEmitStateRef.current.convId);
        }
        emitTyping({ conversation_id: channelId, is_typing: true });
        typingEmitStateRef.current.isTyping = true;
        typingEmitStateRef.current.convId = channelId;
      }

      if (typingEmitStateRef.current.timer) {
        clearTimeout(typingEmitStateRef.current.timer);
      }
      typingEmitStateRef.current.timer = setTimeout(() => {
        stopLocalTyping(channelId);
      }, 2000);
    },
    [emitTyping, stopLocalTyping]
  );

  const handleAcceptIncomingInvitation = useCallback(
    async (invitationId) => {
      try {
        setWorkspaceActionLoading(true);
        const res = await API.post(
          `/workspaces/invitations/${invitationId}/accept`
        );
        const joinedWs = res.data?.workspace;
        setIncomingInvitations((prev) =>
          prev.filter((inv) => Number(inv.id) !== Number(invitationId))
        );
        if (joinedWs) {
          setWorkspaces((prev) => {
            const exists = prev.some(
              (ws) => Number(ws.id) === Number(joinedWs.id)
            );
            return exists
              ? prev.map((ws) =>
                Number(ws.id) === Number(joinedWs.id) ? joinedWs : ws
              )
              : [...prev, joinedWs];
          });
          setActiveWorkspaceId(joinedWs.id);
          saveStoredWorkspaceId(userRef.current?.id, joinedWs.id);
          toast.success(`Joined workspace "${joinedWs.name}".`);
        }
      } catch (err) {
        toast.error(
          err.response?.data?.message || "Unable to accept invitation."
        );
      } finally {
        setWorkspaceActionLoading(false);
      }
    },
    [toast]
  );

  const handleRejectIncomingInvitation = useCallback(
    async (invitationId) => {
      try {
        setWorkspaceActionLoading(true);
        await API.post(`/workspaces/invitations/${invitationId}/reject`);
        setIncomingInvitations((prev) =>
          prev.filter((inv) => Number(inv.id) !== Number(invitationId))
        );
        toast.info("Workspace invitation declined.");
      } catch (err) {
        toast.error(
          err.response?.data?.message || "Unable to decline invitation."
        );
      } finally {
        setWorkspaceActionLoading(false);
      }
    },
    [toast]
  );

  const handleSendInvitation = useCallback(
    async (workspaceId, payload) => {
      try {
        setWorkspaceActionLoading(true);
        await API.post(`/workspaces/${workspaceId}/invitations`, payload);
        await refreshTeamData(activeWorkspace);
        toast.success(`Invitation sent to ${payload.email}.`);
        return true;
      } catch (err) {
        toast.error(
          err.response?.data?.message || "Unable to send invitation."
        );
        return false;
      } finally {
        setWorkspaceActionLoading(false);
      }
    },
    [activeWorkspace, refreshTeamData, toast]
  );

  const handleAddMemberDirect = useCallback(
    async (workspaceId, payload) => {
      try {
        setWorkspaceActionLoading(true);
        await API.post(`/workspaces/${workspaceId}/members`, payload);
        setWorkspaces((prev) =>
          prev.map((ws) =>
            Number(ws.id) === Number(workspaceId)
              ? { ...ws, member_count: Number(ws.member_count || 0) + 1 }
              : ws
          )
        );
        await refreshTeamData(activeWorkspace);
        toast.success(`${payload.email} added to workspace.`);
        return true;
      } catch (err) {
        toast.error(err.response?.data?.message || "Unable to add member.");
        return false;
      } finally {
        setWorkspaceActionLoading(false);
      }
    },
    [activeWorkspace, refreshTeamData, toast]
  );

  const handleCancelInvitation = useCallback(
    async (workspaceId, invitationId) => {
      try {
        setWorkspaceActionLoading(true);
        await API.post(
          `/workspaces/${workspaceId}/invitations/${invitationId}/cancel`
        );
        await refreshTeamData(activeWorkspace);
        toast.info("Invitation cancelled.");
      } catch (err) {
        toast.error(
          err.response?.data?.message || "Unable to cancel invitation."
        );
      } finally {
        setWorkspaceActionLoading(false);
      }
    },
    [activeWorkspace, refreshTeamData, toast]
  );

  const handleUpdateMemberRole = useCallback(
    async (workspaceId, targetUserId, nextRole) => {
      try {
        setWorkspaceActionLoading(true);
        await API.put(
          `/workspaces/${workspaceId}/members/${targetUserId}/role`,
          { role: nextRole }
        );
        await refreshTeamData(activeWorkspace);
        toast.success("Member role updated.");
      } catch (err) {
        toast.error(
          err.response?.data?.message || "Unable to update member role."
        );
      } finally {
        setWorkspaceActionLoading(false);
      }
    },
    [activeWorkspace, refreshTeamData, toast]
  );

  const handleRemoveMember = useCallback(
    (workspaceId, member) => {
      setConfirmState({
        title: "Remove Team Member",
        message: `Remove ${member.full_name} (${member.email}) from this business workspace? They will lose access to workspace channels immediately.`,
        confirmLabel: "Remove Member",
        danger: true,
        action: async () => {
          await API.delete(`/workspaces/${workspaceId}/members/${member.id}`);
          setWorkspaces((prev) =>
            prev.map((ws) =>
              Number(ws.id) === Number(workspaceId)
                ? {
                  ...ws,
                  member_count: Math.max(
                    1,
                    Number(ws.member_count || 1) - 1
                  ),
                }
                : ws
            )
          );
          await refreshTeamData(activeWorkspace);
          toast.info(`${member.full_name} removed from workspace.`);
        },
      });
    },
    [activeWorkspace, refreshTeamData, toast]
  );

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      syncConversationsFromServer().catch(() => {});
      flushOutbox();
    };
    const handleOffline = () => {
      setIsOnline(false);
      if (userRef.current?.id) {
        const ts = readLastSyncedAt(userRef.current.id);
        if (ts) setLastSyncedAt(ts);
        readCachedConversations(userRef.current.id).then((cached) => {
          if (cached.length > 0) {
            setConversations((prev) => (prev.length > 0 ? prev : cached));
          }
        });
      }
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [syncConversationsFromServer, flushOutbox]);

  useEffect(() => {
    if (activeNav !== "archive") return undefined;
    let cancelled = false;
    API.get("/lock-vault/overview")
      .then((res) => {
        if (!cancelled) {
          const unlocked = !res.data?.is_configured || Boolean(res.data?.is_unlocked);
          setLockVaultUnlocked(unlocked);
          if (unlocked) {
            syncConversationsFromServer();
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeNav, syncConversationsFromServer]);

  const isVaultChatView = activeNav === "archive" && !lockVaultShowDashboard && lockVaultUnlocked;
  const isChatView = activeNav === "personal" || activeNav === "groups" || isVaultChatView;
  const currentMessages = messagesByChat[activeChat] || [];
  const activeTypingUsers = Object.values(typingByChat[activeChat] || {});

  return (
    <div
      className={`vn-dashboard ${isChatView ? "vn-layout-chat" : "vn-layout-page"
        } ${showDetails && isChatView && selectedChat ? "vn-with-details" : ""} ${showMobileChat && isChatView ? "vn-mobile-chat" : ""
        }`}
    >
      {!isOnline && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            zIndex: 9500,
            padding: "6px 14px",
            background: "rgba(180, 83, 9, 0.96)",
            color: "#fff",
            fontSize: 12.5,
            fontWeight: 600,
            textAlign: "center",
            boxShadow: "0 4px 16px rgba(0, 0, 0, 0.35)",
          }}
        >
          Offline Mode — Viewing locally cached chats
          {lastSyncedAt
            ? ` · Last synced ${new Date(lastSyncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
            : ""}
          . Pending messages will auto-send when back online.
        </div>
      )}
      <Sidebar
        activeNav={activeNav}
        onSelectNav={handleSelectNav}
        user={user}
        onLogout={handleLogout}
        connectionStatus={connectionStatus}
        workspaces={workspaces}
        activeWorkspace={activeWorkspace}
        pendingInviteCount={incomingInvitations.length}
        onSwitchWorkspace={handleSwitchWorkspace}
        onOpenCreateWorkspace={() => setShowCreateWorkspace(true)}
      />

      <Suspense
        fallback={
          <main className="vn-workspace-view">
            <div className="vn-status-screen">
              <p>Loading module...</p>
            </div>
          </main>
        }
      >
      {activeNav === "home" && (
        <HomeView
          user={user}
          conversations={activeConversations}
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
          onBack={navigateBackFromSettings}
          onLogout={handleLogout}
          onLogoutAll={handleLogoutAllSessions}
          onEnableBusinessAccount={handleEnableBusinessAccount}
          onOpenBusinessWorkspace={() => handleSelectNav("business")}
        />
      )}

      {activeNav === "business" && (
        <BusinessWorkspaceView
          user={user}
          workspaces={workspaces}
          activeWorkspace={activeWorkspace}
          roleCatalog={roleCatalog}
          workspaceLoading={workspaceLoading}
          workspaceActionLoading={workspaceActionLoading}
          workspaceConversations={activeWorkspace ? workspaceConversations : []}
          workspaceViewersByChat={workspaceViewersByChat}
          workspaceMembers={activeWorkspace ? workspaceMembers : []}
          workspaceInvitations={activeWorkspace ? workspaceInvitations : []}
          invitationCounts={activeWorkspace ? invitationCounts : {}}
          workspaceActivities={activeWorkspace ? workspaceActivities : []}
          incomingInvitations={incomingInvitations}
          memberSearch={memberSearch}
          memberRoleFilter={memberRoleFilter}
          invitationStatusFilter={invitationStatusFilter}
          activeWorkspaceChannelId={activeWorkspaceChannelId}
          messagesByChat={messagesByChat}
          typingByChat={typingByChat}
          onSwitchWorkspace={handleSwitchWorkspace}
          onOpenCreateWorkspace={() => setShowCreateWorkspace(true)}
          onEnableBusinessAccount={handleEnableBusinessAccount}
          onSaveWorkspaceSettings={handleSaveWorkspaceSettings}
          onCreateWorkspaceChannel={handleCreateWorkspaceChannel}
          onSelectWorkspaceChannel={(channelId) => {
            setActiveWorkspaceChannelId(channelId);
            markChatAsRead(channelId);
          }}
          onSendWorkspaceMessage={handleSendWorkspaceMessage}
          onWorkspaceTyping={handleWorkspaceTyping}
          onReturnToPersonal={() => handleSelectNav("personal")}
          onAcceptIncomingInvitation={handleAcceptIncomingInvitation}
          onRejectIncomingInvitation={handleRejectIncomingInvitation}
          onMemberSearchChange={setMemberSearch}
          onMemberRoleFilterChange={setMemberRoleFilter}
          onInvitationStatusFilterChange={setInvitationStatusFilter}
          onSendInvitation={handleSendInvitation}
          onAddMemberDirect={handleAddMemberDirect}
          onCancelInvitation={handleCancelInvitation}
          onUpdateMemberRole={handleUpdateMemberRole}
          onRemoveMember={handleRemoveMember}
        />
      )}

      {activeNav === "ai" && (
        <WorkspaceModuleView
          moduleKey="ai"
          onReturnToChats={() => handleSelectNav("personal")}
        />
      )}

      {activeNav === "knowledge" && <KnowledgeSpaceView />}

      {activeNav === "moments" && <MomentsView user={user} contacts={contacts} />}

      {activeNav === "documents" && (
        <DocumentStudioView
          conversations={activeConversations}
          onSent={() => syncConversationsFromServer()}
        />
      )}

      {activeNav === "archive" && !lockVaultUnlocked && (
        <main className="vn-vault-page" style={{ display: "grid", placeItems: "center", width: "100%" }}>
          <PersonalChatLockScreen
            onUnlocked={async () => {
              setLockVaultUnlocked(true);
              await syncConversationsFromServer();
            }}
            onForgotPassword={() => setLockVaultResetOpen(true)}
          />
          <PersonalChatPasswordModal
            open={lockVaultResetOpen}
            mode="reset"
            onClose={() => setLockVaultResetOpen(false)}
            onSuccess={async () => {
              setLockVaultUnlocked(true);
              await syncConversationsFromServer();
            }}
          />
        </main>
      )}

      {activeNav === "archive" && lockVaultUnlocked && lockVaultShowDashboard && (
        <div style={{ width: "100%", display: "flex", flexDirection: "column" }}>
          <div style={{ padding: "8px 16px", borderBottom: "1px solid var(--border-subtle)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <button
              type="button"
              className="vn-btn vn-btn-sm vn-btn-secondary"
              onClick={() => setLockVaultShowDashboard(false)}
            >
              ← Back to Protected Chats
            </button>
          </div>
          <ArchiveVaultView
            onRestored={() => syncConversationsFromServer()}
            onOpenArchivedChat={async (item) => {
              const targetId = Number(item?.conversation_id ?? item);
              if (!Number.isFinite(targetId) || targetId <= 0) {
                toast.error("Invalid conversation.");
                return;
              }
              await syncConversationsFromServer();
              setLockVaultShowDashboard(false);
              openChat(targetId);
            }}
          />
        </div>
      )}

      {activeNav === "games" && <GamesView user={user} />}

      {isChatView && (
        <>
          {isVaultChatView ? (
            <LockVaultSidebar
              activeChatId={activeChat}
              onSelectConversation={(convId) => {
                openChat(convId);
                setShowMobileChat(true);
              }}
              onVaultLocked={() => {
                setLockVaultUnlocked(false);
                setActiveChat(null);
              }}
              onVaultUnlocked={() => syncConversationsFromServer()}
              onOpenArchiveDashboard={() => setLockVaultShowDashboard(true)}
              onVaultStateChange={(ov) => {
                if (ov?.is_configured && !ov?.is_unlocked) {
                  setLockVaultUnlocked(false);
                  setActiveChat(null);
                }
              }}
            />
          ) : (
            <ConversationList
              title={activeNav === "groups" ? "Groups" : "Messages"}
              conversations={filteredChats}
              allConversations={formattedConversations}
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
              onClearChats={handleClearChats}
              onArchiveChanged={(convId, nextArchived, archivedAt = null) => {
                setConversations((prev) =>
                  prev.map((c) =>
                    Number(c.conversation_id) === Number(convId)
                      ? {
                          ...c,
                          is_archived: Boolean(nextArchived),
                          archived_at: nextArchived
                            ? archivedAt || c.archived_at || new Date().toISOString()
                            : null,
                        }
                      : c
                  )
                );
                syncConversationsFromServer().catch(() => {});
              }}
              loading={loading}
            />
          )}

          <ChatWindow
            selectedChat={selectedChat}
            currentUserId={user?.id}
            messages={currentMessages}
            savedMessages={savedMessages}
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
            onDeleteForMe={handleDeleteForMe}
            onClearChats={handleClearChats}
            onJumpToMessage={handleJumpToMessage}
            searchOpenSignal={searchOpenSignal}
            onReply={handleReply}
            onPrivateReply={handlePrivateReply}
            onReact={handleReact}
            onCopy={handleCopyMessage}
            onForward={(item) => setForwardingMessage(item)}
            onPin={handlePinMessage}
            onSave={handleSaveMessage}
            onRemindMe={(item) => setReminderMessage(item)}
            onCreateTask={(item) => setTaskMessage(item)}
            onMessageActivity={handleOpenMessageActivity}
            onTranslate={handleTranslateMessage}
            replyingTo={replyingTo}
            onCancelReply={() => setReplyingTo(null)}
            onAttachmentSelected={handleAttachmentSelected}
            onSendPreparedAttachment={handlePreparedAttachment}
            onUploadBatchFile={handleUploadBatchFile}
            onVoiceMessageSend={handleVoiceMessageSend}
            onDownloadAttachment={downloadAttachment}
            onStartVoiceCall={() => startCall(selectedChat, "audio")}
            onStartVideoCall={() => startCall(selectedChat, "video")}
            uploadingAttachment={sending}
            onOpenNewChat={handleOpenNewChat}
          />

          {showDetails && selectedChat && (
            <DetailsPanel
              selectedChat={selectedChat}
              onArchiveChanged={(convId, nextArchived) => {
                setConversations((prev) =>
                  prev.map((c) =>
                    Number(c.conversation_id) === Number(convId)
                      ? {
                          ...c,
                          is_archived: Boolean(nextArchived),
                          archived_at: nextArchived
                            ? c.archived_at || new Date().toISOString()
                            : null,
                        }
                      : c
                  )
                );
                syncConversationsFromServer().catch(() => {});
              }}
              currentUserId={user?.id}
              presenceByUser={presenceByUser}
              groupMembers={groupMembers}
              membersLoading={membersLoading}
              messages={currentMessages}
              savedMessages={savedMessages}
              onClose={() => setShowDetails(false)}
              onOpenAddMembers={() => {
                setAddingMembers([]);
                setContactSearch("");
                setShowAddMembers(true);
                loadContacts("");
              }}
              onRequestRemoveMember={requestRemoveGroupMember}
              onDownloadAttachment={downloadAttachment}
              onReply={handleReply}
              onPin={handlePinMessage}
              onSave={handleSaveMessage}
              onJumpToMessage={handleJumpToMessage}
              onOpenSearchInChat={() => setSearchOpenSignal((n) => n + 1)}
              onRequestDeleteMessage={requestDeleteMessage}
            />
          )}
        </>
      )}
      </Suspense>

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

      <CreateWorkspaceModal
        open={showCreateWorkspace}
        onClose={() => setShowCreateWorkspace(false)}
        onCreateWorkspace={handleCreateWorkspace}
        loading={workspaceActionLoading}
      />

      <CallModal
        callState={callState}
        localStream={localStream}
        remoteStream={remoteStream}
        micMuted={micMuted}
        camOff={camOff}
        error={callError}
        onAccept={acceptIncomingCall}
        onReject={rejectIncomingCall}
        onEnd={endActiveCall}
        onToggleMic={toggleCallMic}
        onToggleCamera={toggleCallCamera}
        onSwitchCamera={switchCallCamera}
      />

      <ForwardModal
        open={Boolean(forwardingMessage)}
        message={forwardingMessage}
        conversations={activeConversations}
        forwarding={forwardingBusy}
        onClose={() => setForwardingMessage(null)}
        onConfirmForward={handleConfirmForward}
      />

      <ReminderModal
        open={Boolean(reminderMessage)}
        message={reminderMessage}
        saving={reminderBusy}
        onClose={() => setReminderMessage(null)}
        onConfirm={handleConfirmReminder}
      />

      <TaskCreateModal
        key={taskMessage?.id ?? "task-modal"}
        open={Boolean(taskMessage)}
        message={taskMessage}
        saving={taskBusy}
        onClose={() => setTaskMessage(null)}
        onConfirm={handleConfirmCreateTask}
      />

      <MessageActivityModal
        open={activityModal.open}
        loading={activityModal.loading}
        activity={activityModal.activity}
        error={activityModal.error}
        onClose={() => setActivityModal({ open: false, loading: false, activity: null, error: "" })}
      />
    </div>
  );
}

export default Dashboard;
