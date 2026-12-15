import { Check, Search, Users } from "lucide-react";
import Modal from "../ui/Modal";
import Avatar from "../ui/Avatar";
import Button from "../ui/Button";
import EmptyState from "../ui/EmptyState";
import { SkeletonList } from "../ui/Skeleton";

function CreateGroupModal({
  open,
  onClose,
  groupName,
  onGroupNameChange,
  contactSearch,
  onContactSearchChange,
  contacts,
  contactsLoading,
  selectedMembers,
  onToggleMember,
  groupLoading,
  onSubmit,
}) {
  const filtered = contacts.filter((contact) =>
    `${contact.full_name || ""} ${contact.email || ""}`
      .toLowerCase()
      .includes(contactSearch.toLowerCase())
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Create New Group"
      subtitle="Bring people together in a shared group channel."
      titleId="vn-create-group-title"
    >
      <form onSubmit={onSubmit} className="vn-modal-form">
        <label className="vn-field-label" htmlFor="vn-group-name-input">
          Group name
        </label>
        <input
          id="vn-group-name-input"
          className="vn-auth-input"
          type="text"
          placeholder="e.g. VAYNORA Engineering"
          value={groupName}
          maxLength={80}
          onChange={(e) => onGroupNameChange(e.target.value)}
          autoFocus
        />

        <label className="vn-field-label" htmlFor="vn-group-contact-search">
          Select members ({selectedMembers.length})
        </label>

        <div className="vn-modal-search">
          <Search size={16} aria-hidden="true" />
          <input
            id="vn-group-contact-search"
            type="text"
            placeholder="Search contacts by name or email..."
            value={contactSearch}
            onChange={(e) => onContactSearchChange(e.target.value)}
          />
        </div>

        <div className="vn-modal-contact-list">
          {contactsLoading ? (
            <SkeletonList rows={4} />
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No contacts found"
              description="Try a different search term."
            />
          ) : (
            filtered.map((contact) => {
              const id = Number(contact.id);
              const isSelected = selectedMembers.includes(id);
              return (
                <button
                  type="button"
                  key={contact.id}
                  className={`vn-modal-contact-item ${isSelected ? "selected" : ""}`}
                  onClick={() => onToggleMember(id)}
                >
                  <Avatar
                    name={contact.full_name}
                    src={contact.profile_picture}
                    size={38}
                  />
                  <div className="vn-modal-contact-info">
                    <strong>{contact.full_name}</strong>
                    <small>{contact.email}</small>
                  </div>
                  <span className="vn-check-circle" aria-hidden="true">
                    {isSelected && <Check size={14} />}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="vn-modal-footer-actions">
          <Button variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            size="sm"
            disabled={
              groupLoading ||
              contactsLoading ||
              !groupName.trim() ||
              selectedMembers.length === 0
            }
          >
            {groupLoading ? "Creating..." : "Create Group"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export default CreateGroupModal;
