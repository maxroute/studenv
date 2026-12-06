/**
 * Builds the private calendar feed (RFC 5545 iCalendar) of a student's planner
 * tasks, which Apple Calendar, Google Calendar and others subscribe to. Pure.
 *
 * Due dates are stored as midnight UTC of the student's own calendar day, and
 * due times as their local "HH:MM". So a task without a time becomes an all-day
 * event, and one with a time becomes an event in "floating" time (no zone),
 * which calendars show at that clock time wherever the student is.
 */

export type FeedTask = {
  id: string;
  title: string;
  description: string | null;
  notes: string | null;
  status: string;
  dueDate: Date | null;
  dueTime: string | null;
  estimatedDuration: number | null;
  completedAt: Date | null;
  updatedAt: Date;
};

export type FeedOptions = {
  /** When the feed is made; decides which completed tasks are still shown. */
  now: Date;
  /** The planner page, linked from every event. */
  plannerUrl?: string;
};

/** Completed tasks stay in the feed this long after their due day. */
export const COMPLETED_DAYS_SHOWN = 60;
const DEFAULT_MINUTES = 30;
const MAX_MINUTES = 24 * 60;
const MAX_TEXT = 2000;
const DAY_MS = 86_400_000;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

const encoder = new TextEncoder();

/** Escapes a TEXT value: backslash, semicolon, comma and line breaks. */
export function escapeText(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    // Other control characters are not allowed in iCalendar text.
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\n/g, "\\n");
}

/** Folds a content line to 75 octets per line without splitting a character. */
export function foldLine(line: string): string {
  const parts: string[] = [];
  let current = "";
  let bytes = 0;
  // The first line holds 75 octets; continuations 74, after their leading space.
  let limit = 75;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (bytes + size > limit) {
      parts.push(current);
      current = "";
      bytes = 0;
      limit = 74;
    }
    current += char;
    bytes += size;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

const pad = (value: number) => String(value).padStart(2, "0");

function dateValue(date: Date): string {
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}`;
}

function dateTimeValue(date: Date): string {
  return `${dateValue(date)}T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;
}

function utcStamp(date: Date): string {
  return `${dateTimeValue(date)}Z`;
}

function truncate(value: string): string {
  const text = value.trim();
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text;
}

function minutesOf(task: FeedTask): number {
  const minutes = task.estimatedDuration;
  if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes <= 0) return DEFAULT_MINUTES;
  return Math.min(minutes, MAX_MINUTES);
}

/** Whether a task belongs in the feed. */
export function isInFeed(task: FeedTask, now: Date): boolean {
  if (!task.dueDate || Number.isNaN(task.dueDate.getTime())) return false;
  if (task.status === "cancelled") return false;
  if (task.status === "completed") {
    return now.getTime() - task.dueDate.getTime() <= COMPLETED_DAYS_SHOWN * DAY_MS;
  }
  return true;
}

function eventLines(task: FeedTask, dueDate: Date, options: FeedOptions): string[] {
  const done = task.status === "completed";
  const lines = [
    "BEGIN:VEVENT",
    `UID:${task.id}@studenv`,
    `DTSTAMP:${utcStamp(task.updatedAt)}`,
    `LAST-MODIFIED:${utcStamp(task.updatedAt)}`,
    `SUMMARY:${escapeText(`${done ? "✓ " : ""}${task.title.trim() || "Untitled task"}`)}`,
  ];

  // The stored day is midnight UTC, so its UTC fields are the student's day.
  const day = new Date(Date.UTC(dueDate.getUTCFullYear(), dueDate.getUTCMonth(), dueDate.getUTCDate()));
  const time = task.dueTime ? TIME.exec(task.dueTime) : null;
  if (time) {
    // Floating times are computed on a UTC clock so no zone shifts them.
    const start = new Date(day.getTime() + (Number(time[1]) * 60 + Number(time[2])) * 60_000);
    const end = new Date(start.getTime() + minutesOf(task) * 60_000);
    lines.push(`DTSTART:${dateTimeValue(start)}`, `DTEND:${dateTimeValue(end)}`);
  } else {
    lines.push(
      `DTSTART;VALUE=DATE:${dateValue(day)}`,
      `DTEND;VALUE=DATE:${dateValue(new Date(day.getTime() + DAY_MS))}`,
      // An all-day task does not make the student busy all day.
      "TRANSP:TRANSPARENT",
    );
  }

  const text = [task.description, task.notes]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .map(truncate);
  if (text.length > 0) lines.push(`DESCRIPTION:${escapeText(text.join("\n\n"))}`);
  if (options.plannerUrl) lines.push(`URL:${options.plannerUrl}`);
  lines.push("END:VEVENT");
  return lines;
}

/** The whole feed, with CRLF line endings as iCalendar requires. */
export function buildCalendarFeed(tasks: FeedTask[], options: FeedOptions): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Studenv//Planner//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:Studenv tasks",
    // Hints only: Google refreshes on its own schedule.
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
  ];
  for (const task of tasks) {
    if (task.dueDate && isInFeed(task, options.now)) lines.push(...eventLines(task, task.dueDate, options));
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(foldLine).join("\r\n")}\r\n`;
}
