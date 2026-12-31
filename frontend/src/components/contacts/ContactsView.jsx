
import { useMemo, useState } from "react";
import { Search, MessageCircle, Users } from "lucide-react";
import Avatar from "../ui/Avatar";
import EmptyState from "../ui/EmptyState";

function ContactsView({
  contacts = [],
  contactsLoading = false,
  presenceByUser = {},
  onOpenChat,
  onRefresh,
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");

  const filteredContacts = useMemo(() => {
    const query = search.trim().toLowerCase();

    return contacts.filter((contact) => {
      const matchesSearch =
        !query ||
        contact.full_name?.toLowerCase().includes(query) ||
        contact.email?.toLowerCase().includes(query) ||
        contact.phone_number?.toLowerCase().includes(query);

      const online =
        presenceByUser[contact.id]?.is_online ??
        contact.is_online ??
        contact.online ??
        false;

      return (
        matchesSearch &&
        (filter === "all" || (filter === "online" && online))
      );
    });
  }, [contacts, search, filter, presenceByUser]);

  return (
    <main className="vn-contacts-page">
      <header className="vn-contacts-header">
        <div>
          <span className="vn-contacts-eyebrow">
            VAYNORA NETWORK
          </span>
          <h1>Contacts</h1>
          <p>Find people and start conversations.</p>
        </div>

        <button
          type="button"
          className="vn-contacts-refresh"
          onClick={onRefresh}
        >
          Refresh
        </button>
      </header>

      <div className="vn-contacts-toolbar">
        <div className="vn-contacts-search">
          <Search size={18} />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search name, email or phone..."
            aria-label="Search contacts"
          />
        </div>

        <div className="vn-contacts-filters">
          <button
            type="button"
            className={filter === "all" ? "active" : ""}
            onClick={() => setFilter("all")}
          >
            All contacts
          </button>

          <button
            type="button"
            className={filter === "online" ? "active" : ""}
            onClick={() => setFilter("online")}
          >
            Online
          </button>
        </div>
      </div>

      <div className="vn-contacts-count">
        <Users size={17} />
        {filteredContacts.length} contacts
      </div>

      <section className="vn-contacts-list">
        {contactsLoading ? (
          <p className="vn-contacts-message">
            Loading contacts...
          </p>
        ) : filteredContacts.length === 0 ? (
          <EmptyState
            icon={Users}
            title="No contacts found"
            description="Try another search or check back later."
          />
        ) : (
          filteredContacts.map((contact) => {
            const online =
              presenceByUser[contact.id]?.is_online ??
              contact.is_online ??
              contact.online ??
              false;

            return (
              <article
                className="vn-contact-card"
                key={contact.id}
              >
                <div className="vn-contact-avatar">
                  <Avatar
                    name={contact.full_name}
                    src={contact.profile_picture}
                    size={48}
                  />
                  {online && (
                    <span className="vn-contact-online-dot" />
                  )}
                </div>

                <div className="vn-contact-info">
                  <strong>{contact.full_name}</strong>
                  <span>{contact.email}</span>
                  <small>
                    {online ? "Online" : "VAYNORA user"}
                  </small>
                </div>

                <button
                  type="button"
                  className="vn-contact-message-btn"
                  onClick={() => onOpenChat(contact.id)}
                  aria-label={`Message ${contact.full_name}`}
                >
                  <MessageCircle size={18} />
                  <span>Message</span>
                </button>
              </article>
            );
          })
        )}
      </section>
    </main>
  );
}

export default ContactsView;
