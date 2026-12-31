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

  const [mode, setMode] = useState("photo"); // "photo" | "video"
  const [facingMode, setFacingMode] = useState("user");
  const [cameraError, setCameraError] = useState("");
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [capturedFile, setCapturedFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);

  const stopStream = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && ["recording", "paused"].includes(recorderRef.current.state)) {
      recorderRef.current.onstop = null;
      recorderRef.current.stop();
    }
    recorderRef.current = null;
    streamRef.current?.getTracks?.().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  const startCamera = useCallback(
    async (targetMode = mode, targetFacing = facingMode) => {
      stopStream();
      setCameraError("");
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError("Camera access is not supported in this browser.");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: targetFacing },
          audio: targetMode === "video",
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      } catch (err) {
        if (err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError") {
          setCameraError("Camera permission was denied. Please allow access in your browser settings.");
        } else if (err?.name === "NotFoundError") {
          setCameraError("No camera device was found on this computer.");
        } else {
          setCameraError("Unable to open the camera.");
        }
      }
    },
    [facingMode, mode, stopStream]
  );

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
              disabled={recording}
              onClick={() => setFacingMode((f) => (f === "user" ? "environment" : "user"))}
              title="Switch camera"
            >
              <RefreshCw size={14} /> Flip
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
            <video ref={videoRef} autoPlay muted playsInline />
          )}
        </div>

        <footer className="vn-camera-actions">
          {capturedFile ? (
            <>
              <Button variant="secondary" size="sm" onClick={handleRetake} disabled={sending}>
                <RotateCcw size={15} /> Retake
              </Button>
              <Button size="sm" onClick={handleSend} disabled={sending}>
                <Send size={15} /> {sending ? "Sending..." : "Send"}
              </Button>
            </>
          ) : mode === "photo" ? (
            <Button size="sm" onClick={handleCapturePhoto} disabled={Boolean(cameraError)}>
              <Camera size={16} /> Capture Photo
            </Button>
          ) : recording ? (
            <Button variant="danger" size="sm" onClick={handleStopVideoRecording}>
              <Square size={15} /> Stop Recording ({durationText})
            </Button>
          ) : (
            <Button size="sm" onClick={handleStartVideoRecording} disabled={Boolean(cameraError)}>
              <Video size={16} /> Start Recording
            </Button>
          )}
        </footer>
      </div>
    </div>
  );
}

export default CameraCaptureModal;
