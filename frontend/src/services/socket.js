import { io } from "socket.io-client";
import {
  isSecureTransportUrl,
  resolveSocketUrl as resolveConfiguredSocketUrl,
} from "../utils/transport.js";

export function resolveSocketUrl(
  env = import.meta.env,
  locationObj = globalThis?.location
) {
  return resolveConfiguredSocketUrl(env, locationObj);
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
  const secure = isSecureTransportUrl(url);

  return io(url, {
    auth: { token },
    autoConnect: false,
    secure,
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10000,
    ...options,
  });
}
