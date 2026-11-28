/**
 * Group chat list logic shared by the chat page. Pure helpers, no React.
 */

/** How close to the end (in pixels) still counts as "reading the latest messages". */
export const NEAR_BOTTOM_PX = 120;

export function isNearBottom(
  box: { scrollTop: number; clientHeight: number; scrollHeight: number },
  threshold = NEAR_BOTTOM_PX,
) {
  return box.scrollHeight - box.scrollTop - box.clientHeight <= threshold;
}

/** The id the sender's page gives a message before the server has one. */
const CLIENT_MESSAGE_ID = /^[a-zA-Z0-9_-]{8,64}$/;

export function readClientMessageId(value: unknown): string | null {
  return typeof value === "string" && CLIENT_MESSAGE_ID.test(value) ? value : null;
}

/**
 * Adds a message to a chat list once. A message that is already there (it can
 * arrive both from the send request and from the live socket) is not repeated.
 */
export function appendMessageOnce<T extends { id: string }>(messages: T[], message: T): T[] {
  return messages.some((entry) => entry.id === message.id) ? messages : [...messages, message];
}

/**
 * Two copies of one chat, as one list in time order. Chat messages are never
 * deleted, so a message in either copy belongs on screen: a copy that is older
 * or shorter must not take it away.
 */
export function mergeMessages<T extends { id: string; createdAt: string | Date }>(
  known: readonly T[],
  incoming: readonly T[],
): T[] {
  const byId = new Map<string, T>();
  for (const message of known) byId.set(message.id, message);
  // The newer copy of a message wins.
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].sort(
    (first, second) => new Date(first.createdAt).getTime() - new Date(second.createdAt).getTime(),
  );
}

/** How often, and how many times, to ask again for a message the chat is missing. */
export const MISSING_MESSAGE_RETRY_MS = 4_000;
export const MISSING_MESSAGE_TRIES = 5;

export type PendingMessageState = "sending" | "failed";

/**
 * Messages still on their way, minus the ones the server already returned.
 * A pending message is matched to the server's copy by its client id.
 */
export function unsentMessages<P extends { clientMessageId: string }>(
  pending: P[],
  delivered: Array<{ clientMessageId?: string | null }>,
): P[] {
  if (pending.length === 0) {
    return pending;
  }

  const deliveredIds = new Set(
    delivered.map((message) => message.clientMessageId).filter(Boolean),
  );
  return pending.filter((message) => !deliveredIds.has(message.clientMessageId));
}

/** True when two times fall on the same day on this device. */
export function sameDay(first: string | Date, second: string | Date): boolean {
  return new Date(first).toDateString() === new Date(second).toDateString();
}

/** The divider above a day's messages: "Today", "Yesterday" or the date. */
export function dayLabel(value: string | Date, now: Date = new Date()): string {
  const day = new Date(value);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(day, now)) return "Today";
  if (sameDay(day, yesterday)) return "Yesterday";
  return day.toLocaleDateString([], { day: "numeric", month: "long", ...(day.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}
