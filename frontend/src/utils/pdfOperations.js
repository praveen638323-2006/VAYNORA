/**
 * Real client-side PDF operations powered by pdf-lib & pdfjs-dist.
 * Zero fake conversions: every function generates genuine binary outputs.
 */
import { PDFDocument, StandardFonts, degrees, rgb } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?url";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

const PAGE_SIZES = {
  A4: [595.28, 841.89],
  LETTER: [612, 792],
  LEGAL: [612, 1008],
};

function stripExt(name = "document") {
  return String(name).replace(/\.[^.]+$/, "") || "document";
}

async function fileToPngBytes(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Unable to decode image "${file.name}".`));
      el.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is unavailable.");
    ctx.drawImage(img, 0, 0);
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob((res) => (res ? resolve(res) : reject(new Error("Image encode failed."))), "image/png");
    });
    return {
      bytes: new Uint8Array(await blob.arrayBuffer()),
      width: img.naturalWidth,
      height: img.naturalHeight,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * 1. Image(s) -> Single PDF with page size, orientation, margins, and fitting.
 */
export async function imagesToPdf(
  files = [],
  { pageSize = "A4", orientation = "portrait", margin = 24, fit = "contain", outputName = "images-to-pdf.pdf" } = {}
) {
  if (!files.length) throw new Error("Select at least one image.");
  const pdfDoc = await PDFDocument.create();

  for (const file of files) {
    let embedded;
    const mime = String(file.type || "").toLowerCase();
    const raw = new Uint8Array(await file.arrayBuffer());
    if (mime === "image/jpeg" || mime === "image/jpg") {
      embedded = await pdfDoc.embedJpg(raw);
    } else if (mime === "image/png") {
      embedded = await pdfDoc.embedPng(raw);
    } else {
      const { bytes } = await fileToPngBytes(file);
      embedded = await pdfDoc.embedPng(bytes);
    }

    let pw;
    let ph;
    if (pageSize === "AUTO") {
      pw = embedded.width + margin * 2;
      ph = embedded.height + margin * 2;
    } else {
      const base = PAGE_SIZES[pageSize] || PAGE_SIZES.A4;
      pw = orientation === "landscape" ? base[1] : base[0];
      ph = orientation === "landscape" ? base[0] : base[1];
    }

    const page = pdfDoc.addPage([pw, ph]);
    const availW = Math.max(20, pw - margin * 2);
    const availH = Math.max(20, ph - margin * 2);
    const scale =
      fit === "stretch"
        ? null
        : fit === "cover"
          ? Math.max(availW / embedded.width, availH / embedded.height)
          : Math.min(availW / embedded.width, availH / embedded.height);

    const drawW = scale === null ? availW : embedded.width * scale;
    const drawH = scale === null ? availH : embedded.height * scale;
    page.drawImage(embedded, {
      x: (pw - drawW) / 2,
      y: (ph - drawH) / 2,
      width: drawW,
      height: drawH,
    });
  }

  const pdfBytes = await pdfDoc.save({ useObjectStreams: true });
  const finalName = outputName.toLowerCase().endsWith(".pdf") ? outputName : `${stripExt(outputName)}.pdf`;
  return new File([pdfBytes], finalName, { type: "application/pdf" });
}

/**
 * 2. Load PDF metadata & page thumbnails via pdfjs-dist.
 */
export async function renderPdfThumbnails(file, { maxPages = 40, scale = 0.28 } = {}) {
  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjsLib.getDocument({ data }).promise;
  const count = Math.min(pdf.numPages, maxPages);
  const thumbs = [];
  for (let p = 1; p <= count; p += 1) {
    const page = await pdf.getPage(p);
    const vp = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(vp.width));
    canvas.height = Math.max(1, Math.round(vp.height));
    const ctx = canvas.getContext("2d");
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    thumbs.push({
      pageNumber: p,
      rotation: 0,
      deleted: false,
      dataUrl: canvas.toDataURL("image/png"),
      width: vp.width,
      height: vp.height,
    });
  }
  return { totalPages: pdf.numPages, thumbnails: thumbs };
}

/**
 * 3. PDF -> PNG/JPEG images (all or selected pages).
 */
export async function pdfToImages(file, { format = "png", scale = 1.5, pages = null } = {}) {
  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjsLib.getDocument({ data }).promise;
  const targetPages =
    Array.isArray(pages) && pages.length
      ? pages.filter((p) => p >= 1 && p <= pdf.numPages)
      : Array.from({ length: pdf.numPages }, (_, i) => i + 1);

  const mime = format === "jpeg" ? "image/jpeg" : "image/png";
  const ext = format === "jpeg" ? "jpg" : "png";
  const baseName = stripExt(file.name);
  const results = [];

  for (const p of targetPages) {
    const page = await pdf.getPage(p);
    const vp = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(vp.width));
    canvas.height = Math.max(1, Math.round(vp.height));
    const ctx = canvas.getContext("2d");
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (res) => (res ? resolve(res) : reject(new Error(`Failed rendering page ${p}.`))),
        mime,
        format === "jpeg" ? 0.9 : undefined
      );
    });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    results.push({
      pageNumber: p,
      name: `${baseName}-page-${p}.${ext}`,
      mime,
      bytes,
      file: new File([bytes], `${baseName}-page-${p}.${ext}`, { type: mime }),
      previewUrl: URL.createObjectURL(blob),
    });
  }
  return results;
}

/**
 * 4. Merge multiple PDFs in given order.
 */
export async function mergePdfs(files = [], outputName = "merged.pdf") {
  if (files.length < 2) throw new Error("Select at least 2 PDF files to merge.");
  const merged = await PDFDocument.create();
  for (const file of files) {
    const bytes = await file.arrayBuffer();
    const src = await PDFDocument.load(bytes);
    const copied = await merged.copyPages(src, src.getPageIndices());
    copied.forEach((p) => merged.addPage(p));
  }
  const outBytes = await merged.save({ useObjectStreams: true });
  return new File([outBytes], outputName.endsWith(".pdf") ? outputName : `${stripExt(outputName)}.pdf`, {
    type: "application/pdf",
  });
}

/**
 * 5. Split / Extract selected 1-based pages into a single PDF.
 */
export async function extractPdfPages(file, pageNumbers = [], outputName = null) {
  if (!pageNumbers.length) throw new Error("Select at least one page to extract.");
  const src = await PDFDocument.load(await file.arrayBuffer());
  const out = await PDFDocument.create();
  const validIndices = pageNumbers
    .map((p) => p - 1)
    .filter((i) => i >= 0 && i < src.getPageCount());
  if (!validIndices.length) throw new Error("No valid pages selected.");
  const copied = await out.copyPages(src, validIndices);
  copied.forEach((p) => out.addPage(p));
  const outBytes = await out.save({ useObjectStreams: true });
  const finalName = outputName || `${stripExt(file.name)}-extracted.pdf`;
  return new File([outBytes], finalName, { type: "application/pdf" });
}

/**
 * 6. Compress PDF: low uses structural object-stream compaction;
 * medium/high rasterizes pages as compressed JPEGs inside a new PDF.
 * Caller checks size reduction honestly.
 */
export async function compressPdf(file, level = "medium") {
  const rawBytes = await file.arrayBuffer();
  if (level === "low") {
    const doc = await PDFDocument.load(rawBytes);
    const outBytes = await doc.save({ useObjectStreams: true, addDefaultPage: false });
    return new File([outBytes], `${stripExt(file.name)}-compressed.pdf`, { type: "application/pdf" });
  }

  const scale = level === "high" ? 1.0 : 1.35;
  const quality = level === "high" ? 0.5 : 0.72;
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(rawBytes) }).promise;
  const outDoc = await PDFDocument.create();

  for (let p = 1; p <= pdf.numPages; p += 1) {
    const page = await pdf.getPage(p);
    const baseVp = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(vp.width));
    canvas.height = Math.max(1, Math.round(vp.height));
    const ctx = canvas.getContext("2d");
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob((res) => (res ? resolve(res) : reject(new Error("Compression render failed."))), "image/jpeg", quality);
    });
    const jpg = await outDoc.embedJpg(new Uint8Array(await blob.arrayBuffer()));
    const outPage = outDoc.addPage([baseVp.width, baseVp.height]);
    outPage.drawImage(jpg, { x: 0, y: 0, width: baseVp.width, height: baseVp.height });
  }

  const outBytes = await outDoc.save({ useObjectStreams: true });
  return new File([outBytes], `${stripExt(file.name)}-compressed-${level}.pdf`, { type: "application/pdf" });
}

/**
 * 7. Apply page reorder, rotations, deletions, watermark, and metadata edits.
 */
export async function applyPdfEdits(
  file,
  pagePlan = [],
  { watermark = null, metadata = null, outputName = null } = {}
) {
  const src = await PDFDocument.load(await file.arrayBuffer());
  const out = await PDFDocument.create();
  const kept = pagePlan.filter((p) => !p.deleted);
  if (!kept.length) throw new Error("At least one page must remain in the PDF.");

  const indices = kept.map((p) => p.pageNumber - 1);
  const copiedPages = await out.copyPages(src, indices);
  const font = watermark?.text ? await out.embedFont(StandardFonts.HelveticaBold) : null;

  copiedPages.forEach((page, idx) => {
    const plan = kept[idx];
    const currentRot = page.getRotation().angle || 0;
    const addedRot = Number(plan.rotation || 0);
    if (addedRot !== 0) {
      page.setRotation(degrees((currentRot + addedRot + 360) % 360));
    }

    if (watermark?.text && font) {
      const { width, height } = page.getSize();
      const wmSize = Math.max(12, Math.min(96, Number(watermark.size) || 40));
      const wmOpacity = Math.max(0.05, Math.min(0.9, Number(watermark.opacity) || 0.25));
      const wmRot = Number(watermark.rotation ?? -35);
      const pos = watermark.position || "center";
      const y = pos === "top" ? height * 0.8 : pos === "bottom" ? height * 0.2 : height * 0.5;
      const textWidth = font.widthOfTextAtSize(watermark.text, wmSize);
      page.drawText(watermark.text, {
        x: Math.max(16, (width - textWidth * Math.cos((wmRot * Math.PI) / 180)) / 2),
        y,
        size: wmSize,
        font,
        color: rgb(0.54, 0.36, 0.96),
        opacity: wmOpacity,
        rotate: degrees(wmRot),
      });
    }

    out.addPage(page);
  });

  if (metadata?.title) out.setTitle(String(metadata.title).slice(0, 120));
  if (metadata?.author) out.setAuthor(String(metadata.author).slice(0, 120));
  if (metadata?.subject) out.setSubject(String(metadata.subject).slice(0, 200));

  const outBytes = await out.save({ useObjectStreams: true });
  const finalName = outputName || `${stripExt(file.name)}-edited.pdf`;
  return new File([outBytes], finalName, { type: "application/pdf" });
}

/**
 * 8. Real page-by-page text extraction using pdfjs-dist.
 */
export async function extractPdfTextByPage(file) {
  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjsLib.getDocument({ data }).promise;
  const pages = [];
  for (let p = 1; p <= pdf.numPages; p += 1) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const text = content.items.map((it) => it.str || "").join(" ").replace(/\s+/g, " ").trim();
    pages.push({ page: p, text });
  }
  return pages;
}
