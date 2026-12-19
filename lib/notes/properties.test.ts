import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { cleanPropertyName, guessPropertyType, looseDay, normalizeValue, parseOptions, parseValue, serializeValue, type PropertyOption } from "./properties";

const OPTIONS: PropertyOption[] = [
  { id: "a", name: "To do", color: "red" },
  { id: "b", name: "Done", color: "green" },
];

describe("parseOptions", () => {
  it("keeps good options and drops bad ones, repeats and unknown colours", () => {
    const parsed = parseOptions(JSON.stringify([{ id: "a", name: "  To  do ", color: "red" }, { id: "a", name: "Again" }, { id: "c", name: "to do" }, { id: "d", name: "" }, null, 5, { id: "e", name: "Later", color: "neon" }]));
    assert.deepEqual(parsed, [
      { id: "a", name: "To do", color: "red" },
      { id: "e", name: "Later", color: "gray" },
    ]);
  });

  it("never throws on broken storage", () => {
    assert.deepEqual(parseOptions("{not json"), []);
    assert.deepEqual(parseOptions('{"id":"a"}'), []);
  });
});

describe("normalizeValue", () => {
  it("trims text and treats empty as no value", () => {
    assert.deepEqual(normalizeValue("text", "  hi  "), { type: "text", value: "hi" });
    assert.equal(normalizeValue("text", "   "), null);
    assert.equal(normalizeValue("text", 5), null);
  });

  it("makes web addresses absolute and refuses other schemes", () => {
    assert.deepEqual(normalizeValue("url", "example.com/a"), { type: "url", value: "https://example.com/a" });
    assert.equal(normalizeValue("url", "javascript:alert(1)"), null);
    assert.equal(normalizeValue("url", "mailto:a@b.c"), null);
  });

  it("only takes real booleans and finite numbers", () => {
    assert.deepEqual(normalizeValue("checkbox", false), { type: "checkbox", value: false });
    assert.equal(normalizeValue("checkbox", "true"), null);
    assert.deepEqual(normalizeValue("number", -2.5), { type: "number", value: -2.5 });
    assert.equal(normalizeValue("number", Number.NaN), null);
    assert.equal(normalizeValue("number", "3"), null);
  });

  it("keeps only options that exist", () => {
    assert.deepEqual(normalizeValue("select", "b", OPTIONS), { type: "select", value: "b" });
    assert.equal(normalizeValue("select", "gone", OPTIONS), null);
    assert.deepEqual(normalizeValue("multi_select", ["a", "gone", "a", "b"], OPTIONS), { type: "multi_select", value: ["a", "b"] });
    assert.equal(normalizeValue("multi_select", ["gone"], OPTIONS), null);
  });

  it("takes real days, and an end only when it is after the start", () => {
    assert.deepEqual(normalizeValue("date", { start: "2026-12-07", end: "2026-12-09" }), { type: "date", value: { start: "2026-12-07", end: "2026-12-09" } });
    assert.deepEqual(normalizeValue("date", { start: "2026-12-07", end: "2026-12-01" }), { type: "date", value: { start: "2026-12-07" } });
    assert.equal(normalizeValue("date", { start: "2026-02-30" }), null);
    assert.equal(normalizeValue("date", "2026-12-07"), null);
  });

  it("keeps page ids that look like ids, once each", () => {
    assert.deepEqual(normalizeValue("page", ["cabc1", "cabc1", "../x", 3]), { type: "page", value: ["cabc1"] });
  });
});

describe("stored values", () => {
  it("round-trips, and drops what no longer fits the property", () => {
    const value = normalizeValue("multi_select", ["a", "b"], OPTIONS);
    assert.ok(value);
    const json = serializeValue(value);
    assert.deepEqual(parseValue("multi_select", json, OPTIONS), value);
    // An option deleted since.
    assert.deepEqual(parseValue("multi_select", json, OPTIONS.slice(0, 1)), { type: "multi_select", value: ["a"] });
    // The property's type changed since.
    assert.equal(parseValue("number", json), null);
    assert.equal(parseValue("text", "{broken"), null);
  });
});

describe("cleanPropertyName", () => {
  it("tidies spaces and caps the length", () => {
    assert.equal(cleanPropertyName("  Due \n date "), "Due date");
    assert.equal(cleanPropertyName("x".repeat(300)).length, 200);
    assert.equal(cleanPropertyName(null), "");
  });
});

describe("guessPropertyType", () => {
  it("reads exported columns", () => {
    assert.equal(guessPropertyType(["Yes", "No", ""]), "checkbox");
    assert.equal(guessPropertyType(["No", "No"]), "checkbox");
    assert.equal(guessPropertyType(["3", "1,200", "-4.5"]), "number");
    assert.equal(guessPropertyType(["2026-12-07", "2026-01-31"]), "date");
    assert.equal(guessPropertyType(["https://a.com", "http://b.org/x"]), "url");
    assert.equal(guessPropertyType(["Physics", "Maths", "Physics", "Maths"]), "select");
    assert.equal(guessPropertyType(["Physics, Maths", "Maths", "Physics"]), "multi_select");
    assert.equal(guessPropertyType(["A long thought", "Another one", "Something else"]), "text");
    assert.equal(guessPropertyType(["Intro", "Ch 2"], () => true), "page");
    assert.equal(guessPropertyType(["", " "]), "text");
  });
});

describe("looseDay", () => {
  it("reads ISO days, Notion's written days and ranges", () => {
    assert.deepEqual(looseDay("2026-12-07"), { start: "2026-12-07" });
    assert.deepEqual(looseDay("December 7, 2026"), { start: "2026-12-07" });
    assert.deepEqual(looseDay("Dec 7, 2026"), { start: "2026-12-07" });
    assert.deepEqual(looseDay("December 7, 2026 → December 9, 2026"), { start: "2026-12-07", end: "2026-12-09" });
    assert.deepEqual(looseDay("December 9, 2026 → December 7, 2026"), { start: "2026-12-09" });
  });

  it("refuses everything else", () => {
    for (const text of ["", "2026", "Monday", "Feb 30, 2026", "7 December", "Smarch 4, 2026", "12/07/2026"]) assert.equal(looseDay(text), null, text);
  });

  it("makes a column of written days a date column", () => {
    assert.equal(guessPropertyType(["December 7, 2026", "", "March 1, 2027"]), "date");
  });
});
