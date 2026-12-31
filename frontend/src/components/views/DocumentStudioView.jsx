import { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Download,
  FileArchive,
  FileImage,
  FileStack,
  FileText,
  Layers,
  Minimize2,
  Pencil,
  RotateCcw,
  RotateCw,
  Scissors,
  Search,
  Send,
  Sparkles,
  Star,
  Trash2,
} from "lucide-react";
import Button from "../ui/Button";
import EmptyState from "../ui/EmptyState";
import SendInChatModal from "../documents/SendInChatModal";
import {
  answerDocumentQuestion,
  buildZipArchive,
  computeCompressionDelta,
  extractLocalSummary,
  extractStructuredEntities,
  formatDocBytes,
  parsePageRanges,
} from "../../utils/documentStudioHelpers";
import {
  applyPdfEdits,
  compressPdf,
  extractPdfPages,
  extractPdfTextByPage,
  imagesToPdf,
  mergePdfs,
  pdfToImages,
  renderPdfThumbnails,
} from "../../utils/pdfOperations";
import "./DocumentStudio.css";

const TABS = [
  { id: "studio", label: "Studio" },
  { id: "img2pdf", label: "Image → PDF" },
  { id: "pdf2img", label: "PDF → Images" },
  { id: "mergesplit", label: "Merge & Split" },
  { id: "compress", label: "Compress" },
  { id: "editor", label: "PDF Editor" },
  { id: "assistant", label: "Extract & AI" },
  { id: "batch", label: "Batch" },
];

function triggerDownload(blobOrFile, filename) {
  const url = URL.createObjectURL(blobOrFile);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename || blobOrFile.name || "download";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function moveItem(arr, index, delta) {
  const next = [...arr];
  const target = index + delta;
  if (target < 0 || target >= next.length) return next;
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

export default function DocumentStudioView({ conversations = [], onSent }) {
  const [tab, setTab] = useState("img2pdf");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");

  // Workspace library (session-scoped real File objects)
  const [library, setLibrary] = useState([]);
  const [libSearch, setLibSearch] = useState("");
  const [libFilter, setLibFilter] = useState("all");

  // Post-conversion Result Screen
  const [result, setResult] = useState(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [showRename, setShowRename] = useState(false);

  // Send in Chat modal
  const [sendFile, setSendFile] = useState(null);

  // Image -> PDF state
  const [imgFiles, setImgFiles] = useState([]);
  const [imgPageSize, setImgPageSize] = useState("A4");
  const [imgOrientation, setImgOrientation] = useState("portrait");
  const [imgMargin, setImgMargin] = useState(24);
  const [imgFit, setImgFit] = useState("contain");

  // PDF -> Images state
  const [p2iFile, setP2iFile] = useState(null);
  const [p2iFormat, setP2iFormat] = useState("png");
  const [p2iScale, setP2iScale] = useState(1.5);
  const [p2iRange, setP2iRange] = useState("");
  const [p2iOutputs, setP2iOutputs] = useState([]);

  // Merge & Split state
  const [mergeFiles, setMergeFiles] = useState([]);
  const [splitFile, setSplitFile] = useState(null);
  const [splitPages, setSplitPages] = useState(0);
  const [splitRange, setSplitRange] = useState("1");

  // Compress state
  const [compressFile, setCompressFile] = useState(null);
  const [compressLevel, setCompressLevel] = useState("medium");

  // Editor state
  const [editFile, setEditFile] = useState(null);
  const [editPages, setEditPages] = useState([]);
  const [wmText, setWmText] = useState("");
  const [wmSize, setWmSize] = useState(40);
  const [wmOpacity, setWmOpacity] = useState(0.25);
  const [wmPosition, setWmPosition] = useState("center");
  const [wmRotation, setWmRotation] = useState(-35);
  const [metaTitle, setMetaTitle] = useState("");
  const [metaAuthor, setMetaAuthor] = useState("");

  // Extract & Assistant state
  const [aiFile, setAiFile] = useState(null);
  const [extractedPages, setExtractedPages] = useState([]);
  const [aiSummary, setAiSummary] = useState(null);
  const [aiEntities, setAiEntities] = useState(null);
  const [qaInput, setQaInput] = useState("");
  const [qaResult, setQaResult] = useState(null);

  // Batch state
  const [batchFiles, setBatchFiles] = useState([]);
  const [batchLevel, setBatchLevel] = useState("medium");
  const [batchResults, setBatchResults] = useState([]);

  const flash = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 2800);
  };

  const recordResult = ({ file, originalName, originalFormat, originalSize, operation, durationMs }) => {
    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      file,
      originalName,
      outputName: file.name,
      originalFormat,
      outputFormat: (file.name.split(".").pop() || "PDF").toUpperCase(),
      originalSize,
      outputSize: file.size,
      operation,
      durationMs,
      starred: false,
      version: 1,
      createdAt: new Date().toISOString(),
    };
    setResult(entry);
    setRenameDraft(file.name);
    setShowRename(false);
    setLibrary((prev) => [entry, ...prev]);
  };

  const handleRenameResult = (e) => {
    e.preventDefault();
    if (!result || !renameDraft.trim()) return;
    const newName = renameDraft.trim();
    const renamed = new File([result.file], newName, { type: result.file.type });
    setResult({ ...result, file: renamed, outputName: newName });
    setLibrary((prev) =>
      prev.map((d) => (d.id === result.id ? { ...d, file: renamed, outputName: newName } : d))
    );
    setShowRename(false);
    flash("Document renamed.");
  };

  const loadPdfIntoEditor = async (file) => {
    setEditFile(file);
    setError("");
    setBusy(true);
    try {
      const { thumbnails } = await renderPdfThumbnails(file, { maxPages: 40 });
      setEditPages(thumbnails);
    } catch (err) {
      setError(err?.message || "Failed to load PDF pages.");
    } finally {
      setBusy(false);
    }
  };

  // --- Operation Handlers ---
  const runImagesToPdf = async () => {
    if (!imgFiles.length || busy) return;
    setBusy(true);
    setError("");
    const t0 = performance.now();
    try {
      const totalSize = imgFiles.reduce((s, f) => s + f.size, 0);
      const out = await imagesToPdf(imgFiles, {
        pageSize: imgPageSize,
        orientation: imgOrientation,
        margin: Number(imgMargin),
        fit: imgFit,
        outputName: imgFiles.length === 1 ? `${imgFiles[0].name.replace(/\.[^.]+$/, "")}.pdf` : "images-to-pdf.pdf",
      });
      recordResult({
        file: out,
        originalName: imgFiles.length === 1 ? imgFiles[0].name : `${imgFiles.length} images`,
        originalFormat: "IMAGE",
        originalSize: totalSize,
        operation: "Image → PDF",
        durationMs: Math.round(performance.now() - t0),
      });
      flash("PDF created successfully.");
    } catch (err) {
      setError(err?.message || "Image to PDF conversion failed.");
    } finally {
      setBusy(false);
    }
  };

  const runPdfToImages = async () => {
    if (!p2iFile || busy) return;
    setBusy(true);
    setError("");
    setP2iOutputs([]);
    try {
      let pageNums = null;
      if (p2iRange.trim()) {
        const { totalPages } = await renderPdfThumbnails(p2iFile, { maxPages: 1 });
        const parsed = parsePageRanges(p2iRange, totalPages);
        if (!parsed.valid) {
          setError(parsed.error);
          setBusy(false);
          return;
        }
        pageNums = parsed.pages;
      }
      const outs = await pdfToImages(p2iFile, {
        format: p2iFormat,
        scale: Number(p2iScale),
        pages: pageNums,
      });
      setP2iOutputs(outs);
      flash(`Exported ${outs.length} image(s).`);
    } catch (err) {
      setError(err?.message || "PDF to Images conversion failed.");
    } finally {
      setBusy(false);
    }
  };

  const downloadImagesZip = () => {
    if (!p2iOutputs.length) return;
    const zipBytes = buildZipArchive(p2iOutputs.map((o) => ({ name: o.name, data: o.bytes })));
    const zipBlob = new Blob([zipBytes], { type: "application/zip" });
    triggerDownload(zipBlob, `${p2iFile?.name.replace(/\.[^.]+$/, "") || "pages"}-images.zip`);
  };

  const runMerge = async () => {
    if (mergeFiles.length < 2 || busy) return;
    setBusy(true);
    setError("");
    const t0 = performance.now();
    try {
      const totalSize = mergeFiles.reduce((s, f) => s + f.size, 0);
      const out = await mergePdfs(mergeFiles, "merged-document.pdf");
      recordResult({
        file: out,
        originalName: `${mergeFiles.length} PDF files`,
        originalFormat: "PDF",
        originalSize: totalSize,
        operation: "Merge PDF",
        durationMs: Math.round(performance.now() - t0),
      });
      flash("PDFs merged successfully.");
    } catch (err) {
      setError(err?.message || "PDF merge failed.");
    } finally {
      setBusy(false);
    }
  };

  const runSplit = async () => {
    if (!splitFile || busy) return;
    const parsed = parsePageRanges(splitRange, splitPages || 1);
    if (!parsed.valid) {
      setError(parsed.error);
      return;
    }
    setBusy(true);
    setError("");
    const t0 = performance.now();
    try {
      const out = await extractPdfPages(splitFile, parsed.pages);
      recordResult({
        file: out,
        originalName: splitFile.name,
        originalFormat: "PDF",
        originalSize: splitFile.size,
        operation: `Split PDF (pages ${splitRange})`,
        durationMs: Math.round(performance.now() - t0),
      });
      flash("Pages extracted successfully.");
    } catch (err) {
      setError(err?.message || "PDF split failed.");
    } finally {
      setBusy(false);
    }
  };

  const runCompress = async () => {
    if (!compressFile || busy) return;
    setBusy(true);
    setError("");
    const t0 = performance.now();
    try {
      const out = await compressPdf(compressFile, compressLevel);
      recordResult({
        file: out,
        originalName: compressFile.name,
        originalFormat: "PDF",
        originalSize: compressFile.size,
        operation: `Compress (${compressLevel})`,
        durationMs: Math.round(performance.now() - t0),
      });
    } catch (err) {
      setError(err?.message || "PDF compression failed.");
    } finally {
      setBusy(false);
    }
  };

  const runApplyEdits = async () => {
    if (!editFile || !editPages.length || busy) return;
    setBusy(true);
    setError("");
    const t0 = performance.now();
    try {
      const out = await applyPdfEdits(editFile, editPages, {
        watermark: wmText.trim()
          ? { text: wmText.trim(), size: wmSize, opacity: wmOpacity, position: wmPosition, rotation: wmRotation }
          : null,
        metadata: { title: metaTitle, author: metaAuthor },
      });
      recordResult({
        file: out,
        originalName: editFile.name,
        originalFormat: "PDF",
        originalSize: editFile.size,
        operation: wmText.trim() ? "Edit & Watermark PDF" : "Edit PDF",
        durationMs: Math.round(performance.now() - t0),
      });
      flash("Edited PDF ready.");
    } catch (err) {
      setError(err?.message || "Failed to save edited PDF.");
    } finally {
      setBusy(false);
    }
  };

  const runExtract = async (file) => {
    if (!file) return;
    setAiFile(file);
    setBusy(true);
    setError("");
    setQaResult(null);
    try {
      const pages = await extractPdfTextByPage(file);
      setExtractedPages(pages);
      setAiSummary(extractLocalSummary(pages));
      setAiEntities(extractStructuredEntities(pages));
    } catch (err) {
      setError(err?.message || "Failed to extract PDF text.");
    } finally {
      setBusy(false);
    }
  };

  const runBatchCompress = async () => {
    if (!batchFiles.length || busy) return;
    setBusy(true);
    setError("");
    const outs = [];
    for (const f of batchFiles) {
      try {
        const out = await compressPdf(f, batchLevel);
        outs.push({ name: out.name, file: out, originalSize: f.size, outputSize: out.size, status: "ok" });
      } catch (err) {
        outs.push({ name: f.name, status: "error", error: err?.message || "Failed" });
      }
    }
    setBatchResults(outs);
    setBusy(false);
    flash(`Batch complete: ${outs.filter((o) => o.status === "ok").length}/${outs.length} succeeded.`);
  };

  const downloadBatchZip = async () => {
    const ok = batchResults.filter((o) => o.status === "ok" && o.file);
    if (!ok.length) return;
    const entries = await Promise.all(
      ok.map(async (o) => ({ name: o.name, data: new Uint8Array(await o.file.arrayBuffer()) }))
    );
    const zipBytes = buildZipArchive(entries);
    triggerDownload(new Blob([zipBytes], { type: "application/zip" }), "vaynora-batch-output.zip");
  };

  const filteredLibrary = library.filter((d) => {
    if (libFilter === "starred" && !d.starred) return false;
    if (libFilter === "pdf" && d.outputFormat !== "PDF") return false;
    if (libSearch.trim() && !d.outputName.toLowerCase().includes(libSearch.trim().toLowerCase())) return false;
    return true;
  });

  const delta = result ? computeCompressionDelta(result.originalSize, result.outputSize) : null;

  return (
    <main className="vn-ds-page" aria-label="VAYNORA Document Studio">
      <div className="vn-ds-shell">
        <header className="vn-ds-hero">
          <div>
            <h1>Document Studio</h1>
            <p>Convert, merge, split, compress, edit, analyze, and share documents straight into VAYNORA chats.</p>
            <div className="vn-ds-workflow">
              <span>UPLOAD</span> → <span>CONVERT</span> → <span>EDIT</span> → <span>DOWNLOAD</span> → <span>SEND IN CHAT</span>
            </div>
          </div>
          <div className="vn-vault-count-pill">
            <FileStack size={14} /> {library.length} Session Doc(s)
          </div>
        </header>

        <div className="vn-ds-tabs" role="tablist" aria-label="Document Studio tools">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`vn-tab-btn${tab === t.id ? " active" : ""}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="vn-ds-notice">
          <strong>Honest Capability Notice:</strong> Image→PDF, PDF→Images (+ZIP), Merge, Split, Compress, Page Edit/Watermark/Metadata, Batch (+ZIP), Text Extraction, and Extractive Q&amp;A run locally with real binary outputs. Word↔PDF (`libreoffice`/`pdf2docx`), scanned OCR (`tesseract`), encrypted password PDFs (`pypdf`/`qpdf`), and generative AI/translation require external backend dependencies not currently installed in this environment.
        </div>

        {error && <p role="alert" className="vn-inline-error" style={{ margin: 0 }}>{error}</p>}
        {toast && <p role="status" style={{ margin: 0, color: "#6ee7b7", fontSize: 13 }}>{toast}</p>}

        {/* POST-CONVERSION RESULT SCREEN */}
        {result && (
          <section className="vn-ds-result" aria-label="Processed document result">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              <div>
                <span className="vn-eyebrow" style={{ color: "var(--accent-cyan)" }}>{result.operation} · COMPLETE</span>
                <h2 style={{ margin: "2px 0 0", fontSize: 17 }}>{result.outputName}</h2>
              </div>
              <button
                type="button"
                className="vn-icon-btn"
                onClick={() => setResult(null)}
                aria-label="Dismiss result"
              >
                <Trash2 size={15} />
              </button>
            </div>

            <div className="vn-ds-result-meta">
              <div className="vn-ds-meta-tile"><span>Original File</span><strong>{result.originalName}</strong></div>
              <div className="vn-ds-meta-tile"><span>Format</span><strong>{result.originalFormat} → {result.outputFormat}</strong></div>
              <div className="vn-ds-meta-tile"><span>Original Size</span><strong>{formatDocBytes(result.originalSize)}</strong></div>
              <div className="vn-ds-meta-tile">
                <span>Output Size</span>
                <strong>
                  {formatDocBytes(result.outputSize)}
                  {delta && (
                    <small style={{ marginLeft: 6, color: delta.smaller ? "#6ee7b7" : "#fbbf24" }}>
                      {delta.smaller ? `(-${delta.pct}%)` : `(+${Math.abs(delta.pct)}% larger)`}
                    </small>
                  )}
                </strong>
              </div>
              <div className="vn-ds-meta-tile"><span>Duration</span><strong>{result.durationMs} ms</strong></div>
            </div>

            {showRename && (
              <form onSubmit={handleRenameResult} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <input
                  type="text"
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  className="vn-auth-input"
                  style={{ flex: "1 1 240px" }}
                />
                <Button type="submit" size="sm">Save Name</Button>
                <Button type="button" size="sm" variant="secondary" onClick={() => setShowRename(false)}>Cancel</Button>
              </form>
            )}

            <div className="vn-ds-primary-actions">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setTab("editor");
                  loadPdfIntoEditor(result.file);
                }}
              >
                <Pencil size={15} /> EDIT
              </Button>
              <Button type="button" onClick={() => triggerDownload(result.file, result.outputName)}>
                <Download size={15} /> DOWNLOAD
              </Button>
              <Button type="button" onClick={() => setSendFile(result.file)}>
                <Send size={15} /> SEND IN CHAT
              </Button>
              <Button type="button" size="sm" variant="secondary" onClick={() => setShowRename((v) => !v)}>
                Rename
              </Button>
            </div>
          </section>
        )}

        {/* TAB: STUDIO DASHBOARD */}
        {tab === "studio" && (
          <section className="vn-card" style={{ display: "grid", gap: 12 }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <div style={{ position: "relative", flex: "1 1 220px" }}>
                <Search size={14} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
                <input
                  type="text"
                  placeholder="Search session documents..."
                  value={libSearch}
                  onChange={(e) => setLibSearch(e.target.value)}
                  className="vn-auth-input"
                  style={{ paddingLeft: 30, width: "100%" }}
                />
              </div>
              <select className="vn-auth-input" style={{ width: "auto" }} value={libFilter} onChange={(e) => setLibFilter(e.target.value)}>
                <option value="all">All Types</option>
                <option value="pdf">PDF Only</option>
                <option value="starred">Starred</option>
              </select>
            </div>

            {filteredLibrary.length === 0 ? (
              <EmptyState
                icon={FileStack}
                title="No processed documents yet"
                description="Use any tab above to convert, merge, compress, or edit a document."
              />
            ) : (
              <div className="vn-ds-doc-list">
                {filteredLibrary.map((doc) => (
                  <article key={doc.id} className="vn-ds-doc-card">
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                      <div style={{ minWidth: 0 }}>
                        <strong style={{ display: "block", fontSize: 13.5, wordBreak: "break-word" }}>{doc.outputName}</strong>
                        <small style={{ color: "var(--text-muted)" }}>{doc.operation} · {formatDocBytes(doc.outputSize)}</small>
                      </div>
                      <button
                        type="button"
                        className="vn-icon-btn"
                        aria-label="Star document"
                        onClick={() =>
                          setLibrary((prev) =>
                            prev.map((d) => (d.id === doc.id ? { ...d, starred: !d.starred } : d))
                          )
                        }
                      >
                        <Star size={14} fill={doc.starred ? "#fbbf24" : "none"} color={doc.starred ? "#fbbf24" : "currentColor"} />
                      </button>
                    </div>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <Button type="button" size="sm" variant="secondary" onClick={() => triggerDownload(doc.file, doc.outputName)}>
                        <Download size={12} /> Download
                      </Button>
                      <Button type="button" size="sm" onClick={() => setSendFile(doc.file)}>
                        <Send size={12} /> Send
                      </Button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {/* TAB: IMAGE -> PDF */}
        {tab === "img2pdf" && (
          <section className="vn-card" style={{ display: "grid", gap: 12 }}>
            <h2 style={{ margin: 0, fontSize: 16, display: "flex", alignItems: "center", gap: 8 }}>
              <FileImage size={18} color="var(--brand-soft)" /> Image to PDF
            </h2>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif,image/bmp,.jpg,.jpeg,.png,.webp,.gif,.bmp"
              multiple
              onChange={(e) => setImgFiles(Array.from(e.target.files || []))}
            />
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 8 }}>
              <label style={{ fontSize: 12 }}>Page Size
                <select className="vn-auth-input" value={imgPageSize} onChange={(e) => setImgPageSize(e.target.value)}>
                  <option value="A4">A4</option>
                  <option value="LETTER">Letter</option>
                  <option value="LEGAL">Legal</option>
                  <option value="AUTO">Fit Image</option>
                </select>
              </label>
              <label style={{ fontSize: 12 }}>Orientation
                <select className="vn-auth-input" value={imgOrientation} onChange={(e) => setImgOrientation(e.target.value)}>
                  <option value="portrait">Portrait</option>
                  <option value="landscape">Landscape</option>
                </select>
              </label>
              <label style={{ fontSize: 12 }}>Fit
                <select className="vn-auth-input" value={imgFit} onChange={(e) => setImgFit(e.target.value)}>
                  <option value="contain">Contain (Preserve Ratio)</option>
                  <option value="cover">Cover</option>
                  <option value="stretch">Stretch</option>
                </select>
              </label>
              <label style={{ fontSize: 12 }}>Margin ({imgMargin}pt)
                <input type="range" min={0} max={72} value={imgMargin} onChange={(e) => setImgMargin(Number(e.target.value))} style={{ width: "100%" }} />
              </label>
            </div>
            {imgFiles.length > 0 && (
              <div style={{ display: "grid", gap: 6 }}>
                {imgFiles.map((f, idx) => (
                  <div key={`${f.name}-${idx}`} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "6px 10px", borderRadius: 8, background: "var(--bg-surface-alt)" }}>
                    <span style={{ fontSize: 12.5 }}>{idx + 1}. {f.name} ({formatDocBytes(f.size)})</span>
                    <div style={{ display: "flex", gap: 4 }}>
                      <button type="button" className="vn-icon-btn" onClick={() => setImgFiles(moveItem(imgFiles, idx, -1))}><ArrowUp size={13} /></button>
                      <button type="button" className="vn-icon-btn" onClick={() => setImgFiles(moveItem(imgFiles, idx, 1))}><ArrowDown size={13} /></button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div>
              <Button type="button" disabled={busy || !imgFiles.length} onClick={runImagesToPdf}>
                {busy ? "Creating PDF…" : "Create PDF"}
              </Button>
            </div>
          </section>
        )}

        {/* TAB: PDF -> IMAGES */}
        {tab === "pdf2img" && (
          <section className="vn-card" style={{ display: "grid", gap: 12 }}>
            <h2 style={{ margin: 0, fontSize: 16 }}>PDF to Images (+ ZIP)</h2>
            <input type="file" accept="application/pdf" onChange={(e) => setP2iFile(e.target.files?.[0] || null)} />
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
              <label style={{ fontSize: 12 }}>Format
                <select className="vn-auth-input" value={p2iFormat} onChange={(e) => setP2iFormat(e.target.value)}>
                  <option value="png">PNG</option>
                  <option value="jpeg">JPEG</option>
                </select>
              </label>
              <label style={{ fontSize: 12 }}>Resolution
                <select className="vn-auth-input" value={p2iScale} onChange={(e) => setP2iScale(Number(e.target.value))}>
                  <option value={1}>Standard (1x)</option>
                  <option value={1.5}>High (1.5x)</option>
                  <option value={2}>Ultra (2x)</option>
                </select>
              </label>
              <label style={{ fontSize: 12 }}>Pages (optional, e.g. 1, 3-5)
                <input type="text" placeholder="All pages" value={p2iRange} onChange={(e) => setP2iRange(e.target.value)} className="vn-auth-input" />
              </label>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <Button type="button" disabled={busy || !p2iFile} onClick={runPdfToImages}>
                {busy ? "Rendering…" : "Export Images"}
              </Button>
              {p2iOutputs.length > 0 && (
                <Button type="button" variant="secondary" onClick={downloadImagesZip}>
                  <FileArchive size={14} /> Download All as ZIP ({p2iOutputs.length})
                </Button>
              )}
            </div>
            {p2iOutputs.length > 0 && (
              <div className="vn-ds-thumb-grid">
                {p2iOutputs.map((out) => (
                  <div key={out.name} className="vn-ds-thumb-card">
                    <img src={out.previewUrl} alt={out.name} />
                    <small>{out.name}</small>
                    <div style={{ display: "flex", gap: 4, justifyContent: "center" }}>
                      <Button type="button" size="sm" variant="secondary" onClick={() => triggerDownload(out.file, out.name)}>
                        <Download size={12} />
                      </Button>
                      <Button type="button" size="sm" onClick={() => setSendFile(out.file)}>
                        <Send size={12} />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* TAB: MERGE & SPLIT */}
        {tab === "mergesplit" && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 14 }}>
            <section className="vn-card" style={{ display: "grid", gap: 10 }}>
              <h2 style={{ margin: 0, fontSize: 16, display: "flex", alignItems: "center", gap: 8 }}>
                <Layers size={17} color="var(--brand-soft)" /> Merge PDFs
              </h2>
              <input type="file" accept="application/pdf" multiple onChange={(e) => setMergeFiles(Array.from(e.target.files || []))} />
              {mergeFiles.map((f, idx) => (
                <div key={`${f.name}-${idx}`} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "6px 10px", borderRadius: 8, background: "var(--bg-surface-alt)" }}>
                  <span style={{ fontSize: 12.5 }}>{idx + 1}. {f.name}</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <button type="button" className="vn-icon-btn" onClick={() => setMergeFiles(moveItem(mergeFiles, idx, -1))}><ArrowUp size={13} /></button>
                    <button type="button" className="vn-icon-btn" onClick={() => setMergeFiles(moveItem(mergeFiles, idx, 1))}><ArrowDown size={13} /></button>
                  </div>
                </div>
              ))}
              <Button type="button" disabled={busy || mergeFiles.length < 2} onClick={runMerge}>
                {busy ? "Merging…" : "Merge PDFs"}
              </Button>
            </section>

            <section className="vn-card" style={{ display: "grid", gap: 10 }}>
              <h2 style={{ margin: 0, fontSize: 16, display: "flex", alignItems: "center", gap: 8 }}>
                <Scissors size={17} color="var(--accent-cyan)" /> Split / Extract Pages
              </h2>
              <input
                type="file"
                accept="application/pdf"
                onChange={async (e) => {
                  const f = e.target.files?.[0] || null;
                  setSplitFile(f);
                  if (f) {
                    const { totalPages } = await renderPdfThumbnails(f, { maxPages: 1 });
                    setSplitPages(totalPages);
                    setSplitRange(`1-${totalPages}`);
                  }
                }}
              />
              {splitFile && <small style={{ color: "var(--text-secondary)" }}>Detected {splitPages} page(s).</small>}
              <input
                type="text"
                placeholder="e.g. 1, 3-5"
                value={splitRange}
                onChange={(e) => setSplitRange(e.target.value)}
                className="vn-auth-input"
              />
              <Button type="button" disabled={busy || !splitFile} onClick={runSplit}>
                {busy ? "Extracting…" : "Extract Pages"}
              </Button>
            </section>
          </div>
        )}

        {/* TAB: COMPRESS */}
        {tab === "compress" && (
          <section className="vn-card" style={{ display: "grid", gap: 12 }}>
            <h2 style={{ margin: 0, fontSize: 16, display: "flex", alignItems: "center", gap: 8 }}>
              <Minimize2 size={17} color="var(--brand-soft)" /> Compress PDF
            </h2>
            <input type="file" accept="application/pdf" onChange={(e) => setCompressFile(e.target.files?.[0] || null)} />
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {["low", "medium", "high"].map((lvl) => (
                <Button key={lvl} type="button" size="sm" variant={compressLevel === lvl ? "primary" : "secondary"} onClick={() => setCompressLevel(lvl)}>
                  {lvl.toUpperCase()}
                </Button>
              ))}
            </div>
            <div>
              <Button type="button" disabled={busy || !compressFile} onClick={runCompress}>
                {busy ? "Compressing…" : "Compress PDF"}
              </Button>
            </div>
          </section>
        )}

        {/* TAB: PDF EDITOR & WATERMARK */}
        {tab === "editor" && (
          <section className="vn-card" style={{ display: "grid", gap: 12 }}>
            <h2 style={{ margin: 0, fontSize: 16, display: "flex", alignItems: "center", gap: 8 }}>
              <Pencil size={17} color="var(--brand-soft)" /> PDF Page Editor &amp; Watermark
            </h2>
            <input type="file" accept="application/pdf" onChange={(e) => { const f = e.target.files?.[0]; if (f) loadPdfIntoEditor(f); }} />

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
              <input type="text" placeholder="Watermark text (optional)" value={wmText} onChange={(e) => setWmText(e.target.value)} className="vn-auth-input" />
              <select className="vn-auth-input" value={wmPosition} onChange={(e) => setWmPosition(e.target.value)}>
                <option value="center">Center</option>
                <option value="top">Top</option>
                <option value="bottom">Bottom</option>
              </select>
              <label style={{ fontSize: 11.5 }}>Size ({wmSize}pt)
                <input type="range" min={16} max={84} value={wmSize} onChange={(e) => setWmSize(Number(e.target.value))} style={{ width: "100%" }} />
              </label>
              <label style={{ fontSize: 11.5 }}>Opacity ({Math.round(wmOpacity * 100)}%)
                <input type="range" min={0.1} max={0.8} step={0.05} value={wmOpacity} onChange={(e) => setWmOpacity(Number(e.target.value))} style={{ width: "100%" }} />
              </label>
              <label style={{ fontSize: 11.5 }}>Rotation ({wmRotation}°)
                <input type="range" min={-90} max={90} value={wmRotation} onChange={(e) => setWmRotation(Number(e.target.value))} style={{ width: "100%" }} />
              </label>
            </div>

            <div className="vn-ws-form-row">
              <input type="text" placeholder="PDF Title metadata" value={metaTitle} onChange={(e) => setMetaTitle(e.target.value)} className="vn-auth-input" />
              <input type="text" placeholder="PDF Author metadata" value={metaAuthor} onChange={(e) => setMetaAuthor(e.target.value)} className="vn-auth-input" />
            </div>

            {editPages.length > 0 && (
              <div className="vn-ds-thumb-grid">
                {editPages.map((p, idx) => (
                  <div key={`${p.pageNumber}-${idx}`} className={`vn-ds-thumb-card${p.deleted ? " deleted" : ""}`}>
                    <img src={p.dataUrl} alt={`Page ${p.pageNumber}`} style={{ transform: `rotate(${p.rotation}deg)` }} />
                    <small>Page {p.pageNumber}</small>
                    <div style={{ display: "flex", gap: 2, justifyContent: "center", flexWrap: "wrap" }}>
                      <button type="button" className="vn-icon-btn" onClick={() => setEditPages(moveItem(editPages, idx, -1))}><ArrowUp size={12} /></button>
                      <button type="button" className="vn-icon-btn" onClick={() => setEditPages(moveItem(editPages, idx, 1))}><ArrowDown size={12} /></button>
                      <button type="button" className="vn-icon-btn" onClick={() => setEditPages((prev) => prev.map((x, i) => (i === idx ? { ...x, rotation: (x.rotation - 90 + 360) % 360 } : x)))}><RotateCcw size={12} /></button>
                      <button type="button" className="vn-icon-btn" onClick={() => setEditPages((prev) => prev.map((x, i) => (i === idx ? { ...x, rotation: (x.rotation + 90) % 360 } : x)))}><RotateCw size={12} /></button>
                      <button type="button" className="vn-icon-btn" onClick={() => setEditPages((prev) => prev.map((x, i) => (i === idx ? { ...x, deleted: !x.deleted } : x)))}><Trash2 size={12} /></button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div>
              <Button type="button" disabled={busy || !editFile || !editPages.length} onClick={runApplyEdits}>
                {busy ? "Saving PDF…" : "Save Edited PDF"}
              </Button>
            </div>
          </section>
        )}

        {/* TAB: EXTRACT & LOCAL ASSISTANT */}
        {tab === "assistant" && (
          <section className="vn-card" style={{ display: "grid", gap: 12 }}>
            <h2 style={{ margin: 0, fontSize: 16, display: "flex", alignItems: "center", gap: 8 }}>
              <Sparkles size={17} color="var(--accent-cyan)" /> PDF Text Extraction &amp; Grounded Assistant
            </h2>
            <input type="file" accept="application/pdf" onChange={(e) => { const f = e.target.files?.[0]; if (f) runExtract(f); }} />

            {extractedPages.length > 0 && (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    const txt = extractedPages.map((p) => `--- Page ${p.page} ---\n${p.text}`).join("\n\n");
                    triggerDownload(new Blob([txt], { type: "text/plain" }), `${aiFile?.name.replace(/\.[^.]+$/, "") || "doc"}.txt`);
                  }}
                >
                  <FileText size={13} /> Download TXT
                </Button>
              </div>
            )}

            {aiSummary && (
              <div className="vn-ds-meta-tile" style={{ gap: 6 }}>
                <strong>Extractive Summary ({aiSummary.wordCount} words)</strong>
                <small style={{ color: "var(--text-muted)" }}>{aiSummary.note}</small>
                {aiSummary.keyPoints.map((kp, i) => (
                  <p key={i} style={{ margin: 0, fontSize: 12.5 }}>• [p.{kp.page}] {kp.text}</p>
                ))}
              </div>
            )}

            {extractedPages.length > 0 && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setQaResult(answerDocumentQuestion(extractedPages, qaInput));
                }}
                style={{ display: "flex", gap: 8, flexWrap: "wrap" }}
              >
                <input
                  type="text"
                  placeholder="Ask a question grounded in this PDF..."
                  value={qaInput}
                  onChange={(e) => setQaInput(e.target.value)}
                  className="vn-auth-input"
                  style={{ flex: "1 1 240px" }}
                />
                <Button type="submit" size="sm">Ask</Button>
              </form>
            )}

            {qaResult && (
              <div className="vn-ds-meta-tile" style={{ gap: 4 }}>
                <strong style={{ color: qaResult.found ? "#6ee7b7" : "#fbbf24" }}>
                  {qaResult.found ? "Grounded Answer" : "Not Found"}
                </strong>
                <p style={{ margin: 0, fontSize: 12.5 }}>{qaResult.answer}</p>
                {qaResult.matches?.map((m, i) => (
                  <small key={i} style={{ color: "var(--text-muted)" }}>[Page {m.page}] {m.text}</small>
                ))}
              </div>
            )}

            {aiEntities && (
              <div className="vn-ds-result-meta">
                <div className="vn-ds-meta-tile"><span>Dates</span><strong>{aiEntities.dates.join(", ") || "None"}</strong></div>
                <div className="vn-ds-meta-tile"><span>Amounts</span><strong>{aiEntities.amounts.join(", ") || "None"}</strong></div>
                <div className="vn-ds-meta-tile"><span>Emails</span><strong>{aiEntities.emails.join(", ") || "None"}</strong></div>
                <div className="vn-ds-meta-tile"><span>Action Items</span><strong>{aiEntities.actionItems.length}</strong></div>
              </div>
            )}
          </section>
        )}

        {/* TAB: BATCH PROCESSING */}
        {tab === "batch" && (
          <section className="vn-card" style={{ display: "grid", gap: 12 }}>
            <h2 style={{ margin: 0, fontSize: 16 }}>Batch PDF Compression (+ ZIP)</h2>
            <input type="file" accept="application/pdf" multiple onChange={(e) => setBatchFiles(Array.from(e.target.files || []))} />
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <select className="vn-auth-input" style={{ width: "auto" }} value={batchLevel} onChange={(e) => setBatchLevel(e.target.value)}>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
              <Button type="button" disabled={busy || !batchFiles.length} onClick={runBatchCompress}>
                {busy ? "Processing…" : `Compress ${batchFiles.length} File(s)`}
              </Button>
              {batchResults.some((r) => r.status === "ok") && (
                <Button type="button" variant="secondary" onClick={downloadBatchZip}>
                  <FileArchive size={14} /> Download ZIP
                </Button>
              )}
            </div>
            {batchResults.map((r, i) => (
              <div key={i} style={{ fontSize: 12.5, padding: "6px 10px", borderRadius: 8, background: "var(--bg-surface-alt)" }}>
                <strong>{r.name}</strong> —{" "}
                {r.status === "ok"
                  ? `${formatDocBytes(r.originalSize)} → ${formatDocBytes(r.outputSize)}`
                  : <span style={{ color: "#fca5a5" }}>{r.error}</span>}
              </div>
            ))}
          </section>
        )}
      </div>

      <SendInChatModal
        open={Boolean(sendFile)}
        file={sendFile}
        conversations={conversations}
        onClose={() => setSendFile(null)}
        onSent={() => {
          onSent?.();
          flash("Document sent in chat.");
        }}
      />
    </main>
  );
}
