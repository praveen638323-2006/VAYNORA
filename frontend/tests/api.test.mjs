import test from "node:test";
import assert from "node:assert/strict";

// Provide minimal browser storage mocks before importing API module
const createMemoryStorage = () => {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, val) => store.set(key, String(val)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
  };
};

globalThis.localStorage = createMemoryStorage();
globalThis.sessionStorage = createMemoryStorage();

const {
  default: API,
  clearStoredAuthSession,
  readCsrfCookie,
  storeAuthSession,
} = await import("../src/api.js");
const { resolveApiBaseUrl } = await import("../src/utils/transport.js");

test("API client uses expected default baseURL", () => {
  assert.equal(API.defaults.baseURL, "http://127.0.0.1:5000/api");
  assert.equal(API.defaults.withCredentials, true);
});

test("readCsrfCookie, storeAuthSession, and clearStoredAuthSession isolate tokens safely", () => {
  globalThis.localStorage.clear();
  globalThis.sessionStorage.clear();

  assert.equal(
    readCsrfCookie("foo=bar; vaynora_csrf_token=csrf-abc%3D123; other=1"),
    "csrf-abc=123"
  );
  assert.equal(readCsrfCookie("other=1"), null);

  storeAuthSession({
    accessToken: "short-lived-jwt",
    user: { id: 9, full_name: "Alice" },
    rememberMe: true,
  });
  assert.equal(globalThis.sessionStorage.getItem("access_token"), "short-lived-jwt");
  assert.equal(globalThis.localStorage.getItem("access_token"), null);
  assert.equal(globalThis.localStorage.getItem("vaynora_remember"), "1");

  clearStoredAuthSession();
  assert.equal(globalThis.sessionStorage.getItem("access_token"), null);
  assert.equal(globalThis.localStorage.getItem("vaynora_remember"), null);
});

test("resolveApiBaseUrl enforces HTTPS in production/HTTPS pages while keeping localhost dev", () => {
  assert.equal(
    resolveApiBaseUrl({ PROD: true, VITE_API_URL: "https://api.vaynora.test/api/" }),
    "https://api.vaynora.test/api"
  );
  assert.equal(
    resolveApiBaseUrl({}, { protocol: "https:", origin: "https://app.vaynora.test" }),
    "https://app.vaynora.test/api"
  );
  assert.throws(
    () => resolveApiBaseUrl({ PROD: true, VITE_API_URL: "http://api.vaynora.test/api" }),
    /HTTPS/i
  );
  assert.throws(
    () =>
      resolveApiBaseUrl(
        { VITE_API_URL: "http://127.0.0.1:5000/api" },
        { protocol: "https:", origin: "https://app.vaynora.test" }
      ),
    /HTTPS/i
  );
});

test("API request interceptor attaches Bearer token from localStorage or sessionStorage", async () => {
  const handler = API.interceptors.request.handlers[0].fulfilled;

  globalThis.localStorage.clear();
  globalThis.sessionStorage.clear();

  const noAuthConfig = await handler({ headers: {} });
  assert.equal(noAuthConfig.headers.Authorization, undefined);

  globalThis.sessionStorage.setItem("access_token", "session-jwt");
  const sessionConfig = await handler({ headers: {} });
  assert.equal(sessionConfig.headers.Authorization, "Bearer session-jwt");

  globalThis.localStorage.setItem("access_token", "local-jwt");
  const localConfig = await handler({ headers: {} });
  assert.equal(localConfig.headers.Authorization, "Bearer local-jwt");
});
