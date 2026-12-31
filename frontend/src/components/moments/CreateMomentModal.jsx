import { useEffect, useRef, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Camera,
  ImagePlus,
  Italic,
  Layers,
  Music,
  Palette,
  Redo2,
  RotateCcw,
  Smile,
  Sparkles,
  Strikethrough,
  Trash2,
  Type,
  Underline,
  Undo2,
  UploadCloud,
} from "lucide-react";
import API from "../../api";
import Button from "../ui/Button";
import Modal from "../ui/Modal";
import CameraCaptureModal from "../chat/CameraCaptureModal";
import AudiencePicker from "./AudiencePicker";
import MomentStudioCanvas from "./MomentStudioCanvas";
import MusicPickerPanel from "./MusicPickerPanel";
import {
  BACKGROUND_PATTERNS,
  DEFAULT_DESIGN,
  FONT_FAMILIES,
  GRADIENT_PRESETS,
  SOLID_SWATCHES,
  STICKER_CATEGORIES,
  STORY_TEMPLATES,
  TEXT_EFFECTS,
  buildBackgroundStyle,
} from "../../utils/momentStudioPresets";
import "./Moments.css";

const ACCEPTED_MEDIA =
  "image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif,image/heic,image/heif,video/mp4,video/webm";

const STUDIO_TABS = [
  { id: "text", label: "Text", icon: Type },
  { id: "bg", label: "Background", icon: Palette },
  { id: "effects", label: "Effects", icon: Sparkles },
  { id: "stickers", label: "Stickers", icon: Smile },
  { id: "templates", label: "Templates", icon: Layers },
  { id: "music", label: "Music", icon: Music },
];

export default function CreateMomentModal({
  open,
  onClose,
  onCreated,
  initialMode = "text",
  momentsConfig = null,
  contacts = [],
}) {
  const fileInputRef = useRef(null);
  const bgFileInputRef = useRef(null);
  const previewUrlRef = useRef(null);
  const stickerSeqRef = useRef(1);

  const [mode, setMode] = useState(initialMode); // text | media
  const [studioTab, setStudioTab] = useState("text");
  const [textContent, setTextContent] = useState("");
  const [design, setDesign] = useState(DEFAULT_DESIGN);
  const [history, setHistory] = useState([DEFAULT_DESIGN]);
  const [historyIdx, setHistoryIdx] = useState(0);
  const [selectedStickerId, setSelectedStickerId] = useState(null);
  const [stickerCat, setStickerCat] = useState("emoji");
  const [selectedMusic, setSelectedMusic] = useState(null);
  const [advancedOpen, setAdvancedOpen] = useState(true);

  const [privacyMode, setPrivacyMode] = useState("contacts");
  const [exceptUserIds, setExceptUserIds] = useState([]);
  const [onlyUserIds, setOnlyUserIds] = useState([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [caption, setCaption] = useState("");
  const [selectedFile, setSelectedFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [videoDuration, setVideoDuration] = useState(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState("");

  const maxImageMb = Math.max(
    1,
    Math.round((momentsConfig?.max_image_bytes || 10 * 1024 * 1024) / (1024 * 1024))
  );
  const maxVideoMb = Math.max(
    1,
    Math.round((momentsConfig?.max_video_bytes || 50 * 1024 * 1024) / (1024 * 1024))
  );
  const maxVideoSeconds = momentsConfig?.max_video_seconds || 60;

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  const commitDesign = (updater) => {
    setDesign((prev) => {
      const next = typeof updater === "function" ? updater(prev) : { ...prev, ...updater };
      const sliced = history.slice(0, historyIdx + 1);
      sliced.push(next);
      setHistory(sliced.slice(-30));
      setHistoryIdx(Math.min(sliced.length - 1, 29));
      return next;
    });
  };

  const handleUndo = () => {
    if (historyIdx <= 0) return;
    const nextIdx = historyIdx - 1;
    setHistoryIdx(nextIdx);
    setDesign(history[nextIdx]);
  };

  const handleRedo = () => {
    if (historyIdx >= history.length - 1) return;
    const nextIdx = historyIdx + 1;
    setHistoryIdx(nextIdx);
    setDesign(history[nextIdx]);
  };

  const clearSelectedFile = () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setSelectedFile(null);
    setPreviewUrl(null);
    setVideoDuration(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const resetAndClose = () => {
    if (submitting) return;
    setTextContent("");
    setCaption("");
    setDesign(DEFAULT_DESIGN);
    setHistory([DEFAULT_DESIGN]);
    setHistoryIdx(0);
    setSelectedMusic(null);
    setSelectedStickerId(null);
    clearSelectedFile();
    setError("");
    setUploadProgress(0);
    setPrivacyMode("contacts");
    setExceptUserIds([]);
    setOnlyUserIds([]);
    setPickerOpen(false);
    onClose?.();
  };

  const handleFilePick = (file) => {
    if (!file) return;
    setError("");
    setMode("media");
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    const url = URL.createObjectURL(file);
    previewUrlRef.current = url;
    setSelectedFile(file);
    setPreviewUrl(url);
    setVideoDuration(null);
  };

  const handleBgImagePick = (file) => {
    if (!file || !file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        commitDesign({ bgType: "image", bgImageDataUrl: reader.result });
      }
    };
    reader.readAsDataURL(file);
  };

  const addSticker = (glyph) => {
    const newId = `st-${stickerSeqRef.current}`;
    stickerSeqRef.current += 1;
    commitDesign((prev) => ({
      ...prev,
      stickers: [
        ...(prev.stickers || []),
        { id: newId, glyph, x: 50, y: 50, size: 36, rotation: 0 },
      ],
    }));
    setSelectedStickerId(newId);
  };

  const activeSticker = (design.stickers || []).find((s) => s.id === selectedStickerId) || null;

  const updateSelectedSticker = (patch) => {
    if (!selectedStickerId) return;
    commitDesign((prev) => ({
      ...prev,
      stickers: (prev.stickers || []).map((s) =>
        s.id === selectedStickerId ? { ...s, ...patch } : s
      ),
    }));
  };

  const moveStickerOrder = (dir) => {
    if (!selectedStickerId) return;
    commitDesign((prev) => {
      const list = [...(prev.stickers || [])];
      const idx = list.findIndex((s) => s.id === selectedStickerId);
      if (idx < 0) return prev;
      const target = idx + dir;
      if (target < 0 || target >= list.length) return prev;
      const [item] = list.splice(idx, 1);
      list.splice(target, 0, item);
      return { ...prev, stickers: list };
    });
  };

  const activeAudienceIds =
    privacyMode === "except"
      ? exceptUserIds
      : privacyMode === "only"
        ? onlyUserIds
        : [];

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    const safeDesign = { ...design };
    const safeBg = buildBackgroundStyle(design);

    if (mode === "text") {
      const trimmed = textContent.trim();
      if (!trimmed) {
        setError("Please enter your status text.");
        return;
      }
      setSubmitting(true);
      try {
        const res = await API.post("/moments", {
          text_content: trimmed,
          bg_style: GRADIENT_PRESETS.includes(safeBg) ? safeBg : GRADIENT_PRESETS[0],
          text_color: design.textColor || "#ffffff",
          design: safeDesign,
          music_metadata: selectedMusic,
          privacy_mode: privacyMode,
          target_user_ids: activeAudienceIds,
        });
        onCreated?.(res.data?.moment);
        resetAndClose();
      } catch (err) {
        setError(err?.response?.data?.message || "Failed to publish status.");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!selectedFile) {
      setError("Please select a photo/video or capture one with the camera.");
      return;
    }
    if (selectedFile.type.startsWith("video/") && videoDuration && videoDuration > maxVideoSeconds) {
      setError(`Video exceeds the ${maxVideoSeconds}-second limit.`);
      return;
    }

    const formData = new FormData();
    formData.append("file", selectedFile);
    if (caption.trim()) formData.append("caption", caption.trim());
    formData.append("privacy_mode", privacyMode);
    if (privacyMode !== "contacts" && activeAudienceIds.length > 0) {
      formData.append("target_user_ids", JSON.stringify(activeAudienceIds));
    }
    formData.append("design", JSON.stringify(safeDesign));
    if (selectedMusic) {
      formData.append("music_metadata", JSON.stringify(selectedMusic));
    }
    if (videoDuration) formData.append("duration_seconds", String(videoDuration));

    setSubmitting(true);
    setUploadProgress(0);
    try {
      const res = await API.post("/moments", formData, {
        headers: { "Content-Type": "multipart/form-data" },
        onUploadProgress: (evt) => {
          if (evt.total) setUploadProgress(Math.round((evt.loaded / evt.total) * 100));
        },
      });
      onCreated?.(res.data?.moment);
      resetAndClose();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to upload Moment.");
    } finally {
      setSubmitting(false);
    }
  };

  const isVideo = Boolean(selectedFile?.type?.startsWith("video/"));
  const currentStickerList =
    STICKER_CATEGORIES.find((c) => c.id === stickerCat)?.items || [];

  return (
    <>
      <Modal
        open={open}
        onClose={resetAndClose}
        title="Creative Moments Studio"
        size="lg"
        className="vn-moment-studio-modal"
      >
        <form onSubmit={handleSubmit} style={{ display: "grid", gap: 14 }}>
          {/* Mode Row + Undo/Redo/Reset */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div className="vn-moment-create-tabs">
              <Button type="button" size="sm" variant={mode === "text" ? "primary" : "secondary"} onClick={() => setMode("text")}>
                <Type size={15} /> Text
              </Button>
              <Button type="button" size="sm" variant={mode === "media" ? "primary" : "secondary"} onClick={() => setMode("media")}>
                <ImagePlus size={15} /> Photo / Video
              </Button>
              <Button type="button" size="sm" variant="secondary" onClick={() => setCameraOpen(true)}>
                <Camera size={15} /> Camera
              </Button>
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <button type="button" className="vn-icon-btn" onClick={handleUndo} disabled={historyIdx <= 0} title="Undo" aria-label="Undo">
                <Undo2 size={15} />
              </button>
              <button type="button" className="vn-icon-btn" onClick={handleRedo} disabled={historyIdx >= history.length - 1} title="Redo" aria-label="Redo">
                <Redo2 size={15} />
              </button>
              <button
                type="button"
                className="vn-icon-btn"
                onClick={() => {
                  commitDesign(DEFAULT_DESIGN);
                  setSelectedStickerId(null);
                  setSelectedMusic(null);
                }}
                title="Reset Design"
                aria-label="Reset Design"
              >
                <RotateCcw size={15} />
              </button>
            </div>
          </div>

          {/* Live Story Preview Canvas */}
          <MomentStudioCanvas
            mode={mode}
            text={textContent}
            mediaUrl={previewUrl}
            isVideo={isVideo}
            design={design}
            music={selectedMusic}
            editable
            selectedStickerId={selectedStickerId}
            onSelectSticker={setSelectedStickerId}
            onMoveSticker={(id, x, y) => {
              setDesign((prev) => ({
                ...prev,
                stickers: (prev.stickers || []).map((s) =>
                  s.id === id ? { ...s, x, y } : s
                ),
              }));
            }}
            minHeight={240}
          />

          {mode === "media" && (
            <div style={{ display: "grid", gap: 8 }}>
              <input
                ref={fileInputRef}
                type="file"
                accept={ACCEPTED_MEDIA}
                style={{ display: "none" }}
                onChange={(e) => handleFilePick(e.target.files?.[0] || null)}
              />
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <Button type="button" size="sm" variant="secondary" onClick={() => fileInputRef.current?.click()}>
                  <UploadCloud size={15} /> {selectedFile ? "Change Media" : "Select Photo / Video"}
                </Button>
                <small style={{ color: "var(--text-muted)" }}>
                  {selectedFile
                    ? selectedFile.name
                    : `Max ${maxImageMb} MB image · Max ${maxVideoMb} MB / ${maxVideoSeconds}s video · AES-256-GCM`}
                </small>
              </div>
              <input
                type="text"
                maxLength={300}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="Optional caption..."
                className="vn-auth-input"
              />
            </div>
          )}

          {/* Collapsible Advanced Studio Controls */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div className="vn-studio-tabs">
              {STUDIO_TABS.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  className={`vn-btn vn-btn-sm ${studioTab === id && advancedOpen ? "vn-btn-primary" : "vn-btn-secondary"}`}
                  onClick={() => {
                    setStudioTab(id);
                    setAdvancedOpen(true);
                  }}
                >
                  <Icon size={14} /> {label}
                </button>
              ))}
            </div>
            <button type="button" className="vn-text-action" onClick={() => setAdvancedOpen((v) => !v)}>
              {advancedOpen ? "Collapse" : "Expand"}
            </button>
          </div>

          {advancedOpen && (
            <div className="vn-studio-panel">
              {studioTab === "text" && (
                <>
                  <textarea
                    rows={2}
                    maxLength={700}
                    value={textContent}
                    onChange={(e) => setTextContent(e.target.value)}
                    placeholder={mode === "text" ? "Write your status text..." : "Optional text overlay on media..."}
                    className="vn-auth-input vn-textarea"
                  />
                  <div className="vn-font-grid">
                    {FONT_FAMILIES.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        className={`vn-btn vn-btn-sm ${design.fontId === f.id ? "vn-btn-primary" : "vn-btn-secondary"}`}
                        style={{ fontFamily: f.stack, justifyContent: "center" }}
                        onClick={() => commitDesign({ fontId: f.id })}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                    <button type="button" className={`vn-icon-btn ${design.bold ? "active" : ""}`} onClick={() => commitDesign({ bold: !design.bold })} aria-label="Bold"><Bold size={14} /></button>
                    <button type="button" className={`vn-icon-btn ${design.italic ? "active" : ""}`} onClick={() => commitDesign({ italic: !design.italic })} aria-label="Italic"><Italic size={14} /></button>
                    <button type="button" className={`vn-icon-btn ${design.underline ? "active" : ""}`} onClick={() => commitDesign({ underline: !design.underline })} aria-label="Underline"><Underline size={14} /></button>
                    <button type="button" className={`vn-icon-btn ${design.strikethrough ? "active" : ""}`} onClick={() => commitDesign({ strikethrough: !design.strikethrough })} aria-label="Strikethrough"><Strikethrough size={14} /></button>
                    <button type="button" className="vn-icon-btn" onClick={() => commitDesign({ align: "left" })} aria-label="Align left"><AlignLeft size={14} /></button>
                    <button type="button" className="vn-icon-btn" onClick={() => commitDesign({ align: "center" })} aria-label="Align center"><AlignCenter size={14} /></button>
                    <button type="button" className="vn-icon-btn" onClick={() => commitDesign({ align: "right" })} aria-label="Align right"><AlignRight size={14} /></button>
                    <input type="color" value={design.textColor || "#ffffff"} onChange={(e) => commitDesign({ textColor: e.target.value })} title="Text color" />
                    <label style={{ fontSize: 11, color: "var(--text-muted)", display: "inline-flex", alignItems: "center", gap: 4 }}>
                      Size
                      <input type="range" min="16" max="44" value={design.fontSize} onChange={(e) => commitDesign({ fontSize: Number(e.target.value) })} />
                    </label>
                    <label style={{ fontSize: 11, color: "var(--text-muted)", display: "inline-flex", alignItems: "center", gap: 4 }}>
                      Spacing
                      <input type="range" min="-1" max="6" step="0.5" value={design.letterSpacing} onChange={(e) => commitDesign({ letterSpacing: Number(e.target.value) })} />
                    </label>
                    <label style={{ fontSize: 11, color: "var(--text-muted)", display: "inline-flex", alignItems: "center", gap: 4 }}>
                      Line
                      <input type="range" min="1" max="2" step="0.05" value={design.lineHeight} onChange={(e) => commitDesign({ lineHeight: Number(e.target.value) })} />
                    </label>
                  </div>
                </>
              )}

              {studioTab === "bg" && (
                <>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                    {[
                      { id: "solid", label: "Solid" },
                      { id: "gradient2", label: "2-Color" },
                      { id: "gradient3", label: "3-Color" },
                      { id: "image", label: "Image" },
                    ].map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        className={`vn-btn vn-btn-sm ${design.bgType === t.id ? "vn-btn-primary" : "vn-btn-secondary"}`}
                        onClick={() => commitDesign({ bgType: t.id })}
                      >
                        {t.label}
                      </button>
                    ))}
                    <label style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4, color: "var(--text-muted)" }}>
                      <input type="checkbox" checked={Boolean(design.animatedBg)} onChange={(e) => commitDesign({ animatedBg: e.target.checked })} />
                      Animated
                    </label>
                  </div>

                  <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                    <input type="color" value={design.color1} onChange={(e) => commitDesign({ color1: e.target.value })} title="Color 1" />
                    {design.bgType !== "solid" && <input type="color" value={design.color2} onChange={(e) => commitDesign({ color2: e.target.value })} title="Color 2" />}
                    {design.bgType === "gradient3" && <input type="color" value={design.color3} onChange={(e) => commitDesign({ color3: e.target.value })} title="Color 3" />}
                    {design.bgType !== "solid" && design.bgType !== "image" && (
                      <label style={{ fontSize: 11, color: "var(--text-muted)", display: "inline-flex", alignItems: "center", gap: 4 }}>
                        Angle {design.bgAngle}°
                        <input type="range" min="0" max="360" value={design.bgAngle} onChange={(e) => commitDesign({ bgAngle: Number(e.target.value) })} />
                      </label>
                    )}
                    <input ref={bgFileInputRef} type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => handleBgImagePick(e.target.files?.[0] || null)} />
                    <Button type="button" size="sm" variant="secondary" onClick={() => bgFileInputRef.current?.click()}>
                      Upload BG Image
                    </Button>
                  </div>

                  <div className="vn-moment-bg-swatches">
                    {SOLID_SWATCHES.map((sw) => (
                      <button key={sw} type="button" className="vn-moment-swatch" style={{ background: sw }} onClick={() => commitDesign({ bgType: "solid", color1: sw })} aria-label={`Solid color ${sw}`} />
                    ))}
                  </div>

                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {BACKGROUND_PATTERNS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className={`vn-btn vn-btn-sm ${design.pattern === p.id ? "vn-btn-primary" : "vn-btn-secondary"}`}
                        onClick={() => commitDesign({ pattern: p.id })}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </>
              )}

              {studioTab === "effects" && (
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {TEXT_EFFECTS.map((ef) => (
                    <button
                      key={ef.id}
                      type="button"
                      className={`vn-btn vn-btn-sm ${design.effect === ef.id ? "vn-btn-primary" : "vn-btn-secondary"}`}
                      onClick={() => commitDesign({ effect: ef.id })}
                    >
                      {ef.label}
                    </button>
                  ))}
                </div>
              )}

              {studioTab === "stickers" && (
                <>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {STICKER_CATEGORIES.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className={`vn-btn vn-btn-sm ${stickerCat === c.id ? "vn-btn-primary" : "vn-btn-secondary"}`}
                        onClick={() => setStickerCat(c.id)}
                      >
                        {c.label}
                      </button>
                    ))}
                  </div>
                  <div className="vn-sticker-grid">
                    {currentStickerList.map((glyph) => (
                      <button key={glyph} type="button" className="vn-sticker-btn" onClick={() => addSticker(glyph)}>
                        {glyph}
                      </button>
                    ))}
                  </div>
                  {activeSticker && (
                    <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", fontSize: 11, color: "var(--text-muted)" }}>
                      <span>Selected: {activeSticker.glyph}</span>
                      <label>Size <input type="range" min="18" max="72" value={activeSticker.size} onChange={(e) => updateSelectedSticker({ size: Number(e.target.value) })} /></label>
                      <label>Rotate <input type="range" min="-180" max="180" value={activeSticker.rotation} onChange={(e) => updateSelectedSticker({ rotation: Number(e.target.value) })} /></label>
                      <button type="button" className="vn-btn vn-btn-sm vn-btn-secondary" onClick={() => moveStickerOrder(-1)}>Back</button>
                      <button type="button" className="vn-btn vn-btn-sm vn-btn-secondary" onClick={() => moveStickerOrder(1)}>Front</button>
                      <button type="button" className="vn-icon-btn" onClick={() => { commitDesign((prev) => ({ ...prev, stickers: prev.stickers.filter((s) => s.id !== activeSticker.id) })); setSelectedStickerId(null); }} aria-label="Delete sticker">
                        <Trash2 size={14} />
                      </button>
                    </div>
                  )}
                </>
              )}

              {studioTab === "templates" && (
                <div className="vn-template-grid">
                  {STORY_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      className="vn-btn vn-btn-sm vn-btn-secondary"
                      style={{ justifyContent: "center" }}
                      onClick={() => {
                        setMode("text");
                        setTextContent(tpl.text);
                        commitDesign({ ...DEFAULT_DESIGN, ...tpl.design });
                      }}
                    >
                      {tpl.label}
                    </button>
                  ))}
                </div>
              )}

              {studioTab === "music" && (
                <MusicPickerPanel
                  selectedMusic={selectedMusic}
                  onSelectMusic={setSelectedMusic}
                  onClearMusic={() => setSelectedMusic(null)}
                />
              )}
            </div>
          )}

          {/* Privacy Controls */}
          <div className="vn-auth-field">
            <label htmlFor="moment-privacy-mode">Who can see this Moment?</label>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <select
                id="moment-privacy-mode"
                value={privacyMode}
                onChange={(e) => {
                  const nextMode = e.target.value;
                  setPrivacyMode(nextMode);
                  setPickerOpen(nextMode !== "contacts");
                }}
                className="vn-auth-input"
                style={{ flex: 1, minWidth: 180 }}
              >
                <option value="contacts">My Contacts</option>
                <option value="except">Contacts Except...</option>
                <option value="only">Only Share With...</option>
              </select>
              {privacyMode !== "contacts" && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => setPickerOpen((v) => !v)}
                >
                  {pickerOpen ? "Hide Picker" : "Select Contacts"}
                </Button>
              )}
            </div>
            {privacyMode !== "contacts" && (
              <small style={{ color: "var(--accent-cyan, #22d3ee)", fontSize: 11.5 }}>
                {privacyMode === "except"
                  ? `${exceptUserIds.length} ${exceptUserIds.length === 1 ? "contact" : "contacts"} excluded`
                  : `${onlyUserIds.length} ${onlyUserIds.length === 1 ? "contact" : "contacts"} selected`}
              </small>
            )}
          </div>
          {privacyMode !== "contacts" && pickerOpen && (
            <AudiencePicker
              key={`picker-${privacyMode}`}
              contacts={contacts}
              selectedIds={activeAudienceIds}
              mode={privacyMode}
              onCancel={() => setPickerOpen(false)}
              onConfirm={(ids) => {
                if (privacyMode === "except") setExceptUserIds(ids);
                else setOnlyUserIds(ids);
                setPickerOpen(false);
              }}
            />
          )}

          {submitting && uploadProgress > 0 && mode === "media" && (
            <div style={{ display: "grid", gap: 4 }}>
              <div className="vn-moment-progress">
                <div className="vn-moment-progress-bar" style={{ width: `${uploadProgress}%` }} />
              </div>
              <small style={{ color: "var(--text-muted)", fontSize: 11 }}>
                Encrypting & uploading… {uploadProgress}%
              </small>
            </div>
          )}

          {error && <p role="alert" className="vn-auth-alert vn-auth-alert--error">{error}</p>}

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
            <Button type="button" variant="secondary" size="sm" onClick={resetAndClose} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={submitting}>
              {submitting ? "Publishing..." : "Publish Moment"}
            </Button>
          </div>
        </form>
      </Modal>

      <CameraCaptureModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onSendFile={(file) => {
          setCameraOpen(false);
          handleFilePick(file);
        }}
        sending={false}
      />
    </>
  );
}
