/**
 * Pure, testable helpers for VAYNORA Document Studio Ultimate:
 * - Page range validation/parsing
 * - Standards-compliant zero-dependency PKZIP archive builder (STORE + CRC32)
 * - Grounded local extractive summary, Q&A, and entity extraction (zero hallucination)
 */

export function formatDocBytes(bytes = 0) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function computeCompressionDelta(originalBytes, outputBytes) {
  const orig = Math.max(0, Number(originalBytes) || 0);
  const out = Math.max(0, Number(outputBytes) || 0);
  if (orig <= 0) return { savedBytes: 0, pct: 0, smaller: false };
  const savedBytes = orig - out;
  const pct = Number(((savedBytes / orig) * 100).toFixed(1));
  return { savedBytes, pct, smaller: out < orig };
}

/**
 * Parse strings like "1, 3-5, 8" into sorted unique 1-based page numbers.
 */
export function parsePageRanges(rangeStr, totalPages) {
  const max = Math.max(0, Math.floor(Number(totalPages) || 0));
  if (max <= 0) {
    return { valid: false, pages: [], error: "Document has no pages." };
  }
  const raw = String(rangeStr || "").trim();
  if (!raw) {
    return { valid: false, pages: [], error: "Enter at least one page or range (e.g. 1, 3-5)." };
  }

  const out = new Set();
  const tokens = raw.split(",").map((t) => t.trim()).filter(Boolean);
  for (const tok of tokens) {
    const single = tok.match(/^(\d+)$/);
    if (single) {
      const p = Number(single[1]);
      if (p < 1 || p > max) {
        return { valid: false, pages: [], error: `Page ${p} is out of range (1–${max}).` };
      }
      out.add(p);
      continue;
    }
    const span = tok.match(/^(\d+)\s*-\s*(\d+)$/);
    if (span) {
      const a = Number(span[1]);
      const b = Number(span[2]);
      if (a < 1 || b < 1 || a > max || b > max || a > b) {
        return { valid: false, pages: [], error: `Invalid range "${tok}". Use 1–${max} with start <= end.` };
      }
      for (let p = a; p <= b; p += 1) out.add(p);
      continue;
    }
    return { valid: false, pages: [], error: `Could not parse "${tok}". Use numbers and ranges like 1, 3-5.` };
  }

  return { valid: true, pages: Array.from(out).sort((a, b) => a - b), error: "" };
}

// --- Zero-dependency CRC32 & PKZIP (STORE method) builder ---

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let j = 0; j < 8; j += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Build a real standards-compliant .zip archive (Uint8Array) from
 * [{ name: string, data: Uint8Array }].
 */
export function buildZipArchive(entries = []) {
  const enc = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const safeName = String(entry.name || "file.bin").replace(/[\\/]+/g, "_");
    const nameBytes = enc.encode(safeName);
    const data = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data || 0);
    const crc = crc32(data);
    const size = data.length;

    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Compression: STORE (0)
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lfh.set(nameBytes, 30);

    localParts.push(lfh, data);

    const cdh = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdh.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory signature
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cdh.set(nameBytes, 46);

    centralParts.push(cdh);
    offset += lfh.length + data.length;
  }

  const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(eocd, pos);
  return out;
}

// --- Grounded local extractive PDF analysis (no external API keys or hallucination) ---

const STOP_WORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "are", "was", "were",
  "have", "has", "had", "not", "but", "what", "when", "where", "which", "who",
  "how", "can", "will", "would", "could", "should", "into", "about", "there",
  "their", "they", "them", "your", "our", "you", "its", "all", "any", "also",
]);

function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

/**
 * Extract top grounded sentences from [{ page: number, text: string }].
 */
export function extractLocalSummary(pages = [], maxPoints = 5) {
  const sentences = [];
  const freq = new Map();

  for (const p of pages) {
    const raw = String(p?.text || "").replace(/\s+/g, " ").trim();
    if (!raw) continue;
    const chunks = raw.split(/(?<=[.!?])\s+/);
    for (const s of chunks) {
      const cleaned = s.trim();
      if (cleaned.length < 30 || cleaned.length > 360) continue;
      const toks = tokenize(cleaned);
      if (toks.length < 4) continue;
      for (const t of toks) freq.set(t, (freq.get(t) || 0) + 1);
      sentences.push({ page: p.page, text: cleaned, toks });
    }
  }

  if (!sentences.length) {
    return {
      keyPoints: [],
      wordCount: 0,
      note: "No selectable text found. This PDF may be scanned — OCR requires Tesseract.",
    };
  }

  const scored = sentences
    .map((s, idx) => {
      const score = s.toks.reduce((sum, t) => sum + (freq.get(t) || 0), 0) / Math.sqrt(s.toks.length);
      return { ...s, score, idx };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, maxPoints))
    .sort((a, b) => a.idx - b.idx);

  const wordCount = pages.reduce(
    (sum, p) => sum + String(p?.text || "").trim().split(/\s+/).filter(Boolean).length,
    0
  );

  return {
    keyPoints: scored.map((s) => ({ page: s.page, text: s.text })),
    wordCount,
    note: "Extractive summary generated locally (no external AI data sent).",
  };
}

/**
 * Grounded keyword passage retrieval for Document Q&A with exact page references.
 */
export function answerDocumentQuestion(pages = [], question = "") {
  const qToks = tokenize(question);
  if (!qToks.length) {
    return { found: false, answer: "Please ask a more specific question using keywords from the document.", matches: [] };
  }
  const qSet = new Set(qToks);
  const scored = [];

  for (const p of pages) {
    const raw = String(p?.text || "").replace(/\s+/g, " ").trim();
    if (!raw) continue;
    const chunks = raw.split(/(?<=[.!?])\s+/);
    for (const s of chunks) {
      const cleaned = s.trim();
      if (cleaned.length < 15) continue;
      const sToks = tokenize(cleaned);
      let hits = 0;
      const matched = new Set();
      for (const t of sToks) {
        if (qSet.has(t) && !matched.has(t)) {
          hits += 1;
          matched.add(t);
        }
      }
      if (hits > 0) {
        scored.push({ page: p.page, text: cleaned.slice(0, 320), hits });
      }
    }
  }

  if (!scored.length) {
    return {
      found: false,
      answer: "Information unavailable in the extracted text of this document.",
      matches: [],
    };
  }

  scored.sort((a, b) => b.hits - a.hits);
  const top = scored.slice(0, 3);
  return {
    found: true,
    answer: top[0].text,
    matches: top,
  };
}

/**
 * Extract real structured items (dates, amounts, emails, URLs, action items) via regex.
 */
export function extractStructuredEntities(pages = []) {
  const fullText = pages.map((p) => p?.text || "").join("\n");
  const unique = (arr) => Array.from(new Set(arr.map((x) => x.trim()).filter(Boolean))).slice(0, 30);

  const dates = unique(
    fullText.match(/\b(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}-\d{2}-\d{2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+\d{4})\b/gi) || []
  );
  const amounts = unique(
    fullText.match(/(?:[$€£₹]|USD|INR|EUR)\s?\d[\d,]*(?:\.\d{1,2})?/gi) || []
  );
  const emails = unique(
    fullText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || []
  );
  const urls = unique(
    fullText.match(/https?:\/\/[^\s)>,]+/gi) || []
  );
  const actionItems = [];
  for (const p of pages) {
    const lines = String(p?.text || "").split(/\n+/);
    for (const line of lines) {
      if (/\b(todo|action item|must|please|deadline|due by|required|follow up|submit)\b/i.test(line)) {
        const cleaned = line.trim();
        if (cleaned.length >= 12 && cleaned.length <= 220) {
          actionItems.push({ page: p.page, text: cleaned });
        }
      }
      if (actionItems.length >= 12) break;
    }
  }

  return { dates, amounts, emails, urls, actionItems };
}
