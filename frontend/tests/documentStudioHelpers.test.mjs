import test from "node:test";
import assert from "node:assert/strict";
import {
  answerDocumentQuestion,
  buildZipArchive,
  computeCompressionDelta,
  extractLocalSummary,
  extractStructuredEntities,
  formatDocBytes,
  parsePageRanges,
} from "../src/utils/documentStudioHelpers.js";

test("parsePageRanges validates, deduplicates, and sorts page ranges", () => {
  assert.deepEqual(parsePageRanges("1, 3-5, 4, 2", 10), {
    valid: true,
    pages: [1, 2, 3, 4, 5],
    error: "",
  });
  assert.equal(parsePageRanges("11", 10).valid, false);
  assert.equal(parsePageRanges("5-2", 10).valid, false);
  assert.equal(parsePageRanges("abc", 10).valid, false);
  assert.equal(parsePageRanges("", 10).valid, false);
});

test("computeCompressionDelta honestly reports smaller and larger outputs", () => {
  assert.deepEqual(computeCompressionDelta(1000, 750), {
    savedBytes: 250,
    pct: 25,
    smaller: true,
  });
  assert.deepEqual(computeCompressionDelta(1000, 1200), {
    savedBytes: -200,
    pct: -20,
    smaller: false,
  });
  assert.equal(formatDocBytes(1536), "1.5 KB");
});

test("buildZipArchive produces valid PKZIP headers and entry count", () => {
  const enc = new TextEncoder();
  const zip = buildZipArchive([
    { name: "page-1.txt", data: enc.encode("Hello VAYNORA") },
    { name: "page-2.txt", data: enc.encode("Document Studio") },
  ]);
  const view = new DataView(zip.buffer);
  // Local file header signature PK\x03\x04
  assert.equal(view.getUint32(0, true), 0x04034b50);
  // End of central directory signature at zip.length - 22
  const eocdOffset = zip.length - 22;
  assert.equal(view.getUint32(eocdOffset, true), 0x06054b50);
  assert.equal(view.getUint16(eocdOffset + 10, true), 2);
});

test("extractLocalSummary and answerDocumentQuestion remain grounded with page references", () => {
  const pages = [
    { page: 1, text: "VAYNORA Document Studio converts images into PDF documents reliably and privately." },
    { page: 2, text: "The quarterly invoice total due is $1,250.00 before 2026-12-31. Please contact billing@vaynora.test for confirmation." },
  ];
  const summary = extractLocalSummary(pages, 2);
  assert.equal(summary.keyPoints.length, 2);
  assert.ok(summary.wordCount > 10);

  const ans = answerDocumentQuestion(pages, "invoice total amount");
  assert.equal(ans.found, true);
  assert.equal(ans.matches[0].page, 2);

  const miss = answerDocumentQuestion(pages, "quantum rocket fuel");
  assert.equal(miss.found, false);

  const entities = extractStructuredEntities(pages);
  assert.ok(entities.dates.includes("2026-12-31"));
  assert.ok(entities.amounts.includes("$1,250.00"));
  assert.ok(entities.emails.includes("billing@vaynora.test"));
});
