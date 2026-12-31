import { useState } from "react";
import { Eye, EyeOff, Lock } from "lucide-react";
import API from "../../api";
import Button from "../ui/Button";

export default function PersonalChatLockScreen({ onUnlocked, onForgotPassword }) {
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const handleUnlock = async (e) => {
    e.preventDefault();
    if (submitting) return;
    if (!password) {
      setError("Enter your Personal Chat password.");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const res = await API.post("/personal-chat/security/unlock", { password });
      if (res.data?.personal_chat_token) {
        sessionStorage.setItem("vaynora_personal_chat_token", res.data.personal_chat_token);
      }
      setPassword("");
      onUnlocked?.();
    } catch (err) {
      setError(err?.response?.data?.message || "Incorrect password. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      style={{
        display: "grid",
        placeItems: "center",
        padding: 28,
        flex: 1,
        minHeight: 340,
      }}
    >
      <div
        className="vn-card"
        style={{
          width: "min(380px, 94%)",
          padding: 26,
          display: "grid",
          gap: 14,
          textAlign: "center",
        }}
      >
        <div
          style={{
            width: 56,
            height: 56,
            margin: "0 auto",
            borderRadius: "50%",
            display: "grid",
            placeItems: "center",
            background: "rgba(139, 92, 246, 0.16)",
            border: "1px solid rgba(139, 92, 246, 0.35)",
          }}
        >
          <Lock size={24} color="var(--brand-soft)" />
        </div>
        <div>
          <h2 style={{ margin: "0 0 6px", fontSize: 19 }}>Personal Chats Locked</h2>
          <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-muted)" }}>
            Enter your Personal Chat password to view and send one-to-one messages. Groups and Archive Vault remain accessible.
          </p>
        </div>

        {error && (
          <div role="alert" className="vn-auth-alert vn-auth-alert--error" style={{ margin: 0, textAlign: "left" }}>
            {error}
          </div>
        )}

        <form onSubmit={handleUnlock} style={{ display: "grid", gap: 10 }}>
          <div style={{ position: "relative" }}>
            <input
              type={showPassword ? "text" : "password"}
              className="vn-auth-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter Personal Chat password"
              autoComplete="current-password"
              style={{ paddingRight: 36 }}
            />
            <button
              type="button"
              className="vn-icon-btn"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              style={{ position: "absolute", right: 4, top: "50%", transform: "translateY(-50%)" }}
            >
              {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
          <Button type="submit" disabled={submitting}>
            {submitting ? "Unlocking..." : "Unlock Personal Chats"}
          </Button>
        </form>

        {onForgotPassword && (
          <button
            type="button"
            className="vn-text-action"
            onClick={onForgotPassword}
            style={{ justifySelf: "center", fontSize: 12 }}
          >
            Forgot password? Reset with account password
          </button>
        )}
      </div>
    </div>
  );
}
