const MUTE_KEY = "vaynora_game_sound_muted";
const VOLUME_KEY = "vaynora_game_sound_volume";
const AUDIO_PREFS_KEY = "vaynora_game_audio_prefs_v1";

export const DEFAULT_AUDIO_PREFS = {
  masterVolume: 0.75,
  musicEnabled: false,
  musicVolume: 0.35,
  sfxEnabled: true,
  sfxVolume: 0.8,
};

function sanitizeAudioPrefs(candidate) {
  if (!candidate || typeof candidate !== "object") return { ...DEFAULT_AUDIO_PREFS };
  const clamp = (v, fb) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : fb;
  };
  return {
    masterVolume: clamp(candidate.masterVolume, DEFAULT_AUDIO_PREFS.masterVolume),
    musicEnabled: Boolean(candidate.musicEnabled),
    musicVolume: clamp(candidate.musicVolume, DEFAULT_AUDIO_PREFS.musicVolume),
    sfxEnabled: candidate.sfxEnabled !== undefined ? Boolean(candidate.sfxEnabled) : DEFAULT_AUDIO_PREFS.sfxEnabled,
    sfxVolume: clamp(candidate.sfxVolume, DEFAULT_AUDIO_PREFS.sfxVolume),
  };
}

function audioStorageKey(userId = null) {
  return userId ? `${AUDIO_PREFS_KEY}_${userId}` : AUDIO_PREFS_KEY;
}

export function getGameAudioPrefs(userId = null, storage = globalThis?.localStorage) {
  try {
    const raw =
      storage?.getItem?.(audioStorageKey(userId)) ??
      storage?.getItem?.(AUDIO_PREFS_KEY);
    if (raw) return sanitizeAudioPrefs(JSON.parse(raw));
  } catch {
    // fall through
  }
  return {
    ...DEFAULT_AUDIO_PREFS,
    sfxEnabled: !isGameSoundMuted(storage),
    masterVolume: getGameSoundVolume(storage),
  };
}

export function saveGameAudioPrefs(prefs, userId = null, storage = globalThis?.localStorage) {
  const clean = sanitizeAudioPrefs(prefs);
  try {
    storage?.setItem?.(audioStorageKey(userId), JSON.stringify(clean));
    storage?.setItem?.(MUTE_KEY, clean.sfxEnabled ? "0" : "1");
    storage?.setItem?.(VOLUME_KEY, String(clean.masterVolume));
  } catch {
    // ignore storage quota errors
  }
  // Live-update active music gain if playing
  if (musicGainNode && sharedCtx) {
    const target = clean.musicEnabled ? clean.musicVolume * clean.masterVolume * 0.14 : 0;
    try {
      musicGainNode.gain.setTargetAtTime(target, sharedCtx.currentTime, 0.08);
    } catch {
      // ignore
    }
  }
  if (!clean.musicEnabled) {
    stopGameMusic();
  }
  return clean;
}

export function isGameSoundMuted(storage = globalThis?.localStorage) {
  try {
    return storage?.getItem?.(MUTE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setGameSoundMuted(muted, storage = globalThis?.localStorage) {
  try {
    storage?.setItem?.(MUTE_KEY, muted ? "1" : "0");
    const prefs = getGameAudioPrefs(null, storage);
    saveGameAudioPrefs({ ...prefs, sfxEnabled: !muted }, null, storage);
  } catch {
    // ignore storage errors
  }
  return Boolean(muted);
}

export function getGameSoundVolume(storage = globalThis?.localStorage) {
  try {
    const raw = Number(storage?.getItem?.(VOLUME_KEY));
    if (Number.isFinite(raw) && raw >= 0 && raw <= 1) return raw;
  } catch {
    // ignore storage errors
  }
  return 0.75;
}

export function setGameSoundVolume(volume, storage = globalThis?.localStorage) {
  const clamped = Math.max(0, Math.min(1, Number(volume) || 0));
  try {
    storage?.setItem?.(VOLUME_KEY, String(clamped));
    const prefs = getGameAudioPrefs(null, storage);
    saveGameAudioPrefs({ ...prefs, masterVolume: clamped }, null, storage);
  } catch {
    // ignore storage errors
  }
  return clamped;
}

// ---------------------------------------------------------------------------
// Single shared Web Audio engine (zero copyrighted files, zero duplicate audio)
// ---------------------------------------------------------------------------
let sharedCtx = null;
let activeMusicGameId = null;
let musicIntervalId = null;
let musicGainNode = null;
let musicPaused = false;
let chordStep = 0;

// Original ambient chord progressions per game (Hz)
const GAME_MUSIC_CHORDS = {
  chess: [
    [220.0, 261.63, 329.63], // Am
    [174.61, 220.0, 261.63], // F
    [196.0, 246.94, 293.66], // G
    [164.81, 196.0, 246.94], // Em
  ],
  "connect-four": [
    [261.63, 329.63, 392.0], // C
    [220.0, 261.63, 329.63], // Am
    [174.61, 220.0, 261.63], // F
    [196.0, 246.94, 293.66], // G
  ],
  "snake-ladder": [
    [293.66, 369.99, 440.0], // D
    [246.94, 293.66, 369.99], // Bm
    [196.0, 246.94, 293.66], // G
    [220.0, 277.18, 329.63], // A
  ],
  "memory-match": [
    [329.63, 392.0, 493.88], // Em
    [261.63, 329.63, 392.0], // C
    [293.66, 369.99, 440.0], // D
    [246.94, 293.66, 369.99], // Bm
  ],
  "tic-tac-toe": [
    [261.63, 329.63, 392.0],
    [196.0, 246.94, 293.66],
  ],
  "rock-paper-scissors": [
    [293.66, 349.23, 440.0],
    [233.08, 293.66, 349.23],
  ],
};

function getAudioContext() {
  if (typeof window === "undefined") return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedCtx) {
    try {
      sharedCtx = new Ctx();
    } catch {
      return null;
    }
  }
  if (sharedCtx.state === "suspended") {
    sharedCtx.resume?.().catch(() => {});
  }
  return sharedCtx;
}

export function startGameMusic(gameId = "chess", userId = null) {
  const prefs = getGameAudioPrefs(userId);
  if (!prefs.musicEnabled || prefs.musicVolume <= 0 || prefs.masterVolume <= 0) {
    stopGameMusic();
    return;
  }
  if (activeMusicGameId === gameId && musicIntervalId) {
    musicPaused = false;
    return;
  }
  stopGameMusic();

  const ctx = getAudioContext();
  if (!ctx) return;

  activeMusicGameId = gameId;
  musicPaused = false;
  chordStep = 0;

  musicGainNode = ctx.createGain();
  musicGainNode.gain.setValueAtTime(0.0001, ctx.currentTime);
  musicGainNode.gain.exponentialRampToValueAtTime(
    Math.max(0.001, prefs.musicVolume * prefs.masterVolume * 0.14),
    ctx.currentTime + 0.6
  );
  musicGainNode.connect(ctx.destination);

  const chords = GAME_MUSIC_CHORDS[gameId] || GAME_MUSIC_CHORDS.chess;

  const playChord = () => {
    if (musicPaused || !musicGainNode || !sharedCtx) return;
    const notes = chords[chordStep % chords.length];
    chordStep += 1;
    const now = sharedCtx.currentTime;
    for (const freq of notes) {
      try {
        const osc = sharedCtx.createOscillator();
        const noteGain = sharedCtx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now);
        noteGain.gain.setValueAtTime(0.0001, now);
        noteGain.gain.exponentialRampToValueAtTime(0.28, now + 0.5);
        noteGain.gain.exponentialRampToValueAtTime(0.0001, now + 2.9);
        osc.connect(noteGain);
        noteGain.connect(musicGainNode);
        osc.start(now);
        osc.stop(now + 3.0);
      } catch {
        // ignore
      }
    }
  };

  playChord();
  musicIntervalId = setInterval(playChord, 3100);
}

export function pauseGameMusic() {
  musicPaused = true;
  if (musicGainNode && sharedCtx) {
    try {
      musicGainNode.gain.setTargetAtTime(0.0001, sharedCtx.currentTime, 0.12);
    } catch {
      // ignore
    }
  }
}

export function resumeGameMusic(userId = null) {
  const prefs = getGameAudioPrefs(userId);
  if (!prefs.musicEnabled) {
    stopGameMusic();
    return;
  }
  musicPaused = false;
  if (musicGainNode && sharedCtx) {
    try {
      musicGainNode.gain.setTargetAtTime(
        Math.max(0.001, prefs.musicVolume * prefs.masterVolume * 0.14),
        sharedCtx.currentTime,
        0.15
      );
    } catch {
      // ignore
    }
  }
}

export function stopGameMusic() {
  if (musicIntervalId) {
    clearInterval(musicIntervalId);
    musicIntervalId = null;
  }
  if (musicGainNode) {
    try {
      musicGainNode.disconnect();
    } catch {
      // ignore
    }
    musicGainNode = null;
  }
  activeMusicGameId = null;
  musicPaused = false;
}

function playTone(freq, duration = 0.08, type = "sine", volume = 0.08, delay = 0) {
  const prefs = getGameAudioPrefs();
  if (!prefs.sfxEnabled || prefs.sfxVolume <= 0 || prefs.masterVolume <= 0) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const start = ctx.currentTime + delay;
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(volume * prefs.sfxVolume * prefs.masterVolume, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.01);
  } catch {
    // ignore audio playback restrictions
  }
}

export function playGameSound(kind) {
  switch (kind) {
    case "click":
      playTone(540, 0.04, "sine", 0.04);
      break;
    case "start":
      playTone(392, 0.08, "triangle", 0.07, 0);
      playTone(523, 0.1, "triangle", 0.07, 0.08);
      break;
    case "move":
      playTone(420, 0.06, "triangle", 0.06);
      break;
    case "capture":
      playTone(280, 0.08, "sawtooth", 0.06);
      playTone(180, 0.1, "triangle", 0.05, 0.04);
      break;
    case "drop":
      playTone(300, 0.06, "sine", 0.07);
      playTone(200, 0.08, "sine", 0.06, 0.04);
      break;
    case "dice":
      playTone(500, 0.04, "square", 0.03, 0);
      playTone(620, 0.04, "square", 0.03, 0.05);
      playTone(480, 0.05, "square", 0.03, 0.1);
      break;
    case "flip":
      playTone(520, 0.05, "sine", 0.05);
      break;
    case "match":
      playTone(523, 0.09, "triangle", 0.07, 0);
      playTone(659, 0.12, "triangle", 0.07, 0.07);
      break;
    case "ladder":
      playTone(440, 0.08, "triangle", 0.06, 0);
      playTone(554, 0.08, "triangle", 0.06, 0.06);
      playTone(659, 0.12, "triangle", 0.07, 0.12);
      break;
    case "snake":
      playTone(420, 0.09, "sawtooth", 0.05, 0);
      playTone(290, 0.12, "sawtooth", 0.05, 0.08);
      playTone(190, 0.16, "sawtooth", 0.05, 0.16);
      break;
    case "win":
      playTone(523, 0.12, "triangle", 0.08, 0);
      playTone(659, 0.12, "triangle", 0.08, 0.1);
      playTone(784, 0.16, "triangle", 0.09, 0.2);
      playTone(1047, 0.24, "triangle", 0.09, 0.32);
      break;
    case "lose":
      playTone(320, 0.14, "sawtooth", 0.05, 0);
      playTone(240, 0.18, "sawtooth", 0.05, 0.12);
      break;
    case "error":
      playTone(180, 0.14, "sawtooth", 0.05);
      break;
    default:
      playTone(400, 0.05, "sine", 0.05);
  }
}
