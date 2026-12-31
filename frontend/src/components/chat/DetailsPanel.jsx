import { useEffect, useMemo, useRef, useState } from "react";
import { UserMinus, UserPlus, X, Image as ImageIcon, FileText, Link2, Bookmark, Pin, Bell, BellOff, Timer, Search, Play, Archive, ArchiveRestore, Ban, Crown, Shield, ShieldOff, Settings } from "lucide-react";
import API from "../../api";
import { useToast } from "../../hooks/useToast";
import Avatar from "../ui/Avatar";
import ConfirmDialog from "../ui/ConfirmDialog";
import GroupManagementModal from "./GroupManagementModal";
import { SkeletonList } from "../ui/Skeleton";
import { formatLastSeen } from "../../utils/chatHelpers";
import MediaViewer from "./MediaViewer";
import "./DetailsPanel.css";

function DetailsPanel({ selectedChat, currentUserId, presenceByUser = {}, groupMembers = [], membersLoading, messages = [], savedMessages = [], onClose, onOpenAddMembers, onRequestRemoveMember, onDownloadAttachment, onForward, onReply, onSave, onPin, onJumpToMessage, onOpenSearchInChat, onRequestDeleteMessage, onArchiveChanged, onBlockStatusChanged }) {
  const toast = useToast();
  const [tab, setTab] = useState("media");
  const [urls, setUrls] = useState({});
  const urlsRef = useRef({});
  const [viewerItem, setViewerItem] = useState(null);
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [isArchivedLocal, setIsArchivedLocal] = useState(Boolean(selectedChat?.is_archived));
  const [blockState, setBlockState] = useState({ blocked_by_me: false, blocked_me: false, busy: false });
  const [blockConfirmOpen, setBlockConfirmOpen] = useState(false);
  const [groupManageOpen, setGroupManageOpen] = useState(false);
  const [groupMemberSearch, setGroupMemberSearch] = useState("");
  const [groupMeta, setGroupMeta] = useState({ created_by: null, members: [], is_owner: false, is_admin: false });
  const [groupConfirm, setGroupConfirm] = useState(null);
  const [chatSettings, setChatSettings] = useState({
    is_muted: false,
    disappearing_seconds: 0,
    can_edit_disappearing: true,
    loading: false,
    saving: false,
  });
  const activeConversationId = selectedChat?.conversation_id ?? selectedChat?.id ?? null;
  const otherUserId = selectedChat?.type === "personal" ? selectedChat?.otherUser?.id ?? null : null;

  useEffect(() => {
    const id = setTimeout(() => {
      setIsArchivedLocal(Boolean(selectedChat?.is_archived));
    }, 0);
    return () => clearTimeout(id);
  }, [activeConversationId, selectedChat?.is_archived]);

  useEffect(() => {
    if (!otherUserId) return undefined;
    let cancelled = false;
    const id = setTimeout(async () => {
      try {
        const res = await API.get(`/blocks/status/${otherUserId}`);
        if (!cancelled) {
          setBlockState({
            blocked_by_me: Boolean(res.data?.blocked_by_me),
            blocked_me: Boolean(res.data?.blocked_me),
            busy: false,
          });
        }
      } catch {
        // Leave default state on transient failure
      }
    }, 0);
    const onSync = (e) => {
      if (Number(e.detail?.peer_user_id) === Number(otherUserId)) {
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
      clearTimeout(id);
      window.removeEventListener("vaynora:block-status-changed", onSync);
    };
  }, [otherUserId]);

  const handleToggleArchive = async () => {
    if (!activeConversationId || archiveBusy) return;
    const nextArchived = !isArchivedLocal;
    setArchiveBusy(true);
    try {
      await API.patch(`/conversations/${activeConversationId}/archive`, {
        is_archived: nextArchived,
      });
      setIsArchivedLocal(nextArchived);
      onArchiveChanged?.(activeConversationId, nextArchived);
      toast.success(nextArchived ? "Chat moved to Archived Chats." : "Chat restored from Archive.");
    } catch (err) {
      toast.error(err.response?.data?.message || "Unable to update archive status.");
    } finally {
      setArchiveBusy(false);
    }
  };

  const handleConfirmBlockToggle = async () => {
    if (!otherUserId || blockState.busy) return;
    const shouldUnblock = blockState.blocked_by_me;
    setBlockState((prev) => ({ ...prev, busy: true }));
    try {
      if (shouldUnblock) {
        await API.delete(`/blocks/${otherUserId}`);
        setBlockState({ blocked_by_me: false, blocked_me: blockState.blocked_me, busy: false });
        onBlockStatusChanged?.(otherUserId, false);
        window.dispatchEvent(new CustomEvent("vaynora:block-status-changed", {
          detail: { peer_user_id: otherUserId, blocked_by_me: false },
        }));
        toast.success("Contact unblocked.");
      } else {
        await API.post("/blocks/", { user_id: otherUserId });
        setBlockState({ blocked_by_me: true, blocked_me: blockState.blocked_me, busy: false });
        onBlockStatusChanged?.(otherUserId, true);
        window.dispatchEvent(new CustomEvent("vaynora:block-status-changed", {
          detail: { peer_user_id: otherUserId, blocked_by_me: true },
        }));
        toast.success("Contact blocked.");
      }
      setBlockConfirmOpen(false);
    } catch (err) {
      setBlockState((prev) => ({ ...prev, busy: false }));
      toast.error(err.response?.data?.message || "Unable to update block status.");
    }
  };

  useEffect(() => {
    if (!activeConversationId) return undefined;
    let cancelled = false;
    const loadSettings = async () => {
      try {
        const res = await API.get(`/conversations/${activeConversationId}/settings`);
        if (cancelled) return;
        const s = res.data?.settings;
        if (s) {
          setChatSettings({
            is_muted: Boolean(s.is_muted),
            disappearing_seconds: Number(s.disappearing_seconds || 0),
            can_edit_disappearing: Boolean(s.can_edit_disappearing),
            loading: false,
            saving: false,
          });
        }
      } catch {
        if (!cancelled) setChatSettings((prev) => ({ ...prev, loading: false }));
      }
    };
    loadSettings();
    return () => {
      cancelled = true;
    };
  }, [activeConversationId]);

  const handleToggleMute = async () => {
    if (!activeConversationId || chatSettings.saving) return;
    const nextMuted = !chatSettings.is_muted;
    setChatSettings((prev) => ({ ...prev, saving: true }));
    try {
      const res = await API.patch(`/conversations/${activeConversationId}/settings`, {
        is_muted: nextMuted,
      });
      const s = res.data?.settings;
      setChatSettings((prev) => ({
        ...prev,
        is_muted: s ? Boolean(s.is_muted) : nextMuted,
        saving: false,
      }));
      toast.success(nextMuted ? "Notifications muted for this chat." : "Notifications enabled for this chat.");
    } catch (err) {
      setChatSettings((prev) => ({ ...prev, saving: false }));
      toast.error(err.response?.data?.message || "Unable to update notification setting.");
    }
  };

  const handleChangeDisappearing = async (seconds) => {
    if (!activeConversationId || chatSettings.saving) return;
    setChatSettings((prev) => ({ ...prev, saving: true }));
    try {
      const res = await API.patch(`/conversations/${activeConversationId}/settings`, {
        disappearing_seconds: Number(seconds),
      });
      const s = res.data?.settings;
      const applied = s ? Number(s.disappearing_seconds || 0) : Number(seconds);
      setChatSettings((prev) => ({
        ...prev,
        disappearing_seconds: applied,
        saving: false,
      }));
      toast.success(
        applied === 0
          ? "Disappearing messages turned off."
          : "Disappearing messages updated for new messages."
      );
    } catch (err) {
      setChatSettings((prev) => ({ ...prev, saving: false }));
      toast.error(err.response?.data?.message || "Unable to update disappearing messages.");
    }
  };
  const scopedMessages = useMemo(
    () =>
      messages.filter(
        (m) =>
          m &&
          (activeConversationId == null ||
            m.conversation_id == null ||
            Number(m.conversation_id) === Number(activeConversationId))
      ),
    [messages, activeConversationId]
  );
  const mediaItems = useMemo(
    () =>
      scopedMessages.filter((m) => {
        const mime = String(m?.attachment?.mime_type || "").toLowerCase();
        const name = String(m?.attachment?.name || "");
        return (
          Boolean(m?.attachment) &&
          (mime.startsWith("image/") ||
            mime.startsWith("video/") ||
            ["image", "video"].includes(m.message_type) ||
            /\.(png|jpe?g|gif|webp|bmp|avif|mp4|webm|mov|m4v|ogv)$/i.test(name))
        );
      }),
    [scopedMessages]
  );
  const fileItems = useMemo(
    () => scopedMessages.filter((m) => m?.attachment && !mediaItems.includes(m)),
    [scopedMessages, mediaItems]
  );
  const pinnedItems = useMemo(
    () => scopedMessages.filter((m) => Boolean(m?.is_pinned)),
    [scopedMessages]
  );
  const starredItems = useMemo(
    () =>
      Array.isArray(savedMessages) && savedMessages.length > 0
        ? savedMessages
        : scopedMessages
            .filter((m) => m?.is_saved || m?.is_starred)
            .map((m) => ({ saved_id: m.id, message: m })),
    [savedMessages, scopedMessages]
  );
  useEffect(() => {
    urlsRef.current = urls;
  }, [urls]);
  useEffect(() => {
    if (!selectedChat) return undefined;
    let alive = true;
    mediaItems.forEach(async (item) => {
      const id = item.id;
      const cacheKey = `${activeConversationId}:${id}`;
      if (!id || urlsRef.current[cacheKey]) return;
      try {
        const u = await onDownloadAttachment?.(item, true);
        if (alive && u) {
          urlsRef.current[cacheKey] = u;
          setUrls((prev) => ({ ...prev, [cacheKey]: u }));
        }
      } catch {
        // Ignore preview fetch failure for individual thumbnails
      }
    });
    return () => { alive = false; };
  }, [selectedChat, activeConversationId, mediaItems, onDownloadAttachment]);
  useEffect(() => {
    if (selectedChat?.type !== "group" || !activeConversationId) return undefined;
    let cancelled = false;
    API.get(`/groups/${activeConversationId}/manage`)
      .then((res) => {
        if (!cancelled && res.data?.success) {
          setGroupMeta({
            created_by: res.data.group?.created_by ?? null,
            members: res.data.members || [],
            is_owner: Boolean(res.data.permissions?.is_owner),
            is_admin: Boolean(res.data.permissions?.is_admin),
          });
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [selectedChat?.type, activeConversationId, groupMembers.length]);

  if (!selectedChat) return null;
  const isGroup = selectedChat.type === "group";

  const effectiveMembers = isGroup && groupMeta.members.length > 0 ? groupMeta.members : groupMembers;
  const currentUserIsOwner = Boolean(groupMeta.is_owner);
  const currentUserIsAdmin = currentUserIsOwner || Boolean(groupMeta.is_admin) || groupMembers.some(m => Number(m.id) === Number(currentUserId) && m.role === "admin");
  const filteredGroupMembers = effectiveMembers.filter((m) => {
    const q = groupMemberSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      (m.full_name || "").toLowerCase().includes(q) ||
      (m.email || "").toLowerCase().includes(q) ||
      (m.effective_role || m.role || "").toLowerCase().includes(q)
    );
  });

  const refreshGroupMeta = async () => {
    if (!isGroup || !activeConversationId) return;
    try {
      const res = await API.get(`/groups/${activeConversationId}/manage`);
      if (res.data?.success) {
        setGroupMeta({
          created_by: res.data.group?.created_by ?? null,
          members: res.data.members || [],
          is_owner: Boolean(res.data.permissions?.is_owner),
          is_admin: Boolean(res.data.permissions?.is_admin),
        });
      }
    } catch {
      // Ignore transient refresh error
    }
  };

  const requestMemberRoleChange = (member, newRole) => {
    setGroupConfirm({
      title: newRole === "admin" ? `Promote ${member.full_name} to Admin?` : `Demote ${member.full_name} to Member?`,
      message: newRole === "admin"
        ? `${member.full_name} will be able to manage group members and authorized settings.`
        : `${member.full_name} will become a regular group member.`,
      confirmLabel: newRole === "admin" ? "Promote" : "Demote",
      danger: false,
      onConfirm: async () => {
        setGroupConfirm(null);
        try {
          await API.patch(`/groups/${activeConversationId}/members/${member.id}/role`, { role: newRole });
          toast.success(`${member.full_name} is now ${newRole}.`);
          await refreshGroupMeta();
        } catch (err) {
          toast.error(err?.response?.data?.message || "Failed to update role.");
        }
      },
    });
  };
  const createdLabel = selectedChat.created_at ? new Date(selectedChat.created_at).toLocaleDateString(undefined,{month:"short",day:"numeric",year:"numeric"}) : "—";
  const personalPresenceText = formatLastSeen(selectedChat.otherUser?.is_online, selectedChat.otherUser?.last_seen_at);
  const links = scopedMessages.filter(m => /https?:\/\//i.test(m?.content || ""));
  const openViewer = async (item) => {
    setViewerItem(item);
    const cacheKey = `${activeConversationId}:${item.id}`;
    if (!urls[cacheKey]) {
      const u = await onDownloadAttachment?.(item, true);
      if (u) setUrls((prev) => ({ ...prev, [cacheKey]: u }));
    }
  };
  const selectedUrl = viewerItem ? urls[`${activeConversationId}:${viewerItem.id}`] : null;
  return <aside className="vn-details-panel vn-details-expanded" aria-label="Contact information">
    <div className="vn-details-header"><div><span>VAYNORA</span><h2>{isGroup ? "Group info" : "Contact info"}</h2></div><button type="button" className="vn-icon-btn" aria-label="Close details" onClick={onClose}><X size={18}/></button></div>
    <div className="vn-details-profile vn-details-profile-large"><div className="vn-avatar-wrap"><Avatar name={selectedChat.name} src={selectedChat.otherUser?.profile_picture} size={104}/>{!isGroup && selectedChat.otherUser?.is_online && <span className="vn-presence-dot online"/>}</div><h2>{selectedChat.name}</h2><p>{isGroup ? `Group conversation · ${groupMembers.length || selectedChat.participants?.length || 0} members` : selectedChat.otherUser?.email || "Personal conversation"}</p>{!isGroup && <small className={`vn-details-presence ${selectedChat.otherUser?.is_online ? "online" : ""}`}>{personalPresenceText}</small>}</div>
    {!isGroup && <section className="vn-details-section"><h3>CONTACT DETAILS</h3><div className="vn-profile-info-row"><span>Bio</span><strong>{selectedChat.otherUser?.bio || "No bio added yet."}</strong></div><div className="vn-profile-info-row"><span>Email</span><strong>{selectedChat.otherUser?.email || "Not available"}</strong></div>{(selectedChat.otherUser?.phone || selectedChat.otherUser?.phone_number) && <div className="vn-profile-info-row"><span>Phone</span><strong>{selectedChat.otherUser.phone || selectedChat.otherUser.phone_number}</strong></div>}</section>}
    <section className="vn-details-section vn-shared-section"><div className="vn-shared-heading"><h3>SHARED CONTENT</h3><span>{mediaItems.length + fileItems.length + links.length}</span></div><div className="vn-details-tabs"><button className={tab==="media"?"active":""} onClick={()=>setTab("media")}><ImageIcon size={15}/> Media <b>{mediaItems.length}</b></button><button className={tab==="links"?"active":""} onClick={()=>setTab("links")}><Link2 size={15}/> Links <b>{links.length}</b></button><button className={tab==="docs"?"active":""} onClick={()=>setTab("docs")}><FileText size={15}/> Docs <b>{fileItems.length}</b></button></div>
      {tab==="media" && <div className="vn-media-grid">{mediaItems.map(item=>{const key=`${activeConversationId}:${item.id}`;const mime=String(item.attachment?.mime_type||"");return <button key={item.id} className="vn-media-thumb" onClick={()=>openViewer(item)}>{urls[key] ? (mime.startsWith("video/") ? <video src={urls[key]} muted/> : <img src={urls[key]} alt={item.attachment?.name||"Shared image"}/>) : <span>Loading…</span>}{mime.startsWith("video/") && <i><Play size={16}/></i>}</button>;})}{!mediaItems.length && <p className="vn-details-empty">Photos and videos shared in this chat will appear here.</p>}</div>}
      {tab==="links" && <div className="vn-shared-list">{links.map(item=><a key={item.id} href={(item.content.match(/https?:\/\/[^\s]+/)||[])[0]} target="_blank" rel="noreferrer"><Link2 size={16}/><span>{item.content}</span></a>)}{!links.length&&<p className="vn-details-empty">No links shared yet.</p>}</div>}
      {tab==="docs" && <div className="vn-shared-list">{fileItems.map(item=><button key={item.id} onClick={()=>onDownloadAttachment?.(item)}><FileText size={17}/><span>{item.attachment?.name||"Attachment"}<small>{item.attachment?.mime_type||"File"}</small></span></button>)}{!fileItems.length&&<p className="vn-details-empty">No documents shared yet.</p>}</div>}
    </section>
    <section className="vn-details-section"><h3><Pin size={14}/> PINNED MESSAGES ({pinnedItems.length})</h3>{pinnedItems.length ? pinnedItems.map((m)=><div className="vn-starred-row" key={m.id} style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8}}><button type="button" onClick={()=>onJumpToMessage?.(m.conversation_id ?? activeConversationId, m.id)} style={{flex:1,minWidth:0,border:0,background:"transparent",color:"inherit",textAlign:"left",padding:0,cursor:"pointer",overflowWrap:"anywhere"}}>{m.content || m.attachment?.name || "Pinned attachment"}</button>{onPin && <button type="button" onClick={()=>onPin(m)} style={{border:0,background:"transparent",color:"var(--text-secondary)",fontSize:10,cursor:"pointer",flexShrink:0}}>Unpin</button>}</div>) : <p className="vn-details-empty">Pinned messages in this chat will appear here.</p>}</section>
    <section className="vn-details-section"><h3><Bookmark size={14}/> SAVED MESSAGES ({starredItems.length})</h3>{starredItems.length ? starredItems.map((entry)=>{const m=entry.message||entry;return <div className="vn-starred-row" key={entry.saved_id??m.id} style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8}}><button type="button" onClick={()=>onJumpToMessage?.(m.conversation_id, m.id)} style={{flex:1,minWidth:0,border:0,background:"transparent",color:"inherit",textAlign:"left",padding:0,cursor:"pointer",overflowWrap:"anywhere"}}>{m.content || m.attachment?.name || "Saved attachment"}</button>{onSave && <button type="button" onClick={()=>onSave(m)} style={{border:0,background:"transparent",color:"var(--text-secondary)",fontSize:10,cursor:"pointer",flexShrink:0}}>Remove</button>}</div>;}) : <p className="vn-details-empty">Saved messages will appear here.</p>}</section>
    <section className="vn-details-section vn-details-settings">
      <h3>CHAT SETTINGS</h3>
      <button type="button" disabled={chatSettings.saving} onClick={handleToggleMute}>
        {chatSettings.is_muted ? <BellOff size={17} /> : <Bell size={17} />}
        <span>
          Notifications
          <small>{chatSettings.is_muted ? "Muted for you" : "Enabled"}</small>
        </span>
      </button>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "8px 10px", borderRadius: 10, background: "var(--bg-surface-alt)", border: "1px solid var(--border-subtle)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
          <Timer size={17} />
          <div style={{ minWidth: 0 }}>
            <strong style={{ display: "block", fontSize: 13 }}>Disappearing messages</strong>
            <small style={{ color: "var(--text-secondary)", fontSize: 11.5 }}>
              {chatSettings.can_edit_disappearing ? "Applies to new messages" : "Admins only"}
            </small>
          </div>
        </div>
        <select
          aria-label="Disappearing messages duration"
          className="vn-auth-input"
          style={{ width: "auto", fontSize: 12, padding: "5px 8px" }}
          disabled={!chatSettings.can_edit_disappearing || chatSettings.saving}
          value={chatSettings.disappearing_seconds}
          onChange={(e) => handleChangeDisappearing(Number(e.target.value))}
        >
          <option value={0}>Off</option>
          <option value={86400}>24 hours</option>
          <option value={604800}>7 days</option>
          <option value={7776000}>90 days</option>
        </select>
      </div>
      <button type="button" onClick={() => onOpenSearchInChat?.()}>
        <Search size={17} />
        <span>
          Search in conversation
          <small>Find messages and media</small>
        </span>
      </button>
      <button type="button" disabled={archiveBusy} onClick={handleToggleArchive}>
        {isArchivedLocal ? <ArchiveRestore size={17} /> : <Archive size={17} />}
        <span>
          {isArchivedLocal ? "Unarchive chat" : "Archive chat"}
          <small>{isArchivedLocal ? "Restore to main inbox" : "Move to Archived Chats"}</small>
        </span>
      </button>
      {!isGroup && otherUserId && (
        <button
          type="button"
          disabled={blockState.busy}
          onClick={() => setBlockConfirmOpen(true)}
          style={{ color: blockState.blocked_by_me ? "var(--accent-cyan)" : "#f87171" }}
        >
          <Ban size={17} />
          <span>
            {blockState.blocked_by_me ? "Unblock contact" : "Block contact"}
            <small>
              {blockState.blocked_by_me
                ? "Blocked by you · click to unblock"
                : blockState.blocked_me
                  ? "This contact has blocked you"
                  : "Prevent messages and calls"}
            </small>
          </span>
        </button>
      )}
    </section>
    {blockConfirmOpen && (
      <ConfirmDialog
        open={blockConfirmOpen}
        title={blockState.blocked_by_me ? "Unblock Contact" : "Block Contact"}
        message={
          blockState.blocked_by_me
            ? `Unblock ${selectedChat.name}? They will be able to message and call you again.`
            : `Block ${selectedChat.name}? They will no longer be able to send you messages, start new chats, or call you. Existing chat history will be preserved.`
        }
        confirmLabel={blockState.blocked_by_me ? "Unblock" : "Block"}
        onConfirm={handleConfirmBlockToggle}
        onCancel={() => !blockState.busy && setBlockConfirmOpen(false)}
      />
    )}
    <section className="vn-details-section"><div className="vn-meta-row"><span>Type</span><strong>{isGroup?"Group":"Personal"}</strong></div><div className="vn-meta-row"><span>Created</span><strong>{createdLabel}</strong></div></section>
    {isGroup && (
      <section className="vn-details-section">
        <div className="vn-members-header" style={{ flexWrap: "wrap", gap: 6 }}>
          <h3>MEMBERS ({effectiveMembers.length})</h3>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            {currentUserIsAdmin && (
              <button type="button" className="vn-text-action" onClick={onOpenAddMembers}>
                <UserPlus size={14} /> Add
              </button>
            )}
            <button type="button" className="vn-text-action" onClick={() => setGroupManageOpen(true)}>
              <Settings size={14} /> {currentUserIsAdmin ? "Manage" : "Info"}
            </button>
          </div>
        </div>
        <div className="vn-search-box" style={{ marginBottom: 8 }}>
          <Search size={14} />
          <input
            type="text"
            value={groupMemberSearch}
            onChange={(e) => setGroupMemberSearch(e.target.value)}
            placeholder="Search members..."
            aria-label="Search group members"
          />
        </div>
        {membersLoading && !effectiveMembers.length ? (
          <SkeletonList rows={3} />
        ) : (
          <div className="vn-member-list" style={{ maxHeight: 280, overflowY: "auto", overflowX: "hidden", paddingRight: 4 }}>
            {filteredGroupMembers.map((member) => {
              const effRole = member.effective_role || (Number(member.id) === Number(groupMeta.created_by) ? "owner" : member.role);
              const isOwnerRow = effRole === "owner";
              const isAdminRow = effRole === "admin";
              const self = Number(member.id) === Number(currentUserId);
              const online = presenceByUser[member.id]?.is_online ?? false;
              return (
                <div className="vn-member-row" key={member.id}>
                  <Avatar name={member.full_name} src={member.profile_picture} size={36} />
                  <div className="vn-member-info" style={{ minWidth: 0 }}>
                    <strong>{member.full_name}{self ? " (You)" : ""}</strong>
                    <small style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                      {isOwnerRow ? <Crown size={11} color="#fbbf24" /> : isAdminRow ? <Shield size={11} color="var(--brand-soft)" /> : null}
                      {isOwnerRow ? "Owner" : isAdminRow ? "Admin" : "Member"}
                      {online ? " · Online" : ""}
                    </small>
                  </div>
                  {currentUserIsAdmin && !isOwnerRow && !self && (
                    <div style={{ display: "flex", gap: 3, flexShrink: 0 }}>
                      {!isAdminRow ? (
                        <button
                          type="button"
                          className="vn-icon-btn"
                          title={`Promote ${member.full_name} to Admin`}
                          aria-label={`Promote ${member.full_name} to Admin`}
                          onClick={() => requestMemberRoleChange(member, "admin")}
                        >
                          <Shield size={14} />
                        </button>
                      ) : currentUserIsOwner ? (
                        <button
                          type="button"
                          className="vn-icon-btn"
                          title={`Demote ${member.full_name} to Member`}
                          aria-label={`Demote ${member.full_name} to Member`}
                          onClick={() => requestMemberRoleChange(member, "member")}
                        >
                          <ShieldOff size={14} />
                        </button>
                      ) : null}
                      {(currentUserIsOwner || !isAdminRow) && (
                        <button
                          type="button"
                          className="vn-icon-btn vn-icon-btn--danger"
                          onClick={() => onRequestRemoveMember?.(member)}
                          title={`Remove ${member.full_name}`}
                          aria-label={`Remove ${member.full_name}`}
                        >
                          <UserMinus size={14} />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {!filteredGroupMembers.length && (
              <p className="vn-details-empty">No matching members found.</p>
            )}
          </div>
        )}
      </section>
    )}
    {isGroup && (
      <GroupManagementModal
        open={groupManageOpen}
        groupId={activeConversationId}
        onClose={() => setGroupManageOpen(false)}
        onGroupUpdated={() => refreshGroupMeta()}
        onLeftOrDeleted={() => {
          setGroupManageOpen(false);
          onClose?.();
        }}
      />
    )}
    {groupConfirm && (
      <ConfirmDialog
        open
        title={groupConfirm.title}
        message={groupConfirm.message}
        confirmLabel={groupConfirm.confirmLabel}
        danger={groupConfirm.danger}
        onConfirm={groupConfirm.onConfirm}
        onCancel={() => setGroupConfirm(null)}
      />
    )}
    {viewerItem && <MediaViewer item={viewerItem} url={selectedUrl} onClose={()=>setViewerItem(null)} onDownload={()=>onDownloadAttachment?.(viewerItem)} onForward={onForward} onReply={onReply} onSave={onSave} onDelete={onRequestDeleteMessage}/>}
  </aside>;
}
export default DetailsPanel;
