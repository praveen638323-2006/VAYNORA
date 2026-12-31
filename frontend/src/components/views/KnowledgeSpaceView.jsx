import { useCallback, useEffect, useState } from "react";
import {
  CheckSquare,
  Download,
  FileText,
  FolderPlus,
  MessageSquare,
  Network,
  Pencil,
  Plus,
  Search,
  StickyNote,
  Tag,
  Trash2,
} from "lucide-react";
import API from "../../api";
import { useToast } from "../../hooks/useToast";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import EmptyState from "../ui/EmptyState";
import Modal from "../ui/Modal";

const NAV_TABS = [
  { id: "all", label: "All Items", icon: Network },
  { id: "message", label: "Messages", icon: MessageSquare },
  { id: "document", label: "Documents", icon: FileText },
  { id: "note", label: "Notes", icon: StickyNote },
  { id: "collections", label: "Collections", icon: FolderPlus },
];

export default function KnowledgeSpaceView() {
  const toast = useToast();
  const [tab, setTab] = useState("all");
  const [overview, setOverview] = useState({
    total_items: 0,
    notes: 0,
    messages: 0,
    documents: 0,
    collections: 0,
    tags: 0,
    converted_tasks: 0,
  });
  const [items, setItems] = useState([]);
  const [collections, setCollections] = useState([]);
  const [tags, setTags] = useState([]);
  const [search, setSearch] = useState("");
  const [selectedCollectionId, setSelectedCollectionId] = useState("");
  const [selectedTag, setSelectedTag] = useState("");
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Note modal state
  const [noteModal, setNoteModal] = useState({ open: false, item: null });
  const [noteTitle, setNoteTitle] = useState("");
  const [noteContent, setNoteContent] = useState("");
  const [noteCollectionId, setNoteCollectionId] = useState("");
  const [noteTagsText, setNoteTagsText] = useState("");
  const [noteSaving, setNoteSaving] = useState(false);

  // Collection modal state
  const [colModal, setColModal] = useState({ open: false, collection: null });
  const [colName, setColName] = useState("");
  const [colDesc, setColDesc] = useState("");
  const [colColor, setColColor] = useState("#8B5CF6");
  const [colSaving, setColSaving] = useState(false);

  // Tag input
  const [newTagName, setNewTagName] = useState("");

  // Confirm delete dialog
  const [confirmState, setConfirmState] = useState(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const loadMeta = useCallback(async () => {
    try {
      const [ovRes, colRes, tagRes] = await Promise.all([
        API.get("/knowledge/overview"),
        API.get("/knowledge/collections"),
        API.get("/knowledge/tags"),
      ]);
      if (ovRes.data?.overview) setOverview(ovRes.data.overview);
      setCollections(colRes.data?.collections || []);
      setTags(tagRes.data?.tags || []);
    } catch {
      // Errors surfaced via main load
    }
  }, []);

  const loadItems = useCallback(async () => {
    if (tab === "collections") {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const params = { page, per_page: 20 };
      if (tab !== "all") params.type = tab;
      if (search.trim()) params.q = search.trim();
      if (selectedCollectionId) params.collection_id = selectedCollectionId;
      if (selectedTag) params.tag = selectedTag;
      const res = await API.get("/knowledge/items", { params });
      setItems(res.data?.items || []);
      setHasMore(Boolean(res.data?.has_more));
    } catch (err) {
      setError(err.response?.data?.message || "Failed to load Knowledge Space.");
    } finally {
      setLoading(false);
    }
  }, [tab, search, selectedCollectionId, selectedTag, page]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      try {
        const [ovRes, colRes, tagRes] = await Promise.all([
          API.get("/knowledge/overview"),
          API.get("/knowledge/collections"),
          API.get("/knowledge/tags"),
        ]);
        if (cancelled) return;
        if (ovRes.data?.overview) setOverview(ovRes.data.overview);
        setCollections(colRes.data?.collections || []);
        setTags(tagRes.data?.tags || []);
      } catch {
        // Errors surfaced via main load
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (tab === "collections") return undefined;
    let cancelled = false;
    const run = async () => {
      try {
        const params = { page, per_page: 20 };
        if (tab !== "all") params.type = tab;
        if (search.trim()) params.q = search.trim();
        if (selectedCollectionId) params.collection_id = selectedCollectionId;
        if (selectedTag) params.tag = selectedTag;
        const res = await API.get("/knowledge/items", { params });
        if (cancelled) return;
        setItems(res.data?.items || []);
        setHasMore(Boolean(res.data?.has_more));
        setError("");
      } catch (err) {
        if (cancelled) return;
        setError(err.response?.data?.message || "Failed to load Knowledge Space.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [tab, search, selectedCollectionId, selectedTag, page]);

  const openCreateNote = () => {
    setNoteTitle("");
    setNoteContent("");
    setNoteCollectionId(selectedCollectionId || "");
    setNoteTagsText("");
    setNoteModal({ open: true, item: null });
  };

  const openEditNote = (item) => {
    setNoteTitle(item.title || "");
    setNoteContent(item.content || "");
    setNoteCollectionId(item.collection_id ? String(item.collection_id) : "");
    setNoteTagsText((item.tags || []).map((t) => t.name).join(", "));
    setNoteModal({ open: true, item });
  };

  const saveNote = async (e) => {
    e.preventDefault();
    if (!noteTitle.trim()) return;
    setNoteSaving(true);
    const parsedTags = noteTagsText
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    const payload = {
      item_type: noteModal.item?.item_type || "note",
      title: noteTitle.trim(),
      content: noteContent.trim() || null,
      collection_id: noteCollectionId ? Number(noteCollectionId) : null,
      tags: parsedTags,
    };
    try {
      if (noteModal.item) {
        await API.patch(`/knowledge/items/${noteModal.item.id}`, payload);
        toast.success("Knowledge item updated.");
      } else {
        await API.post("/knowledge/items", payload);
        toast.success("Note created.");
      }
      setNoteModal({ open: false, item: null });
      await Promise.all([loadMeta(), loadItems()]);
    } catch (err) {
      toast.error(err.response?.data?.message || "Unable to save item.");
    } finally {
      setNoteSaving(false);
    }
  };

  const openCreateCollection = () => {
    setColName("");
    setColDesc("");
    setColColor("#8B5CF6");
    setColModal({ open: true, collection: null });
  };

  const openEditCollection = (col) => {
    setColName(col.name || "");
    setColDesc(col.description || "");
    setColColor(col.color || "#8B5CF6");
    setColModal({ open: true, collection: col });
  };

  const saveCollection = async (e) => {
    e.preventDefault();
    if (!colName.trim()) return;
    setColSaving(true);
    const payload = {
      name: colName.trim(),
      description: colDesc.trim() || null,
      color: colColor,
    };
    try {
      if (colModal.collection) {
        await API.patch(`/knowledge/collections/${colModal.collection.id}`, payload);
        toast.success("Collection updated.");
      } else {
        await API.post("/knowledge/collections", payload);
        toast.success("Collection created.");
      }
      setColModal({ open: false, collection: null });
      await loadMeta();
    } catch (err) {
      toast.error(err.response?.data?.message || "Unable to save collection.");
    } finally {
      setColSaving(false);
    }
  };

  const handleAddTag = async (e) => {
    e.preventDefault();
    const cleaned = newTagName.trim().toLowerCase();
    if (!cleaned) return;
    try {
      await API.post("/knowledge/tags", { name: cleaned });
      setNewTagName("");
      toast.success(`Tag "#${cleaned}" ready.`);
      await loadMeta();
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not create tag.");
    }
  };

  const handleConvertToTask = async (item) => {
    try {
      await API.post(`/knowledge/items/${item.id}/convert-task`, {
        title: item.title,
        priority: "medium",
      });
      toast.success("Converted to task.");
      await Promise.all([loadMeta(), loadItems()]);
    } catch (err) {
      if (err.response?.status === 409) {
        toast.error("This item was already converted to a task.");
      } else {
        toast.error(err.response?.data?.message || "Failed to convert to task.");
      }
    }
  };

  const handleDownloadDocument = async (item) => {
    if (!item?.attachment_download_url) return;
    try {
      const res = await API.get(item.attachment_download_url, { responseType: "blob" });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = item.title || "document";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.error("Unable to download document.");
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmState) return;
    setConfirmBusy(true);
    try {
      if (confirmState.type === "item") {
        await API.delete(`/knowledge/items/${confirmState.id}`);
        toast.success("Item removed.");
      } else if (confirmState.type === "collection") {
        await API.delete(`/knowledge/collections/${confirmState.id}`);
        if (String(selectedCollectionId) === String(confirmState.id)) {
          setSelectedCollectionId("");
        }
        toast.success("Collection deleted.");
      } else if (confirmState.type === "tag") {
        await API.delete(`/knowledge/tags/${confirmState.id}`);
        if (selectedTag === confirmState.name) setSelectedTag("");
        toast.success("Tag deleted.");
      }
      setConfirmState(null);
      await Promise.all([loadMeta(), loadItems()]);
    } catch (err) {
      toast.error(err.response?.data?.message || "Delete failed.");
    } finally {
      setConfirmBusy(false);
    }
  };

  return (
    <main className="vn-workspace-view" aria-label="Knowledge Space">
      <div className="vn-view-container">
        <header className="vn-view-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
          <div>
            <p className="vn-eyebrow">VAYNORA WORKSPACE</p>
            <h1>Knowledge Space</h1>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button size="sm" variant="secondary" onClick={openCreateCollection}>
              <FolderPlus size={15} /> New Collection
            </Button>
            <Button size="sm" onClick={openCreateNote}>
              <Plus size={15} /> New Note
            </Button>
          </div>
        </header>

        <section
          aria-label="Knowledge overview"
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(135px, 1fr))",
            gap: 10,
            marginBottom: 18,
          }}
        >
          {[
            { label: "Total Items", value: overview.total_items },
            { label: "Notes", value: overview.notes },
            { label: "Messages", value: overview.messages },
            { label: "Documents", value: overview.documents },
            { label: "Collections", value: overview.collections },
            { label: "Tasks Created", value: overview.converted_tasks },
          ].map((stat) => (
            <div key={stat.label} className="vn-card" style={{ padding: "12px 14px" }}>
              <small style={{ color: "var(--text-secondary)", fontSize: 12 }}>{stat.label}</small>
              <strong style={{ display: "block", fontSize: 22, marginTop: 2 }}>{stat.value}</strong>
            </div>
          ))}
        </section>

        <div className="vn-tabs" role="tablist" aria-label="Knowledge Space sections" style={{ marginBottom: 14, flexWrap: "wrap" }}>
          {NAV_TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`vn-tab-btn ${tab === id ? "active" : ""}`}
              onClick={() => { setTab(id); setPage(1); }}
              style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
            >
              <Icon size={14} /> {label}
            </button>
          ))}
        </div>

        {tab !== "collections" && (
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 16 }}>
            <div className="vn-search-box" style={{ flex: "1 1 220px", margin: 0 }}>
              <Search size={15} />
              <input
                type="text"
                placeholder="Search notes, saved messages, documents..."
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                aria-label="Search Knowledge Space"
              />
            </div>
            <select
              aria-label="Filter by collection"
              className="vn-auth-input"
              style={{ width: "auto", minWidth: 160 }}
              value={selectedCollectionId}
              onChange={(e) => { setSelectedCollectionId(e.target.value); setPage(1); }}
            >
              <option value="">All Collections</option>
              {collections.map((c) => (
                <option key={c.id} value={String(c.id)}>{c.name}</option>
              ))}
            </select>
            <select
              aria-label="Filter by tag"
              className="vn-auth-input"
              style={{ width: "auto", minWidth: 140 }}
              value={selectedTag}
              onChange={(e) => { setSelectedTag(e.target.value); setPage(1); }}
            >
              <option value="">All Tags</option>
              {tags.map((t) => (
                <option key={t.id} value={t.name}>#{t.name}</option>
              ))}
            </select>
          </div>
        )}

        {error && <div role="alert" className="vn-inline-error" style={{ marginBottom: 12 }}>{error}</div>}

        {tab === "collections" ? (
          <div style={{ display: "grid", gap: 16 }}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 12 }}>
              {collections.length === 0 ? (
                <EmptyState
                  icon={FolderPlus}
                  title="No collections yet"
                  description="Organize your notes, saved messages, and documents into collections."
                  action={<Button size="sm" onClick={openCreateCollection}>Create Collection</Button>}
                />
              ) : collections.map((col) => (
                <article key={col.id} className="vn-card" style={{ padding: 16, borderLeft: `4px solid ${col.color || "#8B5CF6"}` }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                    <div>
                      <h3 style={{ margin: 0, fontSize: 15 }}>{col.name}</h3>
                      <small style={{ color: "var(--text-secondary)" }}>{col.item_count ?? 0} item(s)</small>
                    </div>
                    <div style={{ display: "flex", gap: 4 }}>
                      <button type="button" className="vn-icon-btn" aria-label={`Edit ${col.name}`} onClick={() => openEditCollection(col)}>
                        <Pencil size={14} />
                      </button>
                      <button
                        type="button"
                        className="vn-icon-btn vn-icon-btn--danger"
                        aria-label={`Delete ${col.name}`}
                        onClick={() => setConfirmState({ type: "collection", id: col.id, title: "Delete collection?", message: `Delete "${col.name}"? Items inside will be kept uncategorized.` })}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                  {col.description && <p style={{ margin: "8px 0 0", fontSize: 13, color: "var(--text-secondary)" }}>{col.description}</p>}
                  <Button
                    size="sm"
                    variant="secondary"
                    style={{ marginTop: 10 }}
                    onClick={() => { setSelectedCollectionId(String(col.id)); setTab("all"); setPage(1); }}
                  >
                    Open Collection
                  </Button>
                </article>
              ))}
            </div>

            <section className="vn-card" style={{ padding: 16 }}>
              <h3 style={{ margin: "0 0 10px", fontSize: 15, display: "flex", alignItems: "center", gap: 6 }}>
                <Tag size={15} /> Manage Tags
              </h3>
              <form onSubmit={handleAddTag} style={{ display: "flex", gap: 8, marginBottom: 12, maxWidth: 360 }}>
                <input
                  type="text"
                  placeholder="Add new tag (e.g. exam, project)..."
                  value={newTagName}
                  onChange={(e) => setNewTagName(e.target.value)}
                  className="vn-auth-input"
                  maxLength={50}
                />
                <Button type="submit" size="sm">Add</Button>
              </form>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {tags.length === 0 ? (
                  <small style={{ color: "var(--text-secondary)" }}>No tags yet.</small>
                ) : tags.map((t) => (
                  <span key={t.id} style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 10px", borderRadius: 999, background: "var(--bg-surface-alt)", border: "1px solid var(--border-subtle)", fontSize: 12 }}>
                    #{t.name}
                    <button
                      type="button"
                      aria-label={`Delete tag ${t.name}`}
                      onClick={() => setConfirmState({ type: "tag", id: t.id, name: t.name, title: "Delete tag?", message: `Remove tag "#${t.name}" from all items?` })}
                      style={{ border: 0, background: "transparent", color: "var(--text-secondary)", cursor: "pointer", padding: 0 }}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            </section>
          </div>
        ) : loading ? (
          <div className="vn-card" style={{ padding: 24 }}>Loading Knowledge Space…</div>
        ) : items.length === 0 ? (
          <section className="vn-card vn-module-empty-card">
            <EmptyState
              icon={Network}
              title="No knowledge items found"
              description="Create a personal note or save messages and documents from your chats."
              action={<Button size="sm" onClick={openCreateNote}>Create First Note</Button>}
            />
          </section>
        ) : (
          <div style={{ display: "grid", gap: 12 }}>
            {items.map((item) => (
              <article key={item.id} className="vn-card" style={{ padding: 16 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
                  <div style={{ flex: 1, minWidth: 200 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                      <span className="vn-conv-badge" style={{ textTransform: "capitalize" }}>{item.item_type}</span>
                      {item.collection_name && (
                        <small style={{ color: "var(--text-secondary)" }}>in {item.collection_name}</small>
                      )}
                      {item.converted_task_id && (
                        <small style={{ color: "var(--accent-cyan)" }}>Task #{item.converted_task_id}</small>
                      )}
                    </div>
                    <h3 style={{ margin: "0 0 6px", fontSize: 16 }}>{item.title}</h3>
                    {item.content && (
                      <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary)", whiteSpace: "pre-wrap" }}>
                        {item.content}
                      </p>
                    )}
                    {item.tags?.length > 0 && (
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                        {item.tags.map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => { setSelectedTag(t.name); setPage(1); }}
                            style={{ border: "1px solid var(--border-subtle)", background: "var(--bg-surface-alt)", color: "var(--brand-soft)", borderRadius: 999, padding: "2px 8px", fontSize: 11, cursor: "pointer" }}
                          >
                            #{t.name}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {item.item_type === "document" && item.attachment_download_url && (
                      <Button size="sm" variant="secondary" onClick={() => handleDownloadDocument(item)}>
                        <Download size={14} /> Download
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={Boolean(item.converted_task_id)}
                      onClick={() => handleConvertToTask(item)}
                    >
                      <CheckSquare size={14} /> {item.converted_task_id ? "Task Linked" : "To Task"}
                    </Button>
                    <button type="button" className="vn-icon-btn" aria-label={`Edit ${item.title}`} onClick={() => openEditNote(item)}>
                      <Pencil size={15} />
                    </button>
                    <button
                      type="button"
                      className="vn-icon-btn vn-icon-btn--danger"
                      aria-label={`Delete ${item.title}`}
                      onClick={() => setConfirmState({ type: "item", id: item.id, title: "Remove knowledge item?", message: `Delete "${item.title}" from your Knowledge Space?` })}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              </article>
            ))}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 6 }}>
              <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                Previous
              </Button>
              <small style={{ color: "var(--text-secondary)" }}>Page {page}</small>
              <Button size="sm" variant="secondary" disabled={!hasMore} onClick={() => setPage((p) => p + 1)}>
                Next
              </Button>
            </div>
          </div>
        )}
      </div>

      <Modal
        open={noteModal.open}
        title={noteModal.item ? "Edit Knowledge Item" : "Create Note"}
        onClose={() => setNoteModal({ open: false, item: null })}
      >
        <form onSubmit={saveNote} className="vn-modal-form">
          <div className="vn-auth-field">
            <label htmlFor="ks-note-title">Title</label>
            <input id="ks-note-title" type="text" required maxLength={200} value={noteTitle} onChange={(e) => setNoteTitle(e.target.value)} className="vn-auth-input" />
          </div>
          <div className="vn-auth-field">
            <label htmlFor="ks-note-content">Content</label>
            <textarea id="ks-note-content" rows={5} value={noteContent} onChange={(e) => setNoteContent(e.target.value)} className="vn-auth-input vn-textarea" />
          </div>
          <div className="vn-auth-field">
            <label htmlFor="ks-note-col">Collection</label>
            <select id="ks-note-col" value={noteCollectionId} onChange={(e) => setNoteCollectionId(e.target.value)} className="vn-auth-input">
              <option value="">None</option>
              {collections.map((c) => (
                <option key={c.id} value={String(c.id)}>{c.name}</option>
              ))}
            </select>
          </div>
          <div className="vn-auth-field">
            <label htmlFor="ks-note-tags">Tags (comma separated)</label>
            <input id="ks-note-tags" type="text" placeholder="notes, project, important" value={noteTagsText} onChange={(e) => setNoteTagsText(e.target.value)} className="vn-auth-input" />
          </div>
          <div className="vn-modal-actions">
            <Button type="button" variant="secondary" onClick={() => setNoteModal({ open: false, item: null })}>Cancel</Button>
            <Button type="submit" disabled={noteSaving || !noteTitle.trim()}>{noteSaving ? "Saving…" : "Save"}</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={colModal.open}
        title={colModal.collection ? "Edit Collection" : "New Collection"}
        onClose={() => setColModal({ open: false, collection: null })}
      >
        <form onSubmit={saveCollection} className="vn-modal-form">
          <div className="vn-auth-field">
            <label htmlFor="ks-col-name">Collection Name</label>
            <input id="ks-col-name" type="text" required maxLength={100} value={colName} onChange={(e) => setColName(e.target.value)} className="vn-auth-input" />
          </div>
          <div className="vn-auth-field">
            <label htmlFor="ks-col-desc">Description (optional)</label>
            <input id="ks-col-desc" type="text" maxLength={400} value={colDesc} onChange={(e) => setColDesc(e.target.value)} className="vn-auth-input" />
          </div>
          <div className="vn-auth-field">
            <label htmlFor="ks-col-color">Accent Color</label>
            <input id="ks-col-color" type="color" value={colColor} onChange={(e) => setColColor(e.target.value)} style={{ width: 56, height: 34, padding: 2, borderRadius: 8, background: "transparent", border: "1px solid var(--border-subtle)" }} />
          </div>
          <div className="vn-modal-actions">
            <Button type="button" variant="secondary" onClick={() => setColModal({ open: false, collection: null })}>Cancel</Button>
            <Button type="submit" disabled={colSaving || !colName.trim()}>{colSaving ? "Saving…" : "Save"}</Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title}
        message={confirmState?.message}
        confirmLabel="Delete"
        danger
        loading={confirmBusy}
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmState(null)}
      />
    </main>
  );
}
