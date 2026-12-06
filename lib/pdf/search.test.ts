import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { findOnPage, normalizeQuery, type PdfTextItem, type ViewportTransform } from "./search";

// A 600 × 800 page at scale 1: PDF y goes up from the bottom, page y goes down from the top.
const PAGE: ViewportTransform = [1, 0, 0, -1, 0, 800];
const item = (str: string, x: number, y: number, width: number): PdfTextItem => ({ str, transform: [10, 0, 0, 10, x, y], width, height: 10 });

describe("findOnPage", () => {
  it("finds every match, ignoring case, with a box where the word sits", () => {
    const matches = findOnPage([item("Photosynthesis needs light. LIGHT matters.", 100, 700, 420)], "light", PAGE, 600, 800);
    assert.equal(matches.length, 2);
    const [box] = matches[0];
    // 42 characters over 420 units, 10 each; "light" starts at character 21: 100 + 210 = 310 pixels from the left.
    assert.ok(Math.abs(box.x - 310 / 600) < 0.001);
    assert.ok(Math.abs(box.w - 50 / 600) < 0.001);
    // The baseline is 100 pixels from the top; the box covers the line above it.
    assert.ok(box.y < 100 / 800 && box.y + box.h > 92 / 800);
  });

  it("finds a phrase split across two text items, with a box for each part", () => {
    const matches = findOnPage([item("cell", 100, 700, 40), item("wall", 150, 700, 40)], "cell wall", PAGE, 600, 800);
    assert.equal(matches.length, 1);
    assert.equal(matches[0].length, 2);
  });

  it("finds nothing for an empty query or a word that is not there", () => {
    assert.deepEqual(findOnPage([item("mitochondria", 0, 0, 120)], "   ", PAGE, 600, 800), []);
    assert.deepEqual(findOnPage([item("mitochondria", 0, 0, 120)], "nucleus", PAGE, 600, 800), []);
  });
});

describe("normalizeQuery", () => {
  it("trims, joins spaces and lowers case", () => {
    assert.equal(normalizeQuery("  Cell   WALL "), "cell wall");
  });
});
