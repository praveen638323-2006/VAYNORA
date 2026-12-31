import test from "node:test";
import assert from "node:assert/strict";
import { getSafeHttpHref, parseMessageLinks } from "../src/utils/linkify.js";

test("getSafeHttpHref allows http, https, and www links only", () => {
  assert.equal(getSafeHttpHref("https://example.com"), "https://example.com/");
  assert.equal(getSafeHttpHref("http://example.com/path?a=1"), "http://example.com/path?a=1");
  assert.equal(getSafeHttpHref("www.example.com"), "https://www.example.com/");
  assert.equal(getSafeHttpHref("javascript:alert(1)"), null);
  assert.equal(getSafeHttpHref("data:text/html,<script>alert(1)</script>"), null);
  assert.equal(getSafeHttpHref("vbscript:msgbox(1)"), null);
  assert.equal(getSafeHttpHref("file:///etc/passwd"), null);
});

test("parseMessageLinks preserves mixed text, multiple URLs, and trailing punctuation", () => {
  const input = "Check https://example.com, http://test.org/docs?x=2 and www.vaynora.app!";
  const segments = parseMessageLinks(input);
  const links = segments.filter((s) => s.type === "link");
  assert.equal(links.length, 3);
  assert.equal(links[0].href, "https://example.com/");
  assert.equal(links[1].href, "http://test.org/docs?x=2");
  assert.equal(links[2].href, "https://www.vaynora.app/");
  // Reconstructing segment text must match original text exactly
  assert.equal(segments.map((s) => s.value).join(""), input);
});

test("parseMessageLinks does not turn unsafe schemes into clickable links", () => {
  const unsafe = "javascript:alert(1) data:text/html,hi <script>x</script>";
  const segments = parseMessageLinks(unsafe);
  assert.equal(segments.filter((s) => s.type === "link").length, 0);
  assert.equal(segments.map((s) => s.value).join(""), unsafe);
});
