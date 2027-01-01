const LOCALHOST_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function isLocalhostUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return LOCALHOST_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function isSecureTransportUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" || parsed.protocol === "wss:";
  } catch {
    return false;
  }
}

export function resolveApiBaseUrl(
  env = import.meta.env,
  locationObj = globalThis?.location
) {
  const raw = env?.VITE_API_URL?.trim();
  const pageIsHttps = locationObj?.protocol === "https:";
  const forceHttps = env?.VITE_ENFORCE_HTTPS === "true";

  if (!raw) {
    if (pageIsHttps && locationObj?.origin) {
      if (locationObj?.hostname?.endsWith(".pages.dev")) {
        return "https://vaynora-api.onrender.com/api";
      }
      return `${locationObj.origin.replace(/\/+$/, "")}/api`;
    }
    return "http://127.0.0.1:5000/api";
  }

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid VITE_API_URL configuration: ${raw}`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported API URL protocol: ${parsed.protocol}`);
  }

  const strictContext = Boolean(env?.PROD) || pageIsHttps || forceHttps;
  if (strictContext && parsed.protocol === "http:") {
    const allowLocalHttp =
      !forceHttps && !pageIsHttps && isLocalhostUrl(raw);
    if (!allowLocalHttp) {
      throw new Error(
        "Insecure HTTP API URL is forbidden in production or HTTPS context; use https://."
      );
    }
  }

  return raw.replace(/\/+$/, "");
}

export function resolveSocketUrl(
  env = import.meta.env,
  locationObj = globalThis?.location
) {
  const rawSocket = env?.VITE_SOCKET_URL?.trim();
  const pageIsHttps = locationObj?.protocol === "https:";
  const forceHttps = env?.VITE_ENFORCE_HTTPS === "true";

  if (rawSocket) {
    let parsed;
    try {
      parsed = new URL(rawSocket);
    } catch {
      throw new Error(`Invalid VITE_SOCKET_URL configuration: ${rawSocket}`);
    }

    if (!["http:", "https:", "ws:", "wss:"].includes(parsed.protocol)) {
      throw new Error(`Unsupported Socket.IO URL protocol: ${parsed.protocol}`);
    }

    const strictContext = Boolean(env?.PROD) || pageIsHttps || forceHttps;
    if (
      strictContext &&
      (parsed.protocol === "http:" || parsed.protocol === "ws:")
    ) {
      const allowLocalHttp =
        !forceHttps && !pageIsHttps && isLocalhostUrl(rawSocket);
      if (!allowLocalHttp) {
        throw new Error(
          "Insecure Socket.IO transport (http:// or ws://) is forbidden in production or HTTPS context; use https:// or wss://."
        );
      }
    }

    return rawSocket.replace(/\/+$/, "");
  }

  const apiUrl = resolveApiBaseUrl(env, locationObj);
  return apiUrl.replace(/\/api\/?$/, "").replace(/\/+$/, "");
}
