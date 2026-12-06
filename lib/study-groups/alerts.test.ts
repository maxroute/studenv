import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_ALERT_PREFS, newMessageAlerts, parseAlertPrefs, setGroupMuted } from "./alerts";
import type { GroupInboxEntry } from "./inbox";

const entry = (groupId: string, minute: number | null, authorId = "friend", unreadCount = 1): GroupInboxEntry => ({
  groupId,
  unreadCount,
  lastMessage:
    minute === null
      ? null
      : {
          id: `${groupId}-${minute}`,
          content: "hello",
          authorId,
          authorName: "Friend",
          createdAt: `2026-11-29T10:${String(minute).padStart(2, "0")}:00.000Z`,
          attachmentCount: 0,
          attachmentName: null,
        },
});
const context = { myUserId: "me", openChatGroupId: null, prefs: DEFAULT_ALERT_PREFS };
const ids = (alerts: GroupInboxEntry[]) => alerts.map((alert) => alert.groupId);

test("opening Studenv announces nothing; a later message is announced once", () => {
  const first = newMessageAlerts(null, [entry("a", 1), entry("b", null)], context);
  assert.deepEqual(first.alerts, []);
  const second = newMessageAlerts(first.seen, [entry("a", 2), entry("b", 3)], context);
  assert.deepEqual(ids(second.alerts), ["a", "b"]);
  assert.deepEqual(newMessageAlerts(second.seen, [entry("a", 2), entry("b", 3)], context).alerts, []);
});

test("my own, read, muted and on-screen messages stay quiet", () => {
  const { seen } = newMessageAlerts(null, [entry("a", 1)], context);
  const quiet = (latest: GroupInboxEntry, more: Partial<Parameters<typeof newMessageAlerts>[2]> = {}) =>
    newMessageAlerts(seen, [latest], { ...context, ...more }).alerts;
  assert.deepEqual(quiet(entry("a", 2, "me")), []);
  assert.deepEqual(quiet(entry("a", 2, "friend", 0)), []);
  assert.deepEqual(quiet(entry("a", 2), { openChatGroupId: "a" }), []);
  assert.deepEqual(quiet(entry("a", 2), { prefs: setGroupMuted(DEFAULT_ALERT_PREFS, "a", true) }), []);
  assert.deepEqual(quiet(entry("a", 2), { prefs: { ...DEFAULT_ALERT_PREFS, enabled: false } }), []);
});

test("a group seen for the first time, or an older answer, announces nothing", () => {
  const { seen } = newMessageAlerts(null, [entry("a", 5)], context);
  assert.deepEqual(newMessageAlerts(seen, [entry("new", 9)], context).alerts, []);
  const older = newMessageAlerts(seen, [entry("a", 4)], context);
  assert.deepEqual(older.alerts, []);
  // And the older answer doesn't make the known message look new again.
  assert.deepEqual(newMessageAlerts(older.seen, [entry("a", 5)], context).alerts, []);
});

test("saved choices are read safely, and muting can be undone", () => {
  assert.deepEqual(parseAlertPrefs(null), DEFAULT_ALERT_PREFS);
  assert.deepEqual(parseAlertPrefs("{broken"), DEFAULT_ALERT_PREFS);
  assert.deepEqual(parseAlertPrefs('{"enabled":false,"mutedGroupIds":["a",4]}'), {
    enabled: false,
    sound: true,
    mutedGroupIds: ["a"],
  });
  const muted = setGroupMuted(setGroupMuted(DEFAULT_ALERT_PREFS, "a", true), "a", true);
  assert.deepEqual(muted.mutedGroupIds, ["a"]);
  assert.deepEqual(setGroupMuted(muted, "a", false).mutedGroupIds, []);
});
