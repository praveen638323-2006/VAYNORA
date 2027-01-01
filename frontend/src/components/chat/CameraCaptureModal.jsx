import { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  RefreshCw,
  RotateCcw,
  Send,
  Square,
  Video,
  X,
} from "lucide-react";
import Button from "../ui/Button";
import "./ChatComms.css";

function CameraCaptureModal({ open, onClose, onSendFile, sending = false }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const requestIdRef = useRef(0);

  const [mode, setMode] = useState("photo"); // "photo" | "video"
  const [facingMode, setFacingMode] = useState("user");
  const [cameraError, setCameraError] = useState("");
  const [cameraNotice, setCameraNotice] = useState("");
  const [startingCamera, setStartingCamera] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [capturedFile, setCapturedFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);

  const stopStream = useCallback(() => {
    requestIdRef.current += 1;
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && ["recording", "paused"].includes(recorderRef.current.state)) {
      recorderRef.current.onstop = null;
      try {
        recorderRef.current.stop();
      } catch {
        // ignore stop errors on teardown
      }
    }
    recorderRef.current = null;
    streamRef.current?.getTracks?.().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startCamera = useCallback(
    async (targetMode = mode, targetFacing = facingMode) => {
      stopStream();
      const myReqId = requestIdRef.current;
      setCameraError("");
      setCameraNotice("");

      if (typeof window !== "undefined" && !window.isSecureContext && window.location?.hostname !== "localhost") {
        setCameraError("Camera access requires a secure HTTPS connection.");
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError("Camera access is not supported in this browser.");
        return;
      }

      setStartingCamera(true);
      const wantAudio = targetMode === "video";
      let stream;
      let audioFallbackUsed = false;

      try {
        const videoConstraints = {
          facingMode: { ideal: targetFacing },
        };
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: videoConstraints,
            audio: wantAudio,
          });
        } catch (firstErr) {
          // If requested facingMode is unavailable on this device, retry generic video
          if (
            firstErr?.name === "OverconstrainedError" ||
            firstErr?.name === "ConstraintNotSatisfiedError"
          ) {
            stream = await navigator.mediaDevices.getUserMedia({
              video: true,
              audio: wantAudio,
            });
          } else if (wantAudio && (firstErr?.name === "NotFoundError" || firstErr?.name === "NotAllowedError")) {
            // Gracefully fall back to video-only when mic is missing or denied
            stream = await navigator.mediaDevices.getUserMedia({
              video: videoConstraints,
              audio: false,
            });
            audioFallbackUsed = true;
          } else {
            throw firstErr;
          }
        }

        // Abort if modal closed or another switch started while awaiting permission
        if (requestIdRef.current !== myReqId) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        if (audioFallbackUsed) {
          setCameraNotice("Microphone unavailable — recording video without audio.");
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          try {
            await videoRef.current.play();
          } catch {
            // autoplay may defer slightly until user gesture / loadedmetadata
          }
        }
      } catch (err) {
        if (requestIdRef.current !== myReqId) return;
        if (err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError") {
          setCameraError("Camera permission was denied. Please allow camera access in your browser settings and retry.");
        } else if (err?.name === "NotFoundError" || err?.name === "DevicesNotFoundError") {
          setCameraError("No camera device was found on this device.");
        } else if (err?.name === "NotReadableError" || err?.name === "TrackStartError") {
          setCameraError("Camera is currently in use by another app or tab. Close it and retry.");
        } else {
          setCameraError("Unable to open the camera. Please check permissions and retry.");
        }
      } finally {
        if (requestIdRef.current === myReqId) {
          setStartingCamera(false);
        }
      }
    },
    [facingMode, mode, stopStream]
  );

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        stopStream();
        onClose?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose, stopStream]);

  useEffect(() => {
    if (!open) {
      stopStream();
      return undefined;
    }
    const startTimer = setTimeout(() => {
      setCapturedFile(null);
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      setRecording(false);
      setRecordSeconds(0);
      void startCamera(mode, facingMode);
    }, 0);
    return () => {
      clearTimeout(startTimer);
      stopStream();
    };
  }, [open, mode, facingMode, startCamera, stopStream]);

  useEffect(() => {
    return () => {
      stopStream();
    };
  }, [stopStream]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  if (!open) return null;

  const handleCapturePhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setCameraError("Failed to capture photo.");
          return;
        }
        const file = new File([blob], `camera-photo-${Date.now()}.jpg`, {
          type: "image/jpeg",
        });
        setPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return URL.createObjectURL(blob);
        });
        setCapturedFile(file);
        stopStream();
      },
      "image/jpeg",
      0.92
    );
  };

  const handleStartVideoRecording = () => {
    const stream = streamRef.current;
    if (!stream || typeof MediaRecorder === "undefined") {
      setCameraError("Video recording is not supported in this browser.");
      return;
    }
    const mimeCandidates = [
      "video/webm;codecs=vp9,opus",
      "video/webm;codecs=vp8,opus",
      "video/webm",
      "video/mp4",
    ];
    const mimeType = mimeCandidates.find((t) => MediaRecorder.isTypeSupported?.(t));
    const recorder = mimeType
      ? new MediaRecorder(stream, { mimeType })
      : new MediaRecorder(stream);
    recorderRef.current = recorder;
    chunksRef.current = [];

    recorder.ondataavailable = (ev) => {
      if (ev.data?.size) chunksRef.current.push(ev.data);
    };
    recorder.onstop = () => {
      const actualType = recorder.mimeType || "video/webm";
      const ext = actualType.includes("mp4") ? "mp4" : "webm";
      const blob = new Blob(chunksRef.current, { type: actualType });
      chunksRef.current = [];
      if (!blob.size) return;
      const file = new File([blob], `camera-video-${Date.now()}.${ext}`, {
        type: actualType.split(";")[0],
      });
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return URL.createObjectURL(blob);
      });
      setCapturedFile(file);
      stopStream();
    };

    recorder.start(250);
    setRecording(true);
    setRecordSeconds(0);
    timerRef.current = setInterval(() => setRecordSeconds((n) => n + 1), 1000);
  };

  const handleStopVideoRecording = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setRecording(false);
    if (recorderRef.current && ["recording", "paused"].includes(recorderRef.current.state)) {
      recorderRef.current.stop();
    }
  };

  const handleRetake = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setCapturedFile(null);
    void startCamera(mode, facingMode);
  };

  const handleSend = async () => {
    if (!capturedFile || !onSendFile) return;
    await onSendFile(capturedFile);
    stopStream();
    onClose?.();
  };

  const durationText = `${String(Math.floor(recordSeconds / 60)).padStart(2, "0")}:${String(
    recordSeconds % 60
  ).padStart(2, "0")}`;

  return (
    <div
      className="vn-comm-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Camera capture"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          stopStream();
          onClose?.();
        }
      }}
    >
      <div className="vn-camera-modal">
        <header className="vn-comm-header">
          <div>
            <strong>{mode === "photo" ? "Camera Photo" : "Record Video"}</strong>
            {recording && <span className="vn-rec-pill">REC {durationText}</span>}
          </div>
          <button
            type="button"
            className="vn-icon-btn"
            aria-label="Close camera"
            onClick={() => {
              stopStream();
              onClose?.();
            }}
          >
            <X size={18} />
          </button>
        </header>

        {!capturedFile && (
          <div className="vn-camera-mode-tabs">
            <button
              type="button"
              className={mode === "photo" ? "active" : ""}
              disabled={recording}
              onClick={() => setMode("photo")}
            >
              <Camera size={15} /> Photo
            </button>
            <button
              type="button"
              className={mode === "video" ? "active" : ""}
              disabled={recording}
              onClick={() => setMode("video")}
            >
              <Video size={15} /> Video
            </button>
            <button
              type="button"
              disabled={recording || startingCamera}
              onClick={() => setFacingMode((f) => (f === "user" ? "environment" : "user"))}
              title={`Switch to ${facingMode === "user" ? "rear" : "front"} camera`}
              aria-label={`Switch to ${facingMode === "user" ? "rear" : "front"} camera`}
            >
              <RefreshCw size={14} /> {facingMode === "user" ? "Rear" : "Front"}
            </button>
          </div>
        )}

        <div className="vn-camera-stage">
          {cameraError ? (
            <div className="vn-camera-error" role="alert">
              <p>{cameraError}</p>
              <Button size="sm" variant="secondary" onClick={() => startCamera(mode, facingMode)}>
                Retry Camera
              </Button>
            </div>
          ) : capturedFile && previewUrl ? (
            mode === "video" ? (
              <video src={previewUrl} controls autoPlay playsInline />
            ) : (
              <img src={previewUrl} alt="Captured preview" />
            )
          ) : (
            <>
              <video ref={videoRef} autoPlay muted playsInline />
              {startingCamera && (
                <div className="vn-camera-error" role="status" aria-live="polite" style={{ position: "absolute", color: "var(--text-primary, #f8fafc)" }}>
                  Starting camera...
                </div>
              )}
            </>
          )}
        </div>

        {cameraNotice && !cameraError && (
          <p role="status" style={{ margin: "0 16px 8px", fontSize: 12, color: "var(--status-warning, #fbbf24)", textAlign: "center" }}>
            {cameraNotice}
          </p>
        )}

        <footer className="vn-camera-actions">
          {capturedFile ? (
            <>
              <Button variant="secondary" size="sm" onClick={handleRetake} disabled={sending}>
                <RotateCcw size={15} /> Retake
              </Button>
              <Button size="sm" onClick={handleSend} disabled={sending}>
                <Send size={15} /> {sending ? "Sending..." : "Use & Continue"}
              </Button>
            </>
          ) : mode === "photo" ? (
            <Button size="sm" onClick={handleCapturePhoto} disabled={Boolean(cameraError) || startingCamera}>
              <Camera size={16} /> Capture Photo
            </Button>
          ) : recording ? (
            <Button variant="danger" size="sm" onClick={handleStopVideoRecording}>
              <Square size={15} /> Stop Recording ({durationText})
            </Button>
          ) : (
            <Button size="sm" onClick={handleStartVideoRecording} disabled={Boolean(cameraError) || startingCamera}>
              <Video size={16} /> Start Recording
            </Button>
          )}
        </footer>
      </div>
    </div>
  );
}

export default CameraCaptureModal;
