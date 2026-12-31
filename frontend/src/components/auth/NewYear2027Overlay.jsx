import { useEffect } from "react";
import "./SeasonalLoginBranding.css";

const BRAND_LETTERS = ["V", "A", "Y", "N", "O", "R", "A"];

function NewYear2027Overlay({ season, onDismiss }) {
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        onDismiss?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onDismiss]);

  return (
    <div
      className="vn-ny2027-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Happy New Year 2027 celebration greeting"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onDismiss?.();
        }
      }}
    >
      <div className="vn-ny2027-fireworks" aria-hidden="true">
        <span className="vn-ny2027-burst vn-ny2027-burst--1" />
        <span className="vn-ny2027-burst vn-ny2027-burst--2" />
        <span className="vn-ny2027-burst vn-ny2027-burst--3" />
        <span className="vn-ny2027-burst vn-ny2027-burst--4" />
      </div>

      <div className="vn-ny2027-card">
        <div className="vn-ny2027-letters" aria-label="VAYNORA">
          {BRAND_LETTERS.map((letter, idx) => (
            <span
              key={`${letter}-${idx}`}
              className="vn-ny2027-letter"
              style={{ animationDelay: `${idx * 0.08}s` }}
            >
              {letter}
            </span>
          ))}
        </div>

        <div className="vn-ny2027-year">2027</div>

        <h2 className="vn-ny2027-heading">
          {season?.greetingTitle || "HAPPY NEW YEAR 2027"}
        </h2>

        <p className="vn-ny2027-tagline">
          {season?.greetingTagline ||
            "New Year. New Connections. New Possibilities."}
        </p>

        <p className="vn-ny2027-message">
          {season?.greetingMessage ||
            "Wishing you a year filled with meaningful conversations and bright new beginnings on VAYNORA."}
        </p>

        <button
          type="button"
          className="vn-ny2027-cta"
          onClick={onDismiss}
          autoFocus
        >
          {season?.ctaLabel || "Let's Celebrate"}
        </button>
      </div>
    </div>
  );
}

export default NewYear2027Overlay;
