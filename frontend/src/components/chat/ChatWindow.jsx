import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Ban, Bookmark, Camera, CheckSquare, ChevronDown, ChevronUp, Eraser, FileText, Film, Image as ImageIcon, Lock, MessageCircle, MoreVertical, Music, Palette, PanelRightClose, PanelRightOpen, Pencil, Phone, Pin, RotateCcw, Search, Send, Settings, ShieldCheck, Square, Unlock, UploadCloud, Video, X, Reply, Paperclip, Mic, Pause, Play, Trash2, Smile } from "lucide-react";
import API from "../../api";
import ConfirmDialog from "../ui/ConfirmDialog";
import AttachmentEditorModal from "./AttachmentEditorModal";
import ChatBackgroundModal from "./ChatBackgroundModal";
import GroupManagementModal from "./GroupManagementModal";
import PersonalChatPasswordModal from "./PersonalChatPasswordModal";
import { PinnedMessagesModal, SavedMessagesModal } from "./ChatHeaderModals";
import { VAYNORA_EMOJI_CATEGORIES } from "../../utils/emojiConfig";
const EmojiPicker = lazy(() => import("emoji-picker-react"));
import { useTheme } from "../../hooks/useTheme";
import {
  DEFAULT_CHAT_BG,
  readStoredConversationBg,
  removeStoredConversationBg,
  resolveChatBgLayers,
  sanitizeChatBackground,
  saveStoredConversationBg,
} from "../../utils/theme";
import Avatar from "../ui/Avatar";
import EmptyState from "../ui/EmptyState";
import Button from "../ui/Button";
import { SkeletonMessages } from "../ui/Skeleton";
import { formatLastSeen, formatTypingLabel, groupMessagesByDate } from "../../utils/chatHelpers";
import MessageBubble from "./MessageBubble";
import FileStudio from "./FileStudio";
import CameraCaptureModal from "./CameraCaptureModal";
import "./ChatComms.css";

function highlightMatch(text, query) {
  if (!query || !text) return text;
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = String(text).split(new RegExp(`(${escaped})`, "gi"));
  return parts.map((part, idx) =>
    part.toLowerCase() === query.toLowerCase() ? (
      <mark key={idx} style={{ background: "rgba(34, 211, 238, 0.28)", color: "inherit", borderRadius: 3, padding: "0 2px" }}>
        {part}
      </mark>
    ) : (
      part
    )
  );
}

function ChatWindow({ selectedChat, currentUserId, messages, savedMessages = [], messagesLoading, typingUsers = [], messageInput, onMessageInputChange, onSendMessage, sending, error, showDetails, onToggleDetails, onMobileBack, editingMessageId, editMessageText, updatingMessage, onEditMessageTextChange, onStartEditing, onCancelEditing, onUpdateMessage, onRequestDeleteMessage, onDeleteForMe, onClearChats, onJumpToMessage, searchOpenSignal = 0, onOpenNewChat, onReply, onPrivateReply, onReact, onForward, onPin, onSave, onRemindMe, onCreateTask, onCopy, onMessageInfo, onMessageActivity, onTranslate, replyingTo, onCancelReply, onSendPreparedAttachment, onAttachmentSelected, onUploadBatchFile, uploadingAttachment = false, onVoiceMessageSend, onDownloadAttachment, onStartVoiceCall, onStartVideoCall }) {
  const { chatBackground } = useTheme();
  const [chatBgModalOpen, setChatBgModalOpen] = useState(false);
  const [convBgState, setConvBgState] = useState({ convId: null, pref: null, imageObjectUrl: "" });
  const convBgBlobRef = useRef("");
  const groupedMessages = useMemo(() => groupMessagesByDate(messages), [messages]);
  const fileInputRef = useRef(null);
  const [studioFile, setStudioFile] = useState(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showCameraModal, setShowCameraModal] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [stagedFiles, setStagedFiles] = useState([]);
  const [editingStagedId, setEditingStagedId] = useState(null);
  const [showAttachHub, setShowAttachHub] = useState(false);
  const [fileAcceptFilter, setFileAcceptFilter] = useState("");
  const attachHubWrapRef = useRef(null);
  const draftsByChatRef = useRef({});
  const composerTextareaRef = useRef(null);
  const [uploadingQueue, setUploadingQueue] = useState(false);
  const dragDepthRef = useRef(0);
  const activeUploadAbortRef = useRef(null);
  const [activeMessageMenu, setActiveMessageMenu] = useState(null);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [groupManageOpen, setGroupManageOpen] = useState(false);
  const [lockSetupOpen, setLockSetupOpen] = useState(false);
  const [blockState, setBlockState] = useState({ blocked_by_me: false, blocked_me: false, busy: false });
  const [blockConfirmOpen, setBlockConfirmOpen] = useState(false);
  const [blockNotice, setBlockNotice] = useState("");
  const otherPersonalUserId = selectedChat?.type === "personal" ? selectedChat?.otherUser?.id : null;

  useEffect(() => {
    if (!otherPersonalUserId) return undefined;
    let cancelled = false;
    API.get(`/blocks/status/${otherPersonalUserId}`)
      .then((res) => {
        if (!cancelled) {
          setBlockState({
            blocked_by_me: Boolean(res.data?.blocked_by_me),
            blocked_me: Boolean(res.data?.blocked_me),
            busy: false,
          });
        }
      })
      .catch(() => {});
    const onSync = (e) => {
      if (Number(e.detail?.peer_user_id) === Number(otherPersonalUserId)) {
        setBlockState((prev) => ({
          ...prev,
          blocked_by_me: Boolean(e.detail.blocked_by_me),
          ...(typeof e.detail.blocked_me === "boolean" ? { blocked_me: e.detail.blocked_me } : {}),
        }));
      }
    };
    window.addEventListener("vaynora:block-status-changed", onSync);
    return () => {
      cancelled = true;
      window.removeEventListener("vaynora:block-status-changed", onSync);
    };
  }, [otherPersonalUserId]);

  const handleToggleBlockConfirm = async () => {
    if (!otherPersonalUserId || blockState.busy) return;
    const shouldUnblock = blockState.blocked_by_me;
    setBlockConfirmOpen(false);
    setBlockState((prev) => ({ ...prev, busy: true }));
    setBlockNotice("");
    try {
      if (shouldUnblock) {
        await API.delete(`/blocks/${otherPersonalUserId}`);
        setBlockState((prev) => ({ ...prev, blocked_by_me: false, busy: false }));
        setBlockNotice("Contact unblocked.");
        window.dispatchEvent(new CustomEvent("vaynora:block-status-changed", {
          detail: { peer_user_id: otherPersonalUserId, blocked_by_me: false },
        }));
      } else {
        await API.post("/blocks/", { user_id: otherPersonalUserId });
        setBlockState((prev) => ({ ...prev, blocked_by_me: true, busy: false }));
        setBlockNotice("Contact blocked. Messages and calls are disabled.");
        window.dispatchEvent(new CustomEvent("vaynora:block-status-changed", {
          detail: { peer_user_id: otherPersonalUserId, blocked_by_me: true },
        }));
      }
      setTimeout(() => setBlockNotice(""), 3000);
    } catch (err) {
      setBlockState((prev) => ({ ...prev, busy: false }));
      setBlockNotice(err?.response?.data?.message || "Failed to update block status.");
    }
  };
  const headerMenuRef = useRef(null);
  const messageListRef = useRef(null);
  const prevScrollTopRef = useRef(null);

  // 1. Select Messages state
  const [msgSelectionMode, setMsgSelectionMode] = useState(false);
  const [selectedMsgIds, setSelectedMsgIds] = useState([]);

  // 2. Search in Chat state
  const [searchOpen, setSearchOpen] = useState(false);
  const [prevSearchSignal, setPrevSearchSignal] = useState(searchOpenSignal);
  if (searchOpenSignal !== prevSearchSignal) {
    setPrevSearchSignal(searchOpenSignal);
    if (searchOpenSignal > 0 && !searchOpen) {
      setSearchOpen(true);
    }
  }
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [searchIndex, setSearchIndex] = useState(-1);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState("");

  // 3. Clear Chat confirm
  const [clearChatOpen, setClearChatOpen] = useState(false);
  const [clearingChat, setClearingChat] = useState(false);

  // 4 & 5. Pinned / Saved modals
  const [pinnedModalOpen, setPinnedModalOpen] = useState(false);
  const [pinnedServerItems, setPinnedServerItems] = useState(null);
  const [pinnedLoading, setPinnedLoading] = useState(false);
  const [pinnedError, setPinnedError] = useState("");
  const [savedModalOpen, setSavedModalOpen] = useState(false);

  const emojiPickerWrapRef = useRef(null);
  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const [recording, setRecording] = useState(false);
  const [recordingPaused, setRecordingPaused] = useState(false);
  const [recordingError, setRecordingError] = useState("");
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const timerRef = useRef(null);

  useEffect(() => () => {
    if (timerRef.current) clearInterval(timerRef.current);
    if (["recording", "paused"].includes(recorderRef.current?.state)) recorderRef.current.stop();
    streamRef.current?.getTracks?.().forEach((track) => track.stop());
  }, []);

  useEffect(() => {
    if (!headerMenuOpen) return undefined;
    const onOutside = (event) => {
      if (!headerMenuRef.current?.contains(event.target)) {
        setHeaderMenuOpen(false);
      }
    };
    const onEsc = (event) => {
      if (event.key === "Escape") setHeaderMenuOpen(false);
    };
    document.addEventListener("pointerdown", onOutside);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("pointerdown", onOutside);
      document.removeEventListener("keydown", onEsc);
    };
  }, [headerMenuOpen]);

  const activeConversationId = selectedChat?.conversation_id ?? selectedChat?.id ?? null;

  useEffect(() => {
    if (!activeConversationId) return undefined;
    let cancelled = false;

    const cached = readStoredConversationBg(currentUserId, activeConversationId);
    const applyObjectUrl = (nextUrl) => {
      if (convBgBlobRef.current && convBgBlobRef.current !== nextUrl) {
        URL.revokeObjectURL(convBgBlobRef.current);
      }
      convBgBlobRef.current = nextUrl;
    };

    const loadBgImageBlob = async (imageUrl, pref) => {
      try {
        const imgRes = await API.get(imageUrl, { responseType: "blob" });
        if (cancelled) return;
        const objUrl = URL.createObjectURL(imgRes.data);
        applyObjectUrl(objUrl);
        setConvBgState({ convId: activeConversationId, pref, imageObjectUrl: objUrl });
      } catch {
        if (!cancelled) {
          applyObjectUrl("");
          setConvBgState({ convId: activeConversationId, pref: { ...DEFAULT_CHAT_BG }, imageObjectUrl: "" });
        }
      }
    };

    API.get(`/conversations/${activeConversationId}/background`)
      .then((res) => {
        if (cancelled) return;
        const pref = sanitizeChatBackground(res.data?.background || DEFAULT_CHAT_BG);
        if (pref.mode === "default") {
          removeStoredConversationBg(currentUserId, activeConversationId);
          applyObjectUrl("");
          setConvBgState({ convId: activeConversationId, pref, imageObjectUrl: "" });
          return;
        }
        saveStoredConversationBg(pref, currentUserId, activeConversationId);
        if (pref.mode === "custom" && pref.imageUrl) {
          loadBgImageBlob(pref.imageUrl, pref);
        } else {
          applyObjectUrl("");
          setConvBgState({ convId: activeConversationId, pref, imageObjectUrl: "" });
        }
      })
      .catch(() => {
        if (cancelled) return;
        if (cached) {
          setConvBgState({ convId: activeConversationId, pref: cached, imageObjectUrl: "" });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeConversationId, currentUserId]);

  useEffect(() => {
    return () => {
      if (convBgBlobRef.current) {
        URL.revokeObjectURL(convBgBlobRef.current);
        convBgBlobRef.current = "";
      }
    };
  }, []);

  const effectiveChatBg = useMemo(() => {
    if (convBgState.convId === activeConversationId && convBgState.pref) {
      return convBgState.pref;
    }
    const cached = readStoredConversationBg(currentUserId, activeConversationId);
    if (cached) return cached;
    return chatBackground;
  }, [convBgState, activeConversationId, currentUserId, chatBackground]);

  const effectiveBgImageUrl =
    convBgState.convId === activeConversationId ? convBgState.imageObjectUrl : "";
  const activeBgLayers = useMemo(
    () => resolveChatBgLayers(effectiveChatBg, effectiveBgImageUrl),
    [effectiveChatBg, effectiveBgImageUrl]
  );

  const pinnedItems = useMemo(
    () => (pinnedServerItems !== null ? pinnedServerItems : (messages || []).filter((m) => Boolean(m?.is_pinned))),
    [pinnedServerItems, messages]
  );

  const loadPinnedFromServer = async (convId) => {
    if (!convId) return;
    setPinnedLoading(true);
    setPinnedError("");
    try {
      const res = await API.get(`/conversations/${convId}/messages/pinned`);
      setPinnedServerItems(res.data?.pinned_messages || []);
    } catch (err) {
      setPinnedError(err.response?.data?.message || "Unable to load pinned messages.");
      setPinnedServerItems(null);
    } finally {
      setPinnedLoading(false);
    }
  };

  const handleOpenPinnedModal = () => {
    setHeaderMenuOpen(false);
    setPinnedModalOpen(true);
    loadPinnedFromServer(activeConversationId);
  };

  const handleUnpinFromModal = async (msg) => {
    if (!onPin) return;
    await onPin(msg);
    setPinnedServerItems((prev) =>
      Array.isArray(prev) ? prev.filter((item) => Number(item.id) !== Number(msg.id)) : null
    );
  };

  const scopedSavedItems = useMemo(() => {
    if (!activeConversationId) return [];
    const fromServer = (Array.isArray(savedMessages) ? savedMessages : []).filter((entry) => {
      const m = entry?.message || entry;
      return Number(m?.conversation_id) === Number(activeConversationId);
    });
    if (fromServer.length > 0) return fromServer;
    return (messages || [])
      .filter((m) => Boolean(m?.is_saved))
      .map((m) => ({ saved_id: m.id, message: m }));
  }, [savedMessages, messages, activeConversationId]);

  const toggleMessageSelected = (id) => {
    setSelectedMsgIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const exitMessageSelection = () => {
    setMsgSelectionMode(false);
    setSelectedMsgIds([]);
  };

  const selectAllMessages = () => {
    setSelectedMsgIds((messages || []).filter((m) => m?.id != null).map((m) => m.id));
  };

  const runBulkDeleteForMe = async () => {
    if (!onDeleteForMe || !selectedMsgIds.length) return;
    const targets = (messages || []).filter((m) => selectedMsgIds.includes(m.id));
    for (const msg of targets) {
      await onDeleteForMe(msg);
    }
    exitMessageSelection();
  };

  const runBulkSave = async () => {
    if (!onSave || !selectedMsgIds.length) return;
    const targets = (messages || []).filter((m) => selectedMsgIds.includes(m.id) && !m.is_saved);
    for (const msg of targets) {
      await onSave(msg);
    }
    exitMessageSelection();
  };

  const openSearchPanel = () => {
    setHeaderMenuOpen(false);
    if (messageListRef.current && prevScrollTopRef.current === null) {
      prevScrollTopRef.current = messageListRef.current.scrollTop;
    }
    setSearchOpen(true);
  };

  const closeSearchPanel = () => {
    setSearchOpen(false);
    setSearchQuery("");
    setSearchResults([]);
    setSearchIndex(-1);
    setSearchError("");
    if (messageListRef.current && prevScrollTopRef.current !== null) {
      messageListRef.current.scrollTop = prevScrollTopRef.current;
    }
    prevScrollTopRef.current = null;
  };

  const runBackendSearch = async (queryText) => {
    const trimmed = queryText.trim();
    if (!activeConversationId || !trimmed) {
      setSearchResults([]);
      setSearchIndex(-1);
      setSearchError("");
      return;
    }
    setSearchLoading(true);
    setSearchError("");
    try {
      const res = await API.get(`/conversations/${activeConversationId}/messages/search`, {
        params: { q: trimmed },
      });
      const found = res.data?.results || [];
      setSearchResults(found);
      if (found.length > 0) {
        setSearchIndex(found.length - 1);
        onJumpToMessage?.(activeConversationId, found[found.length - 1].id);
      } else {
        setSearchIndex(-1);
      }
    } catch (err) {
      setSearchError(err.response?.data?.message || "Search failed. Please try again.");
      setSearchResults([]);
      setSearchIndex(-1);
    } finally {
      setSearchLoading(false);
    }
  };

  const stepSearch = (delta) => {
    if (!searchResults.length) return;
    const nextIdx = (searchIndex + delta + searchResults.length) % searchResults.length;
    setSearchIndex(nextIdx);
    onJumpToMessage?.(activeConversationId, searchResults[nextIdx].id);
  };

  const confirmClearActiveChat = async () => {
    if (!activeConversationId || !onClearChats || clearingChat) return;
    setClearingChat(true);
    try {
      await onClearChats([activeConversationId]);
      setClearChatOpen(false);
    } finally {
      setClearingChat(false);
    }
  };

  useEffect(() => {
    if (!showAttachHub) return undefined;
    const onOutside = (event) => {
      if (!attachHubWrapRef.current?.contains(event.target)) {
        setShowAttachHub(false);
      }
    };
    const onEsc = (event) => {
      if (event.key === "Escape") setShowAttachHub(false);
    };
    document.addEventListener("pointerdown", onOutside);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("pointerdown", onOutside);
      document.removeEventListener("keydown", onEsc);
    };
  }, [showAttachHub]);

  // Preserve unsent message drafts per conversation
  const prevChatIdForDraftRef = useRef(selectedChat?.conversation_id ?? null);
  useEffect(() => {
    const nextId = selectedChat?.conversation_id ?? null;
    const prevId = prevChatIdForDraftRef.current;
    if (prevId !== nextId) {
      if (prevId != null) {
        draftsByChatRef.current[prevId] = messageInput || "";
      }
      prevChatIdForDraftRef.current = nextId;
      if (nextId != null) {
        onMessageInputChange?.(draftsByChatRef.current[nextId] || "");
      }
    }
  }, [selectedChat?.conversation_id, messageInput, onMessageInputChange]);

  const openFilePickerWithAccept = (accept) => {
    setShowAttachHub(false);
    setFileAcceptFilter(accept);
    setTimeout(() => fileInputRef.current?.click(), 0);
  };

  useEffect(() => {
    if (!showEmojiPicker) return undefined;
    const onOutside = (event) => {
      if (!emojiPickerWrapRef.current?.contains(event.target)) {
        setShowEmojiPicker(false);
      }
    };
    const onEsc = (event) => {
      if (event.key === "Escape") setShowEmojiPicker(false);
    };
    document.addEventListener("pointerdown", onOutside);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("pointerdown", onOutside);
      document.removeEventListener("keydown", onEsc);
    };
  }, [showEmojiPicker]);

  const stopTracks = () => {
    streamRef.current?.getTracks?.().forEach((track) => track.stop());
    streamRef.current = null;
  };
  const cancelRecording = () => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    if (["recording", "paused"].includes(recorderRef.current?.state)) {
      recorderRef.current.onstop = null;
      recorderRef.current.stop();
    }
    stopTracks(); setRecording(false); setRecordingPaused(false); setRecordingSeconds(0); chunksRef.current = [];
  };
  const startRecording = async () => {
    setRecordingError("");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setRecordingError("Voice recording is not supported in this browser."); return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const candidates = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"];
      const mimeType = candidates.find((type) => MediaRecorder.isTypeSupported?.(type));
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder; chunksRef.current = [];
      recorder.ondataavailable = (event) => { if (event.data?.size) chunksRef.current.push(event.data); };
      recorder.onstop = async () => {
        const type = recorder.mimeType || "audio/webm";
        const extension = type.includes("ogg") ? "ogg" : type.includes("mp4") ? "m4a" : "webm";
        const blob = new Blob(chunksRef.current, { type });
        chunksRef.current = []; stopTracks();
        if (blob.size && onVoiceMessageSend) await onVoiceMessageSend(new File([blob], `voice-message.${extension}`, { type }));
      };
      recorder.start(250); setRecording(true); setRecordingPaused(false); setRecordingSeconds(0);
      timerRef.current = setInterval(() => setRecordingSeconds((n) => n + 1), 1000);
    } catch (err) {
      stopTracks(); setRecordingError(err?.name === "NotAllowedError" ? "Microphone permission was denied." : "Unable to access the microphone.");
    }
  };
  const toggleRecordingPause = () => {
    const recorder = recorderRef.current;
    if (!recorder) return;
    if (recorder.state === "recording") {
      recorder.pause();
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = null;
      setRecordingPaused(true);
    } else if (recorder.state === "paused") {
      recorder.resume();
      setRecordingPaused(false);
      timerRef.current = setInterval(() => setRecordingSeconds((n) => n + 1), 1000);
    }
  };
  const finishRecording = () => {
    if (!recorderRef.current || !["recording", "paused"].includes(recorderRef.current.state)) return;
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    setRecording(false);
    setRecordingPaused(false);
    recorderRef.current.stop();
  };
  const formatDuration = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const formatFileSize = (bytes = 0) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`);

  const activeChatId = selectedChat?.conversation_id ?? null;
  const visibleStagedFiles = stagedFiles.filter((entry) => Number(entry.conversationId) === Number(activeChatId));

  const stageDroppedFiles = (fileList) => {
    if (!activeChatId || !fileList?.length) return;
    const additions = Array.from(fileList).map((file) => {
      const isImg = Boolean(file.type?.startsWith("image/"));
      const isVid = Boolean(file.type?.startsWith("video/"));
      return {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        conversationId: activeChatId,
        file,
        displayName: file.name,
        caption: "",
        mediaKind: isImg ? "image" : isVid ? "video" : "file",
        previewUrl: (isImg || isVid) ? URL.createObjectURL(file) : null,
        progress: 0,
        status: "pending",
      };
    });
    setStagedFiles((prev) => [...prev, ...additions]);
  };

  const openEditStagedFile = (entry) => {
    setEditingStagedId(entry.id);
  };

  const applyEditedStagedFile = (entryId, updates) => {
    setStagedFiles((prev) => {
      const target = prev.find((item) => item.id === entryId);
      if (!target) return prev;
      if (updates.keepOriginal) {
        // Add converted/edited copy right after the original without modifying the original
        const copyId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const copyEntry = {
          id: copyId,
          conversationId: target.conversationId,
          file: updates.file,
          displayName: updates.displayName,
          caption: updates.caption,
          oneTime: Boolean(updates.oneTime),
          mediaKind: updates.mediaKind || "file",
          previewUrl: updates.previewUrl || null,
          progress: 0,
          status: "pending",
        };
        const idx = prev.findIndex((item) => item.id === entryId);
        const next = [...prev];
        next.splice(idx + 1, 0, copyEntry);
        return next;
      }
      return prev.map((item) => {
        if (item.id !== entryId) return item;
        if (item.previewUrl && updates.previewUrl && item.previewUrl !== updates.previewUrl) {
          URL.revokeObjectURL(item.previewUrl);
        }
        return {
          ...item,
          file: updates.file,
          displayName: updates.displayName,
          caption: updates.caption,
          oneTime: Boolean(updates.oneTime),
          mediaKind: updates.mediaKind || item.mediaKind,
          previewUrl: updates.previewUrl ?? item.previewUrl,
          status: item.status === "error" ? "pending" : item.status,
        };
      });
    });
    setEditingStagedId(null);
  };

  const editingStagedEntry = stagedFiles.find((e) => e.id === editingStagedId) || null;

  const removeStagedFile = (entryId) => {
    setStagedFiles((prev) => {
      const target = prev.find((e) => e.id === entryId);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((e) => e.id !== entryId);
    });
  };

  const clearStagedForChat = () => {
    activeUploadAbortRef.current?.abort?.();
    activeUploadAbortRef.current = null;
    setUploadingQueue(false);
    setStagedFiles((prev) => {
      prev.forEach((e) => {
        if (Number(e.conversationId) === Number(activeChatId) && e.previewUrl) {
          URL.revokeObjectURL(e.previewUrl);
        }
      });
      return prev.filter((e) => Number(e.conversationId) !== Number(activeChatId));
    });
  };

  const sendStagedFiles = async () => {
    if (!activeChatId || !visibleStagedFiles.length || uploadingQueue) return;
    setUploadingQueue(true);
    const batch = [...visibleStagedFiles];
    for (const entry of batch) {
      if (Number(entry.conversationId) !== Number(activeChatId)) continue;
      const controller = new AbortController();
      activeUploadAbortRef.current = controller;
      setStagedFiles((prev) =>
        prev.map((item) => (item.id === entry.id ? { ...item, status: "uploading", progress: 5 } : item))
      );
      try {
        const finalName = (entry.displayName || entry.file.name).trim() || entry.file.name;
        const fileToSend =
          finalName !== entry.file.name
            ? new File([entry.file], finalName, { type: entry.file.type || "application/octet-stream" })
            : entry.file;
        if (onUploadBatchFile) {
          await onUploadBatchFile(entry.conversationId, fileToSend, {
            signal: controller.signal,
            caption: entry.caption || "",
            oneTime: Boolean(entry.oneTime),
            onProgress: (pct) => {
              setStagedFiles((prev) =>
                prev.map((item) => (item.id === entry.id ? { ...item, progress: pct } : item))
              );
            },
          });
        } else if (onAttachmentSelected) {
          await onAttachmentSelected(fileToSend);
        }
        removeStagedFile(entry.id);
      } catch (uploadErr) {
        if (uploadErr?.name === "CanceledError" || uploadErr?.code === "ERR_CANCELED") {
          setStagedFiles((prev) =>
            prev.map((item) => (item.id === entry.id ? { ...item, status: "cancelled", progress: 0 } : item))
          );
          break;
        }
        const errMsg =
          uploadErr?.response?.data?.message ||
          (uploadErr?.code === "ECONNABORTED"
            ? "Upload timed out. Please retry."
            : uploadErr?.message || "Upload failed. Please retry.");
        setStagedFiles((prev) =>
          prev.map((item) =>
            item.id === entry.id
              ? { ...item, status: "error", progress: 0, errorMessage: errMsg }
              : item
          )
        );
      }
    }
    activeUploadAbortRef.current = null;
    setUploadingQueue(false);
  };

  const handleDragEnter = (e) => {
    if (!selectedChat) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingOver(true);
  };

  const handleDragOver = (e) => {
    if (!selectedChat) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  };

  const handleDragLeave = (e) => {
    if (!selectedChat) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDraggingOver(false);
  };

  const handleDrop = (e) => {
    if (!selectedChat) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingOver(false);
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      stageDroppedFiles(files);
    }
  };

  if (!selectedChat) return <main className="vn-chat-panel"><div className="vn-chat-empty-wrap"><EmptyState icon={MessageCircle} title="Select a conversation" description="Choose an existing thread from the list or start a new personal or group conversation." action={<Button onClick={onOpenNewChat} size="sm">Start New Chat</Button>} /></div></main>;
  const isPersonalOnline = selectedChat.type === "personal" && Boolean(selectedChat.otherUser?.is_online);
  const subtitle = selectedChat.type === "group" ? `Group · ${selectedChat.participants?.length || 0} members` : formatLastSeen(selectedChat.otherUser?.is_online, selectedChat.otherUser?.last_seen_at);
  const typingLabel = formatTypingLabel(typingUsers);
  return <main className="vn-chat-panel" aria-label="Active conversation" style={{ position: "relative" }} onDragEnter={handleDragEnter} onDragOver={handleDragOver} onDragLeave={handleDragLeave} onDrop={handleDrop}>
    {isDraggingOver && (
      <div className="vn-drop-overlay" aria-live="polite">
        <UploadCloud size={44} color="var(--accent-cyan, #22d3ee)" />
        <span>Drop files here to share</span>
      </div>
    )}
    <header className="vn-chat-header"><div className="vn-chat-header-left"><button type="button" className="vn-mobile-back-btn" onClick={onMobileBack} aria-label="Back to conversations"><ArrowLeft size={19} /></button><div className="vn-avatar-wrap"><Avatar name={selectedChat.name} src={selectedChat.otherUser?.profile_picture} size={40} />{isPersonalOnline && <span className="vn-presence-dot online" aria-label="Online" title="Online" />}</div><div className="vn-chat-contact-meta"><h2>{selectedChat.name}</h2><small className={isPersonalOnline ? "vn-status-online-text" : ""}>{subtitle}</small></div></div><div className="vn-chat-header-actions" style={{ position: "relative" }} ref={headerMenuRef}>{selectedChat.type === "personal" && onStartVoiceCall && <button type="button" className="vn-icon-btn" aria-label="Start voice call" title="Voice call" onClick={onStartVoiceCall}><Phone size={18} /></button>}{selectedChat.type === "personal" && onStartVideoCall && <button type="button" className="vn-icon-btn" aria-label="Start video call" title="Video call" onClick={onStartVideoCall}><Video size={18} /></button>}<button type="button" className="vn-icon-btn" aria-label={showDetails ? "Hide conversation details" : "Show conversation details"} title={showDetails ? "Hide details" : "Show details"} onClick={onToggleDetails}>{showDetails ? <PanelRightClose size={18} /> : <PanelRightOpen size={18} />}</button><button type="button" className="vn-icon-btn" aria-label="Active chat options" aria-expanded={headerMenuOpen} title="More chat options" onClick={() => setHeaderMenuOpen((open) => !open)}><MoreVertical size={18} /></button>{headerMenuOpen && (
      <div role="menu" aria-label="Active chat menu" className="vn-card" style={{ position: "absolute", top: "calc(100% + 8px)", right: 0, width: "min(220px, calc(100vw - 24px))", padding: 6, zIndex: 500, display: "flex", flexDirection: "column", alignItems: "stretch", gap: 2, borderRadius: 12, border: "1px solid var(--border-strong)", boxShadow: "0 18px 42px rgba(0, 0, 0, 0.56)" }}>
        <button type="button" role="menuitem" onClick={() => { setHeaderMenuOpen(false); setMsgSelectionMode(true); setSelectedMsgIds([]); }} style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, padding: "9px 12px", border: 0, borderRadius: 8, background: "transparent", color: "var(--text-primary)", fontSize: 13.5, cursor: "pointer", textAlign: "left" }}><CheckSquare size={15} /><span>Select Messages</span></button>
        <button type="button" role="menuitem" onClick={() => openSearchPanel()} style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, padding: "9px 12px", border: 0, borderRadius: 8, background: "transparent", color: "var(--text-primary)", fontSize: 13.5, cursor: "pointer", textAlign: "left" }}><Search size={15} /><span>Search in Chat</span></button>
        <button type="button" role="menuitem" onClick={() => { setHeaderMenuOpen(false); setClearChatOpen(true); }} style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, padding: "9px 12px", border: 0, borderRadius: 8, background: "transparent", color: "var(--text-primary)", fontSize: 13.5, cursor: "pointer", textAlign: "left" }}><Eraser size={15} /><span>Clear Chat</span></button>
        <button type="button" role="menuitem" onClick={handleOpenPinnedModal} style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, padding: "9px 12px", border: 0, borderRadius: 8, background: "transparent", color: "var(--text-primary)", fontSize: 13.5, cursor: "pointer", textAlign: "left" }}><Pin size={15} /><span>Pinned Messages</span></button>
        <button type="button" role="menuitem" onClick={() => { setHeaderMenuOpen(false); setSavedModalOpen(true); }} style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, padding: "9px 12px", border: 0, borderRadius: 8, background: "transparent", color: "var(--text-primary)", fontSize: 13.5, cursor: "pointer", textAlign: "left" }}><Bookmark size={15} /><span>Saved Messages</span></button>
        <button type="button" role="menuitem" onClick={() => { setHeaderMenuOpen(false); setChatBgModalOpen(true); }} style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, padding: "9px 12px", border: 0, borderRadius: 8, background: "transparent", color: "var(--text-primary)", fontSize: 13.5, cursor: "pointer", textAlign: "left" }}><Palette size={15} /><span>Chat Background</span></button>
        <button
          type="button"
          role="menuitem"
          onClick={async () => {
            setHeaderMenuOpen(false);
            const nextLocked = !selectedChat.is_locked;
            try {
              await API.post(`/lock-vault/conversations/${activeConversationId}/lock`, { is_locked: nextLocked });
              window.dispatchEvent(new CustomEvent("vaynora:lock-vault-updated"));
              onMobileBack?.();
            } catch (err) {
              if (err?.response?.data?.setup_required) {
                setLockSetupOpen(true);
              }
            }
          }}
          style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, padding: "9px 12px", border: 0, borderRadius: 8, background: "transparent", color: "var(--brand-soft)", fontSize: 13.5, cursor: "pointer", textAlign: "left" }}
        >
          {selectedChat.is_locked ? <Unlock size={15} /> : <Lock size={15} />}
          <span>{selectedChat.is_locked ? "Unlock Chat" : "Lock Chat"}</span>
        </button>
        {selectedChat.type === "personal" && otherPersonalUserId && (
          <button
            type="button"
            role="menuitem"
            disabled={blockState.busy}
            onClick={() => {
              setHeaderMenuOpen(false);
              if (blockState.blocked_by_me) {
                handleToggleBlockConfirm();
              } else {
                setBlockConfirmOpen(true);
              }
            }}
            style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, padding: "9px 12px", border: 0, borderRadius: 8, background: "transparent", color: blockState.blocked_by_me ? "#34d399" : "#f87171", fontSize: 13.5, cursor: "pointer", textAlign: "left" }}
          >
            {blockState.blocked_by_me ? <ShieldCheck size={15} /> : <Ban size={15} />}
            <span>{blockState.blocked_by_me ? "Unblock Contact" : "Block Contact"}</span>
          </button>
        )}
        {selectedChat.type === "group" && (
          <button
            type="button"
            role="menuitem"
            onClick={() => { setHeaderMenuOpen(false); setGroupManageOpen(true); }}
            style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, padding: "9px 12px", border: 0, borderRadius: 8, background: "transparent", color: "var(--brand-soft)", fontSize: 13.5, cursor: "pointer", textAlign: "left" }}
          >
            <Settings size={15} /><span>Manage Group</span>
          </button>
        )}
      </div>
    )}</div></header>
    {selectedChat.type === "personal" && (blockState.blocked_by_me || blockState.blocked_me || blockNotice) && (
      <div
        role="status"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          padding: "7px 14px",
          fontSize: 12,
          borderBottom: "1px solid var(--border-subtle)",
          background: blockState.blocked_by_me || blockState.blocked_me ? "rgba(239, 68, 68, 0.1)" : "rgba(34, 197, 94, 0.1)",
          color: blockState.blocked_by_me || blockState.blocked_me ? "#fca5a5" : "#86efac",
        }}
      >
        <span>
          {blockNotice || (blockState.blocked_by_me
            ? "You blocked this contact. Messages and calls are disabled."
            : "You cannot message this contact.")}
        </span>
        {blockState.blocked_by_me && (
          <button
            type="button"
            className="vn-text-action"
            onClick={handleToggleBlockConfirm}
            style={{ fontSize: 12, color: "#f8fafc" }}
          >
            Unblock
          </button>
        )}
      </div>
    )}
    {searchOpen && (
      <div role="search" aria-label="Search in chat" style={{ padding: "8px 14px", borderBottom: "1px solid var(--border-subtle)", background: "var(--bg-surface-alt)", display: "grid", gap: 8 }}>
        <form onSubmit={(e) => { e.preventDefault(); runBackendSearch(searchQuery); }} style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div className="vn-search-box" style={{ flex: "1 1 180px", margin: 0 }}>
            <Search size={14} />
            <input type="text" placeholder="Search messages in this chat..." aria-label="Keyword search in active chat" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} autoFocus />
          </div>
          <Button type="submit" size="sm" disabled={searchLoading || !searchQuery.trim()}>{searchLoading ? "Searching…" : "Find"}</Button>
          {searchResults.length > 0 && (
            <div style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, color: "var(--text-secondary)" }}>
              <span>{searchIndex + 1} / {searchResults.length}</span>
              <button type="button" className="vn-icon-btn" aria-label="Previous match" onClick={() => stepSearch(-1)}><ChevronUp size={15} /></button>
              <button type="button" className="vn-icon-btn" aria-label="Next match" onClick={() => stepSearch(1)}><ChevronDown size={15} /></button>
            </div>
          )}
          {searchQuery && <button type="button" className="vn-icon-btn" aria-label="Clear search" title="Clear search" onClick={() => { setSearchQuery(""); setSearchResults([]); setSearchIndex(-1); setSearchError(""); }}><Eraser size={15} /></button>}
          <button type="button" className="vn-icon-btn" aria-label="Close search" title="Close search" onClick={closeSearchPanel}><X size={16} /></button>
        </form>
        {searchError && <small role="alert" style={{ color: "#f87171" }}>{searchError}</small>}
        {searchResults.length > 0 && (
          <div style={{ display: "grid", gap: 4, maxHeight: 150, overflowY: "auto" }}>
            {searchResults.map((res, idx) => (
              <button key={res.id} type="button" onClick={() => { setSearchIndex(idx); onJumpToMessage?.(activeConversationId, res.id); }} style={{ border: "1px solid var(--border-subtle)", borderRadius: 8, background: idx === searchIndex ? "rgba(139,92,246,0.16)" : "transparent", color: "var(--text-primary)", padding: "6px 10px", textAlign: "left", cursor: "pointer", fontSize: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, color: "var(--text-secondary)", marginBottom: 2 }}>
                  <strong>{res.sender_name || "Member"}</strong>
                  <span>{res.created_at ? new Date(res.created_at).toLocaleString() : ""}</span>
                </div>
                <div>{highlightMatch(res.content, searchQuery.trim())}</div>
              </button>
            ))}
          </div>
        )}
        {!searchLoading && searchQuery.trim() && searchResults.length === 0 && !searchError && (
          <small style={{ color: "var(--text-secondary)" }}>No matching messages found in this chat.</small>
        )}
      </div>
    )}
    {msgSelectionMode && (
      <div role="region" aria-label="Selected messages toolbar" style={{ padding: "8px 14px", borderBottom: "1px solid var(--border-subtle)", background: "var(--bg-surface-alt)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 13 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <strong>{selectedMsgIds.length} selected</strong>
          <button type="button" onClick={selectAllMessages} style={{ border: 0, background: "transparent", color: "var(--brand-soft)", cursor: "pointer", fontSize: 12 }}>Select All</button>
          <button type="button" onClick={() => setSelectedMsgIds([])} style={{ border: 0, background: "transparent", color: "var(--text-secondary)", cursor: "pointer", fontSize: 12 }}>Deselect All</button>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          {onSave && <Button size="sm" variant="secondary" disabled={!selectedMsgIds.length} onClick={runBulkSave}><Bookmark size={13} /> Save</Button>}
          {onDeleteForMe && <Button size="sm" variant="secondary" disabled={!selectedMsgIds.length} onClick={runBulkDeleteForMe}><Trash2 size={13} /> Delete for me</Button>}
          <Button size="sm" variant="secondary" onClick={exitMessageSelection}>Cancel</Button>
        </div>
      </div>
    )}
    {error && <div role="alert" className="vn-inline-error">{error}</div>}
    <div className="vn-message-area">
      {activeBgLayers.active && (
        <div
          className="vn-chat-bg-layer"
          aria-hidden="true"
          style={activeBgLayers.bgStyle}
        />
      )}
      {activeBgLayers.active && activeBgLayers.overlayColor && (
        <div
          className="vn-chat-bg-overlay"
          aria-hidden="true"
          style={{ background: activeBgLayers.overlayColor }}
        />
      )}
      <div
        ref={messageListRef}
        className={`vn-message-list${activeBgLayers.active ? " has-custom-bg" : ""}`}
      >{messagesLoading ? <SkeletonMessages /> : groupedMessages.length === 0 ? <div className="vn-chat-empty-wrap"><EmptyState icon={MessageCircle} title="No messages yet" description="Send the first message to start this conversation." /></div> : groupedMessages.map((group) => <div key={group.label} className="vn-message-group"><div className="vn-date-divider"><span>{group.label}</span></div><div className="vn-message-stack">{group.items.map((item) => { const msgKey = item.id ?? item.client_message_id; const isChecked = item.id != null && selectedMsgIds.includes(item.id); const bubble = <MessageBubble key={msgKey} messageKey={msgKey} activeMenuState={activeMessageMenu} onActiveMenuChange={setActiveMessageMenu} item={item} isMine={Number(item.sender_id) === Number(currentUserId)} isGroup={selectedChat.type === "group"} isEditing={editingMessageId === item.id} editText={editMessageText} updating={updatingMessage} onEditTextChange={onEditMessageTextChange} onStartEdit={onStartEditing} onCancelEdit={onCancelEditing} onSaveEdit={onUpdateMessage} onRequestDelete={onRequestDeleteMessage} onDeleteForMe={onDeleteForMe} onReply={onReply} onPrivateReply={onPrivateReply} onReact={onReact} onForward={onForward} onPin={onPin} onSave={onSave} onRemindMe={onRemindMe} onCreateTask={onCreateTask} onCopy={onCopy} onMessageInfo={onMessageInfo} onMessageActivity={onMessageActivity} onTranslate={onTranslate} onDownloadAttachment={onDownloadAttachment} />; if (!msgSelectionMode || item.id == null) return bubble; return <div key={msgKey} style={{ display: "flex", alignItems: "center", gap: 8, padding: "2px 4px", borderRadius: 10, background: isChecked ? "rgba(139,92,246,0.12)" : "transparent" }} onClick={() => toggleMessageSelected(item.id)}><button type="button" aria-label={isChecked ? "Deselect message" : "Select message"} style={{ border: 0, background: "transparent", color: isChecked ? "var(--brand-soft)" : "var(--text-secondary)", cursor: "pointer", padding: 2, flexShrink: 0 }}>{isChecked ? <CheckSquare size={17} /> : <Square size={17} />}</button><div style={{ flex: 1, minWidth: 0, pointerEvents: "none" }}>{bubble}</div></div>; })}</div></div>)}</div>
    </div>
    {typingLabel && <div className="vn-typing-indicator" aria-live="polite"><span className="vn-typing-dots" aria-hidden="true"><span /><span /><span /></span><span>{typingLabel}</span></div>}
    {recordingError && <div className="vn-inline-error" role="alert">{recordingError}</div>}
    {visibleStagedFiles.length > 0 && (
      <div className="vn-drop-queue" aria-label="Files ready to upload">
        <div className="vn-drop-queue-head">
          <span>{visibleStagedFiles.length} file(s) ready for {selectedChat.name}</span>
          <div style={{ display: "flex", gap: 8 }}>
            <Button type="button" size="sm" variant="secondary" onClick={clearStagedForChat}>
              {uploadingQueue ? "Cancel Upload" : "Clear"}
            </Button>
            <Button type="button" size="sm" disabled={uploadingQueue} onClick={sendStagedFiles}>
              {uploadingQueue ? "Uploading..." : "Send Files"}
            </Button>
          </div>
        </div>
        <div className="vn-drop-queue-list">
          {visibleStagedFiles.map((entry) => (
            <div key={entry.id} className="vn-drop-item">
              {entry.previewUrl && entry.mediaKind === "image" ? (
                <img src={entry.previewUrl} alt={entry.displayName || entry.file.name} className="vn-drop-thumb" />
              ) : entry.previewUrl && entry.mediaKind === "video" ? (
                <video src={entry.previewUrl} muted className="vn-drop-thumb" />
              ) : (
                <div className="vn-drop-thumb">FILE</div>
              )}
              <div className="vn-drop-meta">
                <strong>{entry.displayName || entry.file.name}</strong>
                <small>
                  {formatFileSize(entry.file.size)} · {entry.status}
                  {entry.caption ? ` · “${entry.caption.slice(0, 40)}${entry.caption.length > 40 ? "…" : ""}”` : ""}
                </small>
                {entry.status === "error" && entry.errorMessage && (
                  <small role="alert" style={{ display: "block", color: "var(--status-danger, #f87171)", marginTop: 2 }}>
                    {entry.errorMessage}
                  </small>
                )}
                {entry.status === "uploading" && (
                  <div className="vn-upload-progress">
                    <span style={{ width: `${entry.progress}%` }} />
                  </div>
                )}
              </div>
              {!uploadingQueue && (
                <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  {entry.status === "error" && (
                    <button
                      type="button"
                      className="vn-icon-btn"
                      aria-label={`Retry ${entry.displayName || entry.file.name}`}
                      title="Retry upload"
                      onClick={() => sendStagedFiles()}
                    >
                      <RotateCcw size={14} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="vn-icon-btn"
                    aria-label={`Edit ${entry.displayName || entry.file.name}`}
                    title="Open full attachment editor"
                    onClick={() => openEditStagedFile(entry)}
                  >
                    <Pencil size={14} />
                  </button>
                  <button
                    type="button"
                    className="vn-icon-btn"
                    aria-label={`Remove ${entry.displayName || entry.file.name}`}
                    title="Remove file"
                    onClick={() => removeStagedFile(entry.id)}
                  >
                    <X size={14} />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    )}
    <form className="vn-composer vn-composer-floating" onSubmit={(event) => { setShowEmojiPicker(false); setShowAttachHub(false); if (selectedChat?.conversation_id != null) draftsByChatRef.current[selectedChat.conversation_id] = ""; onSendMessage(event); }} style={{ position: "relative" }}>
      {replyingTo && <div className="vn-reply-preview"><div><span className="vn-reply-preview-label"><Reply size={13} /> Replying to {replyingTo.sender_name || "message"}</span><p>{replyingTo.content || (replyingTo.message_type === "voice" ? "Voice message" : "Attachment")}</p></div><button type="button" className="vn-icon-btn" onClick={onCancelReply} aria-label="Cancel reply" title="Cancel reply"><X size={16} /></button></div>}
      {recording ? <div className="vn-recording-state"><span className={`vn-recording-dot${recordingPaused ? " is-paused" : ""}`} /> {recordingPaused ? "Paused" : "Recording"} {formatDuration(recordingSeconds)}<button type="button" className="vn-icon-btn" onClick={cancelRecording} aria-label="Cancel recording" title="Discard recording"><Trash2 size={17} /></button><button type="button" className="vn-icon-btn" onClick={toggleRecordingPause} aria-label={recordingPaused ? "Resume recording" : "Pause recording"} title={recordingPaused ? "Resume recording" : "Pause recording"}>{recordingPaused ? <Play size={17} /> : <Pause size={17} />}</button><button type="button" className="vn-btn vn-btn-primary" onClick={finishRecording} aria-label="Send voice message" title="Send voice message"><Send size={16} /></button></div> : <>
        <input ref={fileInputRef} type="file" multiple accept={fileAcceptFilter || undefined} hidden onChange={(e) => { const list = e.target.files; if (list?.length === 1) stageDroppedFiles(list); else if (list?.length > 1) stageDroppedFiles(list); e.target.value = ""; }} />
        <span ref={attachHubWrapRef} style={{ position: "relative", display: "inline-flex" }}>
          <button type="button" className="vn-icon-btn vn-attach-btn" onClick={() => { setShowEmojiPicker(false); setShowAttachHub((open) => !open); }} disabled={uploadingAttachment || sending} aria-label="Open attachment hub" aria-expanded={showAttachHub} title="Attach files"><Paperclip size={19} /></button>
          {showAttachHub && (
            <div className="vn-attach-hub-popover" role="menu" aria-label="Attachment options">
              <button type="button" role="menuitem" className="vn-attach-hub-item" onClick={() => openFilePickerWithAccept("image/jpeg,image/png,image/webp,image/gif,image/bmp,image/avif,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.gif,.bmp,.avif,.heic,.heif")}>
                <span className="vn-attach-hub-icon" style={{ background: "rgba(139,92,246,0.18)", color: "#a78bfa" }}><ImageIcon size={18} /></span>
                <span><strong>Photos</strong><small>JPG, PNG, WebP, GIF, BMP, AVIF, HEIC</small></span>
              </button>
              <button type="button" role="menuitem" className="vn-attach-hub-item" onClick={() => openFilePickerWithAccept("video/mp4,video/webm")}>
                <span className="vn-attach-hub-icon" style={{ background: "rgba(236,72,153,0.18)", color: "#f472b6" }}><Film size={18} /></span>
                <span><strong>Videos</strong><small>MP4, WebM with trim editor</small></span>
              </button>
              <button type="button" role="menuitem" className="vn-attach-hub-item" onClick={() => openFilePickerWithAccept(".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip")}>
                <span className="vn-attach-hub-icon" style={{ background: "rgba(34,211,238,0.16)", color: "#22d3ee" }}><FileText size={18} /></span>
                <span><strong>Documents</strong><small>PDF, Word, Excel, PPT, TXT</small></span>
              </button>
              <button type="button" role="menuitem" className="vn-attach-hub-item" onClick={() => { setShowAttachHub(false); setShowCameraModal(true); }}>
                <span className="vn-attach-hub-icon" style={{ background: "rgba(245,158,11,0.18)", color: "#fbbf24" }}><Camera size={18} /></span>
                <span><strong>Camera</strong><small>Take photo or record video</small></span>
              </button>
              <button type="button" role="menuitem" className="vn-attach-hub-item" onClick={() => openFilePickerWithAccept("audio/mpeg,audio/mp4,audio/wav,audio/ogg,audio/webm,audio/aac")}>
                <span className="vn-attach-hub-icon" style={{ background: "rgba(16,185,129,0.18)", color: "#34d399" }}><Music size={18} /></span>
                <span><strong>Audio</strong><small>MP3, M4A, WAV, OGG, AAC</small></span>
              </button>
            </div>
          )}
        </span>
        <button type="button" className="vn-icon-btn" onClick={() => setShowCameraModal(true)} disabled={uploadingAttachment || sending} aria-label="Open camera" title="Camera photo or video"><Camera size={19} /></button>
        <span ref={emojiPickerWrapRef} style={{ position: "relative", display: "inline-flex" }}>
          <button type="button" className="vn-icon-btn vn-emoji-btn" onClick={() => { setShowAttachHub(false); setShowEmojiPicker((open) => !open); }} disabled={uploadingAttachment || sending} aria-label="Choose an emoji" title="Choose an emoji"><Smile size={19} /></button>
          {showEmojiPicker && (
            <div className="vn-emoji-picker-popover" onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} style={{ position: "absolute", left: 0, bottom: "calc(100% + 12px)", zIndex: 1200, pointerEvents: "auto", maxWidth: "calc(100vw - 24px)" }}>
              <Suspense fallback={<div style={{ width: 320, height: 120, display: "grid", placeItems: "center", fontSize: 12.5, background: "var(--bg-surface)", borderRadius: 12, border: "1px solid var(--border-subtle)" }}>Loading emojis…</div>}>
                <EmojiPicker onEmojiClick={(emojiData) => { const chosen = emojiData?.emoji; if (chosen) onMessageInputChange(`${messageInput}${chosen}`); }} categories={VAYNORA_EMOJI_CATEGORIES} searchPlaceholder="Search emojis or country flags..." lazyLoadEmojis previewConfig={{ showPreview: false }} width={320} height={400} />
              </Suspense>
            </div>
          )}
        </span>
        <textarea
          ref={composerTextareaRef}
          rows={1}
          className="vn-composer-textarea"
          placeholder={`Message ${selectedChat.name}...`}
          aria-label="Write your message"
          value={messageInput}
          onChange={(e) => {
            onMessageInputChange(e.target.value);
            if (selectedChat?.conversation_id != null) {
              draftsByChatRef.current[selectedChat.conversation_id] = e.target.value;
            }
            const el = e.target;
            el.style.height = "auto";
            el.style.height = `${Math.min(140, el.scrollHeight)}px`;
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (messageInput.trim() && !sending) {
                setShowEmojiPicker(false);
                setShowAttachHub(false);
                if (selectedChat?.conversation_id != null) draftsByChatRef.current[selectedChat.conversation_id] = "";
                onSendMessage(e);
              }
            }
          }}
          onPaste={(e) => {
            const pastedFiles = e.clipboardData?.files;
            if (pastedFiles && pastedFiles.length > 0) {
              e.preventDefault();
              stageDroppedFiles(pastedFiles);
            }
          }}
        />
        {messageInput.trim() ? <button type="submit" className="vn-btn vn-btn-primary vn-send-btn" aria-label="Send message" disabled={sending}><Send size={16} /></button> : <button type="button" className="vn-btn vn-btn-primary vn-send-btn" onClick={startRecording} disabled={uploadingAttachment} aria-label="Record voice message" title="Record voice message"><Mic size={17} /></button>}
      </>}
      {uploadingAttachment && <span className="vn-uploading-label">Uploading…</span>}
    </form>
    {studioFile && <FileStudio file={studioFile} onClose={() => setStudioFile(null)} onSend={async (preparedFile, options) => { if (onSendPreparedAttachment) await onSendPreparedAttachment(preparedFile, options); else if (onAttachmentSelected) await onAttachmentSelected(preparedFile); else throw new Error("Attachment upload is not connected."); }} sending={uploadingAttachment} />}
    <CameraCaptureModal open={showCameraModal} onClose={() => setShowCameraModal(false)} sending={uploadingAttachment} onSendFile={async (captured) => { if (onSendPreparedAttachment) await onSendPreparedAttachment(captured, {}); else if (onAttachmentSelected) await onAttachmentSelected(captured); }} />
    <ConfirmDialog
      open={clearChatOpen}
      title="Clear chat for you?"
      message="This will hide all current messages in this conversation strictly from YOUR chat view. Other participants, attachments, group membership, and server records remain intact."
      confirmLabel={clearingChat ? "Clearing…" : "Clear Chat"}
      danger
      loading={clearingChat}
      onConfirm={confirmClearActiveChat}
      onCancel={() => setClearChatOpen(false)}
    />
    <PinnedMessagesModal
      open={pinnedModalOpen}
      items={pinnedItems}
      loading={pinnedLoading}
      error={pinnedError}
      conversationId={activeConversationId}
      onClose={() => setPinnedModalOpen(false)}
      onJumpToMessage={onJumpToMessage}
      onUnpin={handleUnpinFromModal}
    />
    <SavedMessagesModal
      open={savedModalOpen}
      items={scopedSavedItems}
      conversationId={activeConversationId}
      onClose={() => setSavedModalOpen(false)}
      onJumpToMessage={onJumpToMessage}
      onUnsave={onSave}
    />
    {editingStagedEntry && (
      <AttachmentEditorModal
        key={editingStagedEntry.id}
        entry={editingStagedEntry}
        allowOneTime={selectedChat?.type === "personal"}
        onCancel={() => setEditingStagedId(null)}
        onSave={applyEditedStagedFile}
      />
    )}
    {selectedChat.type === "group" && (
      <GroupManagementModal
        open={groupManageOpen}
        groupId={activeConversationId}
        onClose={() => setGroupManageOpen(false)}
        onLeftOrDeleted={() => {
          setGroupManageOpen(false);
          onMobileBack?.();
        }}
      />
    )}
    <PersonalChatPasswordModal
      open={lockSetupOpen}
      mode="setup"
      onClose={() => setLockSetupOpen(false)}
      onSuccess={async () => {
        try {
          await API.post(`/lock-vault/conversations/${activeConversationId}/lock`, { is_locked: true });
          window.dispatchEvent(new CustomEvent("vaynora:lock-vault-updated"));
          onMobileBack?.();
        } catch {
          // Handled inside modal/vault
        }
      }}
    />
    <ChatBackgroundModal
      open={chatBgModalOpen}
      conversationId={activeConversationId}
      conversationName={selectedChat?.name}
      initialBackground={effectiveChatBg}
      initialPreviewUrl={effectiveBgImageUrl || effectiveChatBg?.imageDataUrl || ""}
      onClose={() => setChatBgModalOpen(false)}
      onSaved={async (savedPref) => {
        if (!activeConversationId) return;
        if (savedPref.mode === "default") {
          removeStoredConversationBg(currentUserId, activeConversationId);
          if (convBgBlobRef.current) {
            URL.revokeObjectURL(convBgBlobRef.current);
            convBgBlobRef.current = "";
          }
          setConvBgState({ convId: activeConversationId, pref: savedPref, imageObjectUrl: "" });
          return;
        }
        saveStoredConversationBg(savedPref, currentUserId, activeConversationId);
        if (savedPref.mode === "custom" && savedPref.imageUrl) {
          try {
            const imgRes = await API.get(savedPref.imageUrl, { responseType: "blob" });
            const objUrl = URL.createObjectURL(imgRes.data);
            if (convBgBlobRef.current && convBgBlobRef.current !== objUrl) {
              URL.revokeObjectURL(convBgBlobRef.current);
            }
            convBgBlobRef.current = objUrl;
            setConvBgState({ convId: activeConversationId, pref: savedPref, imageObjectUrl: objUrl });
          } catch {
            setConvBgState({ convId: activeConversationId, pref: savedPref, imageObjectUrl: "" });
          }
        } else {
          if (convBgBlobRef.current) {
            URL.revokeObjectURL(convBgBlobRef.current);
            convBgBlobRef.current = "";
          }
          setConvBgState({ convId: activeConversationId, pref: savedPref, imageObjectUrl: "" });
        }
      }}
    />
    <ConfirmDialog
      open={blockConfirmOpen}
      title={`Block ${selectedChat?.name || "this contact"}?`}
      message="They will not be able to send you messages or call you. Your existing chat history will be preserved."
      confirmLabel="Block Contact"
      danger
      loading={blockState.busy}
      onConfirm={handleToggleBlockConfirm}
      onCancel={() => setBlockConfirmOpen(false)}
    />
  </main>;
}
export default ChatWindow;
