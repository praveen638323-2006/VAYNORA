import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import Avatar from "../ui/Avatar";
import Button from "../ui/Button";

export default function AudiencePicker({
  contacts = [],
  selectedIds = [],
  onChange,
  onConfirm,
  onCancel,
  mode = "except",
  loading = false,
  error = "",
}) {
  const [search, setSearch] = useState("");
  const [draftIds, setDraftIds] = useState(() =>
    Array.from(new Set((selectedIds || []).map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0)))
  );

  // When used inline without Confirm/Cancel, update parent immediately;
  // when Confirm is provided, commit only on Confirm.
  const activeIds = onConfirm ? draftIds : Array.from(new Set((selectedIds || []).map((x) => Number(x))));

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter(
      (c) =>
        c.full_name?.toLowerCase().includes(q) ||
        c.email?.toLowerCase().includes(q)
    );
  }, [contacts, search]);

  const setIds = (nextList) => {
    const deduped = Array.from(
      new Set(nextList.map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0))
    );
    if (onConfirm) {
      setDraftIds(deduped);
    } else {
      onChange?.(deduped);
    }
  };

  const toggle = (uid) => {
    const id = Number(uid);
    if (activeIds.includes(id)) {
      setIds(activeIds.filter((x) => x !== id));
    } else {
      setIds([...activeIds, id]);
    }
  };

  const handleSelectAll = () => {
    const visibleIds = filtered.map((c) => Number(c.id));
    setIds([...activeIds, ...visibleIds]);
  };

  const handleClearAll = () => {
    setIds([]);
  };

  const countLabel =
    mode === "except"
      ? `${activeIds.length} ${activeIds.length === 1 ? "contact" : "contacts"} excluded`
      : `${activeIds.length} ${activeIds.length === 1 ? "contact" : "contacts"} selected`;

  return (
    <div style={{ display: "grid", gap: 8 }} role="region" aria-label="Audience contact picker">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <small style={{ color: "var(--text-secondary)", fontWeight: 600 }}>
          {countLabel}
        </small>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            className="vn-text-action"
            onClick={handleSelectAll}
            disabled={filtered.length === 0 || loading}
          >
            Select All
          </button>
          <button
            type="button"
            className="vn-text-action"
            onClick={handleClearAll}
            disabled={activeIds.length === 0 || loading}
          >
            Clear All
          </button>
        </div>
      </div>

      <div style={{ position: "relative" }}>
        <Search
          size={14}
          style={{
            position: "absolute",
            left: 10,
            top: "50%",
            transform: "translateY(-50%)",
            color: "var(--text-muted)",
          }}
        />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search contacts by name or email..."
          className="vn-auth-input"
          style={{ paddingLeft: 32, fontSize: 13 }}
          aria-label="Search audience contacts"
        />
      </div>

      {error && (
        <p role="alert" className="vn-auth-alert vn-auth-alert--error" style={{ margin: 0 }}>
          {error}
        </p>
      )}

      <div
        style={{
          maxHeight: 200,
          overflowY: "auto",
          display: "grid",
          gap: 6,
          padding: 6,
          borderRadius: 10,
          border: "1px solid var(--border-subtle)",
          background: "var(--bg-surface-alt)",
        }}
      >
        {loading ? (
          <p className="vn-modal-status-note" style={{ margin: 8 }}>
            Loading contacts…
          </p>
        ) : filtered.length === 0 ? (
          <p className="vn-modal-status-note" style={{ margin: 8 }}>
            {contacts.length === 0
              ? "No contacts available yet."
              : "No matching contacts found."}
          </p>
        ) : (
          filtered.map((c) => {
            const id = Number(c.id);
            const checked = activeIds.includes(id);
            return (
              <label
                key={id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: "6px 8px",
                  borderRadius: 8,
                  border: checked
                    ? "1px solid var(--brand, #8b5cf6)"
                    : "1px solid transparent",
                  background: checked
                    ? "rgba(139, 92, 246, 0.14)"
                    : "transparent",
                  color: "var(--text-primary)",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggle(id)}
                  aria-label={`Select ${c.full_name}`}
                />
                <Avatar name={c.full_name} src={c.profile_picture} size={30} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <strong style={{ display: "block", fontSize: 12.5 }}>
                    {c.full_name}
                  </strong>
                  <small style={{ color: "var(--text-muted)", fontSize: 11 }}>
                    {c.is_online ? "Online" : c.email || "Offline"}
                  </small>
                </div>
              </label>
            );
          })
        )}
      </div>

      {(onConfirm || onCancel) && (
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          {onCancel && (
            <Button type="button" size="sm" variant="secondary" onClick={onCancel}>
              Cancel
            </Button>
          )}
          {onConfirm && (
            <Button
              type="button"
              size="sm"
              onClick={() => onConfirm(draftIds)}
            >
              Confirm ({draftIds.length})
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
