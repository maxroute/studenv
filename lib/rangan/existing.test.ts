import assert from "node:assert/strict";
import test from "node:test";
import { namedKind, repeatedTask, sameSubject, similarItems, titleWords } from "./existing";

test("title words drop filler, emoji, punctuation and plural endings", () => {
  assert.deepEqual(titleWords("📘 SQL Joins — Notes"), ["sql", "join"]);
  assert.deepEqual(titleWords("Introduction to the Water Cycle"), ["water", "cycle"]);
  assert.deepEqual(titleWords("Untitled"), []);
});

test("same subject: the shorter title is all inside the longer one", () => {
  assert.equal(sameSubject("SQL joins", "SQL Joins explained"), true);
  assert.equal(sameSubject("Photosynthesis", "Photosynthesis — class 10 notes"), true);
  assert.equal(sameSubject("the water cycle", "Water cycle"), true);
  assert.equal(sameSubject("SQL", "SQL joins, indexes and transactions"), false, "one word inside a much longer title is narrower");
  assert.equal(sameSubject("SQL joins", "Python joins"), false);
  assert.equal(sameSubject("anagram", "Valid Anagram — #242"), true, "one word in a short title");
  assert.equal(sameSubject("Untitled", "Untitled"), false, "nothing to compare");
});

test("similar items skip the page that is open or was just made, and stop at three", () => {
  const pages = [
    { id: "a", title: "SQL Joins" },
    { id: "b", title: "SQL joins cheat sheet" },
    { id: "c", title: "Joins in SQL" },
    { id: "d", title: "SQL joins practice" },
    { id: "e", title: "Biology" },
  ];
  assert.deepEqual(similarItems("SQL joins", null, pages, ["a"]).map((page) => page.id), ["b", "c", "d"]);
  assert.deepEqual(similarItems("photosynthesis", "Photosynthesis", pages), []);
});

test("a repeated task is the same task due within a week, nearest first", () => {
  const tasks = [
    { id: "far", title: "Revise chemistry chapter 4", day: "2026-12-30", time: null },
    { id: "near", title: "revise Chemistry Chapter 4", day: "2026-12-09", time: "18:00" },
    { id: "other", title: "Revise physics chapter 4", day: "2026-12-08", time: null },
  ];
  assert.equal(repeatedTask({ title: "Revise chemistry chapter 4", day: "2026-12-08" }, tasks)?.id, "near");
  assert.equal(repeatedTask({ title: "Revise biology", day: "2026-12-08" }, tasks), null);
  assert.equal(repeatedTask({ title: "Revise chemistry chapter 4", day: "2027-02-01" }, tasks), null, "far apart is a new task");
});

test("a follow-up that names a kind points at that kind", () => {
  assert.equal(namedKind("add a quiz to the page"), "page");
  assert.equal(namedKind("add hydration to the mind map"), "board");
  assert.equal(namedKind("put the canvas branches in order"), "board");
  assert.equal(namedKind("move the tasks to 7 am"), "tasks");
  assert.equal(namedKind("make it shorter"), null);
});
