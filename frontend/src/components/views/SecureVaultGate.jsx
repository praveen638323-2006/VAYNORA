import { useEffect, useState } from "react";
import { Eye, EyeOff, KeyRound, Lock, ShieldCheck } from "lucide-react";
import API from "../../api";
import Button from "../ui/Button";

const KEYPAD = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"];

export default function SecureVaultGate({
  status,
  onUnlocked,
}) {
  const isConfigured = Boolean(status?.is_configured);
  const configuredLen = status?.pin_length === 6 ? 6 : 4;

  const [mode, setMode] = useState(isConfigured ? "unlock" : "setup");
  const [pinLength, setPinLength] = useState(configuredLen);
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [accountPassword, setAccountPassword] = useState("");
  const [autoLockMinutes, setAutoLockMinutes] = useState(status?.auto_lock_minutes || 5);
  const [showPin, setShowPin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [lockoutSecs, setLockoutSecs] = useState(Number(status?.remaining_lockout_seconds || 0));

  useEffect(() => {
    if (lockoutSecs <= 0) return undefined;
    const t = setInterval(() => setLockoutSecs((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [lockoutSecs]);

  const activeLen = mode === "unlock" ? configuredLen : pinLength;

  const handleDigit = (key) => {
    if (busy || lockoutSecs > 0) return;
    if (key === "C") {
      setPin("");
      return;
    }
    if (key === "⌫") {
      setPin((prev) => prev.slice(0, -1));
      return;
    }
    setPin((prev) => (prev.length < activeLen ? `${prev}${key}` : prev));
  };

  const handleUnlock = async (e) => {
    e.preventDefault();
    if (busy || lockoutSecs > 0) return;
    if (pin.length !== configuredLen) {
      setError(`Enter your ${configuredLen}-digit Vault PIN.`);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await API.post("/archive/security/unlock", { pin });
      setPin("");
      onUnlocked?.({
        token: res.data?.vault_token,
        autoLockMinutes: res.data?.auto_lock_minutes || 5,
        pinLength: configuredLen,
      });
    } catch (err) {
      const data = err?.response?.data;
      if (data?.retry_after_seconds) setLockoutSecs(Number(data.retry_after_seconds));
      setError(data?.message || "Incorrect PIN. Please try again.");
      setPin("");
    } finally {
      setBusy(false);
    }
  };

  const handleSetup = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (pin.length !== pinLength) {
      setError(`PIN must be exactly ${pinLength} numeric digits.`);
      return;
    }
    if (pin !== confirmPin) {
      setError("PIN confirmation does not match.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await API.post("/archive/security/setup", {
        pin,
        confirm_pin: confirmPin,
        pin_length: pinLength,
        auto_lock_minutes: Number(autoLockMinutes) || 5,
      });
      setPin("");
      setConfirmPin("");
      onUnlocked?.({
        token: res.data?.vault_token,
        autoLockMinutes: res.data?.security?.auto_lock_minutes || 5,
        pinLength: res.data?.security?.pin_length || pinLength,
      });
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to create Vault PIN.");
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!accountPassword) {
      setError("Enter your VAYNORA account password to verify your identity.");
      return;
    }
    if (pin.length !== pinLength) {
      setError(`New PIN must be exactly ${pinLength} digits.`);
      return;
    }
    if (pin !== confirmPin) {
      setError("PIN confirmation does not match.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await API.post("/archive/security/reset-pin", {
        account_password: accountPassword,
        new_pin: pin,
        confirm_pin: confirmPin,
        pin_length: pinLength,
      });
      setPin("");
      setConfirmPin("");
      setAccountPassword("");
      onUnlocked?.({
        token: res.data?.vault_token,
        autoLockMinutes: res.data?.security?.auto_lock_minutes || 5,
        pinLength: res.data?.security?.pin_length || pinLength,
      });
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to reset Vault PIN.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="vn-vault-page" aria-label="Secure Archive Vault lock screen">
      <div
        className="vn-card"
        style={{
          maxWidth: 420,
          margin: "36px auto",
          padding: 28,
          borderRadius: 20,
          border: "1px solid var(--border-strong)",
          background:
            "radial-gradient(circle at 80% 0%, rgba(139,92,246,0.22), transparent 50%), radial-gradient(circle at 10% 100%, rgba(34,211,238,0.12), transparent 48%), var(--bg-surface)",
          display: "grid",
          gap: 16,
          textAlign: "center",
        }}
      >
        <div
          style={{
            width: 56,
            height: 56,
            margin: "0 auto",
            borderRadius: 16,
            display: "grid",
            placeItems: "center",
            background: "rgba(139,92,246,0.22)",
            border: "1px solid rgba(139,92,246,0.5)",
            color: "#ede9fe",
          }}
        >
          {mode === "setup" ? <ShieldCheck size={28} /> : mode === "reset" ? <KeyRound size={26} /> : <Lock size={26} />}
        </div>

        <div>
          <span style={{ fontSize: 11, letterSpacing: "0.12em", color: "var(--accent-cyan)", fontWeight: 700 }}>
            VAYNORA SECURE VAULT
          </span>
          <h1 style={{ margin: "6px 0 4px", fontSize: 22 }}>
            {mode === "setup" ? "Create Vault PIN" : mode === "reset" ? "Reset Vault PIN" : "Vault Locked"}
          </h1>
          <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary)" }}>
            {mode === "setup"
              ? "Protect your archived conversations with a 4-digit or 6-digit PIN."
              : mode === "reset"
                ? "Reauthenticate with your VAYNORA account password to set a new PIN."
                : `Enter your ${configuredLen}-digit PIN to access archived conversations.`}
          </p>
        </div>

        <form
          onSubmit={mode === "setup" ? handleSetup : mode === "reset" ? handleReset : handleUnlock}
          style={{ display: "grid", gap: 12, textAlign: "left" }}
        >
          {(mode === "setup" || mode === "reset") && (
            <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
              {[4, 6].map((len) => (
                <Button
                  key={len}
                  type="button"
                  size="sm"
                  variant={pinLength === len ? "primary" : "secondary"}
                  onClick={() => {
                    setPinLength(len);
                    setPin("");
                    setConfirmPin("");
                  }}
                >
                  {len}-Digit PIN
                </Button>
              ))}
            </div>
          )}

          {mode === "reset" && (
            <div className="vn-auth-field">
              <label htmlFor="vault-account-pw">VAYNORA Account Password</label>
              <input
                id="vault-account-pw"
                type="password"
                autoComplete="current-password"
                placeholder="Enter your account password"
                value={accountPassword}
                onChange={(e) => setAccountPassword(e.target.value)}
                className="vn-auth-input"
              />
            </div>
          )}

          <div className="vn-auth-field">
            <label htmlFor="vault-pin-input">
              {mode === "unlock" ? `${configuredLen}-Digit PIN` : `New ${pinLength}-Digit PIN`}
            </label>
            <div style={{ position: "relative" }}>
              <input
                id="vault-pin-input"
                type={showPin ? "text" : "password"}
                inputMode="numeric"
                autoComplete="off"
                maxLength={activeLen}
                placeholder={"•".repeat(activeLen)}
                value={pin}
                disabled={lockoutSecs > 0}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, activeLen))}
                className="vn-auth-input"
                style={{
                  textAlign: "center",
                  letterSpacing: showPin ? "0.35em" : "0.5em",
                  fontSize: 20,
                  paddingRight: 40,
                }}
              />
              <button
                type="button"
                aria-label={showPin ? "Hide PIN" : "Show PIN"}
                onClick={() => setShowPin((v) => !v)}
                style={{
                  position: "absolute",
                  right: 10,
                  top: "50%",
                  transform: "translateY(-50%)",
                  border: 0,
                  background: "transparent",
                  color: "var(--text-secondary)",
                  cursor: "pointer",
                }}
              >
                {showPin ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </div>

          {(mode === "setup" || mode === "reset") && (
            <div className="vn-auth-field">
              <label htmlFor="vault-pin-confirm">Confirm {pinLength}-Digit PIN</label>
              <input
                id="vault-pin-confirm"
                type={showPin ? "text" : "password"}
                inputMode="numeric"
                autoComplete="off"
                maxLength={pinLength}
                placeholder={"•".repeat(pinLength)}
                value={confirmPin}
                onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, "").slice(0, pinLength))}
                className="vn-auth-input"
                style={{ textAlign: "center", letterSpacing: showPin ? "0.35em" : "0.5em", fontSize: 18 }}
              />
            </div>
          )}

          {mode === "setup" && (
            <div className="vn-auth-field">
              <label htmlFor="vault-autolock">Auto-lock inactivity timeout</label>
              <select
                id="vault-autolock"
                className="vn-auth-input"
                value={autoLockMinutes}
                onChange={(e) => setAutoLockMinutes(Number(e.target.value))}
              >
                <option value={1}>1 minute</option>
                <option value={5}>5 minutes (Recommended)</option>
                <option value={10}>10 minutes</option>
                <option value={15}>15 minutes</option>
                <option value={30}>30 minutes</option>
              </select>
            </div>
          )}

          {mode === "unlock" && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8, marginTop: 4 }}>
              {KEYPAD.map((key) => (
                <button
                  key={key}
                  type="button"
                  disabled={busy || lockoutSecs > 0}
                  onClick={() => handleDigit(key)}
                  className="vn-preview-tool-btn"
                  style={{ height: 44, fontSize: 16, fontWeight: 600, borderRadius: 12 }}
                >
                  {key}
                </button>
              ))}
            </div>
          )}

          {error && (
            <p role="alert" className="vn-inline-error" style={{ margin: 0, textAlign: "center" }}>
              {error}
            </p>
          )}
          {lockoutSecs > 0 && (
            <p role="status" style={{ margin: 0, fontSize: 12, color: "#fbbf24", textAlign: "center" }}>
              Temporarily locked. Retry in {lockoutSecs}s.
            </p>
          )}

          <Button type="submit" disabled={busy || lockoutSecs > 0} style={{ width: "100%", justifyContent: "center" }}>
            {busy
              ? "Verifying…"
              : mode === "setup"
                ? "Create PIN & Unlock Vault"
                : mode === "reset"
                  ? "Reset PIN & Unlock"
                  : "Unlock Vault"}
          </Button>
        </form>

        {isConfigured && (
          <div style={{ fontSize: 12.5 }}>
            {mode === "unlock" ? (
              <button
                type="button"
                onClick={() => {
                  setMode("reset");
                  setError("");
                  setPin("");
                  setConfirmPin("");
                }}
                style={{ border: 0, background: "transparent", color: "var(--accent-cyan)", cursor: "pointer" }}
              >
                Forgot PIN? Reset with account password
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMode("unlock");
                  setError("");
                  setPin("");
                  setConfirmPin("");
                  setAccountPassword("");
                }}
                style={{ border: 0, background: "transparent", color: "var(--text-secondary)", cursor: "pointer" }}
              >
                Back to PIN unlock
              </button>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
