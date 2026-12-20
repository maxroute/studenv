import assert from "node:assert/strict";
import test from "node:test";
import { inAndroidApp } from "./installed-app";
import { endedWhileAway, typeOnReturn } from "./focus-return";

const now = 1_800_000_000_000;

test("a break is offered right after its focus session, and not hours later", () => {
  assert.equal(typeOnReturn("shortBreak", now - 60_000, now), "shortBreak");
  assert.equal(typeOnReturn("longBreak", now - 3 * 3_600_000, now), "focus");
  // Saved before the time was kept.
  assert.equal(typeOnReturn("shortBreak", undefined, now), "focus");
  assert.equal(typeOnReturn("focus", null, now), "focus");
});

test("a session that ended while Studenv was closed rings no bell", () => {
  assert.equal(endedWhileAway(now - 900, now), false);
  assert.equal(endedWhileAway(now - 5 * 60_000, now), true);
});

test("the Android app is told apart from its phone's browser", () => {
  assert.equal(inAndroidApp("Mozilla/5.0 (Linux; Android 14; wv) Chrome/131.0 Mobile Safari/537.36 StudenvApp/1.0.0-beta.7"), true);
  assert.equal(inAndroidApp("Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36"), false);
  assert.equal(inAndroidApp(null), false);
});
