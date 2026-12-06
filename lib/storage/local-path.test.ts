import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { localStoragePath } from "./local-path";

const root = path.resolve("/srv/app/public/uploads");

test("a normal key is written inside the uploads folder", () => {
  assert.equal(localStoragePath(root, "workspace/u1/abc-file.pdf"), path.join(root, "workspace/u1/abc-file.pdf"));
});

test("keys that would leave the uploads folder are refused", () => {
  for (const key of ["../../server.ts", "workspace/../../x", "/etc/passwd", "a\\..\\b", "a/\0b", "./a", "a//b", "", "   ", null, "a".repeat(501)]) {
    assert.equal(localStoragePath(root, key), null, String(key));
  }
});
