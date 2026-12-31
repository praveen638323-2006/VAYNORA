import { useEffect, useState } from "react";
import "./VaynoraMascot.css";

const MASCOT_GREETINGS = {
  default: "Hey there! Welcome to VAYNORA 👋",
  new_year: "Happy New Year 2027! Let's make new connections!",
  pongal: "Iniya Pongal Nalvazhthukkal!",
  republic_day: "Happy Republic Day! Connected in unity.",
  valentines: "Happy Valentine's Day! Closer conversations.",
  holi: "Happy Holi! Wishing you a colourful day!",
  womens_day: "Happy Women's Day! Celebrating every voice.",
  tamil_new_year: "Puthandu Vazhthukal! Bright new beginnings.",
  independence_day: "Happy Independence Day! Proud & connected.",
  diwali: "Have a bright and beautiful Diwali!",
  christmas: "Merry Christmas! Spread happiness!",
};

export function getMascotGreeting(season) {
  const key = season?.id || "default";
  return MASCOT_GREETINGS[key] || MASCOT_GREETINGS.default;
}

function FestivalAccessory({ seasonId }) {
  if (seasonId === "new_year") {
    return (
      <g className="vn-mascot-accessory" aria-hidden="true">
        <polygon points="48,29 66,4 81,31" fill="url(#vayoGoldGrad)" stroke="#fef08a" strokeWidth="1.2" />
        <path d="M53,21 L76,22" stroke="#8b5cf6" strokeWidth="3" strokeLinecap="round" />
        <circle cx="66" cy="4" r="4.5" fill="#fef08a" />
        <circle cx="40" cy="18" r="2.2" fill="#f5c451" />
        <circle cx="91" cy="16" r="2.4" fill="#22d3ee" />
      </g>
    );
  }
  if (seasonId === "christmas") {
    return (
      <g className="vn-mascot-accessory" aria-hidden="true">
        <path d="M40,34 C46,10 74,4 91,26 L84,33 C72,22 54,23 44,35 Z" fill="#ef4444" />
        <rect x="38" y="29" width="49" height="9" rx="4.5" fill="#f8fafc" />
        <circle cx="92" cy="24" r="5" fill="#f8fafc" />
        <circle cx="30" cy="18" r="2" fill="#e0f2fe" />
        <circle cx="97" cy="42" r="2" fill="#e0f2fe" />
      </g>
    );
  }
  if (seasonId === "diwali") {
    return (
      <g className="vn-mascot-accessory" aria-hidden="true">
        <ellipse cx="64" cy="24" rx="14" ry="5" fill="#f59e0b" />
        <path d="M64,8 C69,14 69,20 64,23 C59,20 59,14 64,8 Z" fill="#fef08a" />
        <circle cx="64" cy="18" r="2.5" fill="#f97316" />
        <circle cx="34" cy="24" r="2" fill="#fbbf24" />
        <circle cx="94" cy="26" r="2" fill="#fbbf24" />
      </g>
    );
  }
  if (seasonId === "pongal" || seasonId === "tamil_new_year") {
    return (
      <g className="vn-mascot-accessory" aria-hidden="true">
        <path d="M46,27 Q64,13 82,27" fill="none" stroke="#fbbf24" strokeWidth="4.5" strokeLinecap="round" />
        <circle cx="52" cy="23" r="3" fill="#f97316" />
        <circle cx="64" cy="19" r="3.6" fill="#fef08a" />
        <circle cx="76" cy="23" r="3" fill="#f97316" />
        <circle cx="64" cy="44" r="2.2" fill="#fbbf24" />
      </g>
    );
  }
  if (seasonId === "republic_day" || seasonId === "independence_day") {
    return (
      <g className="vn-mascot-accessory" aria-hidden="true">
        <rect x="46" y="21" width="36" height="4" rx="2" fill="#ff9933" />
        <rect x="46" y="25" width="36" height="4" fill="#f8fafc" />
        <rect x="46" y="29" width="36" height="4" rx="2" fill="#138808" />
        <circle cx="64" cy="27" r="1.8" fill="#1d4ed8" />
      </g>
    );
  }
  if (seasonId === "holi") {
    return (
      <g className="vn-mascot-accessory" aria-hidden="true">
        <circle cx="44" cy="24" r="5" fill="#e879f9" opacity="0.85" />
        <circle cx="64" cy="20" r="4.5" fill="#22d3ee" opacity="0.85" />
        <circle cx="83" cy="24" r="5" fill="#fbbf24" opacity="0.85" />
        <circle cx="34" cy="40" r="3" fill="#34d399" opacity="0.8" />
      </g>
    );
  }
  if (seasonId === "valentines") {
    return (
      <g className="vn-mascot-accessory" aria-hidden="true">
        <path
          d="M64,25 C58,19 52,22 52,27 C52,32 64,39 64,39 C64,39 76,32 76,27 C76,22 70,19 64,25 Z"
          fill="#f43f5e"
          transform="translate(0 -16) scale(0.75) translate(21 0)"
        />
      </g>
    );
  }
  if (seasonId === "womens_day") {
    return (
      <g className="vn-mascot-accessory" aria-hidden="true">
        <circle cx="64" cy="22" r="4" fill="#f472b6" />
        <circle cx="57" cy="24" r="3.2" fill="#c084fc" />
        <circle cx="71" cy="24" r="3.2" fill="#c084fc" />
        <circle cx="64" cy="22" r="1.8" fill="#fef08a" />
      </g>
    );
  }
  return null;
}

function VaynoraMascot({ season = null }) {
  const [mood, setMood] = useState("idle");

  useEffect(() => {
    const root = document.querySelector(".vaynora-auth");
    if (!root) return undefined;

    const updateMoodFromTarget = (target) => {
      if (!target) {
        setMood("idle");
        return;
      }
      if (target.matches?.('#login-password, input[type="password"]')) {
        setMood(target.type === "text" ? "peek" : "shy");
        return;
      }
      if (target.matches?.("input, textarea")) {
        setMood("listening");
        return;
      }
      setMood("idle");
    };

    const handleFocusIn = (e) => updateMoodFromTarget(e.target);
    const handleFocusOut = () => setMood("idle");
    const handleClick = (e) => {
      if (e.target?.closest?.(".vn-auth-toggle")) {
        window.setTimeout(() => {
          const pwInput = root.querySelector("#login-password");
          if (pwInput) {
            setMood(pwInput.type === "text" ? "peek" : "shy");
          }
        }, 0);
      }
    };

    root.addEventListener("focusin", handleFocusIn);
    root.addEventListener("focusout", handleFocusOut);
    root.addEventListener("click", handleClick);
    return () => {
      root.removeEventListener("focusin", handleFocusIn);
      root.removeEventListener("focusout", handleFocusOut);
      root.removeEventListener("click", handleClick);
    };
  }, []);

  const greeting = getMascotGreeting(season);

  return (
    <div className={`vn-mascot-wrap vn-mascot-mood-${mood}`} data-mood={mood}>
      <div className="vn-mascot-figure" aria-hidden="true">
        <svg viewBox="0 0 128 128" width="108" height="108" className="vn-mascot-svg">
          <defs>
            <radialGradient id="vayoBodyGrad" cx="34%" cy="28%" r="72%">
              <stop offset="0%" stopColor="#c4b5fd" />
              <stop offset="46%" stopColor="#7c3aed" />
              <stop offset="100%" stopColor="#1e1b4b" />
            </radialGradient>
            <radialGradient id="vayoVisorGrad" cx="40%" cy="32%" r="68%">
              <stop offset="0%" stopColor="#1e293b" />
              <stop offset="100%" stopColor="#090d1b" />
            </radialGradient>
            <linearGradient id="vayoGoldGrad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fef08a" />
              <stop offset="55%" stopColor="#f5c451" />
              <stop offset="100%" stopColor="#d97706" />
            </linearGradient>
          </defs>

          {/* Soft Ground Shadow */}
          <ellipse cx="64" cy="116" rx="28" ry="6" fill="rgba(0,0,0,0.34)" className="vn-mascot-shadow" />

          {/* Waving Hand */}
          <g className="vn-mascot-hand">
            <circle cx="101" cy="70" r="10.5" fill="url(#vayoBodyGrad)" stroke="rgba(255,255,255,0.22)" strokeWidth="1" />
            <circle cx="97" cy="66" r="2.6" fill="rgba(255,255,255,0.32)" />
          </g>

          {/* Left Resting Hand */}
          <circle cx="27" cy="80" r="9.5" fill="url(#vayoBodyGrad)" stroke="rgba(255,255,255,0.18)" strokeWidth="1" />

          {/* Main 3D Rounded Body/Head */}
          <g className="vn-mascot-head">
            <rect x="28" y="30" width="72" height="72" rx="34" fill="url(#vayoBodyGrad)" stroke="rgba(255,255,255,0.26)" strokeWidth="1.5" />
            {/* Glossy 3D Highlight */}
            <ellipse cx="48" cy="43" rx="14" ry="7" fill="rgba(255,255,255,0.28)" transform="rotate(-18 48 43)" />

            {/* Side Ear Buds */}
            <rect x="22" y="56" width="8" height="22" rx="4" fill="#22d3ee" opacity="0.9" />
            <rect x="98" y="56" width="8" height="22" rx="4" fill="#22d3ee" opacity="0.9" />

            {/* Face Visor */}
            <rect x="38" y="48" width="52" height="36" rx="17" fill="url(#vayoVisorGrad)" stroke="rgba(34,211,238,0.45)" strokeWidth="1.3" />

            {/* Expressive Eyes */}
            <g className="vn-mascot-eyes">
              {mood === "shy" ? (
                <>
                  <path d="M49,66 Q54,61 59,66" fill="none" stroke="#67e8f9" strokeWidth="3.2" strokeLinecap="round" />
                  <path d="M69,66 Q74,61 79,66" fill="none" stroke="#67e8f9" strokeWidth="3.2" strokeLinecap="round" />
                </>
              ) : mood === "peek" ? (
                <>
                  <path d="M49,66 Q54,61 59,66" fill="none" stroke="#67e8f9" strokeWidth="3.2" strokeLinecap="round" />
                  <circle cx="74" cy="65" r="5.5" fill="#67e8f9" />
                  <circle cx="75.8" cy="63" r="2" fill="#ffffff" />
                </>
              ) : (
                <>
                  <ellipse cx="54" cy="65" rx="5.2" ry="6.2" fill="#67e8f9" className="vn-mascot-eye" />
                  <circle cx="55.8" cy="62.8" r="2" fill="#ffffff" />
                  <ellipse cx="74" cy="65" rx="5.2" ry="6.2" fill="#67e8f9" className="vn-mascot-eye" />
                  <circle cx="75.8" cy="62.8" r="2" fill="#ffffff" />
                </>
              )}
            </g>

            {/* Cute Cheeks & Smile */}
            <ellipse cx="45" cy="73" rx="3.8" ry="2.2" fill="#f472b6" opacity="0.45" />
            <ellipse cx="83" cy="73" rx="3.8" ry="2.2" fill="#f472b6" opacity="0.45" />
            <path d="M58,74 Q64,79 70,74" fill="none" stroke="#a5f3fc" strokeWidth="2.4" strokeLinecap="round" />

            {/* Dynamic Festival Accessory */}
            <FestivalAccessory seasonId={season?.id} />
          </g>
        </svg>
      </div>

      <div className="vn-mascot-bubble" role="status" aria-live="polite">
        <span className="vn-mascot-name">VAYO</span>
        <p className="vn-mascot-text">{greeting}</p>
      </div>
    </div>
  );
}

export default VaynoraMascot;
