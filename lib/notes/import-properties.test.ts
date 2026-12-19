import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { planDatabaseProperties } from "./import-properties";

const none = () => [] as string[];

describe("planDatabaseProperties", () => {
  const header = ["Name", "Done", "Due", "Subject", "Tags", "Hours", "Notes"];
  const rows = [
    { id: "a", cells: ["Read ch 1", "Yes", "December 7, 2026", "Physics", "easy, short", "2", "first words that are long enough"] },
    { id: "b", cells: ["Read ch 2", "No", "December 9, 2026", "Maths", "easy", "1,500", ""] },
    { id: "c", cells: ["Read ch 3", "Yes", "", "Physics", "hard, short", "3", "another note"] },
    { id: "d", cells: ["Read ch 4", "No", "", "Maths", "easy, hard", "4", "a different sentence entirely"] },
  ];

  it("types each column by how its cells look", () => {
    const plan = planDatabaseProperties("db", header, rows, none);
    assert.deepEqual(plan.columns, [
      { name: "Done", type: "checkbox" },
      { name: "Due", type: "date" },
      { name: "Subject", type: "select" },
      { name: "Tags", type: "multi_select" },
      { name: "Hours", type: "number" },
      { name: "Notes", type: "text" },
    ]);
  });

  it("turns cells into values and leaves empty ones out", () => {
    const [first, second, third] = planDatabaseProperties("db", header, rows, none).rows;
    assert.deepEqual(first.values, { Done: true, Due: { start: "2026-12-07" }, Subject: "Physics", Tags: ["easy", "short"], Hours: 2, Notes: "first words that are long enough" });
    assert.equal(second.values.Done, false);
    assert.equal(second.values.Hours, 1500);
    assert.equal("Notes" in second.values, false);
    assert.equal("Due" in third.values, false);
  });

  it("drops empty columns, repeats names and caps the number of columns", () => {
    const plan = planDatabaseProperties("db", ["Name", "A", "A", "Empty"], [{ id: "x", cells: ["t", "one", "two", ""] }], none);
    assert.deepEqual(plan.columns.map((column) => column.name), ["A", "A (2)"]);
    const wide = Array.from({ length: 40 }, (_, i) => `c${i}`);
    const many = planDatabaseProperties("db", ["Name", ...wide], [{ id: "x", cells: ["t", ...wide.map(() => "v")] }], none);
    assert.equal(many.columns.length, 30);
  });

  it("makes a column of relations a page column with the pages' ids", () => {
    const pagesOf = (cell: string) => (cell.includes("(") ? ["p1", "p2"].slice(0, cell.split(",").length) : []);
    const plan = planDatabaseProperties("db", ["Name", "Related"], [{ id: "x", cells: ["t", "Other (Other%201a.md)"] }], pagesOf);
    assert.deepEqual(plan.columns, [{ name: "Related", type: "page" }]);
    assert.deepEqual(plan.rows[0].values, { Related: ["p1"] });
  });
});
