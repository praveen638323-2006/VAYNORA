import axios from "axios";
import { resolveApiBaseUrl } from "./utils/transport.js";

export function readCsrfCookie(cookieStr) {
  const raw =
    cookieStr !== undefined
      ? cookieStr
      : typeof globalThis?.document !== "undefined"
        ? globalThis.document.cookie
        : "";
  if (!raw) return null;
  const parts = raw.split(";");
  for (const part of parts) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (name === "vaynora_csrf_token") {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function getStoredCsrfToken(cookieStr) {
  const fromCookie = readCsrfCookie(cookieStr);
  if (fromCookie) return fromCookie;
  try {
    return globalThis?.sessionStorage?.getItem?.("vaynora_csrf_token") || null;
  } catch {
    return null;
  }
}

export function storeAuthSession({ accessToken, user, csrfToken, rememberMe = false }) {
  try {
    // Store short-lived JWTs in sessionStorage; persistent refresh relies on HttpOnly cookie
    globalThis?.localStorage?.removeItem?.("access_token");
    globalThis?.localStorage?.removeItem?.("user");
    if (rememberMe) {
      globalThis?.localStorage?.setItem?.("vaynora_remember", "1");
    } else {
      globalThis?.localStorage?.removeItem?.("vaynora_remember");
    }
    if (accessToken) {
      globalThis?.sessionStorage?.setItem?.("access_token", accessToken);
    }
    if (user) {
      globalThis?.sessionStorage?.setItem?.("user", JSON.stringify(user));
    }
    if (csrfToken) {
      globalThis?.sessionStorage?.setItem?.("vaynora_csrf_token", csrfToken);
    }
  } catch {
    // Ignore storage restriction errors
  }
}

export function clearStoredAuthSession() {
  try {
    globalThis?.localStorage?.removeItem?.("access_token");
    globalThis?.localStorage?.removeItem?.("user");
    globalThis?.localStorage?.removeItem?.("vaynora_remember");
    globalThis?.sessionStorage?.removeItem?.("access_token");
    globalThis?.sessionStorage?.removeItem?.("user");
    globalThis?.sessionStorage?.removeItem?.("vaynora_csrf_token");
  } catch {
    // Ignore storage restriction errors
  }
}

const API = axios.create({
  baseURL: resolveApiBaseUrl(),
  withCredentials: true,
  timeout: 20000,
  headers: {
    "Content-Type": "application/json",
  },
});

let pendingRefreshPromise = null;

export async function refreshAccessToken() {
  if (pendingRefreshPromise) {
    return pendingRefreshPromise;
  }

  pendingRefreshPromise = (async () => {
    const csrfToken = getStoredCsrfToken();
    const headers = {};
    if (csrfToken) {
      headers["X-CSRF-Token"] = csrfToken;
    }

    const response = await axios.post(
      `${API.defaults.baseURL}/auth/refresh`,
      {},
      {
        withCredentials: true,
        headers,
      }
    );

    const newAccessToken = response?.data?.access_token;
    const updatedUser = response?.data?.user;
    const nextCsrfToken = response?.data?.csrf_token;
    if (!newAccessToken) {
      throw new Error("Missing refreshed access token");
    }

    const rememberFlag =
      globalThis?.localStorage?.getItem?.("vaynora_remember") === "1";
    storeAuthSession({
      accessToken: newAccessToken,
      user: updatedUser,
      csrfToken: nextCsrfToken,
      rememberMe: rememberFlag,
    });
    return newAccessToken;
  })();

  try {
    return await pendingRefreshPromise;
  } finally {
    pendingRefreshPromise = null;
  }
}

// Automatically attach JWT token (preserving existing storage priority order)
API.interceptors.request.use(
  (config) => {
    const token =
      globalThis?.localStorage?.getItem?.("access_token") ||
      globalThis?.sessionStorage?.getItem?.("access_token");

    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }

    const personalChatToken = globalThis?.sessionStorage?.getItem?.(
      "vaynora_personal_chat_token"
    );
    if (personalChatToken) {
      config.headers["X-Personal-Chat-Token"] = personalChatToken;
    }

    const csrfToken = getStoredCsrfToken();
    if (csrfToken && (config.url?.includes("/auth/refresh") || config.url?.includes("/auth/logout"))) {
      config.headers["X-CSRF-Token"] = csrfToken;
    }

    return config;
  },
  (error) => Promise.reject(error)
);

// Automatically rotate access token once on 401 when refresh cookie/session exists
API.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error?.config;
    const status = error?.response?.status;
    const reqUrl = String(originalRequest?.url || "");
    const skipRefresh =
      !originalRequest ||
      originalRequest._retriedAuth ||
      reqUrl.includes("/auth/login") ||
      reqUrl.includes("/auth/register") ||
      reqUrl.includes("/auth/refresh") ||
      reqUrl.includes("/auth/logout");

    if (status === 401 && !skipRefresh) {
      originalRequest._retriedAuth = true;
      try {
        const refreshedToken = await refreshAccessToken();
        originalRequest.headers = originalRequest.headers || {};
        originalRequest.headers.Authorization = `Bearer ${refreshedToken}`;
        return API(originalRequest);
      } catch {
        clearStoredAuthSession();
      }
    }

    return Promise.reject(error);
  }
);

export default API;
