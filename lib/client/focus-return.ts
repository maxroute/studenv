import type { SessionType } from "@/hooks/useFocusStore";

/** A break is only worth offering right after the focus session it belongs to. */
const BREAK_OFFER_MS = 15 * 60_000;
/** A session that ended longer ago than this ended while Studenv was closed: no bell for it now. */
const LATE_MS = 60_000;

/** The kind of session to offer now, when `selected` was chosen at `since` (unknown in older saves). */
export function typeOnReturn(selected: SessionType, since: number | null | undefined, now: number): SessionType {
  if (selected === "focus") return "focus";
  return since && now - since < BREAK_OFFER_MS ? selected : "focus";
}

export function endedWhileAway(endedAt: number, now: number): boolean {
  return now - endedAt > LATE_MS;
}
