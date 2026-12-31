import { useState } from "react";
import { Eye, EyeOff, ArrowRight, BriefcaseBusiness, UserRound } from "lucide-react";
import API from "../../api";
import { useToast } from "../../hooks/useToast";

function Register({ onLogin }) {
  const toast = useToast();

  const [formData, setFormData] = useState({
    full_name: "",
    email: "",
    password: "",
    confirmPassword: "",
    account_type: "personal",
    workspace_name: "",
  });

  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const handleChange = (e) => {
    setFormData((prev) => ({
      ...prev,
      [e.target.name]: e.target.value,
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setSuccess("");

    if (!formData.full_name.trim() || !formData.email.trim()) {
      setError("Full name and email are required.");
      return;
    }

    if (
      formData.account_type === "business" &&
      formData.workspace_name.trim() &&
      formData.workspace_name.trim().length < 2
    ) {
      setError("Workspace name must be at least 2 characters.");
      return;
    }

    if (formData.password !== formData.confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    if (formData.password.length < 8) {
      setError("Password must contain at least 8 characters.");
      return;
    }

    try {
      setLoading(true);

      const payload = {
        full_name: formData.full_name.trim(),
        email: formData.email.trim().toLowerCase(),
        password: formData.password,
        account_type: formData.account_type,
      };
      if (
        formData.account_type === "business" &&
        formData.workspace_name.trim()
      ) {
        payload.workspace_name = formData.workspace_name.trim();
      }

      const response = await API.post("/auth/register", payload);

      const msg = response.data.message || "Account created successfully.";
      setSuccess(msg);
      toast.success(
        formData.account_type === "business"
          ? "Business account created! You can now sign in."
          : "Account created! You can now sign in."
      );

      setFormData({
        full_name: "",
        email: "",
        password: "",
        confirmPassword: "",
        account_type: "personal",
        workspace_name: "",
      });
    } catch (err) {
      setError(
        err.response?.data?.message || "Registration failed. Please try again."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="vn-auth-form-wrap">
      <form onSubmit={handleSubmit} className="vn-auth-form" noValidate>
        <div className="vn-auth-field">
          <span className="vn-auth-label-text">Account type</span>
          <div className="vn-account-type-toggle" role="group" aria-label="Account type">
            <button
              type="button"
              className={`vn-account-type-btn ${
                formData.account_type === "personal" ? "active" : ""
              }`}
              onClick={() =>
                setFormData((prev) => ({ ...prev, account_type: "personal" }))
              }
            >
              <UserRound size={15} />
              <span>Personal</span>
            </button>
            <button
              type="button"
              className={`vn-account-type-btn ${
                formData.account_type === "business" ? "active" : ""
              }`}
              onClick={() =>
                setFormData((prev) => ({ ...prev, account_type: "business" }))
              }
            >
              <BriefcaseBusiness size={15} />
              <span>Business</span>
            </button>
          </div>
        </div>

        <div className="vn-auth-field">
          <label htmlFor="reg-full-name">Full name</label>
          <input
            id="reg-full-name"
            type="text"
            name="full_name"
            placeholder="Alex Morgan"
            value={formData.full_name}
            onChange={handleChange}
            autoComplete="name"
            maxLength={100}
            required
            className="vn-auth-input"
          />
        </div>

        {formData.account_type === "business" && (
          <div className="vn-auth-field">
            <label htmlFor="reg-workspace-name">
              Initial Business Workspace Name (optional)
            </label>
            <input
              id="reg-workspace-name"
              type="text"
              name="workspace_name"
              placeholder="e.g., Acme Product Team"
              value={formData.workspace_name}
              onChange={handleChange}
              maxLength={120}
              className="vn-auth-input"
            />
          </div>
        )}

        <div className="vn-auth-field">
          <label htmlFor="reg-email">Email address</label>
          <input
            id="reg-email"
            type="email"
            name="email"
            placeholder="you@example.com"
            value={formData.email}
            onChange={handleChange}
            autoComplete="email"
            maxLength={120}
            required
            className="vn-auth-input"
          />
        </div>

        <div className="vn-auth-field">
          <label htmlFor="reg-password">Password</label>
          <div className="vn-auth-password-wrap">
            <input
              id="reg-password"
              type={showPassword ? "text" : "password"}
              name="password"
              placeholder="Minimum 8 characters"
              value={formData.password}
              onChange={handleChange}
              autoComplete="new-password"
              minLength={8}
              required
              className="vn-auth-input vn-auth-input-password"
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              className="vn-auth-toggle"
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </div>

        <div className="vn-auth-field">
          <label htmlFor="reg-confirm-password">Confirm password</label>
          <input
            id="reg-confirm-password"
            type={showPassword ? "text" : "password"}
            name="confirmPassword"
            placeholder="Re-enter your password"
            value={formData.confirmPassword}
            onChange={handleChange}
            autoComplete="new-password"
            required
            className="vn-auth-input"
          />
        </div>

        {error && (
          <p role="alert" className="vn-auth-alert vn-auth-alert--error">
            {error}
          </p>
        )}

        {success && (
          <p role="status" className="vn-auth-alert vn-auth-alert--success">
            {success}
          </p>
        )}

        <button
          type="submit"
          disabled={loading}
          className="vn-btn vn-btn-primary vn-auth-submit"
        >
          <span>{loading ? "Creating Account..." : "Create Account"}</span>
          {!loading && <ArrowRight size={16} />}
        </button>
      </form>

      <p className="vn-auth-switch">
        Already have an account?{" "}
        <button type="button" onClick={onLogin} className="vn-auth-link">
          Sign in
        </button>
      </p>
    </div>
  );
}

export default Register;
