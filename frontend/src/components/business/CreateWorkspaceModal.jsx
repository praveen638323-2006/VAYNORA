import { useState } from "react";
import Button from "../ui/Button";
import Modal from "../ui/Modal";
import { INDUSTRY_OPTIONS, TIMEZONE_OPTIONS } from "../../utils/workspaceHelpers";

function CreateWorkspaceModal({ open, onClose, onCreateWorkspace, loading }) {
  const [name, setName] = useState("");
  const [industry, setIndustry] = useState("");
  const [businessEmail, setBusinessEmail] = useState("");
  const [timezone, setTimezone] = useState("UTC");
  const [description, setDescription] = useState("");
  const [localError, setLocalError] = useState("");

  const resetAndClose = () => {
    setName("");
    setIndustry("");
    setBusinessEmail("");
    setTimezone("UTC");
    setDescription("");
    setLocalError("");
    onClose();
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLocalError("");
    const trimmedName = name.trim();
    if (trimmedName.length < 2) {
      setLocalError("Workspace name must be at least 2 characters.");
      return;
    }

    const ok = await onCreateWorkspace({
      name: trimmedName,
      industry: industry || null,
      business_email: businessEmail.trim() || null,
      timezone: timezone || "UTC",
      description: description.trim() || null,
    });
    if (ok) {
      resetAndClose();
    }
  };

  return (
    <Modal
      open={open}
      onClose={resetAndClose}
      title="Create Business Workspace"
      subtitle="Establish a dedicated workspace isolated from your personal chats."
    >
      <form onSubmit={handleSubmit} className="vn-ws-modal-form">
        <div className="vn-auth-field">
          <label htmlFor="create-ws-name">Workspace name</label>
          <input
            id="create-ws-name"
            type="text"
            placeholder="e.g., Acme Product Operations"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
            required
            className="vn-auth-input"
          />
        </div>

        <div className="vn-ws-form-row">
          <div className="vn-auth-field">
            <label htmlFor="create-ws-industry">Industry</label>
            <select
              id="create-ws-industry"
              value={industry}
              onChange={(e) => setIndustry(e.target.value)}
              className="vn-auth-input"
            >
              <option value="">Select industry (optional)</option>
              {INDUSTRY_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>

          <div className="vn-auth-field">
            <label htmlFor="create-ws-timezone">Timezone</label>
            <select
              id="create-ws-timezone"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="vn-auth-input"
            >
              {TIMEZONE_OPTIONS.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="vn-auth-field">
          <label htmlFor="create-ws-email">Business contact email</label>
          <input
            id="create-ws-email"
            type="email"
            placeholder="team@company.com (optional)"
            value={businessEmail}
            onChange={(e) => setBusinessEmail(e.target.value)}
            maxLength={120}
            className="vn-auth-input"
          />
        </div>

        <div className="vn-auth-field">
          <label htmlFor="create-ws-description">Description</label>
          <textarea
            id="create-ws-description"
            rows={3}
            placeholder="What is this business workspace used for?"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={500}
            className="vn-auth-input vn-textarea"
          />
        </div>

        {localError && (
          <p role="alert" className="vn-auth-alert vn-auth-alert--error">
            {localError}
          </p>
        )}

        <div className="vn-modal-footer-actions">
          <Button type="button" variant="secondary" onClick={resetAndClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={loading || name.trim().length < 2}>
            {loading ? "Creating..." : "Create Workspace"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export default CreateWorkspaceModal;
