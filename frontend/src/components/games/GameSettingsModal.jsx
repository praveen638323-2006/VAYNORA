import { useState } from "react";
import { createPortal } from "react-dom";
import { Music, Palette, RotateCcw, Sparkles, Volume2, X } from "lucide-react";
import Button from "../ui/Button";
import ChessPieceSvg from "./ChessPieces";
import {
  CHESS_BOARD_THEMES,
  CHESS_PIECE_STYLES,
  DEFAULT_CHESS_APPEARANCE,
} from "../../utils/gameThemes";
import {
  getGameAudioPrefs,
  saveGameAudioPrefs,
} from "../../utils/gameSound";

export default function GameSettingsModal({
  open,
  gameId = "chess",
  userId = null,
  appearance = DEFAULT_CHESS_APPEARANCE,
  onAppearanceChange,
  onClose,
}) {
  const [tab, setTab] = useState(gameId === "chess" ? "themes" : "audio");
  const [draftAppearance, setDraftAppearance] = useState(appearance);
  const [audio, setAudio] = useState(() => getGameAudioPrefs(userId));

  if (!open) return null;

  const updateAudio = (patch) => {
    const next = saveGameAudioPrefs({ ...audio, ...patch }, userId);
    setAudio(next);
  };

  const applyPreset = (preset) => {
    const next = {
      ...draftAppearance,
      themeId: preset.id,
      light: preset.light,
      dark: preset.dark,
      selected: preset.selected,
      legal: preset.legal,
      lastMove: preset.lastMove,
      check: preset.check,
    };
    setDraftAppearance(next);
    onAppearanceChange?.(next);
  };

  const updateColor = (field, value) => {
    const next = { ...draftAppearance, themeId: "custom", [field]: value };
    setDraftAppearance(next);
    onAppearanceChange?.(next);
  };

  const updatePieceStyle = (pieceStyle) => {
    const next = { ...draftAppearance, pieceStyle };
    setDraftAppearance(next);
    onAppearanceChange?.(next);
  };

  const handleReset = () => {
    setDraftAppearance({ ...DEFAULT_CHESS_APPEARANCE });
    onAppearanceChange?.({ ...DEFAULT_CHESS_APPEARANCE });
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Game Appearance and Audio Settings"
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
          boxShadow: "0 24px 64px rgba(0,0,0,0.65)",
          boxSizing: "border-box",
          overflow: "hidden",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexShrink: 0 }}>
          <div>
            <p className="vn-eyebrow" style={{ margin: 0 }}>GAME SETTINGS</p>
            <h2 style={{ margin: 0, fontSize: 18 }}>Themes &amp; Audio</h2>
          </div>
          <button type="button" className="vn-icon-btn" aria-label="Close game settings" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div role="tablist" style={{ display: "flex", gap: 6, flexWrap: "wrap", flexShrink: 0 }}>
          {gameId === "chess" && (
            <>
              <Button size="sm" variant={tab === "themes" ? "primary" : "secondary"} onClick={() => setTab("themes")}>
                <Palette size={13} /> Board Themes
              </Button>
              <Button size="sm" variant={tab === "pieces" ? "primary" : "secondary"} onClick={() => setTab("pieces")}>
                <Sparkles size={13} /> Piece Styles
              </Button>
            </>
          )}
          <Button size="sm" variant={tab === "audio" ? "primary" : "secondary"} onClick={() => setTab("audio")}>
            <Volume2 size={13} /> Audio
          </Button>
        </div>

        <div style={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", display: "grid", gap: 14, paddingRight: 4 }}>
          {tab === "themes" && gameId === "chess" && (
            <>
              {/* Live 4x2 Mini Board Preview */}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", maxWidth: 260, borderRadius: 10, overflow: "hidden", border: "1px solid var(--border-strong)" }} aria-label="Chess board live preview">
                {[0, 1].map((r) =>
                  [0, 1, 2, 3].map((c) => {
                    const isLight = (r + c) % 2 === 0;
                    const bg =
                      r === 0 && c === 1
                        ? draftAppearance.selected
                        : r === 1 && c === 2
                          ? draftAppearance.lastMove
                          : isLight
                            ? draftAppearance.light
                            : draftAppearance.dark;
                    const piece = r === 0 && c === 0 ? "K" : r === 0 && c === 1 ? "q" : r === 1 && c === 3 ? "n" : null;
                    return (
                      <div key={`${r}-${c}`} style={{ aspectRatio: "1/1", background: bg, display: "grid", placeItems: "center", position: "relative" }}>
                        {piece && <ChessPieceSvg piece={piece} pieceStyle={draftAppearance.pieceStyle} size="82%" />}
                        {r === 1 && c === 1 && (
                          <span style={{ width: 12, height: 12, borderRadius: "50%", background: draftAppearance.legal }} />
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(126px, 1fr))", gap: 8 }}>
                {CHESS_BOARD_THEMES.map((preset) => {
                  const active = draftAppearance.themeId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPreset(preset)}
                      style={{
                        padding: 8,
                        borderRadius: 10,
                        border: active ? "2px solid var(--brand)" : "1px solid var(--border-subtle)",
                        background: "var(--bg-surface-alt)",
                        cursor: "pointer",
                        display: "grid",
                        gap: 6,
                        textAlign: "left",
                      }}
                    >
                      <div style={{ display: "flex", height: 20, borderRadius: 6, overflow: "hidden" }}>
                        <span style={{ flex: 1, background: preset.light }} />
                        <span style={{ flex: 1, background: preset.dark }} />
                      </div>
                      <small style={{ color: "var(--text-primary)", fontSize: 11.5, fontWeight: 600 }}>{preset.name}</small>
                    </button>
                  );
                })}
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 10 }}>
                {[
                  ["light", "Light Square"],
                  ["dark", "Dark Square"],
                  ["selected", "Selected"],
                  ["legal", "Legal Move"],
                  ["lastMove", "Last Move"],
                  ["check", "Check"],
                ].map(([field, label]) => (
                  <label key={field} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "6px 10px", borderRadius: 8, background: "var(--bg-surface-alt)", fontSize: 12 }}>
                    <span>{label}</span>
                    <input
                      type="color"
                      value={draftAppearance[field]}
                      onChange={(e) => updateColor(field, e.target.value)}
                      style={{ width: 28, height: 24, border: 0, background: "transparent", cursor: "pointer" }}
                    />
                  </label>
                ))}
              </div>
            </>
          )}

          {tab === "pieces" && gameId === "chess" && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
              {CHESS_PIECE_STYLES.map((style) => {
                const active = draftAppearance.pieceStyle === style.id;
                return (
                  <button
                    key={style.id}
                    type="button"
                    onClick={() => updatePieceStyle(style.id)}
                    style={{
                      padding: 12,
                      borderRadius: 12,
                      border: active ? "2px solid var(--brand)" : "1px solid var(--border-subtle)",
                      background: "var(--bg-surface-alt)",
                      cursor: "pointer",
                      display: "grid",
                      gap: 8,
                      textAlign: "left",
                    }}
                  >
                    <div style={{ display: "flex", gap: 6, height: 42 }}>
                      <ChessPieceSvg piece="K" pieceStyle={style.id} size="38px" />
                      <ChessPieceSvg piece="q" pieceStyle={style.id} size="38px" />
                    </div>
                    <div>
                      <strong style={{ fontSize: 13, display: "block", color: "var(--text-primary)" }}>{style.name}</strong>
                      <small style={{ color: "var(--text-muted)", fontSize: 11 }}>{style.desc}</small>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {tab === "audio" && (
            <div style={{ display: "grid", gap: 12 }}>
              <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: 10, borderRadius: 10, background: "var(--bg-surface-alt)" }}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                  <Music size={15} /> Background Music
                </span>
                <input
                  type="checkbox"
                  checked={audio.musicEnabled}
                  onChange={(e) => updateAudio({ musicEnabled: e.target.checked })}
                />
              </label>

              <label style={{ display: "grid", gap: 4, fontSize: 12.5 }}>
                <span style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Music Volume</span>
                  <strong>{Math.round(audio.musicVolume * 100)}%</strong>
                </span>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={audio.musicVolume}
                  onChange={(e) => updateAudio({ musicVolume: Number(e.target.value) })}
                />
              </label>

              <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: 10, borderRadius: 10, background: "var(--bg-surface-alt)" }}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                  <Volume2 size={15} /> Sound Effects
                </span>
                <input
                  type="checkbox"
                  checked={audio.sfxEnabled}
                  onChange={(e) => updateAudio({ sfxEnabled: e.target.checked })}
                />
              </label>

              <label style={{ display: "grid", gap: 4, fontSize: 12.5 }}>
                <span style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Sound Effects Volume</span>
                  <strong>{Math.round(audio.sfxVolume * 100)}%</strong>
                </span>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={audio.sfxVolume}
                  onChange={(e) => updateAudio({ sfxVolume: Number(e.target.value) })}
                />
              </label>

              <label style={{ display: "grid", gap: 4, fontSize: 12.5 }}>
                <span style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Master Volume</span>
                  <strong>{Math.round(audio.masterVolume * 100)}%</strong>
                </span>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={audio.masterVolume}
                  onChange={(e) => updateAudio({ masterVolume: Number(e.target.value) })}
                />
              </label>
            </div>
          )}
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexShrink: 0, flexWrap: "wrap" }}>
          {gameId === "chess" ? (
            <Button size="sm" variant="secondary" onClick={handleReset}>
              <RotateCcw size={13} /> Reset to Default
            </Button>
          ) : (
            <span />
          )}
          <Button size="sm" onClick={onClose}>Done</Button>
        </div>
      </div>
    </div>,
    document.body
  );
}
