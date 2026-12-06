"use client";

import { create } from "zustand";
import { DEFAULT_ALERT_PREFS, parseAlertPrefs, type AlertPrefs } from "@/lib/study-groups/alerts";

// The choices belong to this device, kept apart for each account that uses it.
const storageKey = (userId: string) => `studenv.messageAlerts.v1.${userId}`;

type MessageAlertState = {
  prefs: AlertPrefs;
  /** The account the choices were read for. */
  userId: string | null;
  /** The group whose chat is on screen now. */
  openChatGroupId: string | null;
  /** A group an alert asked the Groups page to open. */
  requestedGroupId: string | null;
  load: (userId: string) => void;
  change: (update: (prefs: AlertPrefs) => AlertPrefs) => void;
  setOpenChat: (groupId: string | null) => void;
  requestChat: (groupId: string | null) => void;
};

export const useMessageAlertStore = create<MessageAlertState>((set, get) => ({
  prefs: DEFAULT_ALERT_PREFS,
  userId: null,
  openChatGroupId: null,
  requestedGroupId: null,
  load: (userId) => {
    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(storageKey(userId));
    } catch {
      // Storage can be blocked; the defaults then apply.
    }
    set({ userId, prefs: parseAlertPrefs(raw) });
  },
  change: (update) => {
    const prefs = update(get().prefs);
    set({ prefs });
    const { userId } = get();
    if (!userId) return;
    try {
      window.localStorage.setItem(storageKey(userId), JSON.stringify(prefs));
    } catch {
      // The choice still holds until the page is closed.
    }
  },
  setOpenChat: (openChatGroupId) => set({ openChatGroupId }),
  requestChat: (requestedGroupId) => set({ requestedGroupId }),
}));
