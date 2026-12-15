import { UserMinus, UserPlus, X } from "lucide-react";
import Avatar from "../ui/Avatar";
import { SkeletonList } from "../ui/Skeleton";
import { formatLastSeen } from "../../utils/chatHelpers";

function DetailsPanel({
  selectedChat,
  currentUserId,
  presenceByUser = {},
  groupMembers,
  membersLoading,
  onClose,
  onOpenAddMembers,
  onRequestRemoveMember,
}) {
  if (!selectedChat) return null;

  const isGroup = selectedChat.type === "group";
  const currentUserIsAdmin = groupMembers.some(
    (member) =>
      Number(member.id) === Number(currentUserId) && member.role === "admin"
  );

  const createdLabel = selectedChat.created_at
    ? new Date(selectedChat.created_at).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "—";

  const personalPresenceText = formatLastSeen(
    selectedChat.otherUser?.is_online,
    selectedChat.otherUser?.last_seen_at
  );

  return (
    <aside className="vn-details-panel" aria-label="Conversation details">
      <div className="vn-details-header">
        <span>DETAILS</span>
        <button
          type="button"
          className="vn-icon-btn"
          aria-label="Close details"
          onClick={onClose}
        >
          <X size={17} />
        </button>
      </div>

      <div className="vn-details-profile">
        <div className="vn-avatar-wrap">
          <Avatar
            name={selectedChat.name}
            src={selectedChat.otherUser?.profile_picture}
            size={68}
          />
          {!isGroup && selectedChat.otherUser?.is_online && (
            <span className="vn-presence-dot online" aria-label="Online" />
          )}
        </div>
        <h2>{selectedChat.name}</h2>
        <p>
          {isGroup
            ? `Group conversation · ${groupMembers.length || selectedChat.participants?.length || 0} members`
            : selectedChat.otherUser?.email || "Personal conversation"}
        </p>
        {!isGroup && (
          <small
            className={`vn-details-presence ${
              selectedChat.otherUser?.is_online ? "online" : ""
            }`}
          >
            {personalPresenceText}
          </small>
        )}
      </div>

      <div className="vn-details-section">
        <h3>CONVERSATION INFO</h3>
        <div className="vn-meta-list">
          <div className="vn-meta-row">
            <span>Type</span>
            <strong>{isGroup ? "Group" : "Personal"}</strong>
          </div>
          <div className="vn-meta-row">
            <span>Created</span>
            <strong>{createdLabel}</strong>
          </div>
        </div>
      </div>

      {isGroup && (
        <div className="vn-details-section">
          <div className="vn-members-header">
            <h3>MEMBERS ({groupMembers.length})</h3>
            {currentUserIsAdmin && (
              <button
                type="button"
                className="vn-text-action"
                onClick={onOpenAddMembers}
              >
                <UserPlus size={14} />
                <span>Add</span>
              </button>
            )}
          </div>

          {membersLoading ? (
            <SkeletonList rows={3} />
          ) : (
            <div className="vn-member-list">
              {groupMembers.map((member) => {
                const isAdmin = member.role === "admin";
                const isSelf = Number(member.id) === Number(currentUserId);
                const livePresence = presenceByUser[member.id];
                const isMemberOnline = livePresence?.is_online ?? false;

                return (
                  <div className="vn-member-row" key={member.id}>
                    <div className="vn-avatar-wrap">
                      <Avatar
                        name={member.full_name}
                        src={member.profile_picture}
                        size={34}
                      />
                      {isMemberOnline && (
                        <span
                          className="vn-presence-dot vn-presence-dot--sm online"
                          aria-label="Online"
                        />
                      )}
                    </div>
                    <div className="vn-member-info">
                      <strong>
                        {member.full_name}
                        {isSelf ? " (You)" : ""}
                      </strong>
                      <small>
                        {isAdmin ? "Group Admin" : "Member"}
                        {isMemberOnline ? " · Online" : ""}
                      </small>
                    </div>

                    {currentUserIsAdmin && !isAdmin && !isSelf && (
                      <button
                        type="button"
                        className="vn-icon-btn vn-icon-btn--danger"
                        title={`Remove ${member.full_name}`}
                        aria-label={`Remove ${member.full_name}`}
                        onClick={() => onRequestRemoveMember(member)}
                      >
                        <UserMinus size={15} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}

export default DetailsPanel;
