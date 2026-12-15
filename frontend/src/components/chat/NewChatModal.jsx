import { MessageCircle, Search } from "lucide-react";
import Modal from "../ui/Modal";
import Avatar from "../ui/Avatar";
import EmptyState from "../ui/EmptyState";
import { SkeletonList } from "../ui/Skeleton";

function NewChatModal({
  open,
  onClose,
  contactSearch,
  onContactSearchChange,
  contacts,
  contactsLoading,
  creatingChat,
  onSelectContact,
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New Personal Chat"
      subtitle="Search registered people and start a conversation."
      titleId="vn-new-chat-title"
    >
      <div className="vn-modal-search">
        <Search size={16} aria-hidden="true" />
        <input
          type="text"
          placeholder="Search by name or email..."
          aria-label="Search contacts"
          value={contactSearch}
          onChange={(e) => onContactSearchChange(e.target.value)}
          autoFocus
        />
      </div>

      <div className="vn-modal-contact-list">
        {contactsLoading ? (
          <SkeletonList rows={4} />
        ) : contacts.length > 0 ? (
          contacts.map((contact) => (
            <button
              type="button"
              key={contact.id}
              className="vn-modal-contact-item"
              onClick={() => onSelectContact(contact.id)}
              disabled={creatingChat}
            >
              <Avatar
                name={contact.full_name}
                src={contact.profile_picture}
                size={40}
              />
              <div className="vn-modal-contact-info">
                <strong>{contact.full_name}</strong>
                <small>{contact.email}</small>
              </div>
              <MessageCircle size={17} color="var(--brand-soft)" />
            </button>
          ))
        ) : (
          <EmptyState
            icon={MessageCircle}
            title="No contacts found"
            description={
              contactSearch
                ? "No users matched your search."
                : "No other active accounts are available yet."
            }
          />
        )}
      </div>

      {creatingChat && (
        <p className="vn-modal-status-note">Opening conversation...</p>
      )}
    </Modal>
  );
}

export default NewChatModal;
