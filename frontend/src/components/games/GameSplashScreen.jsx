import { useState } from "react";
import { ArrowLeft, BookOpen, Play, Users, Volume2, VolumeX } from "lucide-react";
import Button from "../ui/Button";
import ChessPieceSvg from "./ChessPieces";
import {
  getGameSoundVolume,
  isGameSoundMuted,
  playGameSound,
  setGameSoundMuted,
  setGameSoundVolume,
} from "../../utils/gameSound";
import "./GameSplashScreen.css";

const SPLASH_CONFIG = {
  chess: {
    eyebrow: "ROYAL STRATEGY · 8×8",
    title: "Chess",
    description:
      "Master classic strategy with legal move highlights, castling, en passant, promotion, live clocks, and online private rooms.",
    rules: [
      "White moves first. Tap a piece to reveal all legal destination squares.",
      "Includes castling, en passant, pawn promotion, checkmate & stalemate.",
      "Offer draws or resign cleanly in online matches.",
    ],
    bg: "linear-gradient(135deg, #1e1b4b 0%, #312e81 48%, #090d1a 100%)",
    orbA: "#8b5cf6",
    orbB: "#38bdf8",
    primaryLabel: "Play Local 2P",
    onlineLabel: "Online Multiplayer",
  },
  "connect-four": {
    eyebrow: "TACTICAL ARCADE · 7×6",
    title: "Connect Four",
    description:
      "Drop discs and race to align four in a row horizontally, vertically, or diagonally against Easy/Medium/Hard AI or friends.",
    rules: [
      "Tap any column to drop your disc to the lowest open slot.",
      "First to connect 4 matching discs wins immediately.",
      "Play Solo vs AI, Local 2P, or host a live online match.",
    ],
    bg: "linear-gradient(135deg, #172554 0%, #0369a1 52%, #090d1a 100%)",
    orbA: "#3b82f6",
    orbB: "#facc15",
    primaryLabel: "Play vs AI",
    onlineLabel: "Play with Friends",
  },
  "snake-ladder": {
    eyebrow: "FAMILY CLASSIC · 2–4 PLAYERS",
    title: "Snake & Ladder",
    description:
      "Roll the dice across a 100-cell serpentine board, climb emerald ladders, dodge crimson snakes, and reach 100 first.",
    rules: [
      "Take turns rolling the server-verified dice (1–6).",
      "Land on a ladder base to climb; land on a snake head to slide down.",
      "Roll the exact number needed to land on cell 100 and win.",
    ],
    bg: "linear-gradient(135deg, #052e16 0%, #0f766e 52%, #090d1a 100%)",
    orbA: "#10b981",
    orbB: "#f59e0b",
    primaryLabel: "Play Local (2–4P)",
    onlineLabel: "Online Room",
  },
  "memory-match": {
    eyebrow: "BRAIN PUZZLE · SOLO & 2P",
    title: "Memory Match",
    description:
      "Test your focus across Easy (4×3), Medium (4×4), and Hard (6×4) grids with smooth 3D card flips and best-score tracking.",
    rules: [
      "Flip two cards per turn to uncover matching symbol pairs.",
      "Mismatched cards flip back after a brief reveal delay.",
      "Fewer moves and faster finishes earn higher scores.",
    ],
    bg: "linear-gradient(135deg, #3b0764 0%, #9d174d 54%, #090d1a 100%)",
    orbA: "#c084fc",
    orbB: "#f472b6",
    primaryLabel: "Play Solo",
    onlineLabel: "Online 2P Match",
  },
  "tic-tac-toe": {
    eyebrow: "QUICK STRATEGY · 3×3",
    title: "Tic-Tac-Toe",
    description:
      "Fast, crisp rounds of X and O against solo AI or live multiplayer opponents.",
    rules: [
      "Take turns placing X or O on the 3×3 grid.",
      "First to align three marks horizontally, vertically, or diagonally wins.",
    ],
    bg: "linear-gradient(135deg, #1e1b4b 0%, #0e7490 56%, #090d1a 100%)",
    orbA: "#6366f1",
    orbB: "#22d3ee",
    primaryLabel: "Play Solo",
    onlineLabel: "Online Multiplayer",
  },
  "rock-paper-scissors": {
    eyebrow: "INSTANT DUEL · SIMULTANEOUS",
    title: "Rock Paper Scissors",
    description:
      "Classic hidden-pick showdown where choices stay secret until both players lock in.",
    rules: [
      "Rock beats Scissors, Scissors beats Paper, Paper beats Rock.",
      "In online matches, opponent choices remain hidden until reveal.",
    ],
    bg: "linear-gradient(135deg, #0f172a 0%, #0e7490 54%, #312e81 100%)",
    orbA: "#22d3ee",
    orbB: "#a855f7",
    primaryLabel: "Play Solo",
    onlineLabel: "Online Multiplayer",
  },
};

function SplashArtwork({ gameId }) {
  if (gameId === "chess") {
    return (
      <div className="vn-splash-art-anim" style={{ display: "grid", gridTemplateColumns: "repeat(2, 86px)", gap: 10 }}>
        <div style={{ width: 86, height: 86, borderRadius: 16, background: "#cbd5e1", display: "grid", placeItems: "center", padding: 8, boxShadow: "0 12px 30px rgba(0,0,0,0.45)" }}>
          <ChessPieceSvg piece="K" size="92%" />
        </div>
        <div style={{ width: 86, height: 86, borderRadius: 16, background: "#334155", display: "grid", placeItems: "center", padding: 8, boxShadow: "0 12px 30px rgba(0,0,0,0.45)" }}>
          <ChessPieceSvg piece="q" size="92%" />
        </div>
        <div style={{ width: 86, height: 86, borderRadius: 16, background: "#334155", display: "grid", placeItems: "center", padding: 8, boxShadow: "0 12px 30px rgba(0,0,0,0.45)" }}>
          <ChessPieceSvg piece="n" size="92%" />
        </div>
        <div style={{ width: 86, height: 86, borderRadius: 16, background: "#cbd5e1", display: "grid", placeItems: "center", padding: 8, boxShadow: "0 12px 30px rgba(0,0,0,0.45)" }}>
          <ChessPieceSvg piece="R" size="92%" />
        </div>
      </div>
    );
  }

  if (gameId === "connect-four") {
    return (
      <svg className="vn-splash-art-anim" width="210" height="180" viewBox="0 0 210 180" aria-hidden="true">
        <rect x="8" y="10" width="194" height="160" rx="18" fill="#1e3a8a" stroke="#60a5fa" strokeWidth="3" />
        {[0, 1, 2, 3].map((r) =>
          [0, 1, 2, 3].map((c) => {
            const isWin = r === 3 - c;
            const color = isWin ? "#facc15" : (r + c) % 2 === 0 ? "#ef4444" : "#0b1020";
            return <circle key={`${r}-${c}`} cx={38 + c * 44} cy={38 + r * 36} r="14" fill={color} stroke={isWin ? "#22d3ee" : "none"} strokeWidth="2.5" />;
          })
        )}
      </svg>
    );
  }

  if (gameId === "snake-ladder") {
    return (
      <svg className="vn-splash-art-anim" width="210" height="180" viewBox="0 0 210 180" aria-hidden="true">
        <rect x="15" y="10" width="180" height="160" rx="18" fill="#0f172a" stroke="#10b981" strokeWidth="2.5" />
        <line x1="55" y1="145" x2="105" y2="35" stroke="#10b981" strokeWidth="6" strokeDasharray="8 6" />
        <path d="M150 40 C120 70, 175 100, 130 145" fill="none" stroke="#ef4444" strokeWidth="7" strokeLinecap="round" />
        <rect x="115" y="112" width="46" height="46" rx="10" fill="#f8fafc" />
        <circle cx="129" cy="126" r="4" fill="#0f172a" />
        <circle cx="147" cy="144" r="4" fill="#0f172a" />
        <circle cx="138" cy="135" r="4" fill="#0f172a" />
      </svg>
    );
  }

  if (gameId === "memory-match") {
    return (
      <div className="vn-splash-art-anim" style={{ display: "flex", gap: 14, alignItems: "center" }}>
        <div style={{ width: 78, height: 108, borderRadius: 14, background: "linear-gradient(145deg,#312e81,#4c1d95)", border: "2px solid #a78bfa", display: "grid", placeItems: "center", fontSize: 32, color: "#e9d5ff", transform: "rotate(-8deg)", boxShadow: "0 14px 28px rgba(0,0,0,0.4)" }}>?</div>
        <div style={{ width: 84, height: 114, borderRadius: 14, background: "#1e293b", border: "2px solid #34d399", display: "grid", placeItems: "center", fontSize: 38, transform: "rotate(6deg)", boxShadow: "0 14px 28px rgba(0,0,0,0.45)" }}>💎</div>
      </div>
    );
  }

  if (gameId === "tic-tac-toe") {
    return (
      <svg className="vn-splash-art-anim" width="180" height="180" viewBox="0 0 180 180" aria-hidden="true">
        <line x1="60" y1="15" x2="60" y2="165" stroke="rgba(255,255,255,0.28)" strokeWidth="4" />
        <line x1="120" y1="15" x2="120" y2="165" stroke="rgba(255,255,255,0.28)" strokeWidth="4" />
        <line x1="15" y1="60" x2="165" y2="60" stroke="rgba(255,255,255,0.28)" strokeWidth="4" />
        <line x1="15" y1="120" x2="165" y2="120" stroke="rgba(255,255,255,0.28)" strokeWidth="4" />
        <path d="M22 22 L48 48 M48 22 L22 48" stroke="#a78bfa" strokeWidth="7" strokeLinecap="round" />
        <circle cx="90" cy="90" r="16" fill="none" stroke="#22d3ee" strokeWidth="7" />
        <path d="M132 132 L158 158 M158 132 L132 158" stroke="#a78bfa" strokeWidth="7" strokeLinecap="round" />
      </svg>
    );
  }

  return (
    <div className="vn-splash-art-anim" style={{ display: "flex", gap: 14, fontSize: 52, filter: "drop-shadow(0 12px 24px rgba(0,0,0,0.45))" }} aria-hidden="true">
      <span>✊</span>
      <span>✋</span>
      <span>✌️</span>
    </div>
  );
}

export default function GameSplashScreen({
  gameId,
  onPlayLocal,
  onPlayOnline,
  onBack,
}) {
  const cfg = SPLASH_CONFIG[gameId] || SPLASH_CONFIG.chess;
  const [showRules, setShowRules] = useState(false);
  const [muted, setMuted] = useState(() => isGameSoundMuted());
  const [volume, setVolume] = useState(() => getGameSoundVolume());

  return (
    <section
      className="vn-splash-shell"
      style={{ background: cfg.bg }}
      aria-label={`${cfg.title} introduction`}
    >
      <div className="vn-splash-bg-orb" style={{ width: 240, height: 240, top: -60, left: -60, background: cfg.orbA }} />
      <div className="vn-splash-bg-orb" style={{ width: 260, height: 260, bottom: -80, right: -60, background: cfg.orbB, animationDelay: "1.5s" }} />

      <div className="vn-splash-content">
        <div className="vn-splash-topbar">
          <button
            type="button"
            className="vn-btn vn-btn-sm vn-btn-secondary"
            onClick={() => {
              playGameSound("move");
              onBack?.();
            }}
          >
            <ArrowLeft size={14} /> Back to Game Zone
          </button>

          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              type="button"
              className="vn-icon-btn"
              aria-label={muted ? "Unmute game sounds" : "Mute game sounds"}
              onClick={() => setMuted(setGameSoundMuted(!muted))}
            >
              {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </button>
            <input
              type="range"
              min="0"
              max="1"
              step="0.1"
              aria-label="Sound volume"
              value={muted ? 0 : volume}
              onChange={(e) => {
                const v = Number(e.target.value);
                setVolume(setGameSoundVolume(v));
                if (v > 0 && muted) setMuted(setGameSoundMuted(false));
              }}
              style={{ width: 70 }}
            />
          </div>
        </div>

        <p className="vn-eyebrow" style={{ margin: 0, color: "#c4b5fd" }}>{cfg.eyebrow}</p>
        <h1 className="vn-splash-title">{cfg.title}</h1>
        <p className="vn-splash-desc">{cfg.description}</p>

        <div className="vn-splash-actions">
          <Button
            size="sm"
            onClick={() => {
              playGameSound("match");
              onPlayLocal?.();
            }}
          >
            <Play size={14} /> {cfg.primaryLabel}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              playGameSound("move");
              onPlayOnline?.();
            }}
          >
            <Users size={14} /> {cfg.onlineLabel}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setShowRules((v) => !v)}
          >
            <BookOpen size={14} /> {showRules ? "Hide Rules" : "Instructions"}
          </Button>
        </div>

        {showRules && (
          <ul className="vn-splash-rules">
            {cfg.rules.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        )}
      </div>

      <div className="vn-splash-art-stage">
        <SplashArtwork gameId={gameId} />
      </div>
    </section>
  );
}
