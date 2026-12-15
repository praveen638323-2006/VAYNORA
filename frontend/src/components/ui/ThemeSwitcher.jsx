import { Check } from "lucide-react";
import { useTheme } from "../../hooks/useTheme";

function ThemeSwitcher({ compact = false }) {
  const { theme, setTheme, themes } = useTheme();

  if (compact) {
    return (
      <div className="vn-theme-compact" role="group" aria-label="Theme switcher">
        {themes.map((item) => {
          const isActive = theme === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`vn-theme-dot-btn ${isActive ? "active" : ""}`}
              onClick={() => setTheme(item.id)}
              title={`Switch theme to ${item.name}`}
              aria-label={`Switch theme to ${item.name}`}
              aria-pressed={isActive}
            >
              <span
                className="vn-theme-dot"
                style={{
                  background: `linear-gradient(135deg, ${item.swatches[0]} 50%, ${item.swatches[2]} 50%)`,
                }}
              />
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="vn-theme-grid" role="radiogroup" aria-label="Select application theme">
      {themes.map((item) => {
        const isActive = theme === item.id;
        return (
          <button
            key={item.id}
            type="button"
            role="radio"
            aria-checked={isActive}
            className={`vn-theme-card ${isActive ? "active" : ""}`}
            onClick={() => setTheme(item.id)}
          >
            <div className="vn-theme-card-title">
              <span>{item.name}</span>
              {isActive && <Check size={16} color="var(--brand-primary)" />}
            </div>

            <div className="vn-theme-swatches" aria-hidden="true">
              {item.swatches.map((hex) => (
                <span
                  key={hex}
                  className="vn-theme-swatch"
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>

            <p className="vn-theme-card-desc">{item.description}</p>
          </button>
        );
      })}
    </div>
  );
}

export default ThemeSwitcher;
