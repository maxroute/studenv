import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { applyMarkOps, markAt, MAX_POINTS_PER_STROKE, parseStoredMarks, savePageMarksSchema, thinPoints, type Mark } from "./marks";

const pen = (id: string, points: Array<[number, number]>): Mark => ({ id, kind: "pen", color: "black", width: 0.004, points });
const note = (id: string, at: [number, number]): Mark => ({ id, kind: "note", color: "yellow", at, text: "remember" });

describe("applyMarkOps", () => {
  it("puts this device's unsaved changes on top of another device's save", () => {
    const server = [pen("a", [[0.1, 0.1]]), pen("b", [[0.2, 0.2]])];
    const result = applyMarkOps(server, [{ type: "remove", id: "a" }, { type: "add", mark: note("c", [0.5, 0.5]) }]);
    assert.deepEqual(result.map((mark) => mark.id), ["b", "c"]);
  });

  it("ignores removing a mark that is already gone and replaces one with the same id", () => {
    const result = applyMarkOps([pen("a", [[0.1, 0.1]])], [{ type: "remove", id: "zzz" }, { type: "add", mark: pen("a", [[0.9, 0.9]]) }]);
    assert.equal(result.length, 1);
    assert.deepEqual(result[0].kind === "pen" ? result[0].points : null, [[0.9, 0.9]]);
  });
});

describe("parseStoredMarks", () => {
  it("drops marks that no longer fit instead of failing the page", () => {
    const json = JSON.stringify([pen("a", [[0.1, 0.1]]), { id: "bad", kind: "laser" }, note("n", [2, 0])]);
    assert.deepEqual(parseStoredMarks(json).map((mark) => mark.id), ["a"]);
    assert.deepEqual(parseStoredMarks("not json"), []);
  });
});

describe("savePageMarksSchema", () => {
  it("refuses coordinates off the page and unknown fields", () => {
    assert.equal(savePageMarksSchema.safeParse({ version: 0, marks: [pen("a", [[0.1, 0.1]])] }).success, true);
    assert.equal(savePageMarksSchema.safeParse({ version: 0, marks: [pen("a", [[1.5, 0.1]])] }).success, false);
    assert.equal(savePageMarksSchema.safeParse({ version: 0, marks: [], extra: 1 }).success, false);
  });
});

describe("thinPoints", () => {
  it("keeps long strokes under the limit, with their ends", () => {
    const points = Array.from({ length: MAX_POINTS_PER_STROKE * 3 }, (_, index): [number, number] => [index / (MAX_POINTS_PER_STROKE * 3), 0.5]);
    const thinned = thinPoints(points);
    assert.ok(thinned.length <= MAX_POINTS_PER_STROKE);
    assert.deepEqual(thinned[0], [0, 0.5]);
    assert.equal(thinned[thinned.length - 1][0], points[points.length - 1][0] > 0 ? Math.round(points[points.length - 1][0] * 10000) / 10000 : 0);
  });
});

describe("markAt", () => {
  const marks = [pen("line", [[0.1, 0.5], [0.9, 0.5]]), note("sticky", [0.5, 0.1])];

  it("finds a stroke near its line and the topmost mark first", () => {
    assert.equal(markAt(marks, 0.5, 0.502, 1.4, 0.01)?.id, "line");
    assert.equal(markAt(marks, 0.5, 0.1, 1.4, 0.01)?.id, "sticky");
  });

  it("finds nothing away from every mark, measuring height in real proportions", () => {
    assert.equal(markAt(marks, 0.5, 0.52, 1.4, 0.01), null);
  });
});
