import { useState } from "react";
import { LogOut, Palette, Shield, UserRound } from "lucide-react";
import API from "../../api";
import { useToast } from "../../hooks/useToast";
import Avatar from "../ui/Avatar";
import Button from "../ui/Button";
import ThemeSwitcher from "../ui/ThemeSwitcher";

function SettingsView({ user, onUserUpdated, onLogout }) {
  const toast = useToast();
  const [fullName, setFullName] = useState(user?.full_name || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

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
      const response = await API.put("/auth/me", { full_name: trimmed });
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

  return (
    <main className="vn-workspace-view" aria-label="Settings">
      <div className="vn-view-container">
        <header className="vn-view-header">
          <div>
            <p className="vn-eyebrow">PREFERENCES</p>
            <h1>Settings</h1>
            <p className="vn-view-subtitle">
              Manage your profile, theme appearance, and active session.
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
            <Avatar name={user?.full_name} src={user?.profile_picture} size={52} />
            <div>
              <strong>{user?.full_name}</strong>
              <small>{user?.email}</small>
            </div>
          </div>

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
        </section>

        <section className="vn-card vn-settings-section vn-settings-session">
          <div className="vn-settings-heading">
            <Shield size={18} color="var(--status-success)" />
            <div>
              <h2>Session</h2>
              <p>Signed in via JWT authentication as {user?.email}.</p>
            </div>
          </div>

          <Button variant="danger" size="sm" onClick={onLogout}>
            <LogOut size={15} />
            <span>Sign Out</span>
          </Button>
        </section>
      </div>
    </main>
  );
}

export default SettingsView;
