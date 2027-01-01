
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
  GoogleAuthProvider,
  RecaptchaVerifier,
  getRedirectResult,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithPopup,
  signInWithRedirect,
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
  const [notice, setNotice] = useState("");
  const [needsVerification, setNeedsVerification] = useState(false);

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

  // Complete Google Sign-In when returning from signInWithRedirect fallback
  useEffect(() => {
    let active = true;
    getRedirectResult(firebaseAuth)
      .then(async (result) => {
        if (!active || !result?.user) return;
        setLoading(true);
        const idToken = await result.user.getIdToken(true);
        const response = await API.post("/auth/google-login", {
          id_token: idToken,
        });
        if (active) {
          const data = response.data;
          if (!data?.access_token || !data?.user) {
            throw new Error("Invalid authentication response.");
          }
          storeAuthSession({
            accessToken: data.access_token,
            user: data.user,
            csrfToken: data.csrf_token,
            rememberMe: false,
          });
          toast.success(`Welcome back, ${data.user.full_name}.`);
          navigate("/dashboard");
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err?.response?.data?.message ||
            err?.message ||
            "Google sign-in redirect failed. Please try again."
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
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
    setNotice("");
    setNeedsVerification(false);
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
    if (inFlightRef.current || loading) return;
    setError("");

    if (!email.trim() || !password) {
      setError("Please enter your email and password.");
      return;
    }

    try {
      inFlightRef.current = true;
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
      if (err.response?.data?.code === "EMAIL_NOT_VERIFIED") {
        setNeedsVerification(true);
      }
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  };

  // ---------------------------------------
  // CONTINUE WITH GOOGLE (FIREBASE)
  // ---------------------------------------

  const handleGoogleSignIn = async () => {
    if (inFlightRef.current || loading) return;
    setError("");
    setNotice("");
    setNeedsVerification(false);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    try {
      inFlightRef.current = true;
      setLoading(true);
      const result = await signInWithPopup(firebaseAuth, provider);
      const idToken = await result.user.getIdToken(true);
      const response = await API.post("/auth/google-login", {
        id_token: idToken,
      });
      completeLogin(response.data);
    } catch (err) {
      const code = err?.code || "";
      if (code === "auth/popup-blocked") {
        setNotice("Popup was blocked by your browser. Redirecting to Google sign-in...");
        try {
          await signInWithRedirect(firebaseAuth, provider);
          return;
        } catch {
          setError("Popup was blocked and redirect sign-in could not start. Please allow popups for this site.");
        }
      } else if (code === "auth/popup-closed-by-user") {
        setError(
          "Google sign-in popup was closed before finishing. If you did not close it, allow popups and verify this domain is authorized in Firebase Console."
        );
      } else if (code === "auth/cancelled-popup-request") {
        setError("Another sign-in window is already open. Please close or complete it and try again.");
      } else if (code === "auth/unauthorized-domain") {
        setError("This domain is not authorized for Google sign-in in Firebase Console.");
      } else if (code === "auth/account-exists-with-different-credential") {
        setError("An account already exists with this email using a different sign-in method.");
      } else if (code === "auth/operation-not-allowed") {
        setError("Google sign-in is not enabled in Firebase Console.");
      } else if (code === "auth/network-request-failed") {
        setError("Network error during Google sign-in. Please check your connection and try again.");
      } else {
        setError(
          err?.response?.data?.message ||
            err?.message ||
            "Google sign-in failed. Please try again."
        );
      }
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  };

  // ---------------------------------------
  // FORGOT PASSWORD & RESEND VERIFICATION
  // ---------------------------------------

  const handleForgotPassword = async () => {
    if (inFlightRef.current || loading) return;
    setError("");
    setNotice("");
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalizedEmail)) {
      setError("Enter your email address above first to reset your password.");
      return;
    }
    try {
      inFlightRef.current = true;
      setLoading(true);
      await sendPasswordResetEmail(firebaseAuth, normalizedEmail);
      setNotice("If an account exists for this email, a password reset link has been sent.");
      toast.success("Password reset request sent.");
    } catch (err) {
      if (err?.code === "auth/network-request-failed") {
        setError("Network error while requesting password reset.");
      } else {
        setNotice("If an account exists for this email, a password reset link has been sent.");
      }
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  };

  const handleResendVerification = async () => {
    if (inFlightRef.current || loading || !firebaseAuth.currentUser) return;
    setError("");
    setNotice("");
    try {
      inFlightRef.current = true;
      setLoading(true);
      await sendEmailVerification(firebaseAuth.currentUser);
      setNotice("Verification email sent. Please check your inbox.");
      toast.success("Verification email sent.");
    } catch {
      setError("Unable to resend verification email right now. Please try again later.");
    } finally {
      inFlightRef.current = false;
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

          <div className="vn-auth-row-between">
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

            <button
              type="button"
              className="vn-auth-link"
              onClick={handleForgotPassword}
              disabled={loading}
            >
              Forgot password?
            </button>
          </div>

          {notice && (
            <p role="status" className="vn-auth-alert vn-auth-alert--success">
              {notice}
            </p>
          )}

          {error && (
            <p
              role="alert"
              className="vn-auth-alert vn-auth-alert--error"
            >
              {error}
            </p>
          )}

          {needsVerification && firebaseAuth.currentUser && (
            <button
              type="button"
              className="vn-auth-link"
              onClick={handleResendVerification}
              disabled={loading}
            >
              Resend verification email
            </button>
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

          <button
            type="button"
            disabled={loading}
            onClick={handleGoogleSignIn}
            className="vn-btn vn-auth-google-btn"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="#4285F4" d="M23.52 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.58-5.17 3.58-8.83Z" />
              <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.93-2.9l-3.88-3c-1.08.72-2.45 1.15-4.05 1.15-3.12 0-5.76-2.11-6.7-4.94H1.29v3.1A12 12 0 0 0 12 24Z" />
              <path fill="#FBBC05" d="M5.3 14.31A7.2 7.2 0 0 1 4.92 12c0-.8.14-1.58.38-2.31v-3.1H1.29a12 12 0 0 0 0 10.82l4.01-3.1Z" />
              <path fill="#EA4335" d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.59l4.01 3.1c.94-2.83 3.58-4.94 6.7-4.94Z" />
            </svg>
            <span>Continue with Google</span>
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
                  ? "Register Account"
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
          Register Account
        </button>
      </p>

    </div>
  );
}

export default Login;
