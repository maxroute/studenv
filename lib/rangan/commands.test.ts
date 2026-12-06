import assert from "node:assert/strict";
import test from "node:test";
import { isAskCommand, matchingCommands, parseCommand } from "./commands";

test("a command is read from the start of a message, with its text", () => {
  assert.deepEqual(parseCommand("/note photosynthesis for class 10"), { command: "note", text: "photosynthesis for class 10" });
  assert.deepEqual(parseCommand("  /PLAN my exam on Friday"), { command: "plan", text: "my exam on Friday" });
  assert.deepEqual(parseCommand("/summarize"), { command: "summarize", text: "" });
});

test("a message without a known command is a plain question", () => {
  assert.equal(parseCommand("make a plan to run 5 km daily"), null);
  assert.equal(parseCommand("/dance now"), null);
  assert.equal(parseCommand("what does /etc hold?"), null);
});

test("the menu lists the commands a half-typed one could be", () => {
  assert.deepEqual(matchingCommands("/").length, 9);
  assert.deepEqual(matchingCommands("/f").map((entry) => entry.name), ["flashcards"]);
  assert.deepEqual(matchingCommands("/note topic"), [], "no menu once the command is typed");
  assert.deepEqual(matchingCommands("hello"), []);
});

test("only page, board, task and edit go to the ask endpoint", () => {
  assert.equal(isAskCommand("note"), true);
  assert.equal(isAskCommand("plan"), false);
  assert.equal(isAskCommand("quiz"), false);
});
