import { useEffect, useRef, useState } from "react";
import {
  Crop,
  Eraser,
  FileText,
  Film,
  FlipHorizontal,
  FlipVertical,
  Highlighter,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
  Music,
  Pencil,
  Redo2,
  RotateCcw,
  RotateCw,
  Scissors,
  Type,
  Undo2,
  Volume2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { PDFDocument } from "pdf-lib";
import Button from "../ui/Button";
import InteractiveCropOverlay from "./InteractiveCropOverlay";
import {
  buildCanvasFilterString,
  clampPreviewHeight,
  clampSeconds,
  clampZoom,
  computeCropRect,
  computeCropRectFromBox,
  computeFitZoom,
  computeRotatedDimensions,
  cropBoxToInsets,
  DEFAULT_PREVIEW_HEIGHT,
  encodePcmChannelsToWav,
  formatClock,
  FULL_CROP_BOX,
  hasActiveCropBox,
  insetsToCropBox,
  MAX_PREVIEW_HEIGHT,
  MIN_PREVIEW_HEIGHT,
  PREVIEW_ZOOM_PRESETS,
  splitSeconds,
  validateTrimRange,
} from "../../utils/mediaEditorHelpers";

const PEN_COLORS = [
  "#ef4444", "#f97316", "#eab308", "#22c55e",
  "#22d3ee", "#3b82f6", "#8b5cf6", "#ffffff", "#111827",
];

const IMAGE_FILTERS = [
  { id: "none", label: "None" },
  { id: "grayscale", label: "Grayscale" },
  { id: "sepia", label: "Sepia" },
  { id: "vivid", label: "Vivid" },
  { id: "warm", label: "Warm" },
  { id: "cool", label: "Cool" },
];

const CONVERT_FORMATS = [
  { id: "original", label: "Keep Original Format" },
  { id: "png", label: "PNG Image (.png)" },
  { id: "jpeg", label: "JPEG Image (.jpg)" },
  { id: "webp", label: "WebP Image (.webp)" },
  { id: "pdf", label: "PDF Document (.pdf)" },
];

function formatBytes(bytes = 0) {
  if (!bytes) return "0 KB";
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function detectKind(file) {
  const mime = String(file?.type || "").toLowerCase();
  const name = String(file?.name || "").toLowerCase();
  if (mime.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp|avif)$/i.test(name)) return "image";
  if (mime.startsWith("video/") || /\.(mp4|webm|mov|m4v|ogv)$/i.test(name)) return "video";
  if (mime.startsWith("audio/") || /\.(mp3|m4a|wav|ogg|aac)$/i.test(name)) return "audio";
  return "document";
}

function replaceExtension(filename, newExt) {
  const base = String(filename || "file").replace(/\.[^.]+$/, "");
  return `${base}.${newExt}`;
}

async function renderEditedImageAndConvert(
  file,
  { rotation, flipH, flipV, crop, manualCropBox, brightness, contrast, filter, quality, convertFormat, markupDataUrl },
  outputName
) {
  const normRot = ((rotation % 360) + 360) % 360;
  const useManualCrop = hasActiveCropBox(manualCropBox);
  const hasCrop = useManualCrop || crop.top > 0 || crop.right > 0 || crop.bottom > 0 || crop.left > 0;
  const hasFilter = brightness !== 100 || contrast !== 100 || filter !== "none";
  const hasMarkup = Boolean(markupDataUrl);
  const needsConversion = convertFormat && convertFormat !== "original";

  if (normRot === 0 && !flipH && !flipV && !hasCrop && !hasFilter && !hasMarkup && !needsConversion) {
    return {
      file: outputName !== file.name
        ? new File([file], outputName, { type: file.type || "image/jpeg" })
        : file,
      displayName: outputName,
      mediaKind: "image",
    };
  }

  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode image for editing."));
      el.src = url;
    });

    const { sx, sy, sw, sh } = useManualCrop
      ? computeCropRectFromBox(img.naturalWidth, img.naturalHeight, manualCropBox)
      : computeCropRect(img.naturalWidth, img.naturalHeight, crop);
    const swap = normRot === 90 || normRot === 270;
    const canvas = document.createElement("canvas");
    canvas.width = swap ? sh : sw;
    canvas.height = swap ? sw : sh;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is unavailable in this browser.");

    ctx.save();
    ctx.filter = buildCanvasFilterString({ brightness, contrast, filter });
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((normRot * Math.PI) / 180);
    ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
    ctx.drawImage(img, sx, sy, sw, sh, -sw / 2, -sh / 2, sw, sh);
    ctx.restore();

    if (markupDataUrl) {
      const overlayImg = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Failed to composite drawing annotations."));
        el.src = markupDataUrl;
      });
      ctx.drawImage(overlayImg, 0, 0, canvas.width, canvas.height);
    }

    const q = Math.max(0.4, Math.min(1, Number(quality) / 100));

    if (convertFormat === "pdf") {
      const pngBlob = await new Promise((resolve, reject) => {
        canvas.toBlob(
          (res) => (res ? resolve(res) : reject(new Error("Failed to render image for PDF."))),
          "image/png"
        );
      });
      const pdfDoc = await PDFDocument.create();
      const embedded = await pdfDoc.embedPng(await pngBlob.arrayBuffer());
      const page = pdfDoc.addPage([embedded.width, embedded.height]);
      page.drawImage(embedded, { x: 0, y: 0, width: embedded.width, height: embedded.height });
      const pdfBytes = await pdfDoc.save();
      const pdfName = replaceExtension(outputName, "pdf");
      return {
        file: new File([pdfBytes], pdfName, { type: "application/pdf" }),
        displayName: pdfName,
        mediaKind: "file",
      };
    }

    const targetMime =
      convertFormat === "png"
        ? "image/png"
        : convertFormat === "jpeg"
          ? "image/jpeg"
          : convertFormat === "webp"
            ? "image/webp"
            : file.type === "image/png" || file.type === "image/webp"
              ? file.type
              : "image/jpeg";
    const targetExt = targetMime === "image/png" ? "png" : targetMime === "image/webp" ? "webp" : "jpg";
    const finalName = needsConversion ? replaceExtension(outputName, targetExt) : outputName;

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (res) => (res ? resolve(res) : reject(new Error("Failed to export edited image."))),
        targetMime,
        targetMime === "image/png" ? undefined : q
      );
    });
    return {
      file: new File([blob], finalName, { type: targetMime }),
      displayName: finalName,
      mediaKind: "image",
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function trimVideoElement(videoEl, originalFile, startSec, endSec, outputName) {
  const capture = videoEl?.captureStream || videoEl?.mozCaptureStream;
  if (!capture || typeof MediaRecorder === "undefined") {
    throw new Error("Video trimming is not supported by this browser. Click Reset Trim to send the original video.");
  }
  const mimeType = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"].find(
    (type) => MediaRecorder.isTypeSupported?.(type)
  );
  if (!mimeType) {
    throw new Error("WebM recording is unavailable in this browser. Click Reset Trim to send the original video.");
  }

  const stream = capture.call(videoEl);
  const recorder = new MediaRecorder(stream, { mimeType });
  const chunks = [];

  const donePromise = new Promise((resolve, reject) => {
    recorder.ondataavailable = (ev) => {
      if (ev.data?.size) chunks.push(ev.data);
    };
    recorder.onerror = () => reject(new Error("Video trimming failed during recording."));
    recorder.onstop = () => {
      stream.getTracks?.().forEach((t) => t.stop());
      if (!chunks.length) {
        reject(new Error("Trimmed video output was empty."));
        return;
      }
      const blob = new Blob(chunks, { type: mimeType });
      const finalName = replaceExtension(outputName || originalFile.name, "webm").replace(/\.webm$/, "-trimmed.webm");
      resolve(new File([blob], finalName, { type: "video/webm" }));
    };
  });

  videoEl.pause();
  videoEl.currentTime = startSec;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Video seek timed out.")), 5000);
    const onSeeked = () => {
      clearTimeout(timer);
      videoEl.removeEventListener("seeked", onSeeked);
      resolve();
    };
    videoEl.addEventListener("seeked", onSeeked, { once: true });
  });

  recorder.start(200);
  await videoEl.play();
  await new Promise((resolve) => {
    const stopIfDone = () => {
      if (videoEl.currentTime >= endSec || videoEl.ended) {
        videoEl.pause();
        if (recorder.state !== "inactive") recorder.stop();
        videoEl.removeEventListener("timeupdate", stopIfDone);
        clearInterval(poll);
        resolve();
      }
    };
    const poll = setInterval(stopIfDone, 100);
    videoEl.addEventListener("timeupdate", stopIfDone);
  });

  return donePromise;
}

async function processVideoWithCropRotate(
  videoEl,
  originalFile,
  { startSec, endSec, cropBox, rotation },
  outputName
) {
  if (!videoEl || typeof MediaRecorder === "undefined") {
    throw new Error("Video processing is not supported by this browser. Original video was preserved.");
  }
  const mimeType = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"].find(
    (type) => MediaRecorder.isTypeSupported?.(type)
  );
  if (!mimeType) {
    throw new Error("WebM recording is unavailable in this browser. Original video was preserved.");
  }

  const vw = videoEl.videoWidth;
  const vh = videoEl.videoHeight;
  if (!vw || !vh) {
    throw new Error("Video dimensions are not loaded yet. Wait for preview to finish loading.");
  }

  const useCrop = hasActiveCropBox(cropBox);
  const { sx, sy, sw, sh } = useCrop
    ? computeCropRectFromBox(vw, vh, cropBox, { even: true })
    : { sx: 0, sy: 0, sw: Math.max(2, vw - (vw % 2)), sh: Math.max(2, vh - (vh % 2)) };

  const { width: outW, height: outH, rotation: normRot } = computeRotatedDimensions(sw, sh, rotation, { even: true });
  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx || typeof canvas.captureStream !== "function") {
    throw new Error("Canvas video recording is unavailable in this browser. Original video was preserved.");
  }

  const outStream = canvas.captureStream(30);
  let srcStream = null;
  const capture = videoEl.captureStream || videoEl.mozCaptureStream;
  if (typeof capture === "function") {
    try {
      srcStream = capture.call(videoEl);
      srcStream.getAudioTracks?.().forEach((track) => outStream.addTrack(track));
    } catch {
      // Proceed with video-only output if audio track capture is blocked.
    }
  }

  const recorder = new MediaRecorder(outStream, { mimeType });
  const chunks = [];
  let rafId = null;
  let stopped = false;

  const cleanupStreams = () => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    outStream.getTracks?.().forEach((t) => t.stop());
    srcStream?.getTracks?.().forEach((t) => t.stop());
  };

  const drawFrame = () => {
    if (stopped) return;
    ctx.save();
    ctx.clearRect(0, 0, outW, outH);
    ctx.translate(outW / 2, outH / 2);
    ctx.rotate((normRot * Math.PI) / 180);
    ctx.drawImage(videoEl, sx, sy, sw, sh, -sw / 2, -sh / 2, sw, sh);
    ctx.restore();
    rafId = requestAnimationFrame(drawFrame);
  };

  const donePromise = new Promise((resolve, reject) => {
    recorder.ondataavailable = (ev) => {
      if (ev.data?.size) chunks.push(ev.data);
    };
    recorder.onerror = () => {
      stopped = true;
      cleanupStreams();
      reject(new Error("Video processing failed during recording. Original video was preserved."));
    };
    recorder.onstop = () => {
      stopped = true;
      cleanupStreams();
      if (!chunks.length) {
        reject(new Error("Processed video output was empty. Original video was preserved."));
        return;
      }
      const blob = new Blob(chunks, { type: "video/webm" });
      if (!blob.size) {
        reject(new Error("Processed video output was empty. Original video was preserved."));
        return;
      }
      const finalName = replaceExtension(outputName || originalFile.name, "webm").replace(/\.webm$/, "-edited.webm");
      resolve(new File([blob], finalName, { type: "video/webm" }));
    };
  });

  const targetStart = Math.max(0, Number(startSec) || 0);
  const targetEnd = Number(endSec) > targetStart ? Number(endSec) : videoEl.duration;
  const wasMuted = videoEl.muted;

  try {
    videoEl.pause();
    videoEl.muted = false;
    videoEl.currentTime = targetStart;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Video seek timed out.")), 5000);
      const onSeeked = () => {
        clearTimeout(timer);
        videoEl.removeEventListener("seeked", onSeeked);
        resolve();
      };
      videoEl.addEventListener("seeked", onSeeked, { once: true });
    });

    drawFrame();
    recorder.start(200);
    await videoEl.play();

    await new Promise((resolve) => {
      const stopIfDone = () => {
        if (videoEl.currentTime >= targetEnd || videoEl.ended) {
          videoEl.pause();
          if (recorder.state !== "inactive") recorder.stop();
          videoEl.removeEventListener("timeupdate", stopIfDone);
          clearInterval(poll);
          resolve();
        }
      };
      const poll = setInterval(stopIfDone, 100);
      videoEl.addEventListener("timeupdate", stopIfDone);
    });

    return await donePromise;
  } catch (err) {
    stopped = true;
    cleanupStreams();
    if (recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        // Ignore stop errors after failure.
      }
    }
    throw err;
  } finally {
    videoEl.muted = wasMuted;
  }
}

async function processAudioToWavFile(file, startSec, endSec, gain, outputName) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    throw new Error("Web Audio API is unavailable in this browser. Click Reset Trim to send original.");
  }
  const ctx = new AudioCtx();
  try {
    const rawBuf = await file.arrayBuffer();
    const audioBuf = await ctx.decodeAudioData(rawBuf.slice(0));
    const channels = [];
    for (let ch = 0; ch < audioBuf.numberOfChannels; ch += 1) {
      channels.push(audioBuf.getChannelData(ch));
    }
    const wavBuf = encodePcmChannelsToWav(channels, audioBuf.sampleRate, startSec, endSec, gain);
    const finalName = replaceExtension(outputName || file.name, "wav").replace(/\.wav$/, "-edited.wav");
    return new File([wavBuf], finalName, { type: "audio/wav" });
  } finally {
    await ctx.close?.();
  }
}

export default function AttachmentEditorModal({
  entry,
  allowOneTime = false,
  onCancel,
  onSave,
}) {
  const file = entry?.file;
  const kind = detectKind(file);
  const videoRef = useRef(null);
  const imageRef = useRef(null);
  const previewStageRef = useRef(null);
  const panRef = useRef(null);
  const resizeRef = useRef(null);
  const waveformCanvasRef = useRef(null);
  const drawCanvasRef = useRef(null);
  const drawPtrRef = useRef(null);
  const undoRef = useRef([]);
  const redoRef = useRef([]);

  const [imgTab, setImgTab] = useState("edit");
  const [displayName, setDisplayName] = useState(entry?.displayName || file?.name || "");
  const [caption, setCaption] = useState(entry?.caption || "");
  const [oneTime, setOneTime] = useState(Boolean(entry?.oneTime));

  // Image edit state
  const [rotation, setRotation] = useState(0);
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);
  const [showCrop, setShowCrop] = useState(false);
  const [cropMode, setCropMode] = useState("slider");
  const [crop, setCrop] = useState({ top: 0, right: 0, bottom: 0, left: 0 });
  const [draftImgCropBox, setDraftImgCropBox] = useState(FULL_CROP_BOX);
  const [appliedImgCropBox, setAppliedImgCropBox] = useState(null);
  const [croppedPreviewUrl, setCroppedPreviewUrl] = useState(null);
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [filter, setFilter] = useState("none");
  const [quality, setQuality] = useState(92);

  // Image annotate state
  const [drawTool, setDrawTool] = useState("pen");
  const [drawColor, setDrawColor] = useState("#ef4444");
  const [drawSize, setDrawSize] = useState(4);
  const [hasMarkup, setHasMarkup] = useState(false);
  const [markupUrl, setMarkupUrl] = useState(null);

  // Convert & export state
  const [convertFormat, setConvertFormat] = useState("original");
  const [keepOriginal, setKeepOriginal] = useState(false);

  // Video & Audio state
  const [duration, setDuration] = useState(0);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);
  const [videoRotation, setVideoRotation] = useState(0);
  const [videoCropping, setVideoCropping] = useState(false);
  const [draftVideoCropBox, setDraftVideoCropBox] = useState(FULL_CROP_BOX);
  const [appliedVideoCropBox, setAppliedVideoCropBox] = useState(null);
  const [audioPeaks, setAudioPeaks] = useState([]);
  const [audioVolume, setAudioVolume] = useState(100);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [mediaState, setMediaState] = useState({
    url: null,
    status: kind === "document" ? "ready" : "loading",
    error: "",
  });

  // Preview viewport adjustment state (image & video)
  const [naturalSize, setNaturalSize] = useState({ width: 0, height: 0 });
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [zoomMode, setZoomMode] = useState("fit");
  const [customZoom, setCustomZoom] = useState(1);
  const [previewHeight, setPreviewHeight] = useState(DEFAULT_PREVIEW_HEIGHT);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [isPanning, setIsPanning] = useState(false);

  // StrictMode-safe object URL lifecycle: create inside useEffect and dispatch via
  // microtask so StrictMode's simulated unmount revokes the first URL before render
  // ever hands it to <img>, <video>, or <audio>.
  useEffect(() => {
    if (!file || kind === "document") return undefined;
    const nextUrl = URL.createObjectURL(file);
    let active = true;
    queueMicrotask(() => {
      if (active) {
        setMediaState({ url: nextUrl, status: "loading", error: "" });
      }
    });
    return () => {
      active = false;
      URL.revokeObjectURL(nextUrl);
    };
  }, [file, kind]);

  const previewUrl = mediaState.url;

  // Observe preview stage dimensions for accurate Fit-to-Screen zoom
  useEffect(() => {
    if (kind !== "image" && kind !== "video") return undefined;
    const el = previewStageRef.current;
    if (!el) return undefined;
    const measure = () => {
      setStageSize({ width: el.clientWidth, height: el.clientHeight });
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [kind, previewHeight, previewExpanded, mediaState.status]);

  // Generate a real cropped image preview when manual crop is applied
  useEffect(() => {
    if (kind !== "image" || !file || !hasActiveCropBox(appliedImgCropBox)) {
      queueMicrotask(() => setCroppedPreviewUrl(null));
      return undefined;
    }
    let active = true;
    let nextUrl = null;
    const srcUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      if (!active) return;
      const { sx, sy, sw, sh } = computeCropRectFromBox(img.naturalWidth, img.naturalHeight, appliedImgCropBox);
      const canvas = document.createElement("canvas");
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      canvas.toBlob((blob) => {
        if (!active || !blob) return;
        nextUrl = URL.createObjectURL(blob);
        setCroppedPreviewUrl(nextUrl);
      }, file.type === "image/png" || file.type === "image/webp" ? file.type : "image/jpeg", 0.92);
    };
    img.src = srcUrl;
    return () => {
      active = false;
      URL.revokeObjectURL(srcUrl);
      if (nextUrl) URL.revokeObjectURL(nextUrl);
    };
  }, [kind, file, appliedImgCropBox]);

  const syncMediaDuration = (mediaEl) => {
    const raw = mediaEl?.duration;
    if (Number.isFinite(raw) && raw > 0) {
      setDuration(raw);
      setTrimStart((prev) => (prev > raw ? 0 : prev));
      setTrimEnd((prev) => (prev <= 0 || prev > raw ? Math.floor(raw) : prev));
    }
  };

  // Decode real audio waveform peaks
  useEffect(() => {
    if (kind !== "audio" || !file) return undefined;
    let cancelled = false;
    const decodeWaveform = async () => {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      try {
        const raw = await file.arrayBuffer();
        const audioBuf = await ctx.decodeAudioData(raw.slice(0));
        if (cancelled) return;
        const data = audioBuf.getChannelData(0);
        const bars = 96;
        const block = Math.max(1, Math.floor(data.length / bars));
        const peaks = [];
        for (let i = 0; i < bars; i += 1) {
          let max = 0;
          const start = i * block;
          for (let j = 0; j < block && start + j < data.length; j += 1) {
            const abs = Math.abs(data[start + j]);
            if (abs > max) max = abs;
          }
          peaks.push(max);
        }
        setAudioPeaks(peaks);
        setDuration(audioBuf.duration || 0);
        setTrimStart(0);
        setTrimEnd(Math.floor(audioBuf.duration || 0));
      } catch {
        // Audio element metadata provides fallback duration
      } finally {
        await ctx.close?.();
      }
    };
    decodeWaveform();
    return () => {
      cancelled = true;
    };
  }, [kind, file]);

  useEffect(() => {
    if (kind !== "audio" || !audioPeaks.length) return;
    const canvas = waveformCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);
    const startRatio = duration > 0 ? trimStart / duration : 0;
    const endRatio = duration > 0 ? trimEnd / duration : 1;
    const barW = width / audioPeaks.length;
    audioPeaks.forEach((peak, idx) => {
      const ratio = idx / audioPeaks.length;
      const active = ratio >= startRatio && ratio <= endRatio;
      const h = Math.max(4, peak * (height - 8) * (audioVolume / 100));
      ctx.fillStyle = active ? "#8B5CF6" : "rgba(148, 163, 184, 0.28)";
      ctx.fillRect(idx * barW + 1, (height - Math.min(height - 4, h)) / 2, Math.max(2, barW - 2), Math.min(height - 4, h));
    });
  }, [kind, audioPeaks, trimStart, trimEnd, duration, audioVolume]);

  useEffect(() => {
    const onKey = (ev) => {
      if (ev.key === "Escape" && !busy) onCancel?.();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busy, onCancel]);

  if (!entry || !file) return null;

  // Annotation canvas helpers
  const snapshotMarkup = () => {
    const c = drawCanvasRef.current;
    if (!c) return;
    undoRef.current.push(c.toDataURL("image/png"));
    if (undoRef.current.length > 25) undoRef.current.shift();
    redoRef.current = [];
  };

  const syncMarkupUrl = () => {
    const c = drawCanvasRef.current;
    if (!c) return;
    setMarkupUrl(c.toDataURL("image/png"));
    setHasMarkup(true);
  };

  const restoreMarkupDataUrl = (url) => {
    const c = drawCanvasRef.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    if (!url) {
      setMarkupUrl(null);
      setHasMarkup(false);
      return;
    }
    const img = new Image();
    img.onload = () => {
      ctx.drawImage(img, 0, 0);
      setMarkupUrl(url);
      setHasMarkup(true);
    };
    img.src = url;
  };

  const getCanvasPoint = (ev) => {
    const c = drawCanvasRef.current;
    const rect = c.getBoundingClientRect();
    return {
      x: (ev.clientX - rect.left) * (c.width / rect.width),
      y: (ev.clientY - rect.top) * (c.height / rect.height),
    };
  };

  const onDrawDown = (ev) => {
    const c = drawCanvasRef.current;
    if (!c) return;
    if (drawTool === "text") {
      const label = window.prompt("Enter annotation text:");
      if (!label) return;
      snapshotMarkup();
      const ctx = c.getContext("2d");
      const p = getCanvasPoint(ev);
      ctx.fillStyle = drawColor;
      ctx.font = `bold ${Math.max(18, drawSize * 5)}px sans-serif`;
      ctx.fillText(label.slice(0, 120), p.x, p.y);
      syncMarkupUrl();
      return;
    }
    snapshotMarkup();
    c.setPointerCapture?.(ev.pointerId);
    drawPtrRef.current = getCanvasPoint(ev);
  };

  const onDrawMove = (ev) => {
    if (!drawPtrRef.current) return;
    const c = drawCanvasRef.current;
    const ctx = c?.getContext("2d");
    if (!ctx) return;
    const next = getCanvasPoint(ev);
    ctx.save();
    ctx.globalAlpha = drawTool === "highlighter" ? 0.35 : 1;
    ctx.globalCompositeOperation = drawTool === "eraser" ? "destination-out" : "source-over";
    ctx.strokeStyle = drawTool === "eraser" ? "#000000" : drawColor;
    ctx.lineWidth = drawTool === "highlighter" || drawTool === "eraser" ? drawSize * 4 : drawSize;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(drawPtrRef.current.x, drawPtrRef.current.y);
    ctx.lineTo(next.x, next.y);
    ctx.stroke();
    ctx.restore();
    drawPtrRef.current = next;
  };

  const onDrawUp = () => {
    if (!drawPtrRef.current) return;
    drawPtrRef.current = null;
    syncMarkupUrl();
  };

  const startParts = splitSeconds(trimStart);
  const endParts = splitSeconds(trimEnd);
  const trimRequested =
    (kind === "video" || kind === "audio") &&
    duration > 0 &&
    (trimStart > 0 || trimEnd < Math.floor(duration));
  const videoCropOrRotateRequested =
    kind === "video" && (videoRotation !== 0 || hasActiveCropBox(appliedVideoCropBox));
  const audioChanged = kind === "audio" && (trimRequested || audioVolume !== 100);

  const resetImageEdits = () => {
    setRotation(0);
    setFlipH(false);
    setFlipV(false);
    setCrop({ top: 0, right: 0, bottom: 0, left: 0 });
    setDraftImgCropBox(FULL_CROP_BOX);
    setAppliedImgCropBox(null);
    setCroppedPreviewUrl(null);
    setCropMode("slider");
    setBrightness(100);
    setContrast(100);
    setFilter("none");
    setQuality(92);
    setConvertFormat("original");
    setMarkupUrl(null);
    setHasMarkup(false);
    undoRef.current = [];
    redoRef.current = [];
    const c = drawCanvasRef.current;
    c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
  };

  const resetTrim = () => {
    setTrimStart(0);
    setTrimEnd(Math.floor(duration));
    setAudioVolume(100);
  };

  const resetVideoCropRotate = () => {
    setVideoRotation(0);
    setVideoCropping(false);
    setDraftVideoCropBox(FULL_CROP_BOX);
    setAppliedVideoCropBox(null);
  };

  const handleSave = async (ev) => {
    ev.preventDefault();
    if (busy) return;
    setError("");

    const origExtMatch = file.name.match(/(\.[A-Za-z0-9]+)$/);
    const origExt = origExtMatch ? origExtMatch[1] : "";
    let finalName = (displayName || "").trim() || file.name;
    if (origExt && convertFormat === "original" && !finalName.toLowerCase().endsWith(origExt.toLowerCase())) {
      finalName = `${finalName}${origExt}`;
    }

    if ((kind === "video" || kind === "audio") && trimRequested) {
      const check = validateTrimRange(trimStart, trimEnd, duration);
      if (!check.valid) {
        setError(check.reason);
        return;
      }
    }

    setBusy(true);
    try {
      if (kind === "image") {
        const result = await renderEditedImageAndConvert(
          file,
          {
            rotation,
            flipH,
            flipV,
            crop,
            manualCropBox: appliedImgCropBox,
            brightness,
            contrast,
            filter,
            quality,
            convertFormat,
            markupDataUrl: hasMarkup ? markupUrl : null,
          },
          finalName
        );
        if (!result.file || !result.file.size) {
          throw new Error("Processed image output was empty. Original image was preserved.");
        }
        onSave?.(entry.id, {
          file: result.file,
          displayName: result.displayName,
          caption: caption.trim().slice(0, 2000),
          oneTime: allowOneTime && result.mediaKind === "image" ? oneTime : false,
          mediaKind: result.mediaKind,
          keepOriginal: Boolean(keepOriginal && convertFormat !== "original"),
          previewUrl:
            result.mediaKind === "image" ? URL.createObjectURL(result.file) : null,
        });
        return;
      }

      let processedFile = file;
      if (kind === "video" && videoCropOrRotateRequested) {
        processedFile = await processVideoWithCropRotate(
          videoRef.current,
          file,
          {
            startSec: trimRequested ? trimStart : 0,
            endSec: trimRequested ? trimEnd : duration,
            cropBox: appliedVideoCropBox,
            rotation: videoRotation,
          },
          finalName
        );
        if (!processedFile || !processedFile.size) {
          throw new Error("Processed video output was empty. Original video was preserved.");
        }
        finalName = processedFile.name;
      } else if (kind === "video" && trimRequested) {
        processedFile = await trimVideoElement(videoRef.current, file, trimStart, trimEnd, finalName);
        if (!processedFile || !processedFile.size) {
          throw new Error("Trimmed video output was empty. Original video was preserved.");
        }
        finalName = processedFile.name;
      } else if (kind === "audio" && audioChanged) {
        processedFile = await processAudioToWavFile(
          file,
          trimStart,
          trimRequested ? trimEnd : duration,
          audioVolume / 100,
          finalName
        );
        finalName = processedFile.name;
      } else if (finalName !== file.name) {
        processedFile = new File([file], finalName, { type: file.type || "application/octet-stream" });
      }

      onSave?.(entry.id, {
        file: processedFile,
        displayName: finalName,
        caption: caption.trim().slice(0, 2000),
        oneTime: allowOneTime && kind === "video" ? oneTime : false,
        mediaKind: kind === "video" ? "video" : "file",
        previewUrl: kind === "video" ? URL.createObjectURL(processedFile) : null,
      });
    } catch (err) {
      setError(err?.message || "Unable to process this attachment.");
    } finally {
      setBusy(false);
    }
  };

  const KindIcon =
    kind === "image" ? ImageIcon : kind === "video" ? Film : kind === "audio" ? Music : FileText;

  const imageCssFilter = buildCanvasFilterString({ brightness, contrast, filter });

  const isMediaPreview = kind === "image" || kind === "video";
  const activePreviewHeight = previewExpanded
    ? clampPreviewHeight(Math.round((typeof window !== "undefined" ? window.innerHeight : 800) * 0.62), MIN_PREVIEW_HEIGHT, MAX_PREVIEW_HEIGHT)
    : previewHeight;
  const activeRotation = kind === "image" ? rotation : kind === "video" ? videoRotation : 0;
  const rotatedDims =
    naturalSize.width > 0 && naturalSize.height > 0
      ? computeRotatedDimensions(naturalSize.width, naturalSize.height, activeRotation)
      : { width: 0, height: 0 };
  const fitZoom =
    rotatedDims.width > 0 && rotatedDims.height > 0 && stageSize.width > 0 && stageSize.height > 0
      ? computeFitZoom(rotatedDims.width, rotatedDims.height, stageSize.width, stageSize.height, 28)
      : 1;
  const effectiveZoom = zoomMode === "fit" ? fitZoom : customZoom;
  const hasExplicitDimensions = naturalSize.width > 0 && naturalSize.height > 0;
  const renderedWidth = hasExplicitDimensions ? Math.max(1, Math.round(naturalSize.width * effectiveZoom)) : undefined;
  const renderedHeight = hasExplicitDimensions ? Math.max(1, Math.round(naturalSize.height * effectiveZoom)) : undefined;

  const canPanPreview =
    isMediaPreview &&
    !(kind === "image" && (imgTab === "annotate" || (showCrop && cropMode === "manual"))) &&
    !(kind === "video" && videoCropping);

  const onStagePointerDown = (ev) => {
    if (!canPanPreview || ev.button !== 0) return;
    if (ev.target?.tagName === "VIDEO") return;
    const stage = previewStageRef.current;
    if (!stage) return;
    const overflows = stage.scrollWidth > stage.clientWidth + 1 || stage.scrollHeight > stage.clientHeight + 1;
    if (!overflows) return;
    panRef.current = {
      pointerId: ev.pointerId,
      startX: ev.clientX,
      startY: ev.clientY,
      scrollLeft: stage.scrollLeft,
      scrollTop: stage.scrollTop,
    };
    setIsPanning(true);
    stage.setPointerCapture?.(ev.pointerId);
  };

  const onStagePointerMove = (ev) => {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== ev.pointerId) return;
    const stage = previewStageRef.current;
    if (!stage) return;
    stage.scrollLeft = pan.scrollLeft - (ev.clientX - pan.startX);
    stage.scrollTop = pan.scrollTop - (ev.clientY - pan.startY);
  };

  const onStagePointerUp = (ev) => {
    if (panRef.current?.pointerId === ev.pointerId) {
      previewStageRef.current?.releasePointerCapture?.(ev.pointerId);
      panRef.current = null;
      setIsPanning(false);
    }
  };

  const onResizePointerDown = (ev) => {
    ev.preventDefault();
    resizeRef.current = {
      pointerId: ev.pointerId,
      startY: ev.clientY,
      startHeight: activePreviewHeight,
    };
    ev.currentTarget.setPointerCapture?.(ev.pointerId);
  };

  const onResizePointerMove = (ev) => {
    const r = resizeRef.current;
    if (!r || r.pointerId !== ev.pointerId) return;
    setPreviewExpanded(false);
    setPreviewHeight(clampPreviewHeight(r.startHeight + (ev.clientY - r.startY)));
  };

  const onResizePointerUp = (ev) => {
    if (resizeRef.current?.pointerId === ev.pointerId) {
      ev.currentTarget.releasePointerCapture?.(ev.pointerId);
      resizeRef.current = null;
    }
  };

  const applyZoom = (next) => {
    setZoomMode("custom");
    setCustomZoom(clampZoom(next));
  };

  const resetPreviewView = () => {
    setZoomMode("fit");
    setCustomZoom(1);
    setPreviewExpanded(false);
    setPreviewHeight(DEFAULT_PREVIEW_HEIGHT);
    const stage = previewStageRef.current;
    if (stage) {
      stage.scrollLeft = 0;
      stage.scrollTop = 0;
    }
  };

  return (
    <div
      className="vn-comm-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Edit ${file.name}`}
      onClick={() => !busy && onCancel?.()}
    >
      <div className="vn-attach-editor" onClick={(ev) => ev.stopPropagation()}>
        <header className="vn-comm-header">
          <div>
            <KindIcon size={18} color="var(--brand-soft)" />
            <div>
              <strong style={{ display: "block", fontSize: 15 }}>{displayName || file.name}</strong>
              <small style={{ color: "var(--text-secondary)", fontSize: 12 }}>
                {kind.toUpperCase()} · {formatBytes(file.size)}
              </small>
            </div>
          </div>
          <button type="button" className="vn-icon-btn" aria-label="Close editor" disabled={busy} onClick={() => onCancel?.()}>
            <X size={18} />
          </button>
        </header>

        <form onSubmit={handleSave} className="vn-attach-editor-body">
          <div
            ref={previewStageRef}
            className={`vn-attach-editor-stage${isMediaPreview ? " vn-attach-preview-scroll" : ""}`}
            style={
              isMediaPreview
                ? {
                    height: activePreviewHeight,
                    maxHeight: activePreviewHeight,
                    cursor: isPanning ? "grabbing" : canPanPreview && effectiveZoom > fitZoom + 0.01 ? "grab" : "default",
                  }
                : undefined
            }
            onPointerDown={isMediaPreview ? onStagePointerDown : undefined}
            onPointerMove={isMediaPreview ? onStagePointerMove : undefined}
            onPointerUp={isMediaPreview ? onStagePointerUp : undefined}
            onPointerCancel={isMediaPreview ? onStagePointerUp : undefined}
          >
            {kind !== "document" && mediaState.status === "error" && (
              <div role="alert" style={{ padding: 20, textAlign: "center", color: "#fca5a5", fontSize: 13 }}>
                {mediaState.error || "Preview failed to load. The original file is preserved."}
              </div>
            )}
            {kind !== "document" && mediaState.status === "loading" && !previewUrl && (
              <div style={{ padding: 20, textAlign: "center", color: "var(--text-secondary)", fontSize: 13 }}>
                Loading preview…
              </div>
            )}
            {kind === "image" && previewUrl && mediaState.status !== "error" && (
              <div className="vn-attach-preview-item">
                <img
                  ref={imageRef}
                  src={cropMode === "manual" && showCrop ? previewUrl : croppedPreviewUrl || previewUrl}
                  alt={displayName}
                  draggable={false}
                  onLoad={(ev) => {
                    const el = ev.currentTarget;
                    if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                      setNaturalSize({ width: el.naturalWidth, height: el.naturalHeight });
                    }
                    setMediaState((prev) => ({ ...prev, status: "ready", error: "" }));
                  }}
                  onError={() =>
                    setMediaState((prev) => ({
                      ...prev,
                      status: "error",
                      error: "Image preview failed to decode. You can still send or replace this file.",
                    }))
                  }
                  style={{
                    width: renderedWidth ? `${renderedWidth}px` : "auto",
                    height: renderedHeight ? `${renderedHeight}px` : "auto",
                    maxWidth: "none",
                    maxHeight: "none",
                    display: "block",
                    filter: imageCssFilter,
                    transform: `rotate(${rotation}deg) scaleX(${flipH ? -1 : 1}) scaleY(${flipV ? -1 : 1})`,
                    transition: "transform 180ms ease",
                    borderRadius: 10,
                    userSelect: "none",
                  }}
                />
                <canvas
                  ref={drawCanvasRef}
                  width={640}
                  height={480}
                  onPointerDown={imgTab === "annotate" ? onDrawDown : undefined}
                  onPointerMove={imgTab === "annotate" ? onDrawMove : undefined}
                  onPointerUp={imgTab === "annotate" ? onDrawUp : undefined}
                  onPointerLeave={imgTab === "annotate" ? onDrawUp : undefined}
                  style={{
                    position: "absolute",
                    inset: 0,
                    width: "100%",
                    height: "100%",
                    borderRadius: 10,
                    cursor: imgTab === "annotate" ? "crosshair" : "default",
                    pointerEvents: imgTab === "annotate" && !(showCrop && cropMode === "manual") ? "auto" : "none",
                    touchAction: "none",
                  }}
                />
                {imgTab === "edit" && showCrop && cropMode === "manual" && (
                  <InteractiveCropOverlay
                    box={draftImgCropBox}
                    onChange={setDraftImgCropBox}
                    label="Manual image crop selection"
                  />
                )}
                {!(showCrop && cropMode === "manual") && !hasActiveCropBox(appliedImgCropBox) && (crop.top > 0 || crop.right > 0 || crop.bottom > 0 || crop.left > 0) && (
                  <div
                    aria-hidden="true"
                    style={{
                      position: "absolute",
                      top: `${crop.top}%`,
                      right: `${crop.right}%`,
                      bottom: `${crop.bottom}%`,
                      left: `${crop.left}%`,
                      border: "2px dashed var(--accent-cyan)",
                      boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.45)",
                      pointerEvents: "none",
                    }}
                  />
                )}
              </div>
            )}
            {kind === "video" && previewUrl && mediaState.status !== "error" && (
              <div className="vn-attach-preview-item">
                <video
                  ref={videoRef}
                  src={previewUrl}
                  controls={!videoCropping}
                  playsInline
                  preload="metadata"
                  onLoadedMetadata={(ev) => {
                    const el = ev.currentTarget;
                    if (el.videoWidth > 0 && el.videoHeight > 0) {
                      setNaturalSize({ width: el.videoWidth, height: el.videoHeight });
                    }
                    syncMediaDuration(el);
                    setMediaState((prev) => ({ ...prev, status: "ready", error: "" }));
                  }}
                  onLoadedData={(ev) => {
                    const el = ev.currentTarget;
                    if (el.videoWidth > 0 && el.videoHeight > 0) {
                      setNaturalSize({ width: el.videoWidth, height: el.videoHeight });
                    }
                    syncMediaDuration(el);
                    setMediaState((prev) => ({ ...prev, status: "ready", error: "" }));
                  }}
                  onDurationChange={(ev) => syncMediaDuration(ev.currentTarget)}
                  onError={() =>
                    setMediaState((prev) => ({
                      ...prev,
                      status: "error",
                      error: "Video preview failed to load. Check codec support or send the original file.",
                    }))
                  }
                  style={{
                    width: renderedWidth ? `${renderedWidth}px` : "auto",
                    height: renderedHeight ? `${renderedHeight}px` : "auto",
                    maxWidth: "none",
                    maxHeight: "none",
                    display: "block",
                    borderRadius: 10,
                    transform: videoRotation ? `rotate(${videoRotation}deg)` : undefined,
                    transition: "transform 180ms ease",
                  }}
                />
                {videoCropping && (
                  <InteractiveCropOverlay
                    box={draftVideoCropBox}
                    onChange={setDraftVideoCropBox}
                    label="Video crop selection"
                  />
                )}
                {!videoCropping && hasActiveCropBox(appliedVideoCropBox) && (
                  <div
                    aria-hidden="true"
                    style={{
                      position: "absolute",
                      left: `${appliedVideoCropBox.x}%`,
                      top: `${appliedVideoCropBox.y}%`,
                      width: `${appliedVideoCropBox.w}%`,
                      height: `${appliedVideoCropBox.h}%`,
                      border: "2px dashed var(--accent-cyan)",
                      boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.45)",
                      pointerEvents: "none",
                      borderRadius: 4,
                    }}
                  />
                )}
              </div>
            )}
            {kind === "audio" && previewUrl && mediaState.status !== "error" && (
              <div style={{ display: "grid", gap: 12, placeItems: "center", width: "100%", padding: 16 }}>
                {audioPeaks.length > 0 && (
                  <canvas
                    ref={waveformCanvasRef}
                    width={640}
                    height={92}
                    style={{ width: "min(640px, 100%)", height: 92, borderRadius: 10, background: "rgba(15, 23, 42, 0.7)" }}
                  />
                )}
                <audio
                  src={previewUrl}
                  controls
                  preload="metadata"
                  onLoadedMetadata={(ev) => {
                    syncMediaDuration(ev.currentTarget);
                    setMediaState((prev) => ({ ...prev, status: "ready", error: "" }));
                  }}
                  onDurationChange={(ev) => syncMediaDuration(ev.currentTarget)}
                  onError={() =>
                    setMediaState((prev) => ({
                      ...prev,
                      status: "error",
                      error: "Audio preview failed to load. Check format support or send the original file.",
                    }))
                  }
                  style={{ width: "min(460px, 100%)" }}
                />
              </div>
            )}
            {kind === "document" && (
              <div style={{ display: "grid", gap: 8, placeItems: "center", padding: 32, textAlign: "center" }}>
                <FileText size={48} color="var(--brand-soft)" />
                <strong>{displayName || file.name}</strong>
                <small style={{ color: "var(--text-secondary)" }}>
                  {file.type || "Document"} · {formatBytes(file.size)}
                </small>
              </div>
            )}
          </div>

          {isMediaPreview && (
            <>
              <div
                className="vn-attach-preview-resize"
                role="separator"
                aria-orientation="horizontal"
                aria-label="Resize preview height"
                title="Drag to resize preview height"
                onPointerDown={onResizePointerDown}
                onPointerMove={onResizePointerMove}
                onPointerUp={onResizePointerUp}
                onPointerCancel={onResizePointerUp}
              />
              <div className="vn-attach-preview-toolbar" role="toolbar" aria-label="Preview adjustment controls">
                <div className="vn-attach-preview-toolbar-group">
                  <button
                    type="button"
                    className={`vn-preview-tool-btn${zoomMode === "fit" ? " active" : ""}`}
                    onClick={() => setZoomMode("fit")}
                  >
                    Fit to Screen
                  </button>
                  <button
                    type="button"
                    className={`vn-preview-tool-btn${zoomMode === "custom" && Math.abs(customZoom - 1) < 0.01 ? " active" : ""}`}
                    onClick={() => applyZoom(1)}
                  >
                    Actual Size (100%)
                  </button>
                </div>

                <div className="vn-attach-preview-toolbar-group">
                  <button
                    type="button"
                    className="vn-preview-tool-btn"
                    aria-label="Zoom out"
                    disabled={effectiveZoom <= 0.25}
                    onClick={() => applyZoom(effectiveZoom - 0.15)}
                  >
                    <ZoomOut size={13} />
                  </button>
                  <span className="vn-preview-zoom-readout" aria-live="polite">
                    {Math.round(effectiveZoom * 100)}%
                  </span>
                  <button
                    type="button"
                    className="vn-preview-tool-btn"
                    aria-label="Zoom in"
                    disabled={effectiveZoom >= 4}
                    onClick={() => applyZoom(effectiveZoom + 0.15)}
                  >
                    <ZoomIn size={13} />
                  </button>
                  {PREVIEW_ZOOM_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className={`vn-preview-tool-btn${zoomMode === "custom" && Math.abs(customZoom - preset) < 0.01 ? " active" : ""}`}
                      onClick={() => applyZoom(preset)}
                    >
                      {Math.round(preset * 100)}%
                    </button>
                  ))}
                </div>

                <div className="vn-attach-preview-toolbar-group">
                  <button type="button" className="vn-preview-tool-btn" onClick={resetPreviewView}>
                    Reset View
                  </button>
                  <button
                    type="button"
                    className="vn-preview-tool-btn"
                    onClick={() => setPreviewExpanded((prev) => !prev)}
                  >
                    {previewExpanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                    {previewExpanded ? "Collapse Preview" : "Expand Preview"}
                  </button>
                </div>
              </div>
            </>
          )}

          <div className="vn-attach-editor-controls">
            {kind === "image" && (
              <>
                <div className="vn-tabs" role="tablist" aria-label="Image editor sections">
                  {[
                    { id: "edit", label: "Edit" },
                    { id: "annotate", label: "Annotate" },
                    { id: "convert", label: "Convert & Export" },
                  ].map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      aria-selected={imgTab === t.id}
                      className={`vn-tab-btn ${imgTab === t.id ? "active" : ""}`}
                      onClick={() => setImgTab(t.id)}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                {imgTab === "edit" && (
                  <div style={{ display: "grid", gap: 10 }}>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <Button type="button" size="sm" variant="secondary" onClick={() => setRotation((r) => (r - 90 + 360) % 360)}>
                        <RotateCcw size={14} /> Rotate Left
                      </Button>
                      <Button type="button" size="sm" variant="secondary" onClick={() => setRotation((r) => (r + 90) % 360)}>
                        <RotateCw size={14} /> Rotate Right
                      </Button>
                      <Button type="button" size="sm" variant="secondary" onClick={() => setFlipH((v) => !v)}>
                        <FlipHorizontal size={14} /> Flip H
                      </Button>
                      <Button type="button" size="sm" variant="secondary" onClick={() => setFlipV((v) => !v)}>
                        <FlipVertical size={14} /> Flip V
                      </Button>
                      <Button type="button" size="sm" variant={showCrop ? "primary" : "secondary"} onClick={() => setShowCrop((v) => !v)}>
                        <Crop size={14} /> Crop
                      </Button>
                      <Button type="button" size="sm" variant="secondary" onClick={resetImageEdits}>
                        Reset Changes
                      </Button>
                    </div>
                    {showCrop && (
                      <div className="vn-trim-box" style={{ display: "grid", gap: 8 }}>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                          <Button
                            type="button"
                            size="sm"
                            variant={cropMode === "slider" ? "primary" : "secondary"}
                            onClick={() => setCropMode("slider")}
                          >
                            Slider Crop
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant={cropMode === "manual" ? "primary" : "secondary"}
                            onClick={() => {
                              setDraftImgCropBox(appliedImgCropBox || insetsToCropBox(crop));
                              setCropMode("manual");
                            }}
                          >
                            <Crop size={13} /> Manual Crop
                          </Button>
                          {hasActiveCropBox(appliedImgCropBox) && (
                            <small style={{ color: "var(--accent-cyan)", fontSize: 11.5 }}>
                              Manual crop applied ({Math.round(appliedImgCropBox.w)}% × {Math.round(appliedImgCropBox.h)}%)
                            </small>
                          )}
                        </div>
                        {cropMode === "slider" ? (
                          <div className="vn-trim-inputs">
                            {["top", "bottom", "left", "right"].map((side) => (
                              <label key={side} style={{ textTransform: "capitalize" }}>
                                {side} ({crop[side]}%)
                                <input
                                  type="range"
                                  min={0}
                                  max={45}
                                  value={crop[side]}
                                  onChange={(e) => {
                                    setAppliedImgCropBox(null);
                                    setCrop((prev) => ({ ...prev, [side]: Number(e.target.value) }));
                                  }}
                                />
                              </label>
                            ))}
                          </div>
                        ) : (
                          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                            <small style={{ color: "var(--text-secondary)", fontSize: 12, flex: "1 1 200px" }}>
                              Drag on the image to draw, move, or resize the crop boundary ({Math.round(draftImgCropBox.w)}% × {Math.round(draftImgCropBox.h)}%).
                            </small>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => {
                                const committed = hasActiveCropBox(draftImgCropBox) ? draftImgCropBox : null;
                                setAppliedImgCropBox(committed);
                                if (committed) {
                                  setCrop(cropBoxToInsets(committed));
                                } else {
                                  setCrop({ top: 0, right: 0, bottom: 0, left: 0 });
                                }
                                setCropMode("slider");
                                setShowCrop(false);
                              }}
                            >
                              Apply Crop
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                setDraftImgCropBox(appliedImgCropBox || insetsToCropBox(crop));
                                setCropMode("slider");
                              }}
                            >
                              Cancel Crop
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                    <div className="vn-trim-box">
                      <div className="vn-trim-inputs" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))" }}>
                        <label>
                          Brightness ({brightness}%)
                          <input type="range" min={50} max={180} value={brightness} onChange={(e) => setBrightness(Number(e.target.value))} />
                        </label>
                        <label>
                          Contrast ({contrast}%)
                          <input type="range" min={50} max={180} value={contrast} onChange={(e) => setContrast(Number(e.target.value))} />
                        </label>
                        <label>
                          Quality ({quality}%)
                          <input type="range" min={40} max={100} value={quality} onChange={(e) => setQuality(Number(e.target.value))} />
                        </label>
                        <label>
                          Filter
                          <select className="vn-auth-input" value={filter} onChange={(e) => setFilter(e.target.value)}>
                            {IMAGE_FILTERS.map((f) => (
                              <option key={f.id} value={f.id}>{f.label}</option>
                            ))}
                          </select>
                        </label>
                      </div>
                    </div>
                  </div>
                )}

                {imgTab === "annotate" && (
                  <div className="vn-trim-box" style={{ display: "grid", gap: 10 }}>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                      {[
                        { id: "pen", label: "Pen", icon: Pencil },
                        { id: "highlighter", label: "Highlighter", icon: Highlighter },
                        { id: "eraser", label: "Eraser", icon: Eraser },
                        { id: "text", label: "Text", icon: Type },
                      ].map(({ id, label, icon: Icon }) => (
                        <Button key={id} type="button" size="sm" variant={drawTool === id ? "primary" : "secondary"} onClick={() => setDrawTool(id)}>
                          <Icon size={13} /> {label}
                        </Button>
                      ))}
                      <Button type="button" size="sm" variant="secondary" onClick={() => {
                        const prev = undoRef.current.pop();
                        if (prev !== undefined) {
                          redoRef.current.push(drawCanvasRef.current?.toDataURL("image/png") || "");
                          restoreMarkupDataUrl(prev);
                        }
                      }}>
                        <Undo2 size={13} /> Undo
                      </Button>
                      <Button type="button" size="sm" variant="secondary" onClick={() => {
                        const next = redoRef.current.pop();
                        if (next) {
                          undoRef.current.push(drawCanvasRef.current?.toDataURL("image/png") || "");
                          restoreMarkupDataUrl(next);
                        }
                      }}>
                        <Redo2 size={13} /> Redo
                      </Button>
                      <Button type="button" size="sm" variant="secondary" onClick={() => {
                        snapshotMarkup();
                        restoreMarkupDataUrl(null);
                      }}>
                        Clear
                      </Button>
                    </div>
                    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                      {PEN_COLORS.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          aria-label={`Select color ${hex}`}
                          onClick={() => setDrawColor(hex)}
                          style={{
                            width: 22,
                            height: 22,
                            borderRadius: 999,
                            background: hex,
                            border: drawColor === hex ? "2px solid var(--accent-cyan)" : "1px solid rgba(255,255,255,0.3)",
                            cursor: "pointer",
                          }}
                        />
                      ))}
                      <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text-secondary)", marginLeft: 8 }}>
                        Size {drawSize}
                        <input type="range" min={2} max={16} value={drawSize} onChange={(e) => setDrawSize(Number(e.target.value))} />
                      </label>
                    </div>
                  </div>
                )}

                {imgTab === "convert" && (
                  <div className="vn-trim-box" style={{ display: "grid", gap: 10 }}>
                    <label style={{ display: "grid", gap: 4, fontSize: 12.5 }}>
                      <span>Convert / Export Format (stays inside chat queue — no download required)</span>
                      <select className="vn-auth-input" value={convertFormat} onChange={(e) => setConvertFormat(e.target.value)}>
                        {CONVERT_FORMATS.map((fmt) => (
                          <option key={fmt.id} value={fmt.id}>{fmt.label}</option>
                        ))}
                      </select>
                    </label>
                    {convertFormat !== "original" && (
                      <label className="vn-auth-checkbox" style={{ fontSize: 12.5 }}>
                        <input type="checkbox" checked={keepOriginal} onChange={(e) => setKeepOriginal(e.target.checked)} />
                        <span>Keep original image in queue and add converted file as a new entry</span>
                      </label>
                    )}
                  </div>
                )}
              </>
            )}

            {kind === "video" && (
              <section className="vn-trim-box" aria-label="Video Crop and Rotate" style={{ display: "grid", gap: 8 }}>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setVideoRotation((r) => (r - 90 + 360) % 360)}
                  >
                    <RotateCcw size={14} /> Rotate Left 90°
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setVideoRotation((r) => (r + 90) % 360)}
                  >
                    <RotateCw size={14} /> Rotate Right 90°
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={videoCropping ? "primary" : "secondary"}
                    onClick={() => {
                      if (!videoCropping) {
                        setDraftVideoCropBox(appliedVideoCropBox || FULL_CROP_BOX);
                        setVideoCropping(true);
                      } else {
                        setVideoCropping(false);
                      }
                    }}
                  >
                    <Crop size={14} /> Crop
                  </Button>
                  {(videoRotation !== 0 || hasActiveCropBox(appliedVideoCropBox)) && (
                    <Button type="button" size="sm" variant="secondary" onClick={resetVideoCropRotate}>
                      Reset Crop/Rotate
                    </Button>
                  )}
                </div>
                {videoCropping && (
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    <small style={{ color: "var(--text-secondary)", fontSize: 12, flex: "1 1 200px" }}>
                      Drag on the video to draw, move, or resize the crop boundary ({Math.round(draftVideoCropBox.w)}% × {Math.round(draftVideoCropBox.h)}%).
                    </small>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        setAppliedVideoCropBox(hasActiveCropBox(draftVideoCropBox) ? draftVideoCropBox : null);
                        setVideoCropping(false);
                      }}
                    >
                      Apply Crop
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setDraftVideoCropBox(appliedVideoCropBox || FULL_CROP_BOX);
                        setVideoCropping(false);
                      }}
                    >
                      Cancel Crop
                    </Button>
                  </div>
                )}
                {(videoRotation !== 0 || hasActiveCropBox(appliedVideoCropBox)) && (
                  <small style={{ color: "var(--accent-cyan)", fontSize: 11.5 }}>
                    {videoRotation !== 0 ? `Rotation: ${videoRotation}°` : ""}
                    {videoRotation !== 0 && hasActiveCropBox(appliedVideoCropBox) ? " · " : ""}
                    {hasActiveCropBox(appliedVideoCropBox)
                      ? `Crop: ${Math.round(appliedVideoCropBox.w)}% × ${Math.round(appliedVideoCropBox.h)}%`
                      : ""}
                    {" · Processed as WebM on save."}
                  </small>
                )}
              </section>
            )}

            {(kind === "video" || kind === "audio") && (
              <section className="vn-trim-box" aria-label={kind === "video" ? "Trim Video" : "Trim Audio"}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 8, flexWrap: "wrap" }}>
                  <strong style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13 }}>
                    <Scissors size={14} /> {kind === "video" ? "Trim Video (WebM output)" : "Trim Audio (WAV output)"}
                  </strong>
                  <div style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
                    <small style={{ color: "var(--text-secondary)" }}>
                      {duration > 0
                        ? `Original: ${formatClock(duration)} · Selected: ${formatClock(Math.max(0, trimEnd - trimStart))}`
                        : "Loading media duration…"}
                    </small>
                    <button type="button" disabled={duration <= 0} onClick={resetTrim} style={{ border: 0, background: "transparent", color: "var(--brand-soft)", fontSize: 12, cursor: duration > 0 ? "pointer" : "not-allowed", padding: 0 }}>
                      Reset Trim
                    </button>
                  </div>
                </div>
                <div className="vn-trim-inputs">
                  <label>Start Min<input type="number" disabled={duration <= 0} min={0} max={Math.floor(duration / 60)} value={startParts.min} onChange={(e) => setTrimStart(clampSeconds(Number(e.target.value) * 60 + startParts.sec, duration))} className="vn-auth-input" /></label>
                  <label>Start Sec<input type="number" disabled={duration <= 0} min={0} max={59} value={startParts.sec} onChange={(e) => setTrimStart(clampSeconds(startParts.min * 60 + Number(e.target.value), duration))} className="vn-auth-input" /></label>
                  <label>End Min<input type="number" disabled={duration <= 0} min={0} max={Math.floor(duration / 60)} value={endParts.min} onChange={(e) => setTrimEnd(clampSeconds(Number(e.target.value) * 60 + endParts.sec, duration))} className="vn-auth-input" /></label>
                  <label>End Sec<input type="number" disabled={duration <= 0} min={0} max={59} value={endParts.sec} onChange={(e) => setTrimEnd(clampSeconds(endParts.min * 60 + Number(e.target.value), duration))} className="vn-auth-input" /></label>
                </div>
                <div style={{ display: "grid", gap: 6, marginTop: 8 }}>
                  <label style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>Start: {formatClock(trimStart)}<input type="range" disabled={duration <= 0} min={0} max={Math.max(1, Math.floor(duration))} value={trimStart} onChange={(e) => setTrimStart(Number(e.target.value))} style={{ width: "100%" }} /></label>
                  <label style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>End: {formatClock(trimEnd)}<input type="range" disabled={duration <= 0} min={0} max={Math.max(1, Math.floor(duration))} value={trimEnd} onChange={(e) => setTrimEnd(Number(e.target.value))} style={{ width: "100%" }} /></label>
                  {kind === "audio" && (
                    <label style={{ display: "grid", gap: 4, fontSize: 11.5, color: "var(--text-secondary)" }}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><Volume2 size={13} /> Volume: {audioVolume}%</span>
                      <input type="range" min={0} max={200} step={5} value={audioVolume} onChange={(e) => setAudioVolume(Number(e.target.value))} style={{ width: "100%" }} />
                    </label>
                  )}
                </div>
              </section>
            )}

            <div className="vn-auth-field">
              <label htmlFor="ae-filename">Filename</label>
              <input id="ae-filename" type="text" maxLength={200} value={displayName} onChange={(e) => setDisplayName(e.target.value)} className="vn-auth-input" />
            </div>

            <div className="vn-auth-field">
              <label htmlFor="ae-caption">Caption / Message (optional)</label>
              <textarea id="ae-caption" rows={2} maxLength={2000} placeholder="Write a caption for this attachment..." value={caption} onChange={(e) => setCaption(e.target.value)} className="vn-auth-input vn-textarea" />
            </div>

            {allowOneTime && (kind === "image" || kind === "video") && convertFormat !== "pdf" && (
              <label className="vn-auth-checkbox" style={{ fontSize: 13 }}>
                <input type="checkbox" checked={oneTime} onChange={(e) => setOneTime(e.target.checked)} />
                <span>One-time view (recipient can open once)</span>
              </label>
            )}

            {error && <p role="alert" className="vn-inline-error" style={{ margin: 0 }}>{error}</p>}

            <div className="vn-modal-actions">
              <Button type="button" variant="secondary" disabled={busy} onClick={() => onCancel?.()}>Cancel</Button>
              <Button type="submit" disabled={busy}>
                {busy ? "Processing…" : convertFormat !== "original" ? "Apply Conversion & Save" : "Save Changes"}
              </Button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
