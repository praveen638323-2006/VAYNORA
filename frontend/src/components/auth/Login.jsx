import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Eye, EyeOff, ArrowRight } from "lucide-react";
import API from "../../api";
import { useToast } from "../../hooks/useToast";

function Login({ onRegister }) {
  const navigate = useNavigate();
  const toast = useToast();

  const [showPassword, setShowPassword] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    if (!email.trim() || !password) {
      setError("Please enter your email and password.");
      return;
    }

    try {
      setLoading(true);

      const response = await API.post("/auth/login", {
        email: email.trim().toLowerCase(),
        password,
      });

      const { access_token, user } = response.data;

      if (!access_token || !user) {
        throw new Error("Invalid login response.");
      }

      const storage = rememberMe ? localStorage : sessionStorage;
      storage.setItem("access_token", access_token);
      storage.setItem("user", JSON.stringify(user));

      toast.success(`Welcome back, ${user.full_name}.`);
      navigate("/dashboard");
    } catch (err) {
      setError(
        err.response?.data?.message ||
          err.message ||
          "Login failed. Please try again."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="vn-auth-form-wrap">
      <form onSubmit={handleSubmit} className="vn-auth-form" noValidate>
        <div className="vn-auth-field">
          <label htmlFor="login-email">Email address</label>
          <input
            id="login-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            autoComplete="email"
            required
            className="vn-auth-input"
          />
        </div>

        <div className="vn-auth-field">
          <label htmlFor="login-password">Password</label>
          <div className="vn-auth-password-wrap">
            <input
              id="login-password"
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              autoComplete="current-password"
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

        <label className="vn-auth-checkbox">
          <input
            type="checkbox"
            checked={rememberMe}
            onChange={(e) => setRememberMe(e.target.checked)}
          />
          <span>Keep me signed in on this device</span>
        </label>

        {error && (
          <p role="alert" className="vn-auth-alert vn-auth-alert--error">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={loading}
          className="vn-btn vn-btn-primary vn-auth-submit"
        >
          <span>{loading ? "Signing in..." : "Sign In"}</span>
          {!loading && <ArrowRight size={16} />}
        </button>
      </form>

      <p className="vn-auth-switch">
        New to VAYNORA?{" "}
        <button type="button" onClick={onRegister} className="vn-auth-link">
          Create an account
        </button>
      </p>
    </div>
  );
}

export default Login;
