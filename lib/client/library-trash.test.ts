import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { trashLabel, trashSelection } from "./library-trash";

const page = (id: string, parentId: string | null = null) => ({ id, title: id, parentId, sortKey: id });
// olympus ▸ dsa ▸ (move-zeroes, two-sum); olympus ▸ missions; other
const PAGES = [page("olympus"), page("dsa", "olympus"), page("move-zeroes", "dsa"), page("two-sum", "dsa"), page("missions", "olympus"), page("other")];

describe("trashSelection", () => {
  it("takes away the pages inside a selected page", () => {
    const result = trashSelection(PAGES, ["dsa"]);
    assert.deepEqual(result.roots, ["dsa"]);
    assert.deepEqual([...result.removed].sort(), ["dsa", "move-zeroes", "two-sum"]);
    assert.equal(result.inside, 2);
  });

  it("asks only for the outermost pages when a page and its sub-pages are both selected", () => {
    const result = trashSelection(PAGES, ["move-zeroes", "olympus", "other"]);
    assert.deepEqual(result.roots, ["olympus", "other"]);
    assert.equal(result.removed.size, 6);
    // move-zeroes was selected, so it isn't counted as "inside".
    assert.equal(result.inside, 3);
  });

  it("keeps a selected page the list no longer knows about", () => {
    const result = trashSelection(PAGES, ["gone"]);
    assert.deepEqual(result.roots, ["gone"]);
    assert.deepEqual([...result.removed], ["gone"]);
    assert.equal(result.inside, 0);
  });
});

describe("trashLabel", () => {
  it("names one page and counts several", () => {
    assert.equal(trashLabel(1, "DSA"), "“DSA”");
    assert.equal(trashLabel(1, null), "1 page");
    assert.equal(trashLabel(3, "DSA"), "3 pages");
  });
});
