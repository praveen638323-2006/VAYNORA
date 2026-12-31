
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Eye,
  EyeOff,
  ArrowRight,
  ArrowLeft,
  Mail,
  Smartphone,
} from "lucide-react";

import PhoneInput, { isValidPhoneNumber } from "react-phone-number-input";
import "react-phone-number-input/style.css";

import API, { storeAuthSession } from "../../api";
import { useToast } from "../../hooks/useToast";
import { firebaseAuth } from "../../firebase";

import {
  RecaptchaVerifier,
  signInWithPhoneNumber,
} from "firebase/auth";

const RESEND_COOLDOWN_SECONDS = 60;

function formatPhoneAuthError(err, fallback) {
  switch (err?.code) {
    case "auth/too-many-requests":
      return "Too many OTP attempts. Please wait a few minutes and try again.";
    case "auth/quota-exceeded":
      return "SMS quota reached for this project. Please try again later.";
    case "auth/invalid-phone-number":
      return "Please select a country and enter a valid mobile number.";
    case "auth/missing-phone-number":
      return "Please enter your mobile number with country code.";
    case "auth/operation-not-allowed":
      return "Phone authentication is not enabled for this region or project.";
    case "auth/billing-not-enabled":
      return "SMS delivery requires Firebase billing to be enabled. Use a test phone number in development.";
    case "auth/unauthorized-domain":
      return "This domain is not authorized for Firebase Phone Authentication.";
    case "auth/invalid-app-credential":
    case "auth/captcha-check-failed":
      return "Security verification failed. Please refresh and try again.";
    case "auth/network-request-failed":
      return "Network error while contacting the verification service. Check your connection and try again.";
    case "auth/web-storage-unsupported":
      return "Your browser blocks storage required for phone verification. Please enable cookies/storage.";
    case "auth/invalid-verification-code":
    case "auth/missing-verification-code":
      return "Incorrect OTP. Please check the 6-digit code and try again.";
    case "auth/code-expired":
    case "auth/session-expired":
      return "OTP expired. Please request a new OTP.";
    default:
      return err?.response?.data?.message || err?.message || fallback;
  }
}

function Login({ onRegister }) {
  const navigate = useNavigate();
  const toast = useToast();

  const recaptchaRef = useRef(null);
  const inFlightRef = useRef(false);

  // Login mode
  const [loginMode, setLoginMode] = useState("email");

  // Email login
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  // Phone login
  const [phoneNumber, setPhoneNumber] = useState("");
  const [otp, setOtp] = useState("");
  const [confirmationResult, setConfirmationResult] = useState(null);
  const [verifiedFirebaseUser, setVerifiedFirebaseUser] = useState(null);
  const [otpSent, setOtpSent] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);

  // New phone account
  const [fullName, setFullName] = useState("");
  const [isNewAccount, setIsNewAccount] = useState(false);

  // Shared
  const [rememberMe, setRememberMe] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // ---------------------------------------
  // RECAPTCHA MANAGEMENT
  // ---------------------------------------

  // Cleanup reCAPTCHA verifier on unmount
  useEffect(() => {
    return () => {
      if (recaptchaRef.current) {
        try {
          recaptchaRef.current.clear();
        } catch {
          // ignore cleanup errors
        }
        recaptchaRef.current = null;
      }
      const container = document.getElementById("recaptcha-container");
      if (container) {
        container.innerHTML = "";
      }
    };
  }, []);

  // Resend OTP cooldown countdown
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setTimeout(() => {
      setResendCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

  const clearRecaptcha = () => {
    if (recaptchaRef.current) {
      try {
        recaptchaRef.current.clear();
      } catch (err) {
        console.warn("reCAPTCHA cleanup:", err);
      }

      recaptchaRef.current = null;
    }

    const container = document.getElementById(
      "recaptcha-container"
    );

    if (container) {
      container.innerHTML = "";
    }
  };

  const getRecaptcha = () => {
    if (recaptchaRef.current) {
      return recaptchaRef.current;
    }

    const container = document.getElementById(
      "recaptcha-container"
    );

    if (!container) {
      throw new Error("reCAPTCHA container not found.");
    }

    container.innerHTML = "";

    const verifier = new RecaptchaVerifier(
      firebaseAuth,
      "recaptcha-container",
      {
        size: "invisible",
        callback: () => {},
        "expired-callback": () => {
          clearRecaptcha();
        },
      }
    );

    recaptchaRef.current = verifier;

    // Do not manually call verifier.render().
    // signInWithPhoneNumber handles the verifier lifecycle.
    return verifier;
  };

  // ---------------------------------------
  // SWITCH LOGIN MODE
  // ---------------------------------------

  const switchMode = (mode) => {
    if (loading || inFlightRef.current) return;

    clearRecaptcha();

    setLoginMode(mode);
    setError("");
    setOtp("");
    setOtpSent(false);
    setResendCooldown(0);
    setConfirmationResult(null);
    setVerifiedFirebaseUser(null);
    setIsNewAccount(false);
  };

  // ---------------------------------------
  // COMPLETE VAYNORA SESSION
  // ---------------------------------------

  const completeLogin = (data) => {
    if (!data?.access_token || !data?.user) {
      throw new Error("Invalid authentication response.");
    }

    storeAuthSession({
      accessToken: data.access_token,
      user: data.user,
      csrfToken: data.csrf_token,
      rememberMe,
    });

    toast.success(`Welcome back, ${data.user.full_name}.`);

    navigate("/dashboard");
  };

  // ---------------------------------------
  // EMAIL + PASSWORD LOGIN
  // ---------------------------------------

  const handleEmailLogin = async (e) => {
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

      completeLogin(response.data);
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

  // ---------------------------------------
  // SEND PHONE OTP
  // ---------------------------------------

  const requestOtpForNumber = async (targetPhone) => {
    if (inFlightRef.current) return;

    const normalizedPhone = String(targetPhone || "").trim();
    if (
      !/^\+[1-9]\d{7,14}$/.test(normalizedPhone) ||
      !isValidPhoneNumber(normalizedPhone)
    ) {
      setError(
        "Please select a country and enter a valid mobile number."
      );
      return;
    }

    try {
      inFlightRef.current = true;
      setLoading(true);

      clearRecaptcha();
      const verifier = getRecaptcha();

      const confirmation = await signInWithPhoneNumber(
        firebaseAuth,
        normalizedPhone,
        verifier
      );

      setConfirmationResult(confirmation);
      setPhoneNumber(normalizedPhone);
      setOtp("");
      setOtpSent(true);
      setResendCooldown(RESEND_COOLDOWN_SECONDS);

      // OTP has been sent; this verifier is no longer needed.
      clearRecaptcha();

      toast.success("OTP sent successfully.");
    } catch (err) {
      clearRecaptcha();
      setError(formatPhoneAuthError(err, "Unable to send OTP. Please try again."));
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  };

  const handleSendOTP = async (e) => {
    e.preventDefault();
    setError("");
    await requestOtpForNumber(phoneNumber);
  };

  const handleResendOTP = async () => {
    if (loading || inFlightRef.current || resendCooldown > 0) return;
    setError("");
    await requestOtpForNumber(phoneNumber);
  };

  // ---------------------------------------
  // PHONE LOGIN API
  // ---------------------------------------

  const submitPhoneLogin = async (firebaseUser) => {
    const idToken = await firebaseUser.getIdToken(true);

    const payload = {
      id_token: idToken,
    };

    if (isNewAccount) {
      payload.full_name = fullName.trim();
      payload.email = email.trim().toLowerCase();
    }

    const response = await API.post(
      "/auth/phone-login",
      payload
    );

    completeLogin(response.data);
  };

  // ---------------------------------------
  // DETECT NEW PHONE ACCOUNT
  // ---------------------------------------

  const isRegistrationRequired = (err) => {
    const status = err.response?.status;
    const data = err.response?.data || {};

    const code = data.code || data.error_code || "";
    const message = data.message || "";

    return (
      (status === 400 || status === 409) &&
      (
        code === "PHONE_REGISTRATION_REQUIRED" ||
        message.toLowerCase().includes(
          "full name and email"
        )
      )
    );
  };

  // ---------------------------------------
  // VERIFY OTP
  // ---------------------------------------

  const handleVerifyOTP = async (e) => {
    e.preventDefault();
    if (inFlightRef.current) return;
    setError("");

    if (!confirmationResult || !/^\d{6}$/.test(otp)) {
      setError("Please enter the valid 6-digit OTP.");
      return;
    }

    try {
      inFlightRef.current = true;
      setLoading(true);

      // Firebase verifies the SMS code.
      const result = await confirmationResult.confirm(otp);

      setVerifiedFirebaseUser(result.user);

      try {
        // Existing VAYNORA phone account login.
        await submitPhoneLogin(result.user);
      } catch (loginError) {
        if (isRegistrationRequired(loginError)) {
          setIsNewAccount(true);

          setError(
            "New account detected. Enter your full name and email to continue."
          );

          return;
        }

        throw loginError;
      }
    } catch (err) {
      setError(formatPhoneAuthError(err, "OTP verification failed. Please try again."));
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  };

  // ---------------------------------------
  // NEW PHONE ACCOUNT REGISTRATION
  // ---------------------------------------

  const handlePhoneRegistration = async (e) => {
    e.preventDefault();
    setError("");

    if (!verifiedFirebaseUser) {
      setError("Please verify your phone number first.");
      return;
    }

    if (!fullName.trim() || !email.trim()) {
      setError("Full name and email are required.");
      return;
    }

    if (fullName.trim().length > 100) {
      setError("Name cannot exceed 100 characters.");
      return;
    }

    try {
      setLoading(true);

      await submitPhoneLogin(verifiedFirebaseUser);
    } catch (err) {
      setError(
        err.response?.data?.message ||
          err.message ||
          "Phone registration failed."
      );
    } finally {
      setLoading(false);
    }
  };

  // ---------------------------------------
  // CHANGE PHONE NUMBER
  // ---------------------------------------

  const handleChangePhone = () => {
    if (loading || inFlightRef.current) return;
    clearRecaptcha();

    setPhoneNumber("");
    setOtp("");
    setOtpSent(false);
    setResendCooldown(0);
    setConfirmationResult(null);
    setVerifiedFirebaseUser(null);
    setIsNewAccount(false);
    setFullName("");
    setEmail("");
    setError("");
  };

  // ---------------------------------------
  // UI
  // ---------------------------------------

  return (
    <div className="vn-auth-form-wrap">

      {/* LOGIN MODE SWITCH */}

      <div
        className="vn-auth-mode-switch"
        role="tablist"
        aria-label="Choose login method"
      >
        <button
          type="button"
          role="tab"
          aria-selected={loginMode === "email"}
          className={`vn-auth-mode-btn ${
            loginMode === "email" ? "active" : ""
          }`}
          onClick={() => switchMode("email")}
          disabled={loading}
        >
          <Mail size={16} />
          Email Login
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={loginMode === "phone"}
          className={`vn-auth-mode-btn ${
            loginMode === "phone" ? "active" : ""
          }`}
          onClick={() => switchMode("phone")}
          disabled={loading}
        >
          <Smartphone size={16} />
          Phone OTP
        </button>
      </div>

      {/* EMAIL LOGIN */}

      {loginMode === "email" && (
        <form
          onSubmit={handleEmailLogin}
          className="vn-auth-form"
          noValidate
        >
          <div className="vn-auth-field">
            <label htmlFor="login-email">
              Email address
            </label>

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
            <label htmlFor="login-password">
              Password
            </label>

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
                onClick={() =>
                  setShowPassword((prev) => !prev)
                }
                className="vn-auth-toggle"
                aria-label={
                  showPassword ? "Hide password" : "Show password"
                }
              >
                {showPassword ? (
                  <EyeOff size={16} />
                ) : (
                  <Eye size={16} />
                )}
              </button>
            </div>
          </div>

          <label className="vn-auth-checkbox">
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(e) =>
                setRememberMe(e.target.checked)
              }
            />
            <span>
              Keep me signed in on this device
            </span>
          </label>

          {error && (
            <p
              role="alert"
              className="vn-auth-alert vn-auth-alert--error"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="vn-btn vn-btn-primary vn-auth-submit"
          >
            <span>
              {loading ? "Signing in..." : "Sign In"}
            </span>

            {!loading && <ArrowRight size={16} />}
          </button>
        </form>
      )}

      {/* PHONE OTP LOGIN */}

      {loginMode === "phone" && (
        <form
          onSubmit={
            isNewAccount
              ? handlePhoneRegistration
              : otpSent
                ? handleVerifyOTP
                : handleSendOTP
          }
          className="vn-auth-form"
          noValidate
        >
          {/* COUNTRY SELECTOR */}

          {!otpSent && (
            <div className="vn-auth-field">
              <label htmlFor="login-phone">
                Mobile number
              </label>

              <PhoneInput
                id="login-phone"
                international
                defaultCountry="IN"
                countryCallingCodeEditable={false}
                value={phoneNumber}
                onChange={(value) =>
                  setPhoneNumber(value || "")
                }
                placeholder="Enter mobile number"
                className="vn-phone-input"
              />

              <small>
                Select your country and enter your mobile number.
              </small>
            </div>
          )}

          {/* OTP SCREEN */}

          {otpSent && (
            <>
              <div className="vn-auth-field">
                <label>Mobile number</label>

                <input
                  type="text"
                  value={phoneNumber}
                  readOnly
                  className="vn-auth-input"
                />
              </div>

              {!isNewAccount && (
                <div className="vn-auth-field">
                  <label htmlFor="login-otp">
                    6-digit verification code
                  </label>

                  <input
                    id="login-otp"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={otp}
                    onChange={(e) =>
                      setOtp(
                        e.target.value
                          .replace(/\D/g, "")
                          .slice(0, 6)
                      )
                    }
                    placeholder="Enter OTP"
                    className="vn-auth-input"
                    required
                  />
                </div>
              )}
            </>
          )}

          {/* NEW ACCOUNT DETAILS */}

          {isNewAccount && (
            <>
              <div className="vn-auth-field">
                <label htmlFor="phone-full-name">
                  Full name
                </label>

                <input
                  id="phone-full-name"
                  type="text"
                  value={fullName}
                  onChange={(e) =>
                    setFullName(e.target.value)
                  }
                  placeholder="Your full name"
                  maxLength={100}
                  className="vn-auth-input"
                  required
                />
              </div>

              <div className="vn-auth-field">
                <label htmlFor="phone-email">
                  Email address
                </label>

                <input
                  id="phone-email"
                  type="email"
                  value={email}
                  onChange={(e) =>
                    setEmail(e.target.value)
                  }
                  placeholder="you@example.com"
                  autoComplete="email"
                  className="vn-auth-input"
                  required
                />
              </div>
            </>
          )}

          {/* REMEMBER ME */}

          <label className="vn-auth-checkbox">
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(e) =>
                setRememberMe(e.target.checked)
              }
            />

            <span>
              Keep me signed in on this device
            </span>
          </label>

          {/* ERROR */}

          {error && (
            <p
              role="alert"
              className="vn-auth-alert vn-auth-alert--error"
            >
              {error}
            </p>
          )}

          {/* MAIN ACTION */}

          <button
            type="submit"
            disabled={loading}
            className="vn-btn vn-btn-primary vn-auth-submit"
          >
            <span>
              {loading
                ? "Please wait..."
                : isNewAccount
                  ? "Create Account"
                  : otpSent
                    ? "Verify OTP"
                    : "Send OTP"}
            </span>

            {!loading && <ArrowRight size={16} />}
          </button>

          {/* RESEND & CHANGE NUMBER */}

          {otpSent && !isNewAccount && (
            <>
              <button
                type="button"
                className="vn-auth-link"
                disabled={loading || resendCooldown > 0}
                onClick={handleResendOTP}
              >
                {resendCooldown > 0
                  ? `Resend OTP in ${resendCooldown}s`
                  : "Resend OTP"}
              </button>

              <button
                type="button"
                className="vn-auth-link"
                disabled={loading}
                onClick={handleChangePhone}
              >
                <ArrowLeft size={14} />
                Change mobile number
              </button>
            </>
          )}

        </form>
      )}

      {/* FIREBASE RECAPTCHA */}

      <div id="recaptcha-container" />

      {/* CREATE ACCOUNT LINK */}

      <p className="vn-auth-switch">
        New to VAYNORA?{" "}

        <button
          type="button"
          onClick={onRegister}
          className="vn-auth-link"
        >
          Create an account
        </button>
      </p>

    </div>
  );
}

export default Login;
