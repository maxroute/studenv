/**
 * Alerts for new group messages while Studenv is open. Pure helpers: which
 * messages are news, and the student's choices on this device.
 */
import type { GroupInboxEntry } from "./inbox";

export type AlertPrefs = {
  /** All message alerts on this device. */
  enabled: boolean;
  sound: boolean;
  mutedGroupIds: string[];
};

export const DEFAULT_ALERT_PREFS: AlertPrefs = { enabled: true, sound: true, mutedGroupIds: [] };

/** Reads saved choices; anything missing or damaged falls back to the default. */
export function parseAlertPrefs(raw: string | null): AlertPrefs {
  if (!raw) return DEFAULT_ALERT_PREFS;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return DEFAULT_ALERT_PREFS;
    const { enabled, sound, mutedGroupIds } = value as Record<string, unknown>;
    return {
      enabled: enabled !== false,
      sound: sound !== false,
      mutedGroupIds: Array.isArray(mutedGroupIds)
        ? mutedGroupIds.filter((id): id is string => typeof id === "string").slice(0, 500)
        : [],
    };
  } catch {
    return DEFAULT_ALERT_PREFS;
  }
}

export function setGroupMuted(prefs: AlertPrefs, groupId: string, muted: boolean): AlertPrefs {
  const others = prefs.mutedGroupIds.filter((id) => id !== groupId);
  return { ...prefs, mutedGroupIds: muted ? [...others, groupId] : others };
}

/** The time of the newest message already known in each group ("" for none yet). */
export type SeenMessages = ReadonlyMap<string, string>;

/**
 * The messages that arrived since the last check, and what has now been seen.
 * The first check, and a group appearing for the first time, announce nothing:
 * opening Studenv must not replay old messages.
 */
export function newMessageAlerts(
  seen: SeenMessages | null,
  inbox: readonly GroupInboxEntry[],
  context: { myUserId: string; openChatGroupId: string | null; prefs: AlertPrefs },
): { alerts: GroupInboxEntry[]; seen: SeenMessages } {
  const next = new Map(seen ?? []);
  const alerts: GroupInboxEntry[] = [];

  for (const entry of inbox) {
    const before = seen?.get(entry.groupId);
    const latest = entry.lastMessage;
    const at = latest?.createdAt ?? "";
    // Times only move forward, so an older answer arriving late changes nothing.
    if (before === undefined || at > before) next.set(entry.groupId, at);

    if (!latest || before === undefined || latest.createdAt <= before) continue;
    if (latest.authorId === context.myUserId || entry.unreadCount === 0) continue;
    if (!context.prefs.enabled || context.prefs.mutedGroupIds.includes(entry.groupId)) continue;
    if (entry.groupId === context.openChatGroupId) continue;
    alerts.push(entry);
  }

  return { alerts, seen: next };
}
