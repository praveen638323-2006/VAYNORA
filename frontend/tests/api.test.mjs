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

const { default: API } = await import("../src/api.js");

test("API client uses expected default baseURL", () => {
  assert.equal(API.defaults.baseURL, "http://127.0.0.1:5000/api");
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
