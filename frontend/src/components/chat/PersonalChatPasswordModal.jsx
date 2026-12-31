import { useState } from "react";
import { createPortal } from "react-dom";
import { Eye, EyeOff, Lock, X } from "lucide-react";
import API from "../../api";
import Button from "../ui/Button";

export default function PersonalChatPasswordModal({
  open,
  mode = "setup", // setup | change | disable | reset
  onClose,
  onSuccess,
}) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [accountPassword, setAccountPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  if (!open) return null;

  const titles = {
    setup: "Set Personal Chat Password",
    change: "Change Personal Chat Password",
    disable: "Disable Personal Chat Password",
    reset: "Reset Personal Chat Password",
  };

  const resetFields = () => {
    setCurrentPassword("");
    setAccountPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setError("");
    setNotice("");
  };

  const handleClose = () => {
    resetFields();
    onClose?.();
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError("");
    setNotice("");

    if (mode === "setup") {
      if (newPassword.length < 6) {
        setError("Password must be at least 6 characters.");
        return;
      }
      if (newPassword !== confirmPassword) {
        setError("Password confirmation does not match.");
        return;
      }
    } else if (mode === "change") {
      if (!currentPassword) {
        setError("Enter your current Personal Chat password.");
        return;
      }
      if (newPassword.length < 6) {
        setError("New password must be at least 6 characters.");
        return;
      }
      if (newPassword !== confirmPassword) {
        setError("Password confirmation does not match.");
        return;
      }
    } else if (mode === "disable") {
      if (!currentPassword) {
        setError("Enter your current Personal Chat password to disable protection.");
        return;
      }
    } else if (mode === "reset") {
      if (!accountPassword) {
        setError("Enter your VAYNORA account password to verify your identity.");
        return;
      }
      if (newPassword.length < 6) {
        setError("New password must be at least 6 characters.");
        return;
      }
      if (newPassword !== confirmPassword) {
        setError("Password confirmation does not match.");
        return;
      }
    }

    setSubmitting(true);
    try {
      let res;
      if (mode === "setup") {
        res = await API.post("/personal-chat/security/setup", {
          password: newPassword,
          confirm_password: confirmPassword,
        });
      } else if (mode === "change") {
        res = await API.post("/personal-chat/security/change-password", {
          current_password: currentPassword,
          new_password: newPassword,
          confirm_password: confirmPassword,
        });
      } else if (mode === "disable") {
        res = await API.post("/personal-chat/security/disable", {
          current_password: currentPassword,
        });
      } else {
        res = await API.post("/personal-chat/security/reset-password", {
          account_password: accountPassword,
          new_password: newPassword,
          confirm_password: confirmPassword,
        });
      }

      if (res.data?.personal_chat_token) {
        sessionStorage.setItem("vaynora_personal_chat_token", res.data.personal_chat_token);
      } else if (mode === "disable") {
        sessionStorage.removeItem("vaynora_personal_chat_token");
      }

      setNotice(res.data?.message || "Saved successfully.");
      onSuccess?.(mode, res.data);
      setTimeout(() => {
        resetFields();
        onClose?.();
      }, 450);
    } catch (err) {
      setError(err?.response?.data?.message || "Operation failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={titles[mode]}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        background: "rgba(5, 8, 18, 0.72)",
        backdropFilter: "blur(6px)",
        overflowY: "auto",
      }}
    >
      <div
        className="vn-card"
        style={{
          position: "relative",
          zIndex: 10000,
          width: "min(440px, 100%)",
          maxHeight: "calc(100dvh - 32px)",
          overflowY: "auto",
          overflowX: "hidden",
          padding: 22,
          borderRadius: 16,
          background: "var(--bg-surface, #131827)",
          border: "1px solid var(--border-strong, rgba(255,255,255,0.14))",
          boxShadow: "0 24px 64px rgba(0, 0, 0, 0.65)",
          display: "flex",
          flexDirection: "column",
          gap: 14,
          boxSizing: "border-box",
        }}
      >
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10, flexShrink: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 0, flex: 1 }}>
            <Lock size={19} color="var(--brand-soft, #a78bfa)" style={{ flexShrink: 0 }} />
            <h2
              style={{
                margin: 0,
                fontSize: 17,
                lineHeight: 1.35,
                fontWeight: 700,
                color: "var(--text-primary, #f8fafc)",
                wordBreak: "break-word",
              }}
            >
              {titles[mode]}
            </h2>
          </div>
          <button
            type="button"
            className="vn-icon-btn"
            onClick={handleClose}
            aria-label="Close password modal"
            style={{ flexShrink: 0 }}
          >
            <X size={18} />
          </button>
        </div>

        <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: "var(--text-secondary, #94a3b8)" }}>
          {mode === "setup" && "This password protects only your Personal Chats and is completely independent of your Archive Vault PIN."}
          {mode === "change" && "Verify your current Personal Chat password to set a new one."}
          {mode === "disable" && "Verify your current Personal Chat password to remove lock protection from Personal Chats."}
          {mode === "reset" && "Enter your main VAYNORA account password to securely reset your Personal Chat password."}
        </p>

        {error && <div role="alert" className="vn-auth-alert vn-auth-alert--error" style={{ margin: 0 }}>{error}</div>}
        {notice && <div role="status" className="vn-auth-alert vn-auth-alert--success" style={{ margin: 0 }}>{notice}</div>}

        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 12, width: "100%", boxSizing: "border-box" }}>
          {(mode === "change" || mode === "disable") && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6, width: "100%" }}>
              <label htmlFor="pc-current-password" style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-primary, #f1f5f9)", display: "block" }}>
                Current Personal Chat Password
              </label>
              <div style={{ position: "relative", width: "100%" }}>
                <input
                  id="pc-current-password"
                  type={showCurrent ? "text" : "password"}
                  className="vn-auth-input"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  autoComplete="current-password"
                  style={{ width: "100%", boxSizing: "border-box", paddingRight: 40 }}
                />
                <button
                  type="button"
                  className="vn-icon-btn"
                  onClick={() => setShowCurrent((v) => !v)}
                  aria-label={showCurrent ? "Hide password" : "Show password"}
                  style={{ position: "absolute", right: 6, top: "50%", transform: "translateY(-50%)" }}
                >
                  {showCurrent ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>
          )}

          {mode === "reset" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6, width: "100%" }}>
              <label htmlFor="pc-account-password" style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-primary, #f1f5f9)", display: "block" }}>
                VAYNORA Account Password
              </label>
              <div style={{ position: "relative", width: "100%" }}>
                <input
                  id="pc-account-password"
                  type={showCurrent ? "text" : "password"}
                  className="vn-auth-input"
                  value={accountPassword}
                  onChange={(e) => setAccountPassword(e.target.value)}
                  autoComplete="current-password"
                  style={{ width: "100%", boxSizing: "border-box", paddingRight: 40 }}
                />
                <button
                  type="button"
                  className="vn-icon-btn"
                  onClick={() => setShowCurrent((v) => !v)}
                  aria-label={showCurrent ? "Hide password" : "Show password"}
                  style={{ position: "absolute", right: 6, top: "50%", transform: "translateY(-50%)" }}
                >
                  {showCurrent ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>
          )}

          {mode !== "disable" && (
            <>
              <div style={{ display: "flex", flexDirection: "column", gap: 6, width: "100%" }}>
                <label htmlFor="pc-new-password" style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-primary, #f1f5f9)", display: "block" }}>
                  {mode === "setup" ? "New Password (min 6 characters)" : "New Personal Chat Password"}
                </label>
                <div style={{ position: "relative", width: "100%" }}>
                  <input
                    id="pc-new-password"
                    type={showNew ? "text" : "password"}
                    className="vn-auth-input"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    autoComplete="new-password"
                    style={{ width: "100%", boxSizing: "border-box", paddingRight: 40 }}
                  />
                  <button
                    type="button"
                    className="vn-icon-btn"
                    onClick={() => setShowNew((v) => !v)}
                    aria-label={showNew ? "Hide password" : "Show password"}
                    style={{ position: "absolute", right: 6, top: "50%", transform: "translateY(-50%)" }}
                  >
                    {showNew ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6, width: "100%" }}>
                <label htmlFor="pc-confirm-password" style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-primary, #f1f5f9)", display: "block" }}>
                  Confirm Password
                </label>
                <div style={{ position: "relative", width: "100%" }}>
                  <input
                    id="pc-confirm-password"
                    type={showConfirm ? "text" : "password"}
                    className="vn-auth-input"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    autoComplete="new-password"
                    style={{ width: "100%", boxSizing: "border-box", paddingRight: 40 }}
                  />
                  <button
                    type="button"
                    className="vn-icon-btn"
                    onClick={() => setShowConfirm((v) => !v)}
                    aria-label={showConfirm ? "Hide password" : "Show password"}
                    style={{ position: "absolute", right: 6, top: "50%", transform: "translateY(-50%)" }}
                  >
                    {showConfirm ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>
            </>
          )}

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 6, flexWrap: "wrap" }}>
            <Button type="button" variant="secondary" size="sm" onClick={handleClose} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" size="sm" variant={mode === "disable" ? "danger" : "primary"} disabled={submitting}>
              {submitting ? "Saving..." : mode === "disable" ? "Disable Protection" : "Save"}
            </Button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
