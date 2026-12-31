import ChessPieceSvg from "./ChessPieces";

/**
 * Original 16:9 layered SVG cover artwork for every implemented VAYNORA game.
 * Zero external requests, zero copyright risk, crisp at 50%–200% zoom, 0ms offline load.
 */
export default function GameArtwork({ gameId, className = "" }) {
  if (gameId === "chess") {
    return (
      <div
        className={`vn-gz-cover ${className}`.trim()}
        style={{
          background:
            "radial-gradient(circle at 22% 20%, rgba(139,92,246,0.5), transparent 55%), radial-gradient(circle at 80% 82%, rgba(56,189,248,0.35), transparent 52%), linear-gradient(135deg, #171333 0%, #271f54 52%, #0b1020 100%)",
        }}
        aria-hidden="true"
      >
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 38px)", gridTemplateRows: "repeat(2, 38px)", borderRadius: 8, overflow: "hidden", boxShadow: "0 12px 26px rgba(0,0,0,0.5)", transform: "perspective(520px) rotateX(18deg)" }}>
          {[0, 1].map((r) =>
            [0, 1, 2, 3].map((c) => {
              const isLight = (r + c) % 2 === 0;
              const piece = r === 0 && c === 1 ? "K" : r === 0 && c === 2 ? "q" : r === 1 && c === 0 ? "R" : r === 1 && c === 3 ? "n" : null;
              return (
                <div
                  key={`${r}-${c}`}
                  style={{
                    background: isLight ? "#f0d9b5" : "#8b5e3c",
                    display: "grid",
                    placeItems: "center",
                    padding: 3,
                  }}
                >
                  {piece && <ChessPieceSvg piece={piece} pieceStyle="premium3d" size="100%" />}
                </div>
              );
            })
          )}
        </div>
      </div>
    );
  }

  if (gameId === "connect-four") {
    return (
      <div
        className={`vn-gz-cover ${className}`.trim()}
        style={{
          background:
            "radial-gradient(circle at 20% 80%, rgba(239,68,68,0.38), transparent 52%), radial-gradient(circle at 82% 20%, rgba(250,204,21,0.32), transparent 50%), linear-gradient(135deg, #0f172a 0%, #1d4ed8 60%, #0b1020 100%)",
        }}
        aria-hidden="true"
      >
        <svg width="176" height="104" viewBox="0 0 176 104">
          <rect x="6" y="4" width="164" height="96" rx="14" fill="#1e3a8a" stroke="#60a5fa" strokeWidth="2.5" />
          {[0, 1, 2].map((r) =>
            [0, 1, 2, 3, 4].map((c) => {
              const isWin = (r === 2 && c >= 1 && c <= 4);
              const color = isWin ? "#facc15" : (r + c) % 2 === 0 ? "#ef4444" : "#0b1020";
              return (
                <circle
                  key={`${r}-${c}`}
                  cx={28 + c * 30}
                  cy={24 + r * 28}
                  r="10.5"
                  fill={color}
                  stroke={isWin ? "#22d3ee" : "rgba(255,255,255,0.08)"}
                  strokeWidth={isWin ? "2.4" : "1"}
                />
              );
            })
          )}
        </svg>
      </div>
    );
  }

  if (gameId === "snake-ladder") {
    return (
      <div
        className={`vn-gz-cover ${className}`.trim()}
        style={{
          background:
            "radial-gradient(circle at 20% 25%, rgba(16,185,129,0.45), transparent 52%), radial-gradient(circle at 80% 78%, rgba(245,158,11,0.35), transparent 50%), linear-gradient(135deg, #052e16 0%, #0f766e 56%, #0b1020 100%)",
        }}
        aria-hidden="true"
      >
        <svg width="184" height="106" viewBox="0 0 184 106">
          <rect x="10" y="6" width="164" height="94" rx="12" fill="#0f172a" stroke="#10b981" strokeWidth="2" />
          <line x1="42" y1="88" x2="82" y2="18" stroke="#34d399" strokeWidth="3.5" />
          <line x1="54" y1="88" x2="94" y2="18" stroke="#10b981" strokeWidth="3.5" />
          <line x1="48" y1="88" x2="88" y2="18" stroke="#a7f3d0" strokeWidth="9" strokeDasharray="2 10" />
          <path d="M126 20 C102 44, 152 62, 118 88" fill="none" stroke="#ef4444" strokeWidth="6" strokeLinecap="round" />
          <circle cx="126" cy="20" r="4.5" fill="#f87171" />
          <rect x="128" y="54" width="32" height="32" rx="7" fill="#f8fafc" />
          <circle cx="137" cy="63" r="2.7" fill="#0f172a" />
          <circle cx="151" cy="77" r="2.7" fill="#0f172a" />
          <circle cx="144" cy="70" r="2.7" fill="#0f172a" />
        </svg>
      </div>
    );
  }

  if (gameId === "memory-match") {
    return (
      <div
        className={`vn-gz-cover ${className}`.trim()}
        style={{
          background:
            "radial-gradient(circle at 22% 20%, rgba(192,132,252,0.48), transparent 52%), radial-gradient(circle at 80% 80%, rgba(244,114,182,0.4), transparent 52%), linear-gradient(135deg, #2e1065 0%, #831843 60%, #0b1020 100%)",
        }}
        aria-hidden="true"
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ width: 54, height: 74, borderRadius: 10, background: "linear-gradient(145deg,#312e81,#4c1d95)", border: "2px solid #a78bfa", display: "grid", placeItems: "center", fontSize: 22, fontWeight: 800, color: "#e9d5ff", transform: "rotate(-10deg)", boxShadow: "0 10px 22px rgba(0,0,0,0.45)" }}>
            ?
          </div>
          <div style={{ width: 60, height: 82, borderRadius: 11, background: "#0f172a", border: "2px solid #34d399", display: "grid", placeItems: "center", transform: "rotate(2deg)", boxShadow: "0 12px 26px rgba(0,0,0,0.5)" }}>
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none">
              <path d="M12 2L4 9l8 13 8-13-8-7z" fill="#22d3ee" stroke="#a5f3fc" strokeWidth="1.5" />
            </svg>
          </div>
          <div style={{ width: 54, height: 74, borderRadius: 10, background: "linear-gradient(145deg,#312e81,#4c1d95)", border: "2px solid #f472b6", display: "grid", placeItems: "center", fontSize: 22, fontWeight: 800, color: "#fbcfe8", transform: "rotate(10deg)", boxShadow: "0 10px 22px rgba(0,0,0,0.45)" }}>
            ?
          </div>
        </div>
      </div>
    );
  }

  if (gameId === "tic-tac-toe") {
    return (
      <div
        className={`vn-gz-cover ${className}`.trim()}
        style={{
          background:
            "radial-gradient(circle at 20% 25%, rgba(139,92,246,0.42), transparent 50%), radial-gradient(circle at 80% 75%, rgba(34,211,238,0.38), transparent 50%), linear-gradient(135deg, #0f172a 0%, #312e81 60%, #0b1020 100%)",
        }}
        aria-hidden="true"
      >
        <svg width="104" height="104" viewBox="0 0 104 104">
          <line x1="35" y1="6" x2="35" y2="98" stroke="rgba(255,255,255,0.28)" strokeWidth="2.8" />
          <line x1="69" y1="6" x2="69" y2="98" stroke="rgba(255,255,255,0.28)" strokeWidth="2.8" />
          <line x1="6" y1="35" x2="98" y2="35" stroke="rgba(255,255,255,0.28)" strokeWidth="2.8" />
          <line x1="6" y1="69" x2="98" y2="69" stroke="rgba(255,255,255,0.28)" strokeWidth="2.8" />
          <path d="M12 12 L27 27 M27 12 L12 27" stroke="#a78bfa" strokeWidth="4.5" strokeLinecap="round" />
          <circle cx="52" cy="52" r="9.5" fill="none" stroke="#22d3ee" strokeWidth="4.5" />
          <path d="M77 77 L92 92 M92 77 L77 92" stroke="#a78bfa" strokeWidth="4.5" strokeLinecap="round" />
          <circle cx="84.5" cy="19.5" r="9" fill="none" stroke="#22d3ee" strokeWidth="4" />
        </svg>
      </div>
    );
  }

  // Rock Paper Scissors
  return (
    <div
      className={`vn-gz-cover ${className}`.trim()}
      style={{
        background:
          "radial-gradient(circle at 22% 75%, rgba(34,211,238,0.42), transparent 52%), radial-gradient(circle at 80% 25%, rgba(168,85,247,0.42), transparent 52%), linear-gradient(135deg, #0f172a 0%, #155e75 55%, #3b0764 100%)",
      }}
      aria-hidden="true"
    >
      <svg width="176" height="88" viewBox="0 0 176 88">
        <circle cx="36" cy="44" r="24" fill="rgba(15,23,42,0.72)" stroke="#22d3ee" strokeWidth="2.2" />
        <text x="36" y="51" textAnchor="middle" fontSize="22">✊</text>
        <circle cx="88" cy="44" r="26" fill="rgba(15,23,42,0.78)" stroke="#a855f7" strokeWidth="2.4" />
        <text x="88" y="52" textAnchor="middle" fontSize="24">✋</text>
        <circle cx="140" cy="44" r="24" fill="rgba(15,23,42,0.72)" stroke="#f472b6" strokeWidth="2.2" />
        <text x="140" y="51" textAnchor="middle" fontSize="22">✌️</text>
      </svg>
    </div>
  );
}
