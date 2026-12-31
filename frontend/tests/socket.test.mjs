import test from "node:test";
import assert from "node:assert/strict";
import {
  createSocketClient,
  getStoredAccessToken,
  resolveSocketUrl,
} from "../src/services/socket.js";

test("resolveSocketUrl derives socket origin from VITE_SOCKET_URL or VITE_API_URL", () => {
  assert.equal(resolveSocketUrl({}), "http://127.0.0.1:5000");
  assert.equal(
    resolveSocketUrl({ VITE_API_URL: "https://api.vaynora.app/api" }),
    "https://api.vaynora.app"
  );
  assert.equal(
    resolveSocketUrl({
      VITE_API_URL: "https://api.vaynora.app/api",
      VITE_SOCKET_URL: "https://ws.vaynora.app/",
    }),
    "https://ws.vaynora.app"
  );
});

test("getStoredAccessToken reads token from localStorage or sessionStorage", () => {
  const storeA = new Map();
  const storeB = new Map();
  globalThis.localStorage = { getItem: (k) => storeA.get(k) ?? null };
  globalThis.sessionStorage = { getItem: (k) => storeB.get(k) ?? null };

  assert.equal(getStoredAccessToken(), null);

  storeB.set("access_token", "session-jwt");
  assert.equal(getStoredAccessToken(), "session-jwt");

  storeA.set("access_token", "local-jwt");
  assert.equal(getStoredAccessToken(), "local-jwt");
});

test("createSocketClient configures JWT auth, secure transport flag, and controlled autoConnect", () => {
  const client = createSocketClient("jwt-123", { url: "http://127.0.0.1:5000" });
  assert.equal(client.io.opts.autoConnect, false);
  assert.equal(client.io.opts.secure, false);
  assert.deepEqual(client.auth, { token: "jwt-123" });
  assert.equal(client.io.opts.reconnection, true);
  client.disconnect();

  const wssClient = createSocketClient("jwt-123", { url: "https://ws.vaynora.test" });
  assert.equal(wssClient.io.opts.secure, true);
  wssClient.disconnect();
});

test("resolveSocketUrl rejects insecure ws:// and http:// in production/HTTPS contexts", () => {
  assert.equal(
    resolveSocketUrl({ PROD: true, VITE_SOCKET_URL: "wss://ws.vaynora.test/" }),
    "wss://ws.vaynora.test"
  );
  assert.equal(
    resolveSocketUrl({}, { protocol: "https:", origin: "https://app.vaynora.test" }),
    "https://app.vaynora.test"
  );
  assert.throws(
    () => resolveSocketUrl({ PROD: true, VITE_SOCKET_URL: "ws://ws.vaynora.test" }),
    /wss/i
  );
  assert.throws(
    () =>
      resolveSocketUrl(
        { VITE_SOCKET_URL: "http://127.0.0.1:5000" },
        { protocol: "https:", origin: "https://app.vaynora.test" }
      ),
    /wss/i
  );
});
