import { useMemo, useState } from "react";
import ChatHeroIllustration from "../components/auth/ChatHeroIllustration";
import Login from "../components/auth/Login";
import NewYear2027Overlay from "../components/auth/NewYear2027Overlay";
import Register from "../components/auth/Register";
import VaynoraMascot from "../components/auth/VaynoraMascot";
import ThemeSwitcher from "../components/ui/ThemeSwitcher";
import {
  hasSeenSeasonGreeting,
  markSeasonGreetingSeen,
  resolveActiveSeason,
} from "../utils/seasonalBranding";
import "../components/auth/SeasonalLoginBranding.css";

const PARTICLE_SLOTS = [
  { left: "6%", delay: "0s", dur: "9s" },
  { left: "18%", delay: "1.4s", dur: "11s" },
  { left: "34%", delay: "2.8s", dur: "8.5s" },
  { left: "52%", delay: "0.9s", dur: "10.5s" },
  { left: "68%", delay: "3.2s", dur: "9.5s" },
  { left: "82%", delay: "1.8s", dur: "11.5s" },
  { left: "92%", delay: "4.0s", dur: "9.2s" },
];

function AuthPage() {
  const [activePage, setActivePage] = useState("login");

  const activeSeason = useMemo(() => {
    const search =
      typeof window !== "undefined" ? window.location.search || "" : "";
    return resolveActiveSeason(new Date(), search);
  }, []);

  const isLoginSeasonActive = activePage === "login" && Boolean(activeSeason);

  const [showCelebration, setShowCelebration] = useState(() => {
    if (!activeSeason?.hasHeroOverlay) return false;
    return !hasSeenSeasonGreeting(activeSeason.periodKey);
  });

  const handleDismissCelebration = () => {
    if (activeSeason?.periodKey) {
      markSeasonGreetingSeen(activeSeason.periodKey);
    }
    setShowCelebration(false);
  };

  const seasonStyle = isLoginSeasonActive
    ? {
        "--season-primary": activeSeason.primaryColor,
        "--season-secondary": activeSeason.secondaryColor,
        "--season-glow": activeSeason.accentGlow,
      }
    : undefined;

  return (
    <main
      className={`vaynora-auth${isLoginSeasonActive ? " vn-season-active" : ""}`}
      data-season={isLoginSeasonActive ? activeSeason.id : undefined}
      style={seasonStyle}
    >
      {/* Subtle Ambient Accent */}
      <div className="background-glow glow-primary" aria-hidden="true" />
      <div className="background-glow glow-cyan" aria-hidden="true" />

      {/* Login-Page-Only Seasonal Particles */}
      {isLoginSeasonActive && (
        <div className="vn-season-particles" aria-hidden="true">
          {PARTICLE_SLOTS.map((slot, idx) => (
            <span
              key={idx}
              className="vn-season-particle"
              style={{
                left: slot.left,
                animationDelay: slot.delay,
                animationDuration: slot.dur,
              }}
            >
              {activeSeason.decorations[idx % activeSeason.decorations.length]}
            </span>
          ))}
        </div>
      )}

      {/* Login-Page-Only New Year 2027 Celebration Overlay (once per user) */}
      {isLoginSeasonActive && showCelebration && (
        <NewYear2027Overlay
          season={activeSeason}
          onDismiss={handleDismissCelebration}
        />
      )}

      {/* Header */}
      <header className="site-header">
        <a href="/" className="brand-logo">
          <span className="brand-mark">
            {isLoginSeasonActive ? activeSeason.logoMark : "V"}
          </span>
          <span>VAYNORA</span>
          {isLoginSeasonActive && (
            <span className="vn-season-logo-sub">
              {activeSeason.logoSubtext}
            </span>
          )}
        </a>

        <div className="header-center">
          <span className="live-indicator" />
          <span>BEYOND EVERY CONNECTION</span>
        </div>

        <div className="header-right">
          <ThemeSwitcher compact />
        </div>
      </header>

      {/* Main Grid */}
      <section className="main-layout">
        {/* Visual Identity Section */}
        <section className="visual-section">
          <div className="visual-topline">
            <span>INTELLIGENT WORKSPACE</span>
            <span>EST. 2026</span>
          </div>

          <div className="visual-content">
            <div className="hero-copy">
              {activePage === "login" && (
                <VaynoraMascot season={activeSeason} />
              )}

              {isLoginSeasonActive && (
                <div className="vn-season-banner">
                  <span>{activeSeason.decorations[0]}</span>
                  <span>{activeSeason.badge}</span>
                </div>
              )}

              <p className="hero-kicker">
                <span /> COMMUNICATION WITHOUT BOUNDARIES
              </p>

              <h1>
                More than
                <br />
                <span>just a</span>
                <br />
                conversation<span className="hero-dot">.</span>
              </h1>

              <p className="hero-description">
                A structured workspace for personal connections, team
                conversations, and shared clarity that moves your work forward.
              </p>

              <div className="hero-signature">
                <span className="signature-line" />
                <span>BEYOND EVERY CONNECTION</span>
              </div>
            </div>

            {/* Animated Chat-Related Hero Illustration */}
            <div className="network-art">
              <ChatHeroIllustration />
            </div>
          </div>

          <div className="visual-footer">
            <div>
              <span className="footer-number">01</span>
              <span>PERSONAL MESSAGING</span>
            </div>
            <div>
              <span className="footer-number">02</span>
              <span>GROUP COLLABORATION</span>
            </div>
            <div>
              <span className="footer-number">03</span>
              <span>UNIFIED WORKSPACE</span>
            </div>
          </div>
        </section>

        {/* Authentication Card */}
        <section className="form-section">
          <div className="form-topline">
            <span>WORKSPACE ACCESS</span>
            <span className="form-status">
              <span /> JWT PROTECTED
            </span>
          </div>

          <div className="auth-panel">
            <div className="panel-content">
              <div className="panel-heading">
                <span className="panel-kicker">
                  {activePage === "login" ? "WELCOME BACK" : "REGISTER ACCOUNT"}
                </span>

                <h2>
                  {activePage === "login"
                    ? "Sign in to VAYNORA"
                    : "Join VAYNORA"}
                </h2>

                <p>
                  {activePage === "login"
                    ? "Pick up your conversations right where you left off."
                    : "Create your account and start connecting."}
                </p>
              </div>

              {activePage === "login" ? (
                <Login onRegister={() => setActivePage("register")} />
              ) : (
                <Register onLogin={() => setActivePage("login")} />
              )}
            </div>
          </div>

          <div className="form-footer">
            <span>VAYNORA © 2027</span>
            <span>BEYOND EVERY CONNECTION.</span>
          </div>
        </section>
      </section>
    </main>
  );
}

export default AuthPage;
