import { Check, Search, Users } from "lucide-react";
import Modal from "../ui/Modal";
import Avatar from "../ui/Avatar";
import Button from "../ui/Button";
import EmptyState from "../ui/EmptyState";

function AddGroupMembersModal({
  open,
  onClose,
  groupName,
  contacts,
  groupMembers,
  contactSearch,
  onContactSearchChange,
  addingMembers,
  onToggleAddMember,
  groupLoading,
  onConfirmAdd,
}) {
  const available = contacts.filter(
    (contact) =>
      !groupMembers.some(
        (member) => Number(member.id) === Number(contact.id)
      ) &&
      `${contact.full_name || ""} ${contact.email || ""}`
        .toLowerCase()
        .includes(contactSearch.toLowerCase())
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add Group Members"
      subtitle={`Choose people to add to ${groupName}.`}
      titleId="vn-add-members-title"
    >
      <div className="vn-modal-search">
        <Search size={16} aria-hidden="true" />
        <input
          type="text"
          placeholder="Search available contacts..."
          aria-label="Search available contacts"
          value={contactSearch}
          onChange={(e) => onContactSearchChange(e.target.value)}
        />
      </div>

      <div className="vn-modal-contact-list">
        {available.length === 0 ? (
          <EmptyState
            icon={Users}
            title="No available contacts"
            description="Everyone matching your search is already in this group."
          />
        ) : (
          available.map((contact) => {
            const id = Number(contact.id);
            const isSelected = addingMembers.includes(id);
            return (
              <button
                type="button"
                key={contact.id}
                className={`vn-modal-contact-item ${isSelected ? "selected" : ""}`}
                onClick={() => onToggleAddMember(id)}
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
          size="sm"
          disabled={groupLoading || addingMembers.length === 0}
          onClick={onConfirmAdd}
        >
          {groupLoading
            ? "Adding..."
            : `Add ${addingMembers.length || ""} member${
                addingMembers.length === 1 ? "" : "s"
              }`}
        </Button>
      </div>
    </Modal>
  );
}

export default AddGroupMembersModal;
