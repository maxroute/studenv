import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildCalendarFeed, escapeText, foldLine, isInFeed, type FeedTask } from "./ics";

const NOW = new Date("2026-12-06T09:00:00.000Z");

function task(overrides: Partial<FeedTask> = {}): FeedTask {
  return {
    id: "task1",
    title: "Read chapter 4",
    description: null,
    notes: null,
    status: "pending",
    dueDate: new Date("2026-12-08T00:00:00.000Z"),
    dueTime: null,
    estimatedDuration: null,
    completedAt: null,
    updatedAt: new Date("2026-12-05T10:20:30.000Z"),
    ...overrides,
  };
}

/** The feed's lines, with folded lines joined back. */
function lines(feed: string): string[] {
  return feed.replace(/\r\n /g, "").split("\r\n");
}

describe("calendar feed", () => {
  it("uses CRLF line endings and wraps events in a calendar", () => {
    const feed = buildCalendarFeed([task()], { now: NOW });
    assert.ok(feed.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n"));
    assert.ok(feed.endsWith("END:VCALENDAR\r\n"));
    assert.equal(feed.replace(/\r\n/g, "").includes("\n"), false);
  });

  it("makes a task without a time an all-day event on its own day", () => {
    const out = lines(buildCalendarFeed([task()], { now: NOW }));
    assert.ok(out.includes("UID:task1@studenv"));
    assert.ok(out.includes("DTSTART;VALUE=DATE:20261208"));
    assert.ok(out.includes("DTEND;VALUE=DATE:20261209"));
    assert.ok(out.includes("TRANSP:TRANSPARENT"));
    assert.ok(out.includes("DTSTAMP:20261205T102030Z"));
  });

  it("makes a timed task a floating-time event with the estimated length", () => {
    const out = lines(buildCalendarFeed([task({ dueTime: "14:30", estimatedDuration: 90 })], { now: NOW }));
    assert.ok(out.includes("DTSTART:20261208T143000"));
    assert.ok(out.includes("DTEND:20261208T160000"));
    assert.equal(out.some((line) => line.startsWith("DTSTART") && line.endsWith("Z")), false);
  });

  it("defaults to 30 minutes and crosses midnight correctly", () => {
    const out = lines(buildCalendarFeed([task({ dueTime: "23:45" })], { now: NOW }));
    assert.ok(out.includes("DTSTART:20261208T234500"));
    assert.ok(out.includes("DTEND:20261209T001500"));
  });

  it("treats a malformed stored time as all-day", () => {
    const out = lines(buildCalendarFeed([task({ dueTime: "25:00" })], { now: NOW }));
    assert.ok(out.includes("DTSTART;VALUE=DATE:20261208"));
  });

  it("leaves out tasks without a due date and cancelled tasks", () => {
    assert.equal(isInFeed(task({ dueDate: null }), NOW), false);
    assert.equal(isInFeed(task({ status: "cancelled" }), NOW), false);
    assert.equal(isInFeed(task({ status: "missed" }), NOW), true);
  });

  it("keeps completed tasks for 60 days after their due day, ticked", () => {
    const recent = task({ status: "completed", dueDate: new Date("2026-11-01T00:00:00.000Z") });
    const old = task({ status: "completed", dueDate: new Date("2026-09-01T00:00:00.000Z") });
    assert.equal(isInFeed(recent, NOW), true);
    assert.equal(isInFeed(old, NOW), false);
    assert.ok(lines(buildCalendarFeed([recent], { now: NOW })).includes("SUMMARY:✓ Read chapter 4"));
  });

  it("escapes text and joins description and notes", () => {
    const out = lines(
      buildCalendarFeed([task({ title: "Maths; ch 1, 2", description: "Line one\r\nback\\slash", notes: "Bring calculator" })], {
        now: NOW,
        plannerUrl: "https://example.test/dashboard/planner",
      }),
    );
    assert.ok(out.includes("SUMMARY:Maths\\; ch 1\\, 2"));
    assert.ok(out.includes("DESCRIPTION:Line one\\nback\\\\slash\\n\\nBring calculator"));
    assert.ok(out.includes("URL:https://example.test/dashboard/planner"));
  });

  it("drops control characters from text but keeps tabs, which iCalendar allows", () => {
    assert.equal(escapeText("a\u0000b\u0007c\td"), "abc\td");
  });

  it("folds long lines at 75 octets without splitting characters", () => {
    const long = `SUMMARY:${"অ".repeat(60)}`; // Bengali letters are 3 octets each.
    const folded = foldLine(long);
    const encoder = new TextEncoder();
    for (const part of folded.split("\r\n")) {
      assert.ok(encoder.encode(part).length <= 75, part);
      assert.equal(part.includes("�"), false);
    }
    assert.equal(folded.replace(/\r\n /g, ""), long);
  });

  it("names an untitled task", () => {
    assert.ok(lines(buildCalendarFeed([task({ title: "   " })], { now: NOW })).includes("SUMMARY:Untitled task"));
  });
});
