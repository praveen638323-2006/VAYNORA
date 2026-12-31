
import { useEffect, useRef, useState } from "react";
import {
  X, Send, Pencil, Highlighter, Eraser, Type, Undo2, Redo2,
  FileImage, FileText, Download, EyeOff, Palette, Trash2
} from "lucide-react";
import { PDFDocument } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import "./FileStudio.css";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

const PRESET_COLORS = [
  "#ef4444", "#f97316", "#eab308", "#22c55e", "#06b6d4",
  "#3b82f6", "#8b5cf6", "#ec4899", "#ffffff", "#111827"
];

const IMAGE_EXTENSIONS = [
  "jpg", "jpeg", "png", "webp", "gif",
  "bmp", "avif", "svg", "jfif", "ico"
];

const getFileExtension = (filename = "") => {
  return filename.split(".").pop()?.toLowerCase() || "";
};

const isImageFile = (file) => {
  const extension = getFileExtension(file?.name);
  return (
    Boolean(file?.type?.startsWith("image/")) ||
    IMAGE_EXTENSIONS.includes(extension)
  );
};

const isVideoFile = (file) => {
  const extension = getFileExtension(file?.name);
  return Boolean(file?.type?.startsWith("video/")) || ["mp4", "webm"].includes(extension);
};

const formatClock = (seconds = 0) => {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
};

const isPdfFile = (file) => {
  return (
    file?.type === "application/pdf" ||
    getFileExtension(file?.name) === "pdf"
  );
};

export default function FileStudio({
  file,
  onClose,
  onSend,
  sending = false
}) {
  const baseRef = useRef(null);
  const drawRef = useRef(null);
  const historyRef = useRef([]);
  const redoRef = useRef([]);
  const pointerRef = useRef(null);
  const videoRef = useRef(null);
  const videoUrlRef = useRef(null);

  const [historyCount, setHistoryCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);
  const [videoUrl, setVideoUrl] = useState(null);
  const [kind, setKind] = useState("image");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [caption, setCaption] = useState("");
  const [tool, setTool] = useState("pen");
  const [color, setColor] = useState("#ef4444");
  const [size, setSize] = useState(4);
  const [opacity, setOpacity] = useState(0.85);
  const [oneTime, setOneTime] = useState(false);
  const [pageInfo, setPageInfo] = useState("");
  const [pageCount, setPageCount] = useState(1);
  const [videoDuration, setVideoDuration] = useState(0);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);
  const [trimmedVideoFile, setTrimmedVideoFile] = useState(null);
  const [videoTrimSupported, setVideoTrimSupported] = useState(true);

  useEffect(() => {
    if (!file) return;

    let cancelled = false;
    let objectUrl = null;

    const load = async () => {
      setError("");
      setPageInfo("");
      setCaption("");
      setOneTime(false);

      const isPdf = isPdfFile(file);
      const isImage = isImageFile(file);
      const isVideo = isVideoFile(file);

      setKind(isPdf ? "pdf" : isImage ? "image" : isVideo ? "video" : "other");
      setVideoDuration(0);
      setTrimStart(0);
      setTrimEnd(0);
      setTrimmedVideoFile(null);
      setVideoTrimSupported(typeof MediaRecorder !== "undefined");

      try {
        const base = baseRef.current;
        const draw = drawRef.current;

        if (!base || !draw) return;

        const ctx = base.getContext("2d");
        const overlay = draw.getContext("2d");

        if (!ctx || !overlay) {
          throw new Error("Canvas preview is not supported by this browser.");
        }

        base.width = 1;
        base.height = 1;
        draw.width = 1;
        draw.height = 1;

        ctx.clearRect(0, 0, base.width, base.height);
        overlay.clearRect(0, 0, draw.width, draw.height);

        historyRef.current = [];
        redoRef.current = [];
        setHistoryCount(0);
        setRedoCount(0);
        setVideoUrl(null);

        if (isPdf) {
          const bytes = await file.arrayBuffer();

          const pdf = await pdfjsLib.getDocument({
            data: new Uint8Array(bytes)
          }).promise;

          if (cancelled) return;

          setPageCount(pdf.numPages);

          const page = await pdf.getPage(1);

          if (cancelled) return;

          const viewport = page.getViewport({ scale: 1.25 });

          const scale = Math.min(
            760 / viewport.width,
            820 / viewport.height,
            1
          );

          const scaled = page.getViewport({
            scale: 1.25 * scale
          });

          base.width = draw.width = Math.max(
            1,
            Math.round(scaled.width)
          );

          base.height = draw.height = Math.max(
            1,
            Math.round(scaled.height)
          );

          await page.render({
            canvas: base,
            canvasContext: ctx,
            viewport: scaled
          }).promise;

          if (!cancelled) {
            setPageInfo(
              `Page 1 of ${pdf.numPages} · first-page markup`
            );
          }

        } else if (isImage) {
          objectUrl = URL.createObjectURL(file);

          const img = new Image();

          img.onload = () => {
            if (cancelled) return;

            try {
              const scale = Math.min(
                1000 / img.width,
                820 / img.height,
                1
              );

              base.width = draw.width = Math.max(
                1,
                Math.round(img.width * scale)
              );

              base.height = draw.height = Math.max(
                1,
                Math.round(img.height * scale)
              );

              ctx.drawImage(
                img,
                0,
                0,
                base.width,
                base.height
              );

              setPageInfo(`${img.width} × ${img.height}`);
              setPageCount(1);
            } catch {
              setError("This image could not be displayed.");
            }
          };

          img.onerror = () => {
            if (!cancelled) {
              setError(
                "This image format is not supported by your browser. Try converting it to JPG or PNG."
              );
            }
          };

          img.src = objectUrl;

        } else if (isVideo) {
          base.width = draw.width = 1;
          base.height = draw.height = 1;
          setPageInfo("Video preview ready");
          setPageCount(1);
          objectUrl = URL.createObjectURL(file);
          videoUrlRef.current = objectUrl;
          setVideoUrl(objectUrl);
        } else {
          base.width = draw.width = 1;
          base.height = draw.height = 1;
          setPageInfo("File ready to share");
          setPageCount(1);
        }

      } catch (err) {
        if (!cancelled) {
          setError(
            err?.message || "Unable to preview this file."
          );
        }
      }
    };

    load();

    return () => {
      cancelled = true;

      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [file]);

  const saveHistory = () => {
    const canvas = drawRef.current;

    if (!canvas) return;

    historyRef.current.push(canvas.toDataURL("image/png"));

    if (historyRef.current.length > 30) {
      historyRef.current.shift();
    }

    redoRef.current = [];
    setHistoryCount(historyRef.current.length);
    setRedoCount(0);
  };

  const restoreSnapshot = (dataUrl) => {
    const canvas = drawRef.current;
    const ctx = canvas?.getContext("2d");

    if (!canvas || !ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (!dataUrl) return;

    const img = new Image();

    img.onload = () => {
      ctx.drawImage(img, 0, 0);
    };

    img.src = dataUrl;
  };

  const undo = () => {
    const canvas = drawRef.current;

    if (!canvas || !historyRef.current.length) return;

    redoRef.current.push(canvas.toDataURL("image/png"));

    restoreSnapshot(historyRef.current.pop());
    setHistoryCount(historyRef.current.length);
    setRedoCount(redoRef.current.length);
  };

  const redo = () => {
    const canvas = drawRef.current;

    if (!canvas || !redoRef.current.length) return;

    historyRef.current.push(canvas.toDataURL("image/png"));

    restoreSnapshot(redoRef.current.pop());
    setHistoryCount(historyRef.current.length);
    setRedoCount(redoRef.current.length);
  };

  const point = (event) => {
    const canvas = drawRef.current;
    const rect = canvas.getBoundingClientRect();

    return {
      x: (event.clientX - rect.left) *
        (canvas.width / rect.width),

      y: (event.clientY - rect.top) *
        (canvas.height / rect.height)
    };
  };

  const pointerDown = (event) => {
    if (kind === "other") return;

    if (tool === "text") {
      const text = window.prompt("Enter text to add");

      if (!text) return;

      saveHistory();

      const ctx = drawRef.current.getContext("2d");
      const p = point(event);

      ctx.globalAlpha = opacity;
      ctx.fillStyle = color;
      ctx.font = `${Math.max(16, size * 5)}px sans-serif`;
      ctx.fillText(text.slice(0, 160), p.x, p.y);
      ctx.globalAlpha = 1;

      return;
    }

    saveHistory();

    drawRef.current.setPointerCapture(event.pointerId);
    pointerRef.current = point(event);
  };

  const pointerMove = (event) => {
    if (!pointerRef.current) return;

    const ctx = drawRef.current.getContext("2d");
    const next = point(event);

    ctx.save();

    ctx.globalAlpha =
      tool === "highlighter"
        ? Math.min(opacity, 0.35)
        : opacity;

    ctx.strokeStyle =
      tool === "eraser" ? "rgba(0,0,0,1)" : color;

    ctx.lineWidth =
      tool === "eraser"
        ? size * 4
        : tool === "highlighter"
          ? size * 4
          : size;

    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    ctx.globalCompositeOperation =
      tool === "eraser"
        ? "destination-out"
        : "source-over";

    ctx.beginPath();
    ctx.moveTo(pointerRef.current.x, pointerRef.current.y);
    ctx.lineTo(next.x, next.y);
    ctx.stroke();

    ctx.restore();

    pointerRef.current = next;
  };

  const pointerUp = () => {
    pointerRef.current = null;
  };

  const clearMarkup = () => {
    const canvas = drawRef.current;

    if (!canvas) return;

    saveHistory();

    canvas.getContext("2d").clearRect(
      0,
      0,
      canvas.width,
      canvas.height
    );
  };

  const getMergedCanvas = () => {
    const base = baseRef.current;
    const overlay = drawRef.current;

    if (!base || !overlay) {
      throw new Error("Preview is not ready.");
    }

    const merged = document.createElement("canvas");

    merged.width = base.width;
    merged.height = base.height;

    const ctx = merged.getContext("2d");

    if (!ctx) {
      throw new Error("Unable to create image preview.");
    }

    ctx.drawImage(base, 0, 0);
    ctx.drawImage(overlay, 0, 0);

    return merged;
  };

  const makeOutputFile = async () => {
    if (kind === "video") return trimmedVideoFile || file;
    if (kind === "other") return file;

    const merged = getMergedCanvas();

    if (kind === "image") {
      const mimeType =
        file.type === "image/png"
          ? "image/png"
          : file.type === "image/webp"
            ? "image/webp"
            : "image/jpeg";

      const blob = await new Promise((resolve, reject) => {
        merged.toBlob((result) => {
          if (result) resolve(result);
          else reject(new Error("Unable to prepare image."));
        }, mimeType, 0.92);
      });

      const extension =
        mimeType === "image/png"
          ? ".png"
          : mimeType === "image/webp"
            ? ".webp"
            : ".jpg";

      const name = file.name.replace(/\.[^.]+$/, "") + extension;

      return new File([blob], name, {
        type: mimeType
      });
    }

    const original = await PDFDocument.load(
      await file.arrayBuffer()
    );

    const png = await original.embedPng(
      merged.toDataURL("image/png")
    );

    const page = original.getPages()[0];

    page.drawImage(png, {
      x: 0,
      y: 0,
      width: page.getWidth(),
      height: page.getHeight()
    });

    const bytes = await original.save();

    return new File(
      [bytes],
      file.name.replace(/\.pdf$/i, "-marked.pdf"),
      { type: "application/pdf" }
    );
  };

  const trimVideo = async () => {
    const video = videoRef.current;
    if (!video || !videoDuration) throw new Error("Video is not ready yet.");
    if (!video.captureStream && !video.mozCaptureStream) {
      setVideoTrimSupported(false);
      return file;
    }
    if (trimEnd <= trimStart || trimEnd > videoDuration + 0.1) {
      throw new Error("Choose a valid video start and end time.");
    }
    if (trimStart <= 0 && trimEnd >= videoDuration - 0.5) return file;
    if (trimEnd - trimStart > 180) {
      throw new Error("For reliable browser trimming, choose a clip up to 3 minutes.");
    }

    const capture = video.captureStream || video.mozCaptureStream;
    const stream = capture.call(video);
    const mimeType = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"]
      .find((type) => MediaRecorder.isTypeSupported?.(type));
    if (!mimeType) { setVideoTrimSupported(false); return file; }

    const recorder = new MediaRecorder(stream, { mimeType });
    const chunks = [];
    const result = new Promise((resolve, reject) => {
      recorder.ondataavailable = (event) => { if (event.data?.size) chunks.push(event.data); };
      recorder.onerror = () => reject(new Error("Could not trim this video. Please try sending the original."));
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        if (!chunks.length) return reject(new Error("The trimmed video is empty."));
        const blob = new Blob(chunks, { type: mimeType });
        const baseName = file.name.replace(/\.[^.]+$/, "");
        resolve(new File([blob], `${baseName}-trimmed.webm`, { type: "video/webm" }));
      };
    });

    video.pause();
    video.currentTime = trimStart;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Video seek timed out. Try again.")), 5000);
      const done = () => { clearTimeout(timer); video.removeEventListener("seeked", done); resolve(); };
      video.addEventListener("seeked", done, { once: true });
    });
    recorder.start(200);
    await video.play();
    await new Promise((resolve) => {
      const check = () => {
        if (video.currentTime >= trimEnd || video.ended) {
          video.pause();
          if (recorder.state !== "inactive") recorder.stop();
          video.removeEventListener("timeupdate", check);
          resolve();
        }
      };
      video.addEventListener("timeupdate", check);
      // Fallback for browsers that do not emit a final timeupdate.
      const poll = setInterval(() => {
        if (video.currentTime >= trimEnd || video.ended) {
          clearInterval(poll);
          if (recorder.state !== "inactive") recorder.stop();
          video.removeEventListener("timeupdate", check);
          resolve();
        }
      }, 100);
    });
    const output = await result;
    video.currentTime = trimStart;
    return output;
  };

  const downloadConverted = async (mode) => {
    setBusy(true);
    setError("");

    try {
      let blob;
      let name;

      if (mode === "image-pdf") {
        const merged = getMergedCanvas();

        const png = await new Promise((resolve, reject) => {
          merged.toBlob((result) => {
            if (result) resolve(result);
            else reject(new Error("Unable to export image."));
          }, "image/png");
        });

        const pdf = await PDFDocument.create();

        const image = await pdf.embedPng(
          await png.arrayBuffer()
        );

        const page = pdf.addPage([
          image.width,
          image.height
        ]);

        page.drawImage(image, {
          x: 0,
          y: 0,
          width: image.width,
          height: image.height
        });

        blob = new Blob(
          [await pdf.save()],
          { type: "application/pdf" }
        );

        name = file.name.replace(/\.[^.]+$/, ".pdf");

      } else {
        const bytes = await file.arrayBuffer();

        const pdf = await pdfjsLib.getDocument({
          data: new Uint8Array(bytes)
        }).promise;

        const page = await pdf.getPage(1);
        const viewport = page.getViewport({ scale: 2 });

        const canvas = document.createElement("canvas");

        canvas.width = viewport.width;
        canvas.height = viewport.height;

        await page.render({
          canvas,
          canvasContext: canvas.getContext("2d"),
          viewport
        }).promise;

        blob = await new Promise((resolve, reject) => {
          canvas.toBlob((result) => {
            if (result) resolve(result);
            else reject(new Error("PDF image export failed."));
          }, "image/png");
        });

        name = file.name.replace(/\.pdf$/i, "-page-1.png");
      }

      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");

      link.href = url;
      link.download = name;
      link.click();

      setTimeout(() => URL.revokeObjectURL(url), 1000);

    } catch (err) {
      setError(err?.message || "Conversion failed.");
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (busy || sending) return;

    setBusy(true);
    setError("");

    try {
      const output = kind === "video" && !trimmedVideoFile ? await trimVideo() : await makeOutputFile();

      await onSend(output, {
        caption: caption.trim(),
        oneTime
      });

      onClose();

    } catch (err) {
      setError(
        err?.message || "Could not prepare the file."
      );
    } finally {
      setBusy(false);
    }
  };

  if (!file) return null;

  return (
    <div
      className="vn-file-studio-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        className="vn-file-studio"
        role="dialog"
        aria-modal="true"
        aria-label="File preview and editor"
      >
        <header className="vn-fs-header">
          <div>
            <strong>File Studio</strong>
            <small>Preview · Markup · Convert · Send</small>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
          >
            <X />
          </button>
        </header>

        <div className="vn-fs-body">
          <aside className="vn-fs-tools">
            <h3>Markup tools</h3>

            {kind === "other" || kind === "video" ? (
              <p className="vn-fs-generic-note">
                {kind === "video" ? "Video preview and trim are available on the right." : "This file type can be shared with a caption. Image and PDF files support markup."}
              </p>
            ) : (
              <>
                <div className="vn-fs-tool-grid">
                  {[
                    ["pen", Pencil, "Pen"],
                    ["highlighter", Highlighter, "Highlighter"],
                    ["eraser", Eraser, "Eraser"],
                    ["text", Type, "Add text"]
                  ].map(([id, Icon, label]) => (
                    <button
                      key={id}
                      type="button"
                      className={tool === id ? "active" : ""}
                      onClick={() => setTool(id)}
                    >
                      <Icon size={17} />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>

                <label className="vn-fs-label">
                  Colour palette
                </label>

                <div className="vn-fs-colors">
                  {PRESET_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      title={c}
                      style={{ background: c }}
                      className={color === c ? "selected" : ""}
                      onClick={() => setColor(c)}
                    />
                  ))}
                </div>

                <label
                  className="vn-fs-label"
                  htmlFor="vn-fs-custom-color"
                >
                  Custom colour
                </label>

                <div className="vn-fs-custom">
                  <Palette size={17} />

                  <input
                    id="vn-fs-custom-color"
                    type="color"
                    value={color}
                    onChange={(e) => setColor(e.target.value)}
                  />

                  <code>{color.toUpperCase()}</code>
                </div>

                <label className="vn-fs-label">
                  Brush size · {size}px
                </label>

                <input
                  type="range"
                  min="1"
                  max="18"
                  value={size}
                  onChange={(e) => setSize(Number(e.target.value))}
                />

                <label className="vn-fs-label">
                  Opacity · {Math.round(opacity * 100)}%
                </label>

                <input
                  type="range"
                  min="0.1"
                  max="1"
                  step="0.05"
                  value={opacity}
                  onChange={(e) => setOpacity(Number(e.target.value))}
                />

                <div className="vn-fs-history">
                  <button
                    type="button"
                    onClick={undo}
                    disabled={!historyCount}
                  >
                    <Undo2 size={17} /> Undo
                  </button>

                  <button
                    type="button"
                    onClick={redo}
                    disabled={!redoCount}
                  >
                    <Redo2 size={17} /> Redo
                  </button>

                  <button
                    type="button"
                    onClick={clearMarkup}
                  >
                    <Trash2 size={17} /> Clear
                  </button>
                </div>

                <h3>Document tools</h3>

                <div className="vn-fs-convert">
                  {kind === "image" ? (
                    <button
                      type="button"
                      onClick={() => downloadConverted("image-pdf")}
                      disabled={busy}
                    >
                      <FileText /> Image to PDF
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => downloadConverted("pdf-image")}
                      disabled={busy}
                    >
                      <FileImage /> PDF page to image
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      const canvas = baseRef.current;

                      if (!canvas) return;

                      const url = canvas.toDataURL("image/png");
                      const link = document.createElement("a");

                      link.href = url;
                      link.download = "preview.png";
                      link.click();
                    }}
                  >
                    <Download /> Export preview
                  </button>
                </div>
              </>
            )}
          </aside>

          <main className="vn-fs-preview">
            <div className="vn-fs-file-meta">
              <span>{file.name}</span>

              <small>
                {pageInfo}
                {kind === "pdf" ? ` · ${pageCount} pages` : ""}
              </small>
            </div>

            {error && (
              <div className="vn-fs-error" role="alert">
                {error}
              </div>
            )}

            <div className="vn-fs-stage">
              {kind === "video" ? (
                <div className="vn-fs-video-preview">
                  <video
                    ref={videoRef}
                    src={videoUrl || undefined}
                    controls
                    playsInline
                    preload="metadata"
                    onLoadedMetadata={(event) => {
                      const duration = Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0;
                      setVideoDuration(duration);
                      setTrimStart(0);
                      setTrimEnd(duration);
                      setPageInfo(`${formatClock(duration)} · video`);
                    }}
                  />
                </div>
              ) : (
                <div className="vn-fs-canvas-wrap">
                  <canvas ref={baseRef} />
                  <canvas
                    ref={drawRef}
                    className="vn-fs-drawing"
                    onPointerDown={pointerDown}
                    onPointerMove={pointerMove}
                    onPointerUp={pointerUp}
                    onPointerCancel={pointerUp}
                  />
                </div>
              )}

              {kind === "other" && (
                <div className="vn-fs-generic-note">
                  Preview is unavailable for this file type.
                  You can still add a caption and send the file.
                </div>
              )}
            </div>

            {kind === "video" && (
              <div className="vn-fs-video-trim">
                <div className="vn-fs-video-trim-heading">
                  <strong>Trim video</strong>
                  <span>{formatClock(trimEnd - trimStart)} selected</span>
                </div>
                <div className="vn-fs-trim-fields">
                  <label>Start · minutes
                    <input type="number" min="0" max={Math.floor(videoDuration / 60)} value={Math.floor(trimStart / 60)} onChange={(event) => { setTrimStart(Math.min(videoDuration, Math.max(0, Number(event.target.value) * 60 + (trimStart % 60)))); setTrimmedVideoFile(null); }} />
                  </label>
                  <label>Start · seconds
                    <input type="number" min="0" max="59" value={Math.floor(trimStart % 60)} onChange={(event) => { setTrimStart(Math.min(videoDuration, Math.max(0, Math.floor(trimStart / 60) * 60 + Number(event.target.value)))); setTrimmedVideoFile(null); }} />
                  </label>
                  <label>End · minutes
                    <input type="number" min="0" max={Math.floor(videoDuration / 60)} value={Math.floor(trimEnd / 60)} onChange={(event) => { setTrimEnd(Math.min(videoDuration, Math.max(trimStart + 1, Number(event.target.value) * 60 + (trimEnd % 60)))); setTrimmedVideoFile(null); }} />
                  </label>
                  <label>End · seconds
                    <input type="number" min="0" max="59" value={Math.floor(trimEnd % 60)} onChange={(event) => { setTrimEnd(Math.min(videoDuration, Math.max(trimStart + 1, Math.floor(trimEnd / 60) * 60 + Number(event.target.value)))); setTrimmedVideoFile(null); }} />
                  </label>
                </div>
                <div className="vn-fs-trim-sliders">
                  <label>Start {formatClock(trimStart)}
                    <input type="range" min="0" max={Math.max(1, videoDuration)} step="1" value={Math.min(trimStart, videoDuration || 0)} onChange={(e) => { setTrimStart(Math.min(Number(e.target.value), Math.max(0, trimEnd - 1))); setTrimmedVideoFile(null); }} />
                  </label>
                  <label>End {formatClock(trimEnd)}
                    <input type="range" min="0" max={Math.max(1, videoDuration)} step="1" value={Math.min(trimEnd, videoDuration || 0)} onChange={(e) => { setTrimEnd(Math.max(Number(e.target.value), trimStart + 1)); setTrimmedVideoFile(null); }} />
                  </label>
                </div>
                {!videoTrimSupported && <small>Trimming is unavailable in this browser; original video can still be sent.</small>}
                {trimmedVideoFile && <small>Trimmed clip ready: {trimmedVideoFile.name}</small>}
              </div>
            )}

            <div className="vn-fs-caption">
              <label htmlFor="vn-fs-caption">
                Caption / message
              </label>

              <textarea
                id="vn-fs-caption"
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="Add a note about this file before sending…"
                rows={2}
              />
            </div>

            <label className="vn-fs-onetime">
              <input
                type="checkbox"
                checked={oneTime}
                onChange={(e) => setOneTime(e.target.checked)}
              />

              <span>
                <strong>
                  <EyeOff size={16} />
                  One-time view
                </strong>

                <small>
                  Recipient can open this attachment once.
                  Screenshots or external copies cannot be prevented.
                </small>
              </span>
            </label>

            <div className="vn-fs-footer">
              <button
                type="button"
                className="vn-fs-cancel"
                onClick={onClose}
              >
                Cancel
              </button>

              <button
                type="button"
                className="vn-fs-send"
                onClick={submit}
                disabled={busy || sending}
              >
                <Send size={17} />
                {busy || sending ? "Preparing…" : "Send file"}
              </button>
            </div>
          </main>
        </div>
      </section>
    </div>
  );
}
