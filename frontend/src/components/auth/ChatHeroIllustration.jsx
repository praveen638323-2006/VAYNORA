import "./AuthHero.css";

export default function ChatHeroIllustration() {
  return (
    <div className="vn-chat-hero" aria-hidden="true">
      {/* Ambient backdrop rings */}
      <div className="vn-hero-ring vn-hero-ring--outer" />
      <div className="vn-hero-ring vn-hero-ring--mid" />

      {/* Animated SVG connection network */}
      <svg className="vn-hero-svg" viewBox="0 0 460 360" fill="none">
        <defs>
          <linearGradient id="vnConnGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="var(--brand-soft, #a78bfa)" stopOpacity="0.85" />
            <stop offset="100%" stopColor="var(--accent-cyan, #22d3ee)" stopOpacity="0.7" />
          </linearGradient>
          <radialGradient id="vnNodeGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--brand-primary, #8b5cf6)" stopOpacity="0.45" />
            <stop offset="100%" stopColor="var(--brand-primary, #8b5cf6)" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Central radial glow */}
        <circle cx="230" cy="180" r="110" fill="url(#vnNodeGlow)" className="vn-hero-glow-pulse" />

        {/* Flowing dashed connection lines */}
        <path
          d="M230 180 Q150 110 88 86"
          stroke="url(#vnConnGrad)"
          strokeWidth="1.6"
          strokeDasharray="6 7"
          className="vn-conn-line"
        />
        <path
          d="M230 180 Q320 118 372 90"
          stroke="url(#vnConnGrad)"
          strokeWidth="1.6"
          strokeDasharray="6 7"
          className="vn-conn-line vn-conn-line--rev"
        />
        <path
          d="M230 180 Q145 250 96 278"
          stroke="url(#vnConnGrad)"
          strokeWidth="1.6"
          strokeDasharray="6 7"
          className="vn-conn-line"
        />
        <path
          d="M230 180 Q320 250 368 272"
          stroke="url(#vnConnGrad)"
          strokeWidth="1.6"
          strokeDasharray="6 7"
          className="vn-conn-line vn-conn-line--rev"
        />

        {/* Satellite conversation nodes */}
        <circle cx="88" cy="86" r="6" fill="var(--accent-cyan, #22d3ee)" className="vn-node-dot" />
        <circle cx="372" cy="90" r="6" fill="var(--brand-soft, #a78bfa)" className="vn-node-dot vn-node-dot--delay" />
        <circle cx="96" cy="278" r="5.5" fill="var(--brand-soft, #a78bfa)" className="vn-node-dot" />
        <circle cx="368" cy="272" r="5.5" fill="var(--accent-cyan, #22d3ee)" className="vn-node-dot vn-node-dot--delay" />
      </svg>

      {/* Central VAYNORA hub node */}
      <div className="vn-hero-hub">
        <span className="vn-hero-hub-mark">V</span>
        <span className="vn-hero-hub-pulse" />
      </div>

      {/* Floating Personal Chat Bubble (Top Left) */}
      <div className="vn-float-card vn-float-card--tl">
        <div className="vn-float-avatar vn-float-avatar--cyan">P</div>
        <div className="vn-float-body">
          <span className="vn-float-text">Meet at 6 PM?</span>
          <span className="vn-float-meta">
            Just now <span className="vn-double-tick">✓✓</span>
          </span>
        </div>
        <span className="vn-float-badge">2</span>
      </div>

      {/* Floating Group Chat Bubble (Top Right) */}
      <div className="vn-float-card vn-float-card--tr">
        <div className="vn-avatar-stack">
          <span className="vn-stack-dot vn-stack-dot--1">A</span>
          <span className="vn-stack-dot vn-stack-dot--2">K</span>
          <span className="vn-stack-dot vn-stack-dot--3">+4</span>
        </div>
        <div className="vn-float-body">
          <span className="vn-float-text">Team Sync · Encrypted</span>
          <span className="vn-float-meta">Live group channel</span>
        </div>
      </div>

      {/* Floating Typing Indicator Bubble (Bottom Left) */}
      <div className="vn-float-card vn-float-card--bl">
        <span className="vn-presence-pulse" />
        <span className="vn-float-text">Typing</span>
        <span className="vn-typing-dots">
          <i />
          <i />
          <i />
        </span>
      </div>

      {/* Floating Delivery / Lock Badge (Bottom Right) */}
      <div className="vn-float-card vn-float-card--br">
        <div className="vn-float-shield">🔒</div>
        <div className="vn-float-body">
          <span className="vn-float-text">AES-256-GCM</span>
          <span className="vn-float-meta">Lock Vault Ready</span>
        </div>
      </div>
    </div>
  );
}
