import { io } from "socket.io-client";

export function resolveSocketUrl(env = import.meta.env) {
  if (env?.VITE_SOCKET_URL) {
    return env.VITE_SOCKET_URL.replace(/\/+$/, "");
  }
  const apiUrl = env?.VITE_API_URL || "http://127.0.0.1:5000/api";
  return apiUrl.replace(/\/api\/?$/, "").replace(/\/+$/, "");
}

export function getStoredAccessToken() {
  try {
    return (
      globalThis?.localStorage?.getItem("access_token") ||
      globalThis?.sessionStorage?.getItem("access_token") ||
      null
    );
  } catch {
    return null;
  }
}

export function createSocketClient(token, options = {}) {
  const url = options.url || resolveSocketUrl();

  return io(url, {
    auth: { token },
    autoConnect: false,
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10000,
    ...options,
  });
}
