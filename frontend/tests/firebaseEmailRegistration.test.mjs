import test from "node:test";
import assert from "node:assert/strict";
import { syncFirebaseEmailVerification } from "../src/utils/firebaseEmailRegistration.js";

test("happy path creates Firebase user and sends verification email", async () => {
  let sentTo = null;
  const res = await syncFirebaseEmailVerification({
    email: "new@example.com",
    password: "Password!123",
    backendMessage: "Registered",
    firebaseAuth: {},
    createUser: async () => ({ user: { email: "new@example.com", emailVerified: false } }),
    signInUser: async () => {
      throw new Error("should not call signInUser");
    },
    sendVerification: async (u) => {
      sentTo = u.email;
    },
  });
  assert.equal(res.status, "verification_sent");
  assert.equal(sentTo, "new@example.com");
  assert.equal(res.resetForm, true);
  assert.equal(res.error, "");
});

test("email-already-in-use with unverified matching password resends verification", async () => {
  let resent = false;
  const res = await syncFirebaseEmailVerification({
    email: "pending@example.com",
    password: "Password!123",
    backendMessage: "Registered",
    firebaseAuth: {},
    createUser: async () => {
      const err = new Error("exists");
      err.code = "auth/email-already-in-use";
      throw err;
    },
    signInUser: async () => ({ user: { email: "pending@example.com", emailVerified: false } }),
    sendVerification: async () => {
      resent = true;
    },
  });
  assert.equal(res.status, "verification_resent");
  assert.equal(resent, true);
  assert.ok(res.user);
});

test("email-already-in-use with already-verified user directs to sign in", async () => {
  const res = await syncFirebaseEmailVerification({
    email: "verified@example.com",
    password: "Password!123",
    backendMessage: "Registered",
    firebaseAuth: {},
    createUser: async () => {
      const err = new Error("exists");
      err.code = "auth/email-already-in-use";
      throw err;
    },
    signInUser: async () => ({ user: { email: "verified@example.com", emailVerified: true } }),
    sendVerification: async () => {
      throw new Error("should not resend for verified user");
    },
  });
  assert.equal(res.status, "already_verified");
  assert.equal(res.user, null);
});

test("email-already-in-use with conflicting password/provider surfaces clear error", async () => {
  const res = await syncFirebaseEmailVerification({
    email: "conflict@example.com",
    password: "WrongPassword!1",
    backendMessage: "Registered",
    firebaseAuth: {},
    createUser: async () => {
      const err = new Error("exists");
      err.code = "auth/email-already-in-use";
      throw err;
    },
    signInUser: async () => {
      const err = new Error("wrong password");
      err.code = "auth/wrong-password";
      throw err;
    },
    sendVerification: async () => {},
  });
  assert.equal(res.status, "email_conflict");
  assert.equal(res.resetForm, false);
  assert.match(res.error, /Forgot password/i);
});

test("backend success + Firebase network/rate-limit/unknown failure warns honestly", async () => {
  for (const [code, expectedStatus] of [
    ["auth/network-request-failed", "network_error"],
    ["auth/too-many-requests", "rate_limited"],
    ["auth/internal-error", "firebase_error"],
  ]) {
    const res = await syncFirebaseEmailVerification({
      email: "fail@example.com",
      password: "Password!123",
      backendMessage: "Registered",
      firebaseAuth: {},
      createUser: async () => {
        const err = new Error("boom");
        err.code = code;
        throw err;
      },
      signInUser: async () => {},
      sendVerification: async () => {},
    });
    assert.equal(res.status, expectedStatus);
    assert.equal(res.resetForm, false);
    assert.ok(res.error.length > 0);
  }
});

test("provider disabled degrades cleanly without false error", async () => {
  const res = await syncFirebaseEmailVerification({
    email: "noprovider@example.com",
    password: "Password!123",
    backendMessage: "Registered",
    firebaseAuth: {},
    createUser: async () => {
      const err = new Error("disabled");
      err.code = "auth/operation-not-allowed";
      throw err;
    },
    signInUser: async () => {},
    sendVerification: async () => {},
  });
  assert.equal(res.status, "provider_disabled");
  assert.match(res.message, /Firebase Console/i);
});
