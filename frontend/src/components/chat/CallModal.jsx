import { useEffect, useRef, useState } from "react";
import {
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Phone,
  PhoneOff,
  RefreshCw,
  Video,
  VideoOff,
  Volume2,
} from "lucide-react";
import Avatar from "../ui/Avatar";
import { formatCallDuration } from "../../utils/webrtcConfig";
import "./ChatComms.css";

function CallModal({
  callState,
  localStream,
  remoteStream,
  micMuted,
  camOff,
  error,
  onAccept,
  onReject,
  onEnd,
  onToggleMic,
  onToggleCamera,
  onSwitchCamera,
}) {
  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const remoteAudioRef = useRef(null);
  const containerRef = useRef(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [speakerMode, setSpeakerMode] = useState("default");

  const status = callState?.status;
  const isVideo = callState?.call_type === "video";
  const peer = callState?.peer;

  useEffect(() => {
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = localStream || null;
    }
  }, [localStream, isVideo]);

  useEffect(() => {
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = remoteStream || null;
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = remoteStream || null;
    }
  }, [remoteStream, isVideo]);

  useEffect(() => {
    if (status !== "connected") return undefined;
    const startMs = Date.now();
    const timer = setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startMs) / 1000));
    }, 1000);
    return () => {
      clearInterval(timer);
      setElapsedSeconds(0);
    };
  }, [status]);

  if (!callState) return null;

  const statusLabel =
    status === "calling"
      ? "Calling..."
      : status === "ringing"
        ? `Incoming ${isVideo ? "video" : "voice"} call`
        : status === "connected"
          ? formatCallDuration(elapsedSeconds)
          : status === "ended"
            ? callState.endReason || "Call ended"
            : "";

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await containerRef.current?.requestFullscreen?.();
        setIsFullscreen(true);
      } else {
        await document.exitFullscreen?.();
        setIsFullscreen(false);
      }
    } catch {
      // Ignore unsupported fullscreen API
    }
  };

  const toggleSpeaker = async () => {
    const mediaEl = remoteAudioRef.current || remoteVideoRef.current;
    if (!mediaEl || typeof mediaEl.setSinkId !== "function") return;
    try {
      const devices = await navigator.mediaDevices?.enumerateDevices?.();
      const outputs = (devices || []).filter((d) => d.kind === "audiooutput");
      if (outputs.length > 1) {
        const nextIdx = (outputs.findIndex((d) => d.deviceId === speakerMode) + 1) % outputs.length;
        const nextId = outputs[nextIdx].deviceId;
        await mediaEl.setSinkId(nextId);
        setSpeakerMode(nextId);
      }
    } catch {
      // Browser may restrict audio output selection
    }
  };

  return (
    <div className="vn-comm-backdrop" role="dialog" aria-modal="true" aria-label="Call window">
      <div
        ref={containerRef}
        className={`vn-call-modal ${isVideo ? "vn-call-video" : "vn-call-audio"}`}
      >
        {isVideo ? (
          <div className="vn-call-video-stage">
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              className="vn-remote-video"
            />
            {!remoteStream && (
              <div className="vn-call-overlay-peer">
                <Avatar name={peer?.full_name || "Contact"} src={peer?.profile_picture} size={96} />
                <h3>{peer?.full_name || "Contact"}</h3>
                <p>{statusLabel}</p>
              </div>
            )}
            <video
              ref={localVideoRef}
              autoPlay
              muted
              playsInline
              className="vn-local-video"
            />
            {status === "connected" && (
              <span className="vn-call-duration-pill">{formatCallDuration(elapsedSeconds)}</span>
            )}
          </div>
        ) : (
          <div className="vn-call-audio-stage">
            <Avatar name={peer?.full_name || "Contact"} src={peer?.profile_picture} size={104} />
            <h3>{peer?.full_name || "Contact"}</h3>
            <p className="vn-call-status">{statusLabel}</p>
          </div>
        )}

        <audio ref={remoteAudioRef} autoPlay playsInline hidden />

        {error && (
          <p className="vn-call-error" role="alert">
            {error}
          </p>
        )}

        <div className="vn-call-controls">
          {status === "ringing" ? (
            <>
              <button
                type="button"
                className="vn-call-btn vn-call-btn--accept"
                onClick={onAccept}
                aria-label="Accept call"
              >
                <Phone size={20} />
              </button>
              <button
                type="button"
                className="vn-call-btn vn-call-btn--end"
                onClick={onReject}
                aria-label="Reject call"
              >
                <PhoneOff size={20} />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className={`vn-call-btn ${micMuted ? "is-muted" : ""}`}
                onClick={onToggleMic}
                aria-label={micMuted ? "Unmute microphone" : "Mute microphone"}
                title={micMuted ? "Unmute" : "Mute"}
              >
                {micMuted ? <MicOff size={18} /> : <Mic size={18} />}
              </button>

              {isVideo ? (
                <>
                  <button
                    type="button"
                    className={`vn-call-btn ${camOff ? "is-muted" : ""}`}
                    onClick={onToggleCamera}
                    aria-label={camOff ? "Turn camera on" : "Turn camera off"}
                    title={camOff ? "Enable camera" : "Disable camera"}
                  >
                    {camOff ? <VideoOff size={18} /> : <Video size={18} />}
                  </button>
                  <button
                    type="button"
                    className="vn-call-btn"
                    onClick={onSwitchCamera}
                    aria-label="Switch camera"
                    title="Switch camera"
                  >
                    <RefreshCw size={18} />
                  </button>
                  <button
                    type="button"
                    className="vn-call-btn"
                    onClick={toggleFullscreen}
                    aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                    title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                  >
                    {isFullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="vn-call-btn"
                  onClick={toggleSpeaker}
                  aria-label="Switch audio output"
                  title="Switch speaker / output"
                >
                  <Volume2 size={18} />
                </button>
              )}

              <button
                type="button"
                className="vn-call-btn vn-call-btn--end"
                onClick={onEnd}
                aria-label="End call"
                title="End call"
              >
                <PhoneOff size={20} />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default CallModal;
