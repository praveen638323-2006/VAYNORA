export function buildIceServers(env = import.meta.env) {
  const stunRaw =
    env?.VITE_STUN_URLS || "stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302";
  const stunUrls = stunRaw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

  const iceServers = [];
  if (stunUrls.length > 0) {
    iceServers.push({ urls: stunUrls });
  }

  const turnRaw = (env?.VITE_TURN_URLS || "").trim();
  if (turnRaw) {
    const turnUrls = turnRaw
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    if (turnUrls.length > 0) {
      const turnServer = { urls: turnUrls };
      if (env?.VITE_TURN_USERNAME) turnServer.username = env.VITE_TURN_USERNAME;
      if (env?.VITE_TURN_CREDENTIAL) turnServer.credential = env.VITE_TURN_CREDENTIAL;
      iceServers.push(turnServer);
    }
  }

  return iceServers;
}

export function formatCallDuration(totalSeconds = 0) {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}
