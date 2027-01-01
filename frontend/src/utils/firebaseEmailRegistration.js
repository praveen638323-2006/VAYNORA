/**
 * Safely reconcile Firebase Email/Password account creation and email verification
 * right after backend registration succeeds, without creating duplicates or hiding errors.
 */
export async function syncFirebaseEmailVerification({
  email,
  password,
  backendMessage,
  firebaseAuth,
  createUser,
  signInUser,
  sendVerification,
}) {
  const baseMsg = backendMessage || "Account created successfully.";

  try {
    const fbCred = await createUser(firebaseAuth, email, password);
    await sendVerification(fbCred.user);
    return {
      status: "verification_sent",
      user: fbCred.user,
      error: "",
      message:
        "Account registered! A verification email has been sent. Please verify your inbox before signing in.",
      resetForm: true,
    };
  } catch (fbErr) {
    const code = fbErr?.code || "";

    if (code === "auth/email-already-in-use") {
      try {
        const existingCred = await signInUser(firebaseAuth, email, password);
        if (existingCred?.user?.emailVerified) {
          return {
            status: "already_verified",
            user: null,
            error: "",
            message:
              "Account registered and your email is already verified. Please sign in to continue.",
            resetForm: true,
          };
        }

        await sendVerification(existingCred.user);
        return {
          status: "verification_resent",
          user: existingCred.user,
          error: "",
          message:
            "This email already had an unverified authentication profile. We sent a fresh verification email—please check your inbox before signing in.",
          resetForm: true,
        };
      } catch {
        return {
          status: "email_conflict",
          user: null,
          error:
            "Your VAYNORA account was created, but this email is already registered with another authentication sign-in or different password. Sign in with your existing method or use Forgot password.",
          message: "",
          resetForm: false,
        };
      }
    }

    if (code === "auth/operation-not-allowed") {
      return {
        status: "provider_disabled",
        user: null,
        error: "",
        message: `${baseMsg} (Email verification is currently unavailable: enable the Email/Password provider in Firebase Console.)`,
        resetForm: true,
      };
    }

    if (code === "auth/network-request-failed") {
      return {
        status: "network_error",
        user: null,
        error:
          "Your VAYNORA account was saved, but we could not reach the verification service due to a network error. Please sign in later or use Forgot password to sync your account.",
        message: "",
        resetForm: false,
      };
    }

    if (code === "auth/too-many-requests") {
      return {
        status: "rate_limited",
        user: null,
        error:
          "Your VAYNORA account was saved, but too many verification requests were sent. Please wait a few minutes and sign in again.",
        message: "",
        resetForm: false,
      };
    }

    return {
      status: "firebase_error",
      user: null,
      error:
        "Your VAYNORA account was saved, but email verification could not be completed right now. Please sign in or use Forgot password to verify your email.",
      message: "",
      resetForm: false,
    };
  }
}
