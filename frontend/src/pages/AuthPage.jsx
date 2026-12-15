import { useState } from "react";
import Login from "../components/auth/Login";
import Register from "../components/auth/Register";

function AuthPage() {
  const [activePage, setActivePage] = useState("login");

  return (
    <main className="vaynora">

      {/* Background */}
      <div className="background-glow glow-purple" />
      <div className="background-glow glow-blue" />
      <div className="noise-overlay" />

      {/* Header */}
      <header className="site-header">

        <a href="/" className="brand-logo">
          <span className="brand-mark">V</span>
          <span>VAYNORA</span>
        </a>

        <div className="header-center">
          <span className="live-indicator" />
          A DIFFERENT KIND OF CONNECTION
        </div>

        <div className="header-right">
          <span>EST. 2026</span>
        </div>

      </header>

      {/* Main */}
      <section className="main-layout">

        {/* Visual Experience */}
        <section className="visual-section">

          <div className="visual-topline">
            <span>THE CONNECTION PROJECT</span>
            <span>01 — 02</span>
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
                A new space for the people, ideas and
                opportunities that move your world forward.
              </p>

              <div className="hero-signature">
                <span className="signature-line" />
                BEYOND EVERY CONNECTION.
              </div>

            </div>

            {/* Original Network Artwork */}
            <div className="network-art" aria-hidden="true">

              <div className="network-halo" />

              <svg
                className="network-svg"
                viewBox="0 0 500 500"
                fill="none"
              >

                <defs>
                  <linearGradient id="networkGradient" x1="0" y1="0" x2="1" y2="1">
                    <stop stopColor="#A78BFA" />
                    <stop offset="1" stopColor="#22D3EE" />
                  </linearGradient>

                  <radialGradient id="coreGradient">
                    <stop stopColor="#C4B5FD" />
                    <stop offset="0.5" stopColor="#7855E8" />
                    <stop offset="1" stopColor="#17132E" />
                  </radialGradient>
                </defs>

                {/* Network connections */}
                <g stroke="url(#networkGradient)" strokeWidth="1.2" opacity=".55">
                  <path d="M250 250 L100 100" />
                  <path d="M250 250 L400 105" />
                  <path d="M250 250 L420 340" />
                  <path d="M250 250 L90 380" />
                  <path d="M100 100 L400 105" />
                  <path d="M90 380 L420 340" />
                  <path d="M100 100 L90 380" />
                  <path d="M400 105 L420 340" />
                  <path d="M100 100 L250 40" />
                  <path d="M420 340 L250 455" />
                </g>

                {/* Outer circles */}
                <circle cx="250" cy="250" r="205" stroke="#8B5CF6" strokeOpacity=".18" />
                <circle cx="250" cy="250" r="155" stroke="#22D3EE" strokeOpacity=".2" strokeDasharray="4 9" />

                {/* Center core */}
                <circle cx="250" cy="250" r="75" fill="url(#coreGradient)" />
                <circle cx="250" cy="250" r="90" stroke="#A78BFA" strokeOpacity=".4" />

                <text
                  x="250"
                  y="266"
                  textAnchor="middle"
                  fill="white"
                  fontSize="50"
                  fontWeight="700"
                  fontFamily="sans-serif"
                >
                  V
                </text>

                {/* Nodes */}
                <g fill="#A78BFA">
                  <circle cx="100" cy="100" r="7" />
                  <circle cx="400" cy="105" r="7" />
                  <circle cx="420" cy="340" r="7" />
                  <circle cx="90" cy="380" r="7" />
                  <circle cx="250" cy="40" r="5" />
                  <circle cx="250" cy="455" r="5" />
                </g>

                <g fill="#22D3EE">
                  <circle cx="100" cy="100" r="13" fillOpacity=".15" />
                  <circle cx="400" cy="105" r="13" fillOpacity=".15" />
                  <circle cx="420" cy="340" r="13" fillOpacity=".15" />
                  <circle cx="90" cy="380" r="13" fillOpacity=".15" />
                </g>

              </svg>

              {/* Floating labels */}
              <div className="floating-label label-top">
                <span className="label-icon">✳</span>
                <div>
                  <strong>People</strong>
                  <small>Meaningful connections</small>
                </div>
              </div>

              <div className="floating-label label-right">
                <span className="label-icon">↗</span>
                <div>
                  <strong>Possibilities</strong>
                  <small>Ideas in motion</small>
                </div>
              </div>

              <div className="floating-label label-bottom">
                <span className="label-icon">◈</span>
                <div>
                  <strong>Communities</strong>
                  <small>Everything connected</small>
                </div>
              </div>

            </div>

          </div>

          {/* Bottom information */}
          <div className="visual-footer">

            <div>
              <span className="footer-number">01</span>
              <span>PERSONAL CONNECTIONS</span>
            </div>

            <div>
              <span className="footer-number">02</span>
              <span>BUSINESS RELATIONSHIPS</span>
            </div>

            <div>
              <span className="footer-number">03</span>
              <span>REAL-TIME COMMUNICATION</span>
            </div>

          </div>

        </section>

        {/* Authentication */}
        <section className="form-section">

          <div className="form-topline">
            <span>YOUR NEXT CHAPTER</span>
            <span className="form-status">
              <span /> SECURE ACCESS
            </span>
          </div>

          <div className="auth-panel">

            <div className="panel-decoration">
              V<span>.</span>
            </div>

            <div className="panel-content">

              <div className="panel-heading">
                <span className="panel-kicker">
                  {activePage === "login"
                    ? "WELCOME BACK"
                    : "JOIN THE CONNECTION"}
                </span>

                <h2>
                  {activePage === "login"
                    ? "Find your space."
                    : "Make it yours."}
                </h2>

                <p>
                  {activePage === "login"
                    ? "Your world is just one sign-in away."
                    : "Create your account and start connecting."}
                </p>
              </div>

              {activePage === "login" ? (
                <Login
                  onRegister={() => setActivePage("register")}
                />
              ) : (
                <Register
                  onLogin={() => setActivePage("login")}
                />
              )}

            </div>

          </div>

          <div className="form-footer">
            <span>VAYNORA © 2026</span>
            <span>MADE FOR CONNECTION.</span>
          </div>

        </section>

      </section>

    </main>
  );
}

export default AuthPage;