import test from "node:test";
import assert from "node:assert/strict";
import {
  PLAYABLE_GAMES,
  filterGamesCatalog,
  getGameById,
  getGameLabel,
} from "../src/utils/gameRegistry.js";

test("Game registry exposes only genuinely playable games with unique IDs and masonry sizes", () => {
  const ids = PLAYABLE_GAMES.map((g) => g.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(PLAYABLE_GAMES.every((g) => g.ready === true));
  assert.ok(PLAYABLE_GAMES.some((g) => g.masonrySize === "large"));
  assert.ok(PLAYABLE_GAMES.some((g) => g.masonrySize === "medium"));
  assert.ok(PLAYABLE_GAMES.some((g) => g.masonrySize === "small"));
  assert.equal(getGameById("chess")?.name, "Chess");
  assert.equal(getGameLabel("connect-four"), "Connect Four");
});

test("filterGamesCatalog filters by query, category, favorites, recent, and sorts cleanly", () => {
  const byQuery = filterGamesCatalog(PLAYABLE_GAMES, { query: "snake" });
  assert.equal(byQuery.length, 1);
  assert.equal(byQuery[0].id, "snake-ladder");

  const byCat = filterGamesCatalog(PLAYABLE_GAMES, { category: "strategy" });
  assert.deepEqual(
    byCat.map((g) => g.id).sort(),
    ["chess", "connect-four"]
  );

  const byFav = filterGamesCatalog(PLAYABLE_GAMES, {
    filter: "favorites",
    favIds: ["memory-match"],
  });
  assert.equal(byFav.length, 1);
  assert.equal(byFav[0].id, "memory-match");

  const byName = filterGamesCatalog(PLAYABLE_GAMES, { sort: "name" });
  assert.equal(byName[0].name, "Chess");
  assert.equal(byName[byName.length - 1].name, "Tic-Tac-Toe");

  const byRecent = filterGamesCatalog(PLAYABLE_GAMES, {
    filter: "recent",
    recentIds: ["tic-tac-toe", "chess"],
    sort: "recent",
  });
  assert.deepEqual(
    byRecent.map((g) => g.id),
    ["tic-tac-toe", "chess"]
  );
});
