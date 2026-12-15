import { useState } from "react";
import Login from "../components/auth/Login";
import Register from "../components/auth/Register";
import ThemeSwitcher from "../components/ui/ThemeSwitcher";

function AuthPage() {
  const [activePage, setActivePage] = useState("login");

  return (
    <main className="vaynora-auth">
      {/* Subtle Ambient Accent */}
      <div className="background-glow glow-primary" aria-hidden="true" />
      <div className="background-glow glow-cyan" aria-hidden="true" />

      {/* Header */}
      <header className="site-header">
        <a href="/" className="brand-logo">
          <span className="brand-mark">V</span>
          <span>VAYNORA</span>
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

            {/* Subtle Network Artwork */}
            <div className="network-art" aria-hidden="true">
              <svg className="network-svg" viewBox="0 0 500 500" fill="none">
                <g stroke="var(--brand-soft)" strokeWidth="1.2" opacity="0.35">
                  <path d="M250 250 L100 100" />
                  <path d="M250 250 L400 105" />
                  <path d="M250 250 L420 340" />
                  <path d="M250 250 L90 380" />
                  <path d="M100 100 L400 105" />
                  <path d="M90 380 L420 340" />
                  <path d="M100 100 L90 380" />
                  <path d="M400 105 L420 340" />
                </g>

                <circle cx="250" cy="250" r="205" stroke="var(--brand-primary)" strokeOpacity="0.18" />
                <circle cx="250" cy="250" r="150" stroke="var(--accent-cyan)" strokeOpacity="0.22" strokeDasharray="4 9" />
                <circle cx="250" cy="250" r="70" fill="var(--bg-surface)" stroke="var(--brand-soft)" strokeOpacity="0.55" />

                <text
                  x="250"
                  y="266"
                  textAnchor="middle"
                  fill="var(--text-primary)"
                  fontSize="46"
                  fontWeight="700"
                  fontFamily="Space Grotesk, sans-serif"
                >
                  V
                </text>

                <g fill="var(--brand-soft)">
                  <circle cx="100" cy="100" r="6" />
                  <circle cx="400" cy="105" r="6" />
                  <circle cx="420" cy="340" r="6" />
                  <circle cx="90" cy="380" r="6" />
                </g>
              </svg>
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
                  {activePage === "login" ? "WELCOME BACK" : "CREATE ACCOUNT"}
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
            <span>VAYNORA © 2026</span>
            <span>BEYOND EVERY CONNECTION.</span>
          </div>
        </section>
      </section>
    </main>
  );
}

export default AuthPage;
