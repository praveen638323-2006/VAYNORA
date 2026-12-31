import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Image as ImageIcon, RotateCcw, Trash2, Upload, X } from "lucide-react";
import API from "../../api";
import {
  ALLOWED_CHAT_BG_TYPES,
  CHAT_BG_PRESETS,
  DEFAULT_CHAT_BG,
  MAX_CHAT_BG_UPLOAD_BYTES,
  resolveChatBgLayers,
  sanitizeChatBackground,
} from "../../utils/theme";
import Button from "../ui/Button";

export default function ChatBackgroundModal({
  open,
  conversationId,
  conversationName,
  initialBackground,
  initialPreviewUrl = "",
  onClose,
  onSaved,
}) {
  const fileInputRef = useRef(null);
  const [draft, setDraft] = useState(() => sanitizeChatBackground(initialBackground));
  const [pendingFile, setPendingFile] = useState(null);
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!open) return undefined;
    const timer = setTimeout(() => {
      setDraft(sanitizeChatBackground(initialBackground));
      setPendingFile(null);
      setPendingPreviewUrl((prev) => {
        if (prev && prev.startsWith("blob:")) URL.revokeObjectURL(prev);
        return "";
      });
      setError("");
      setNotice("");
    }, 0);
    return () => clearTimeout(timer);
  }, [open, conversationId, initialBackground]);

  useEffect(() => {
    return () => {
      if (pendingPreviewUrl && pendingPreviewUrl.startsWith("blob:")) {
        URL.revokeObjectURL(pendingPreviewUrl);
      }
    };
  }, [pendingPreviewUrl]);

  if (!open) return null;

  const activePreviewImageUrl = pendingPreviewUrl || (draft.mode === "custom" ? initialPreviewUrl : "");
  const previewLayers = resolveChatBgLayers(draft, activePreviewImageUrl);

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError("");
    setNotice("");

    const mime = (file.type || "").toLowerCase();
    if (!ALLOWED_CHAT_BG_TYPES.has(mime)) {
      setError("Only JPG, PNG, and WebP images are allowed.");
      return;
    }
    if (file.size > MAX_CHAT_BG_UPLOAD_BYTES) {
      setError("Background image must be 5 MB or smaller.");
      return;
    }

    if (pendingPreviewUrl && pendingPreviewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(pendingPreviewUrl);
    }
    const objUrl = URL.createObjectURL(file);
    setPendingFile(file);
    setPendingPreviewUrl(objUrl);
    setDraft((prev) => ({
      ...prev,
      mode: "custom",
      presetId: "",
      imageUrl: objUrl,
    }));
  };

  const handleSelectPreset = (preset) => {
    setError("");
    setNotice("");
    if (pendingPreviewUrl && pendingPreviewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(pendingPreviewUrl);
    }
    setPendingFile(null);
    setPendingPreviewUrl("");
    setDraft((prev) => ({
      ...prev,
      mode: "preset",
      presetId: preset.id,
      imageDataUrl: "",
      imageUrl: "",
      overlay: preset.defaultOverlay || (prev.overlay === "none" ? "dark" : prev.overlay),
    }));
  };

  const handleSave = async () => {
    if (!conversationId || saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      let res;
      if (pendingFile) {
        const fd = new FormData();
        fd.append("file", pendingFile);
        fd.append("fit", draft.fit);
        fd.append("overlay", draft.overlay);
        fd.append("opacity", String(draft.opacity));
        res = await API.post(`/conversations/${conversationId}/background/upload`, fd, {
          headers: { "Content-Type": "multipart/form-data" },
        });
      } else if (draft.mode === "default") {
        res = await API.delete(`/conversations/${conversationId}/background`);
      } else {
        res = await API.put(`/conversations/${conversationId}/background`, {
          mode: draft.mode,
          preset_id: draft.presetId,
          fit: draft.fit,
          overlay: draft.overlay,
          opacity: draft.opacity,
        });
      }
      const savedPref = sanitizeChatBackground(res.data?.background || DEFAULT_CHAT_BG);
      onSaved?.(savedPref);
      setNotice(res.data?.message || "Chat background saved.");
      setPendingFile(null);
      onClose?.();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to save chat background.");
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveOrReset = async (label) => {
    if (!conversationId || saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await API.delete(`/conversations/${conversationId}/background`);
      if (pendingPreviewUrl && pendingPreviewUrl.startsWith("blob:")) {
        URL.revokeObjectURL(pendingPreviewUrl);
      }
      setPendingFile(null);
      setPendingPreviewUrl("");
      const resetPref = { ...DEFAULT_CHAT_BG };
      setDraft(resetPref);
      onSaved?.(resetPref);
      setNotice(label);
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to reset background.");
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Chat Background Settings"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        background: "rgba(5, 8, 18, 0.72)",
        backdropFilter: "blur(6px)",
        overflowY: "auto",
      }}
    >
      <div
        className="vn-card"
        style={{
          position: "relative",
          zIndex: 10000,
          width: "min(620px, 100%)",
          maxHeight: "calc(100dvh - 32px)",
          display: "flex",
          flexDirection: "column",
          padding: 20,
          gap: 14,
          borderRadius: 16,
          background: "var(--bg-surface, #131827)",
          border: "1px solid var(--border-strong, rgba(255,255,255,0.14))",
          boxShadow: "0 24px 64px rgba(0, 0, 0, 0.65)",
          boxSizing: "border-box",
          overflow: "hidden",
        }}
      >
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10, flexShrink: 0, minWidth: 0 }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <p className="vn-eyebrow" style={{ margin: 0 }}>CHAT BACKGROUND</p>
            <h2 style={{ margin: 0, fontSize: 18, overflowWrap: "anywhere" }}>
              {conversationName || "Conversation"}
            </h2>
            <small style={{ color: "var(--text-muted)", fontSize: 12 }}>
              Applies only to this conversation for your account.
            </small>
          </div>
          <button type="button" className="vn-icon-btn" onClick={onClose} aria-label="Close chat background settings" style={{ flexShrink: 0 }}>
            <X size={18} />
          </button>
        </div>

        {error && <div role="alert" className="vn-auth-alert vn-auth-alert--error" style={{ margin: 0, flexShrink: 0 }}>{error}</div>}
        {notice && <div role="status" className="vn-auth-alert vn-auth-alert--success" style={{ margin: 0, flexShrink: 0 }}>{notice}</div>}

        <div style={{ flex: "1 1 auto", minHeight: 0, minWidth: 0, overflowY: "auto", overflowX: "hidden", display: "grid", gap: 14, paddingRight: 4 }}>
          {/* Live Preview */}
          <div
            aria-label="Chat background preview"
            style={{
              position: "relative",
              height: 150,
              borderRadius: 12,
              overflow: "hidden",
              border: "1px solid var(--border-subtle)",
              background: "var(--bg-app)",
              display: "flex",
              flexDirection: "column",
              justifyContent: "center",
              gap: 8,
              padding: 14,
            }}
          >
            {previewLayers.active && (
              <div
                aria-hidden="true"
                style={{
                  position: "absolute",
                  inset: 0,
                  zIndex: 0,
                  pointerEvents: "none",
                  ...previewLayers.bgStyle,
                }}
              />
            )}
            {previewLayers.active && previewLayers.overlayColor && (
              <div
                aria-hidden="true"
                style={{
                  position: "absolute",
                  inset: 0,
                  zIndex: 0,
                  pointerEvents: "none",
                  background: previewLayers.overlayColor,
                }}
              />
            )}
            <div style={{ position: "relative", zIndex: 1, alignSelf: "flex-start", maxWidth: "75%", padding: "7px 11px", borderRadius: 12, background: "var(--bg-surface)", color: "var(--text-primary)", fontSize: 12.5, boxShadow: "0 2px 8px rgba(0,0,0,0.22)" }}>
              Preview incoming message
            </div>
            <div style={{ position: "relative", zIndex: 1, alignSelf: "flex-end", maxWidth: "75%", padding: "7px 11px", borderRadius: 12, background: "var(--brand)", color: "#fff", fontSize: 12.5, boxShadow: "0 2px 8px rgba(0,0,0,0.22)" }}>
              Looks crisp and readable!
            </div>
          </div>

          {/* Upload custom image */}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
              onChange={handleFileChange}
              hidden
            />
            <Button type="button" size="sm" variant="secondary" onClick={() => fileInputRef.current?.click()}>
              <Upload size={14} /> {draft.mode === "custom" ? "Change Background" : "Upload Custom Image"}
            </Button>
            {draft.mode !== "default" && (
              <Button type="button" size="sm" variant="secondary" disabled={saving} onClick={() => handleRemoveOrReset("Background removed.")}>
                <Trash2 size={14} /> Remove Background
              </Button>
            )}
            <Button type="button" size="sm" variant="secondary" disabled={saving} onClick={() => handleRemoveOrReset("Reset to default chat background.")}>
              <RotateCcw size={14} /> Reset to Default
            </Button>
          </div>

          {/* Preset gallery */}
          <div style={{ display: "grid", gap: 8 }}>
            <span style={{ fontSize: 12.5, fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 6 }}>
              <ImageIcon size={14} /> Choose Background Image
            </span>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(110px, 1fr))",
                gap: 8,
              }}
            >
              {CHAT_BG_PRESETS.map((preset) => {
                const selected = draft.mode === "preset" && draft.presetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectPreset(preset)}
                    aria-pressed={selected}
                    style={{
                      position: "relative",
                      height: 62,
                      borderRadius: 10,
                      border: selected ? "2px solid var(--brand)" : "1px solid var(--border-subtle)",
                      backgroundImage: preset.backgroundImage,
                      backgroundSize: preset.backgroundSize || "cover",
                      backgroundPosition: "center",
                      cursor: "pointer",
                      padding: 6,
                      display: "flex",
                      alignItems: "flex-end",
                      justifyContent: "space-between",
                      overflow: "hidden",
                    }}
                  >
                    <span
                      style={{
                        fontSize: 10.5,
                        fontWeight: 600,
                        color: "#fff",
                        textShadow: "0 1px 4px rgba(0,0,0,0.85)",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {preset.name}
                    </span>
                    {selected && (
                      <span
                        style={{
                          position: "absolute",
                          top: 5,
                          right: 5,
                          width: 18,
                          height: 18,
                          borderRadius: 99,
                          background: "var(--brand)",
                          color: "#fff",
                          display: "grid",
                          placeItems: "center",
                        }}
                      >
                        <Check size={11} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Display controls */}
          <div style={{ display: "grid", gap: 10, padding: 12, borderRadius: 12, background: "var(--bg-surface-alt)", border: "1px solid var(--border-subtle)" }}>
            <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
                <span>Display fit</span>
                <select
                  className="vn-auth-input"
                  value={draft.fit}
                  onChange={(e) => setDraft((p) => ({ ...p, fit: e.target.value }))}
                  style={{ width: "auto", minWidth: 100, padding: "5px 8px", fontSize: 12.5 }}
                >
                  <option value="cover">Cover</option>
                  <option value="contain">Contain</option>
                </select>
              </label>

              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
                <span>Overlay</span>
                <select
                  className="vn-auth-input"
                  value={draft.overlay}
                  onChange={(e) => setDraft((p) => ({ ...p, overlay: e.target.value }))}
                  style={{ width: "auto", minWidth: 100, padding: "5px 8px", fontSize: 12.5 }}
                >
                  <option value="dark">Dark</option>
                  <option value="light">Light</option>
                  <option value="none">None</option>
                </select>
              </label>
            </div>

            <label style={{ display: "grid", gap: 4, fontSize: 12.5 }}>
              <span style={{ display: "flex", justifyContent: "space-between" }}>
                <span>Background visibility</span>
                <strong>{Math.round(draft.opacity * 100)}%</strong>
              </span>
              <input
                type="range"
                min="0.05"
                max="1"
                step="0.05"
                value={draft.opacity}
                onChange={(e) => setDraft((p) => ({ ...p, opacity: Number(e.target.value) }))}
              />
            </label>
          </div>
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexShrink: 0, flexWrap: "wrap" }}>
          <Button type="button" size="sm" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" size="sm" disabled={saving} onClick={handleSave}>
            {saving ? "Saving..." : "Apply Background"}
          </Button>
        </div>
      </div>
    </div>,
    document.body
  );
}
