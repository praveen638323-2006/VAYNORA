import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  BriefcaseBusiness,
  Camera,
  KeyRound,
  Laptop,
  LogOut,
  Palette,
  RefreshCw,
  Shield,
  ShieldAlert,
  Trash2,
  UserRound,
} from "lucide-react";
import API from "../../api";
import { useToast } from "../../hooks/useToast";
import Avatar from "../ui/Avatar";
import Button from "../ui/Button";
import { useTheme } from "../../hooks/useTheme";
import { ALLOWED_CHAT_BG_TYPES, MAX_CHAT_BG_BYTES } from "../../utils/theme";
import ThemeSwitcher from "../ui/ThemeSwitcher";
import BlockedContactsSection from "../contacts/BlockedContactsSection";

function formatSessionDate(iso) {
  if (!iso) return "Unknown";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Unknown";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function SettingsView({
  user,
  onUserUpdated,
  onBack,
  onLogout,
  onLogoutAll,
  onEnableBusinessAccount,
  onOpenBusinessWorkspace,
}) {
  const toast = useToast();
  const { chatBackground, updateChatBackground, resetChatBackground } = useTheme();
  const bgInputRef = useRef(null);
  const [draftBgUrl, setDraftBgUrl] = useState(chatBackground?.imageDataUrl || "");
  const [draftBgOpacity, setDraftBgOpacity] = useState(chatBackground?.opacity ?? 0.28);
  const [draftBgFit, setDraftBgFit] = useState(chatBackground?.fit || "cover");
  const [bgError, setBgError] = useState("");
  const [fullName, setFullName] = useState(user?.full_name || "");
  const [bio, setBio] = useState(user?.bio || "");
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarError, setAvatarError] = useState("");
  const avatarInputRef = useRef(null);
  const [enablingBusiness, setEnablingBusiness] = useState(false);
  const [error, setError] = useState("");

  // Active sessions & password security state
  const [sessions, setSessions] = useState([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionBusyId, setSessionBusyId] = useState(null);
  const [revokingOthers, setRevokingOthers] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState("");

  const loadSessions = useCallback(async () => {
    try {
      setSessionsLoading(true);
      const res = await API.get("/auth/sessions");
      setSessions(res.data?.sessions || []);
    } catch {
      // Keep quiet on initial passive load if offline
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await API.get("/auth/sessions");
        if (active) {
          setSessions(res.data?.sessions || []);
        }
      } catch {
        // Ignore passive offline load failure
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleAvatarSelected = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setAvatarError("");

    const allowedTypes = ["image/png", "image/jpeg", "image/webp"];
    if (!allowedTypes.includes(file.type)) {
      setAvatarError("Please choose a PNG, JPG, or WEBP image.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setAvatarError("Profile image must be 5 MB or smaller.");
      return;
    }

    const formData = new FormData();
    formData.append("avatar", file);
    try {
      setUploadingAvatar(true);
      const response = await API.post("/auth/me/avatar", formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const updatedUser = response.data?.user;
      if (updatedUser) {
        onUserUpdated?.(updatedUser);
        if (localStorage.getItem("user")) {
          localStorage.setItem("user", JSON.stringify(updatedUser));
        }
        if (sessionStorage.getItem("user")) {
          sessionStorage.setItem("user", JSON.stringify(updatedUser));
        }
      }
      toast.success("Profile photo updated.");
    } catch (err) {
      const msg = err.response?.data?.message || "Unable to upload profile image.";
      setAvatarError(msg);
      toast.error(msg);
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setError("");

    const trimmed = fullName.trim();
    if (!trimmed) {
      setError("Full name cannot be empty.");
      return;
    }

    try {
      setSaving(true);
      const response = await API.put("/auth/me", {
        full_name: trimmed,
        bio: bio.trim(),
      });
      const updatedUser = response.data.user;

      if (updatedUser) {
        onUserUpdated(updatedUser);
        if (localStorage.getItem("user")) {
          localStorage.setItem("user", JSON.stringify(updatedUser));
        }
        if (sessionStorage.getItem("user")) {
          sessionStorage.setItem("user", JSON.stringify(updatedUser));
        }
      }

      toast.success("Profile updated.");
    } catch (err) {
      const msg =
        err.response?.data?.message || "Unable to update profile.";
      setError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setPasswordError("");

    if (!currentPassword || !newPassword) {
      setPasswordError("Both current and new passwords are required.");
      return;
    }
    if (newPassword.length < 8) {
      setPasswordError("New password must contain at least 8 characters.");
      return;
    }

    try {
      setChangingPassword(true);
      const res = await API.post("/auth/change-password", {
        current_password: currentPassword,
        new_password: newPassword,
      });
      setCurrentPassword("");
      setNewPassword("");
      toast.success(
        res.data?.revoked_other_sessions > 0
          ? `Password updated and ${res.data.revoked_other_sessions} other session(s) signed out.`
          : "Password updated successfully."
      );
      await loadSessions();
    } catch (err) {
      const msg =
        err.response?.data?.message || "Unable to update password.";
      setPasswordError(msg);
      toast.error(msg);
    } finally {
      setChangingPassword(false);
    }
  };

  const handleRevokeSession = async (sess) => {
    if (!sess?.session_id) return;
    try {
      setSessionBusyId(sess.session_id);
      const res = await API.delete(`/auth/sessions/${sess.session_id}`);
      if (res.data?.revoked_current) {
        toast.info("Current session revoked.");
        onLogout?.();
        return;
      }
      setSessions((prev) =>
        prev.filter((item) => item.session_id !== sess.session_id)
      );
      toast.success("Session revoked.");
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to revoke session.");
    } finally {
      setSessionBusyId(null);
    }
  };

  const handleRevokeOthers = async () => {
    try {
      setRevokingOthers(true);
      const res = await API.post("/auth/sessions/revoke-others");
      toast.success(
        res.data?.revoked_count > 0
          ? `Signed out ${res.data.revoked_count} other session(s).`
          : "No other active sessions found."
      );
      await loadSessions();
    } catch (err) {
      toast.error(
        err.response?.data?.message || "Failed to revoke other sessions."
      );
    } finally {
      setRevokingOthers(false);
    }
  };

  return (
    <main className="vn-workspace-view" aria-label="Settings">
      <div className="vn-view-container">
        <header className="vn-view-header" style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
          {onBack && (
            <button
              type="button"
              className="vn-icon-btn"
              onClick={onBack}
              aria-label="Go back"
              title="Back to previous page"
              style={{ marginTop: 4, flexShrink: 0 }}
            >
              <ArrowLeft size={19} />
            </button>
          )}
          <div>
            <p className="vn-eyebrow">PREFERENCES</p>
            <h1>Settings</h1>
            <p className="vn-view-subtitle">
              Manage your profile, theme appearance, password, and active sessions.
            </p>
          </div>
        </header>

        <section className="vn-card vn-settings-section">
          <div className="vn-settings-heading">
            <UserRound size={18} color="var(--brand-soft)" />
            <div>
              <h2>Profile Information</h2>
              <p>Update the display name shown in personal and group chats.</p>
            </div>
          </div>

          <div className="vn-settings-profile-summary">
            <Avatar name={user?.full_name} src={user?.profile_picture} size={56} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <strong>{user?.full_name}</strong>
              <small>{user?.email}</small>
            </div>
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              hidden
              onChange={handleAvatarSelected}
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={uploadingAvatar}
              onClick={() => avatarInputRef.current?.click()}
            >
              <Camera size={14} />
              <span>{uploadingAvatar ? "Uploading..." : "Change Photo"}</span>
            </Button>
          </div>
          {avatarError && (
            <p role="alert" className="vn-auth-alert vn-auth-alert--error">
              {avatarError}
            </p>
          )}

          <form onSubmit={handleSaveProfile} className="vn-settings-form">
            <div className="vn-auth-field">
              <label htmlFor="settings-full-name">Full name</label>
              <input
                id="settings-full-name"
                type="text"
                maxLength={100}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="vn-auth-input"
              />
            </div>

            <div className="vn-auth-field">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <label htmlFor="settings-bio">Bio</label>
                <small style={{ color: "var(--text-secondary)", fontSize: 12 }}>
                  {bio.length} / 280
                </small>
              </div>
              <textarea
                id="settings-bio"
                rows={3}
                maxLength={280}
                placeholder="Write a short bio visible to your contacts..."
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                className="vn-auth-input vn-textarea"
              />
              {bio.trim() && (
                <button
                  type="button"
                  onClick={() => setBio("")}
                  style={{ border: 0, background: "transparent", color: "var(--text-secondary)", fontSize: 12, cursor: "pointer", padding: 0, marginTop: 4, textAlign: "left" }}
                >
                  Clear bio
                </button>
              )}
            </div>

            {error && (
              <p role="alert" className="vn-auth-alert vn-auth-alert--error">
                {error}
              </p>
            )}

            <div>
              <Button type="submit" size="sm" disabled={saving}>
                {saving ? "Saving..." : "Save Profile"}
              </Button>
            </div>
          </form>
        </section>

        <section className="vn-card vn-settings-section">
          <div className="vn-settings-heading">
            <Palette size={18} color="var(--accent-cyan)" />
            <div>
              <h2>Theme Customization</h2>
              <p>
                Switch themes live across the entire platform. Saved
                automatically on this device.
              </p>
            </div>
          </div>

          <ThemeSwitcher />

          <div style={{ marginTop: 18, paddingTop: 16, borderTop: "1px solid var(--border-subtle)" }}>
            <h3 style={{ margin: "0 0 6px", fontSize: 15 }}>Custom Chat Background</h3>
            <p style={{ margin: "0 0 12px", fontSize: 13, color: "var(--text-secondary)" }}>
              Choose a JPG, PNG, or WebP image (max 2.5 MB) with adjustable opacity and fit.
            </p>
            <input
              ref={bgInputRef}
              type="file"
              accept="image/jpeg,image/jpg,image/png,image/webp"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                setBgError("");
                if (!ALLOWED_CHAT_BG_TYPES.has(file.type)) {
                  setBgError("Please choose a JPG, JPEG, PNG, or WebP image.");
                  return;
                }
                if (file.size > MAX_CHAT_BG_BYTES) {
                  setBgError("Image must be 2.5 MB or smaller.");
                  return;
                }
                const reader = new FileReader();
                reader.onload = () => setDraftBgUrl(String(reader.result || ""));
                reader.onerror = () => setBgError("Could not read selected image.");
                reader.readAsDataURL(file);
              }}
            />
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
              <Button type="button" size="sm" variant="secondary" onClick={() => bgInputRef.current?.click()}>
                Choose Image
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={!draftBgUrl}
                onClick={() => {
                  const res = updateChatBackground(
                    { mode: "custom", imageDataUrl: draftBgUrl, opacity: draftBgOpacity, fit: draftBgFit },
                    user?.id
                  );
                  if (res?.ok) toast.success("Custom chat background applied.");
                  else setBgError("Storage quota exceeded. Try a smaller image.");
                }}
              >
                Apply Background
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  resetChatBackground(user?.id);
                  setDraftBgUrl("");
                  setBgError("");
                  toast.success("Restored default chat background.");
                }}
              >
                Remove Background
              </Button>
            </div>
            {bgError && <p role="alert" className="vn-inline-error" style={{ marginBottom: 10 }}>{bgError}</p>}
            {draftBgUrl && (
              <div style={{ display: "grid", gap: 10, maxWidth: 420 }}>
                <div style={{ position: "relative", height: 110, borderRadius: 12, overflow: "hidden", border: "1px solid var(--border-subtle)", background: "var(--bg-app)" }}>
                  <img
                    src={draftBgUrl}
                    alt="Chat background preview"
                    onError={() => setBgError("Preview image failed to load.")}
                    style={{ width: "100%", height: "100%", objectFit: draftBgFit, opacity: draftBgOpacity }}
                  />
                  <span style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", fontSize: 12, fontWeight: 600, color: "var(--text-primary)", pointerEvents: "none" }}>
                    Message Preview
                  </span>
                </div>
                <label style={{ display: "grid", gap: 4, fontSize: 12, color: "var(--text-secondary)" }}>
                  <span>Opacity: {Math.round(draftBgOpacity * 100)}%</span>
                  <input
                    type="range"
                    min="0.05"
                    max="1"
                    step="0.05"
                    value={draftBgOpacity}
                    onChange={(e) => setDraftBgOpacity(Number(e.target.value))}
                  />
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12, color: "var(--text-secondary)" }}>
                  <span>Fit</span>
                  <select
                    className="vn-auth-input"
                    style={{ width: "auto" }}
                    value={draftBgFit}
                    onChange={(e) => setDraftBgFit(e.target.value)}
                  >
                    <option value="cover">Cover</option>
                    <option value="contain">Contain</option>
                  </select>
                </label>
              </div>
            )}
          </div>
        </section>

        <section className="vn-card vn-settings-section">
          <div className="vn-settings-heading">
            <KeyRound size={18} color="var(--brand-soft)" />
            <div>
              <h2>Password &amp; Account Security</h2>
              <p>
                Changing your password automatically signs out all other active
                sessions.
              </p>
            </div>
          </div>

          <form onSubmit={handleChangePassword} className="vn-settings-form">
            <div className="vn-auth-field">
              <label htmlFor="settings-current-password">Current password</label>
              <input
                id="settings-current-password"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="vn-auth-input"
              />
            </div>

            <div className="vn-auth-field">
              <label htmlFor="settings-new-password">New password</label>
              <input
                id="settings-new-password"
                type="password"
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Min 8 chars with letters & numbers/symbols"
                className="vn-auth-input"
              />
            </div>

            {passwordError && (
              <p role="alert" className="vn-auth-alert vn-auth-alert--error">
                {passwordError}
              </p>
            )}

            <div>
              <Button type="submit" size="sm" disabled={changingPassword}>
                {changingPassword ? "Updating..." : "Update Password"}
              </Button>
            </div>
          </form>
        </section>

        <section className="vn-card vn-settings-section" aria-label="Active sessions">
          <div className="vn-settings-sessions-top">
            <div className="vn-settings-heading">
              <Laptop size={18} color="var(--accent-cyan)" />
              <div>
                <h2>Active Sessions ({sessions.length})</h2>
                <p>
                  Monitor signed-in devices, revoke suspicious sessions, or sign
                  out everywhere.
                </p>
              </div>
            </div>

            <div className="vn-session-actions">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={sessionsLoading}
                onClick={loadSessions}
                title="Refresh sessions"
              >
                <RefreshCw size={14} />
                <span>Refresh</span>
              </Button>
              {sessions.length > 1 && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={revokingOthers}
                  onClick={handleRevokeOthers}
                >
                  <ShieldAlert size={14} />
                  <span>{revokingOthers ? "Revoking..." : "Revoke All Other"}</span>
                </Button>
              )}
            </div>
          </div>

          <div className="vn-sessions-list">
            {sessions.length === 0 ? (
              <p className="vn-empty-inline">
                {sessionsLoading
                  ? "Loading active sessions..."
                  : "No tracked refresh sessions active for this token."}
              </p>
            ) : (
              sessions.map((sess) => (
                <div key={sess.session_id} className="vn-session-item">
                  <div className="vn-session-meta">
                    <div className="vn-session-title-row">
                      <strong>{sess.device_label || "VAYNORA Client"}</strong>
                      {sess.is_current && (
                        <span className="vn-ws-role-badge">Current session</span>
                      )}
                    </div>
                    <small>
                      IP: {sess.ip_address || "Local"} · Last active{" "}
                      {formatSessionDate(sess.last_used_at || sess.created_at)}
                    </small>
                  </div>

                  <Button
                    type="button"
                    variant={sess.is_current ? "danger" : "secondary"}
                    size="sm"
                    disabled={sessionBusyId === sess.session_id}
                    onClick={() => handleRevokeSession(sess)}
                  >
                    <Trash2 size={14} />
                    <span>
                      {sessionBusyId === sess.session_id
                        ? "Revoking..."
                        : sess.is_current
                          ? "Sign Out"
                          : "Revoke"}
                    </span>
                  </Button>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="vn-card vn-settings-section">
          <div className="vn-settings-heading">
            <BriefcaseBusiness size={18} color="var(--brand-soft)" />
            <div>
              <h2>Business Account Status</h2>
              <p>
                {user?.account_type === "business"
                  ? "Your account has Business Workspace access enabled alongside your personal chats."
                  : "Enable a Business Account to create and manage isolated business workspaces."}
              </p>
            </div>
          </div>

          <div className="vn-settings-business-row">
            <span className="vn-ws-role-badge">
              {user?.account_type === "business"
                ? "Business Account Enabled"
                : "Personal Account"}
            </span>

            {user?.account_type === "business" ? (
              onOpenBusinessWorkspace && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={onOpenBusinessWorkspace}
                >
                  Open Business Workspace
                </Button>
              )
            ) : (
              onEnableBusinessAccount && (
                <Button
                  type="button"
                  size="sm"
                  disabled={enablingBusiness}
                  onClick={async () => {
                    setEnablingBusiness(true);
                    try {
                      await onEnableBusinessAccount({});
                    } finally {
                      setEnablingBusiness(false);
                    }
                  }}
                >
                  {enablingBusiness ? "Enabling..." : "Enable Business Account"}
                </Button>
              )
            )}
          </div>
        </section>

        <section className="vn-card vn-settings-section vn-settings-session">
          <div className="vn-settings-heading">
            <Shield size={18} color="var(--status-success)" />
            <div>
              <h2>Session Controls</h2>
              <p>Signed in via JWT authentication as {user?.email}.</p>
            </div>
          </div>

          <div className="vn-session-actions">
            {onLogoutAll && (
              <Button variant="secondary" size="sm" onClick={onLogoutAll}>
                <ShieldAlert size={15} />
                <span>Sign Out All Sessions</span>
              </Button>
            )}
            <Button variant="danger" size="sm" onClick={onLogout}>
              <LogOut size={15} />
              <span>Sign Out</span>
            </Button>
          </div>
        </section>

        <BlockedContactsSection />
      </div>
    </main>
  );
}

export default SettingsView;
