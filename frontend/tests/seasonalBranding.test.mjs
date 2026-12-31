import test from "node:test";
import assert from "node:assert/strict";
import {
  SEASONAL_THEMES,
  getSeasonById,
  resolveActiveSeason,
  hasSeenSeasonGreeting,
  markSeasonGreetingSeen,
} from "../src/utils/seasonalBranding.js";

test("includes all 10 required VAYNORA seasonal themes with unique IDs", () => {
  const required = [
    "new_year",
    "pongal",
    "republic_day",
    "valentines",
    "holi",
    "womens_day",
    "tamil_new_year",
    "independence_day",
    "diwali",
    "christmas",
  ];
  const ids = SEASONAL_THEMES.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of required) {
    assert.ok(ids.includes(id), `Missing seasonal theme: ${id}`);
  }
});

test("resolveActiveSeason matches New Year 2027 on Dec 31, 2026 and Jan 1, 2027", () => {
  const dec31 = resolveActiveSeason(new Date(2026, 11, 31));
  const jan1 = resolveActiveSeason(new Date(2027, 0, 1));
  assert.equal(dec31?.id, "new_year");
  assert.equal(jan1?.id, "new_year");
  assert.equal(dec31?.greetingTitle, "HAPPY NEW YEAR 2027");
  assert.equal(dec31?.greetingTagline, "New Year. New Connections. New Possibilities.");
  assert.equal(dec31?.hasHeroOverlay, true);
});

test("resolveActiveSeason matches every other seasonal occasion and returns null on normal days", () => {
  assert.equal(resolveActiveSeason(new Date(2027, 0, 14))?.id, "pongal");
  assert.equal(resolveActiveSeason(new Date(2027, 0, 26))?.id, "republic_day");
  assert.equal(resolveActiveSeason(new Date(2027, 1, 14))?.id, "valentines");
  assert.equal(resolveActiveSeason(new Date(2027, 2, 3))?.id, "holi");
  assert.equal(resolveActiveSeason(new Date(2027, 2, 8))?.id, "womens_day");
  assert.equal(resolveActiveSeason(new Date(2027, 3, 14))?.id, "tamil_new_year");
  assert.equal(resolveActiveSeason(new Date(2027, 7, 15))?.id, "independence_day");
  assert.equal(resolveActiveSeason(new Date(2027, 10, 1))?.id, "diwali");
  assert.equal(resolveActiveSeason(new Date(2027, 11, 25))?.id, "christmas");
  assert.equal(resolveActiveSeason(new Date(2027, 5, 15)), null);
});

test("query-param preview resolves valid seasons and ignores invalid values", () => {
  assert.equal(resolveActiveSeason(new Date(2027, 5, 15), "?season=diwali")?.id, "diwali");
  assert.equal(resolveActiveSeason(new Date(2027, 5, 15), "?season=unknown"), null);
  assert.equal(getSeasonById("pongal")?.name, "Pongal");
});

test("seasonal greeting displays once per configured period", () => {
  const mem = new Map();
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
  };
  assert.equal(hasSeenSeasonGreeting("new_year_2027", storage), false);
  markSeasonGreetingSeen("new_year_2027", storage);
  assert.equal(hasSeenSeasonGreeting("new_year_2027", storage), true);
  assert.equal(hasSeenSeasonGreeting("diwali", storage), false);
});
