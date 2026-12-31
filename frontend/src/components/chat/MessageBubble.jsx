import { useEffect, useRef, useState } from "react";
import {
  Activity,
  Bell,
  Bookmark,
  Check,
  CheckCheck,
  CheckSquare,
  Clock3,
  Copy,
  EyeOff,
  Forward,
  Info,
  Languages,
  MessageSquareLock,
  MoreHorizontal,
  Pencil,
  Pin,
  Reply,
  SmilePlus,
  Trash2,
  X,
} from "lucide-react";
import EmojiPicker from "emoji-picker-react";
import { VAYNORA_EMOJI_CATEGORIES } from "../../utils/emojiConfig";
import { formatMessageTime } from "../../utils/chatHelpers";
import { parseMessageLinks } from "../../utils/linkify";
import "./MessageBubble.css";

function renderMessageWithLinks(text) {
  const segments = parseMessageLinks(text);
  if (!segments.length) return text;
  return segments.map((seg, idx) =>
    seg.type === "link" ? (
      <a
        key={idx}
        href={seg.href}
        target="_blank"
        rel="noopener noreferrer"
        className="vn-message-link"
        onClick={(event) => event.stopPropagation()}
      >
        {seg.value}
      </a>
    ) : (
      seg.value
    )
  );
}

const REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
const EMOJI_ONLY_REGEX = /^(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|\uFE0F|\u200D|\p{Regional_Indicator}{2}|\s){1,18}$/u;
function isEmojiOnlyText(text) {
  if (typeof text !== "string") return false;
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 18) return false;
  return EMOJI_ONLY_REGEX.test(trimmed) && !/[A-Za-z0-9]/.test(trimmed);
}
const TRANSLATION_LANGUAGES = [
  { code: "en", label: "English" },
  { code: "hi", label: "Hindi" },
  { code: "ta", label: "Tamil" },
  { code: "te", label: "Telugu" },
  { code: "ml", label: "Malayalam" },
];
const FileIconFallback = () => <span className="vn-attachment-icon">▤</span>;
const formatBytes = (bytes = 0) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

function MessageBubble({
  item,
  isMine,
  isGroup,
  isEditing,
  editText,
  updating,
  onEditTextChange,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onRequestDelete,
  onDeleteForMe,
  onReply,
  onPrivateReply,
  onReact,
  onForward,
  onPin,
  onSave,
  onRemindMe,
  onCreateTask,
  onCopy,
  onMessageInfo,
  onMessageActivity,
  onTranslate,
  onDownloadAttachment,
  messageKey,
  activeMenuState,
  onActiveMenuChange,
}) {
  const [localActivePanel, setLocalActivePanel] = useState(null);
  const [showFullEmojiPicker, setShowFullEmojiPicker] = useState(false);
  const [showTranslateMenu, setShowTranslateMenu] = useState(false);
  const [translationState, setTranslationState] = useState({
    loading: false,
    text: "",
    langName: "",
    error: "",
  });
  const [mobileActionsOpen, setMobileActionsOpen] = useState(false);
  const [voiceUrl, setVoiceUrl] = useState(null);
  const [mediaUrl, setMediaUrl] = useState(null);
  const [mediaOpen, setMediaOpen] = useState(false);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [mediaError, setMediaError] = useState("");
  const bubbleRef = useRef(null);
  const resolvedKey = messageKey ?? item?.id ?? item?.client_message_id ?? "pending";
  const menuId = `message-menu-${resolvedKey}`;
  const isControlledMenu = typeof onActiveMenuChange === "function";
  const activePanel = isControlledMenu
    ? activeMenuState?.key === resolvedKey
      ? activeMenuState.panel
      : null
    : localActivePanel;
  const setPanel = (panel) => {
    if (isControlledMenu) {
      onActiveMenuChange(panel ? { key: resolvedKey, panel } : null);
    } else {
      setLocalActivePanel(panel);
    }
  };

  useEffect(() => () => { if (voiceUrl) URL.revokeObjectURL(voiceUrl); }, [voiceUrl]);

  const attachment = item?.attachment;
  const attachmentMime = String(attachment?.mime_type || attachment?.mimetype || "").toLowerCase();
  const attachmentName = String(attachment?.name || attachment?.filename || "");
  const isImageAttachment = attachmentMime.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp|avif)$/i.test(attachmentName);
  const isVideoAttachment = attachmentMime.startsWith("video/") || /\.(mp4|webm|mov|m4v|ogv)$/i.test(attachmentName);
  const isVisualAttachment = Boolean(attachment && (isImageAttachment || isVideoAttachment));
  const isEmojiOnly = Boolean(
    !isEditing && !item?.attachment && isEmojiOnlyText(item?.content)
  );

  useEffect(() => {
    let cancelled = false;
    let createdUrl = null;
    if (!isVisualAttachment || !item?.id || !item?.conversation_id || typeof onDownloadAttachment !== "function") {
      return undefined;
    }
    let activeFetch = true;
    Promise.resolve()
      .then(() => {
        if (!cancelled && activeFetch) {
          setMediaLoading(true);
          setMediaError("");
        }
        return onDownloadAttachment(item, true);
      })
      .then((url) => {
        if (cancelled) {
          if (url) URL.revokeObjectURL(url);
          return;
        }
        if (url) {
          createdUrl = url;
          setMediaUrl(url);
        } else {
          setMediaError("Preview could not be loaded.");
        }
      })
      .catch(() => {
        if (!cancelled) setMediaError("Preview could not be loaded.");
      })
      .finally(() => {
        if (!cancelled) setMediaLoading(false);
      });
    return () => {
      cancelled = true;
      activeFetch = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [item, isVisualAttachment, onDownloadAttachment]);

  useEffect(() => {
    if (!mediaOpen) return undefined;
    const onKey = (event) => { if (event.key === "Escape") setMediaOpen(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mediaOpen]);

  const time = formatMessageTime(item?.created_at);
  const isPending =
    item?.deliveryState === "sending" ||
    item?.deliveryState === "queued";
  const canModify = Boolean(isMine && !isPending && item?.id != null);
  const readBy = Array.isArray(item?.read_by) ? item.read_by : [];
  const deliveryStatus = item?.delivery_status || "sent";
  const latestRead = readBy.length ? readBy[readBy.length - 1] : null;
  const readTimeLabel = latestRead?.read_at
    ? formatMessageTime(latestRead.read_at)
    : "";

  const receiptTooltip = readBy.length
    ? readBy
        .map(
          (receipt) =>
            `${receipt.full_name || "Read"} at ${formatMessageTime(receipt.read_at)}`
        )
        .join(", ")
    : deliveryStatus === "delivered"
      ? "Delivered"
      : "Sent";

  useEffect(() => {
    if (!activePanel) return undefined;

    const handlePointerDown = (event) => {
      if (!bubbleRef.current?.contains(event.target)) {
        if (isControlledMenu) {
          onActiveMenuChange(null);
        } else {
          setLocalActivePanel(null);
        }
        setShowFullEmojiPicker(false);
        setShowTranslateMenu(false);
        setMobileActionsOpen(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        if (isControlledMenu) {
          onActiveMenuChange(null);
        } else {
          setLocalActivePanel(null);
        }
        setShowFullEmojiPicker(false);
        setShowTranslateMenu(false);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [activePanel, isControlledMenu, onActiveMenuChange]);

  const closePanels = () => {
    setPanel(null);
    setShowFullEmojiPicker(false);
    setShowTranslateMenu(false);
    setMobileActionsOpen(false);
  };

  const handleTranslateSelect = async (lang) => {
    if (!onTranslate || !item?.id) return;
    closePanels();
    setTranslationState({ loading: true, text: "", langName: lang.label, error: "" });
    try {
      const result = await onTranslate(item, lang.code);
      if (result?.translated_text) {
        setTranslationState({
          loading: false,
          text: result.translated_text,
          langName: result.target_language_name || lang.label,
          error: "",
        });
      } else {
        setTranslationState({
          loading: false,
          text: "",
          langName: lang.label,
          error: "Translation returned empty text.",
        });
      }
    } catch (err) {
      setTranslationState({
        loading: false,
        text: "",
        langName: lang.label,
        error: err?.message || "Translation service unavailable.",
      });
    }
  };

  const runAction = (callback, ...args) => {
    if (callback) callback(...args);
    closePanels();
  };

  const handleCopy = async () => {
    try {
      if (onCopy) {
        await onCopy(item);
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(item?.content || "");
      }
    } catch (error) {
      console.error("Unable to copy message:", error);
    } finally {
      closePanels();
    }
  };

  const togglePanel = (panel) => {
    setShowFullEmojiPicker(false);
    setPanel(activePanel === panel ? null : panel);
  };

  return (
    <div
      className={`vn-message-row ${isMine ? "sent" : "received"}${activePanel ? " has-open-row" : ""}`}
      onContextMenu={(event) => {
        event.preventDefault();
        setMobileActionsOpen(true);
        setPanel("menu");
      }}
    >
      <article
        id={item?.id != null ? `vn-msg-${item.id}` : undefined}
        ref={bubbleRef}
        className={[
          "vn-message-bubble",
          isVisualAttachment && !isEditing ? "is-media-bubble" : "",
          isEmojiOnly ? "is-emoji-only" : "",
          activePanel ? "has-open-panel" : "",
          mobileActionsOpen ? "mobile-actions-open" : "",
          item?.is_pinned ? "is-pinned" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        aria-label={isMine ? "Your message" : "Received message"}
        onClick={(event) => {
          // On touch devices, tap the message body to reveal its action dock.
          // Taps on buttons, menus, and reaction controls keep their own behavior.
          if (window.matchMedia("(hover: none), (max-width: 700px)").matches) {
            if (event.target.closest("button, .vn-message-context-menu, .vn-message-reaction-popover")) return;
            setMobileActionsOpen((open) => !open);
          }
        }}
      >
        {!isMine && isGroup && item?.sender_name && (
          <span className="vn-message-sender">{item.sender_name}</span>
        )}

        {item?.forwarded_from_message_id && (
          <div className="vn-message-forwarded">
            <Forward size={12} />
            <span>Forwarded</span>
          </div>
        )}

        {item?.reply_to && (
          <div className="vn-message-reply-preview">
            <span className="vn-message-reply-accent" />
            <div className="vn-message-reply-copy">
              <strong>{item.reply_to.sender_name || "Reply"}</strong>
              <p>{item.reply_to.content || "Original message"}</p>
            </div>
          </div>
        )}

        {item?.is_pinned && (
          <div className="vn-message-pinned-label">
            <Pin size={11} />
            <span>Pinned message</span>
          </div>
        )}

        {item?.is_saved && (
          <div className="vn-message-saved-label">
            <Bookmark size={11} />
            <span>Saved</span>
          </div>
        )}

        {isEditing ? (
          <div className="vn-message-edit-box">
            <input
              type="text"
              aria-label="Edit message"
              value={editText}
              onChange={(event) => onEditTextChange?.(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") onCancelEdit?.();
                if (event.key === "Enter" && editText.trim() && !updating) {
                  event.preventDefault();
                  onSaveEdit?.(item.id);
                }
              }}
              autoFocus
            />
            <div className="vn-message-edit-actions">
              <button
                type="button"
                className="vn-message-edit-cancel"
                onClick={onCancelEdit}
              >
                Cancel
              </button>
              <button
                type="button"
                className="vn-message-edit-save"
                disabled={updating || !editText.trim()}
                onClick={() => onSaveEdit?.(item.id)}
              >
                {updating ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        ) : (
          <>
            {item?.attachment && (item.message_type === "file" || item.message_type === "voice" || isVisualAttachment) ? (
              <div className={`vn-attachment-card${isVisualAttachment ? " vn-visual-attachment-card" : ""}`}>
                {item.message_type === "voice" ? (
                  <div className="vn-voice-attachment">
                    <span className="vn-attachment-icon">♫</span>
                    <div className="vn-attachment-main">
                      <strong>Voice message</strong>
                      {voiceUrl ? <audio controls autoPlay preload="metadata" src={voiceUrl} /> : <button type="button" className="vn-attachment-download" onClick={async () => { const url = await onDownloadAttachment?.(item, true); if (url) setVoiceUrl(url); }}>Load voice message</button>}
                    </div>
                  </div>
                ) : isVisualAttachment ? (
                  <div className="vn-inline-media">
                    {mediaLoading && <div className="vn-inline-media-state">Loading preview…</div>}
                    {mediaError && <div className="vn-inline-media-state">{mediaError}</div>}
                    {mediaUrl && isImageAttachment && (
                      <button type="button" className="vn-inline-media-open" onClick={() => setMediaOpen(true)} aria-label={`Open image ${attachmentName}`}>
                        <img src={mediaUrl} alt={attachmentName || "Shared image"} loading="lazy" />
                      </button>
                    )}
                    {mediaUrl && isVideoAttachment && (
                      <video className="vn-inline-video" controls preload="metadata" src={mediaUrl} onClick={(event) => event.stopPropagation()}>
                        Your browser does not support video playback.
                      </video>
                    )}
                    {item.content && item.content.trim() && (
                      <div className="vn-inline-media-caption">
                        <p>{renderMessageWithLinks(item.content)}</p>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="vn-file-attachment">
                    <FileIconFallback />
                    <div className="vn-attachment-main"><strong>{item.attachment.name || "Attachment"}</strong><small>{formatBytes(item.attachment.size)} · {item.attachment.mime_type || "File"}</small></div>
                    <button type="button" className="vn-attachment-download" onClick={() => onDownloadAttachment?.(item)}>Download</button>
                  </div>
                )}
              </div>
            ) : item?.content ? <p className="vn-message-text">{renderMessageWithLinks(item.content)}</p> : null}

            {(translationState.loading || translationState.text || translationState.error) && (
              <div className="vn-message-translation" role="status">
                <div className="vn-message-translation-head">
                  <span>
                    {translationState.loading
                      ? `Translating to ${translationState.langName}…`
                      : translationState.error
                        ? `Translation failed (${translationState.langName})`
                        : `Translated · ${translationState.langName}`}
                  </span>
                  {!translationState.loading && (
                    <button
                      type="button"
                      onClick={() =>
                        setTranslationState({ loading: false, text: "", langName: "", error: "" })
                      }
                    >
                      Show original
                    </button>
                  )}
                </div>
                {translationState.text && <p className="vn-message-text">{renderMessageWithLinks(translationState.text)}</p>}
                {translationState.error && <small>{translationState.error}</small>}
              </div>
            )}

            {Array.isArray(item?.reactions) && item.reactions.length > 0 && (
              <div className="vn-message-reactions" aria-label="Message reactions">
                {item.reactions.map((reaction, index) => (
                  <button
                    key={`${reaction.emoji}-${index}`}
                    type="button"
                    className="vn-message-reaction-chip"
                    onClick={() => runAction(onReact, item, reaction.emoji)}
                    title={`React with ${reaction.emoji}`}
                  >
                    <span>{reaction.emoji}</span>
                    {reaction.count > 1 && <small>{reaction.count}</small>}
                  </button>
                ))}
              </div>
            )}

            <div className="vn-message-meta">
              {item?.updated_at && (
                <span className="vn-edited-tag">edited</span>
              )}
              <span className="vn-message-time">
                {item?.deliveryState === "queued"
                  ? "Queued"
                  : item?.deliveryState === "sending"
                    ? "Sending…"
                    : time}
              </span>
              {isMine && (
                <span
                  className={`vn-receipt-indicator vn-receipt--${
                    isPending ? "pending" : deliveryStatus
                  }`}
                  title={isPending ? "Pending" : receiptTooltip}
                  aria-label={isPending ? "Pending" : receiptTooltip}
                >
                  {isPending ? (
                    <Clock3 size={13} aria-hidden="true" />
                  ) : deliveryStatus === "read" ? (
                    <>
                      <CheckCheck size={14} aria-hidden="true" />
                      {readTimeLabel && (
                        <span className="vn-read-time">
                          Read {readTimeLabel}
                        </span>
                      )}
                    </>
                  ) : deliveryStatus === "delivered" ? (
                    <CheckCheck size={14} aria-hidden="true" />
                  ) : (
                    <Check size={14} aria-hidden="true" />
                  )}
                </span>
              )}
            </div>
          </>
        )}

        {!isEditing && (
          <>
            <div className="vn-message-action-dock" aria-label="Message actions">
              <button
                type="button"
                className="vn-message-action"
                title="Reply"
                aria-label="Reply"
                onClick={() => runAction(onReply, item)}
              >
                <Reply size={16} />
              </button>
              <button
                type="button"
                className={`vn-message-action ${activePanel === "reactions" ? "is-active" : ""}`}
                title="Add reaction"
                aria-label="Add reaction"
                aria-expanded={activePanel === "reactions"}
                onClick={() => togglePanel("reactions")}
              >
                <SmilePlus size={16} />
              </button>
              <button
                type="button"
                className={`vn-message-action ${activePanel === "menu" ? "is-active" : ""}`}
                title="More options"
                aria-label="More options"
                aria-expanded={activePanel === "menu"}
                aria-controls={menuId}
                onClick={() => togglePanel("menu")}
              >
                <MoreHorizontal size={17} />
              </button>
            </div>

            {activePanel === "reactions" && (
              <div className="vn-message-reaction-popover" role="group" aria-label="Choose a reaction">
                <span className="vn-message-popover-hint">React</span>
                <div className="vn-message-reaction-options">
                  {REACTIONS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => runAction(onReact, item, emoji)}
                      aria-label={`React ${emoji}`}
                    >
                      {emoji}
                    </button>
                  ))}
                  <button
                    type="button"
                    className={`vn-message-reaction-more ${showFullEmojiPicker ? "is-active" : ""}`}
                    onPointerDown={(event) => event.stopPropagation()}
                    onMouseDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.stopPropagation();
                      setShowFullEmojiPicker((open) => !open);
                    }}
                    aria-label="Open all emojis"
                    aria-expanded={showFullEmojiPicker}
                    title="More emojis"
                  >
                    <SmilePlus size={18} />
                  </button>
                </div>
                {showFullEmojiPicker && (
                  <div
                    className="vn-message-emoji-picker"
                    onPointerDown={(event) => event.stopPropagation()}
                    onMouseDown={(event) => event.stopPropagation()}
                    onClick={(event) => event.stopPropagation()}
                  >
                    <EmojiPicker
                      onEmojiClick={(emojiData) => {
                        const chosen = emojiData?.emoji;
                        if (chosen) runAction(onReact, item, chosen);
                      }}
                      categories={VAYNORA_EMOJI_CATEGORIES}
                      searchPlaceholder="Search emojis or country flags..."
                      lazyLoadEmojis={false}
                      width="100%"
                      height={380}
                      previewConfig={{ showPreview: false }}
                    />
                  </div>
                )}
              </div>
            )}

            {activePanel === "menu" && (
              <div
                id={menuId}
                className="vn-message-context-menu"
                role="menu"
                aria-label="Message options"
              >
                <div className="vn-message-menu-heading">Message options</div>
                <button type="button" role="menuitem" onClick={handleCopy}>
                  <Copy size={15} />
                  <span>Copy text</span>
                </button>
                <button type="button" role="menuitem" onClick={() => runAction(onForward, item)}>
                  <Forward size={15} />
                  <span>Forward</span>
                </button>
                <button type="button" role="menuitem" onClick={() => runAction(onPin, item)}>
                  <Pin size={15} />
                  <span>{item?.is_pinned ? "Unpin message" : "Pin message"}</span>
                </button>
                <button type="button" role="menuitem" onClick={() => runAction(onSave, item)}>
                  <Bookmark size={15} />
                  <span>{item?.is_saved ? "Remove saved" : "Save message"}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => setShowTranslateMenu((open) => !open)}
                >
                  <Languages size={15} />
                  <span>Translate</span>
                </button>
                {showTranslateMenu && (
                  <div className="vn-translate-lang-grid" role="group" aria-label="Select target language">
                    {TRANSLATION_LANGUAGES.map((lang) => (
                      <button
                        key={lang.code}
                        type="button"
                        onClick={() => handleTranslateSelect(lang)}
                      >
                        {lang.label}
                      </button>
                    ))}
                  </div>
                )}
                <button type="button" role="menuitem" onClick={() => runAction(onMessageInfo, item)}>
                  <Info size={15} />
                  <span>Message information</span>
                </button>
                {onMessageActivity && (
                  <button type="button" role="menuitem" onClick={() => runAction(onMessageActivity, item)}>
                    <Activity size={15} />
                    <span>Message activity</span>
                  </button>
                )}
                {!isMine && isGroup && onPrivateReply && (
                  <button type="button" role="menuitem" onClick={() => runAction(onPrivateReply, item)}>
                    <MessageSquareLock size={15} />
                    <span>Private reply</span>
                  </button>
                )}
                {onRemindMe && (
                  <button type="button" role="menuitem" onClick={() => runAction(onRemindMe, item)}>
                    <Bell size={15} />
                    <span>Remind me</span>
                  </button>
                )}
                {onCreateTask && (
                  <button type="button" role="menuitem" onClick={() => runAction(onCreateTask, item)}>
                    <CheckSquare size={15} />
                    <span>Create task</span>
                  </button>
                )}
                {onDeleteForMe && !isPending && item?.id != null && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => runAction(onDeleteForMe, item)}
                  >
                    <EyeOff size={15} />
                    <span>Delete for me</span>
                  </button>
                )}

                {canModify && (
                  <>
                    <div className="vn-message-menu-divider" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        closePanels();
                        onStartEdit?.(item);
                      }}
                    >
                      <Pencil size={15} />
                      <span>Edit message</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="is-danger"
                      onClick={() => {
                        closePanels();
                        onRequestDelete?.(item);
                      }}
                    >
                      <Trash2 size={15} />
                      <span>Delete for everyone</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="vn-message-menu-close"
                  onClick={closePanels}
                  aria-label="Close menu"
                >
                  <X size={13} />
                </button>
              </div>
            )}
          </>
        )}
        {mediaOpen && mediaUrl && (
          <div className="vn-media-lightbox" role="dialog" aria-modal="true" aria-label="Media preview" onClick={() => setMediaOpen(false)}>
            <div className="vn-media-lightbox-panel" onClick={(event) => event.stopPropagation()}>
              <div className="vn-media-lightbox-toolbar">
                <strong>{attachmentName || "Media preview"}</strong>
                <div className="vn-media-lightbox-actions">
                  <button type="button" title="Reply" aria-label="Reply" onClick={() => { setMediaOpen(false); runAction(onReply, item); }}><Reply size={17}/></button>
                  <button type="button" title="Forward" aria-label="Forward" onClick={() => runAction(onForward, item)}><Forward size={17}/></button>
                  <button type="button" title="Download" aria-label="Download" onClick={() => onDownloadAttachment?.(item)}><span>↓</span></button>
                  <button type="button" title="More options" aria-label="More options" onClick={() => { setMediaOpen(false); setPanel("menu"); }}><MoreHorizontal size={18}/></button>
                  <button type="button" title="Close preview" aria-label="Close preview" onClick={() => setMediaOpen(false)}><X size={18}/></button>
                </div>
              </div>
              <div className="vn-media-lightbox-content">
                {isImageAttachment ? <img src={mediaUrl} alt={attachmentName || "Shared image"} /> : <video src={mediaUrl} controls autoPlay />}
              </div>
              {item.content && <p className="vn-media-lightbox-caption">{item.content}</p>}
            </div>
          </div>
        )}
      </article>
    </div>
  );
}

export default MessageBubble;
