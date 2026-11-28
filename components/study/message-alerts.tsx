"use client";

import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { useCallback, useEffect, useRef } from "react";
import toast from "react-hot-toast";
import { useSWRConfig } from "swr";
import { X } from "lucide-react";
import { useGroupInbox } from "@/hooks/useGroupInbox";
import { useMessageAlertStore } from "@/hooks/use-message-alerts";
import { apiFetcher } from "@/lib/client/fetcher";
import { playMessageSound, readyMessageSound } from "@/lib/client/message-sound";
import { newMessageAlerts, type SeenMessages } from "@/lib/study-groups/alerts";
import { inboxPreview, type GroupInboxEntry } from "@/lib/study-groups/inbox";
import styles from "./message-alerts.module.css";

// How soon a message is noticed away from the Groups page. Each check is a
// database query on a free plan, so not more often than this.
const ALERT_REFRESH_MS = 15_000;
const SHOWN_MS = 6_000;

type NamedGroup = { id: string; title: string };

/**
 * A banner and a sound for new group messages, on every page while Studenv is
 * open. Nothing is sent while it is closed or in the background.
 */
export function MessageAlerts() {
  const { data: session, status } = useSession();
  const userId = status === "authenticated" ? session.user.id : null;
  const load = useMessageAlertStore((state) => state.load);
  const loadedFor = useMessageAlertStore((state) => state.userId);
  const enabled = useMessageAlertStore((state) => state.prefs.enabled);

  useEffect(() => {
    if (userId) load(userId);
  }, [userId, load]);

  // Switched off, nothing is checked on its behalf.
  if (!userId || loadedFor !== userId || !enabled) return null;
  return <Watcher key={userId} userId={userId} />;
}

function Watcher({ userId }: { userId: string }) {
  const router = useRouter();
  const { cache } = useSWRConfig();
  const { inbox } = useGroupInbox(ALERT_REFRESH_MS);
  const seen = useRef<SeenMessages | null>(null);

  useEffect(() => {
    const ready = () => readyMessageSound();
    window.addEventListener("pointerdown", ready);
    window.addEventListener("keydown", ready);
    return () => {
      window.removeEventListener("pointerdown", ready);
      window.removeEventListener("keydown", ready);
    };
  }, []);

  /** The inbox has no group names; they come from the group list, loaded if need be. */
  const groupTitle = useCallback(
    async (groupId: string) => {
      const find = (groups: unknown) =>
        Array.isArray(groups) ? (groups as NamedGroup[]).find((group) => group.id === groupId)?.title : undefined;
      const known = find(cache.get("/api/study-groups")?.data);
      if (known) return known;
      try {
        return find(await apiFetcher<NamedGroup[]>("/api/study-groups")) ?? "Study group";
      } catch {
        return "Study group";
      }
    },
    [cache],
  );

  const show = useCallback(
    async (alert: GroupInboxEntry) => {
      const message = alert.lastMessage;
      if (!message) return;
      const title = await groupTitle(alert.groupId);
      const id = `group-message-${alert.groupId}`;
      const more = alert.unreadCount > 1 ? ` · ${alert.unreadCount} unread` : "";

      // One banner per group: a newer message replaces it.
      toast.custom(
        (banner) => (
          <div className={`${styles.banner}${banner.visible ? "" : ` ${styles.leaving}`}`}>
            <button
              type="button"
              className={styles.open}
              onClick={() => {
                toast.dismiss(id);
                useMessageAlertStore.getState().requestChat(alert.groupId);
                router.push("/dashboard/groups");
              }}
            >
              <span className={styles.group}>
                {title}
                {more}
              </span>
              <span className={styles.text}>
                <strong>{message.authorName ?? "Someone"}:</strong> {inboxPreview(message)}
              </span>
            </button>
            <button type="button" className={styles.close} onClick={() => toast.dismiss(id)} aria-label="Dismiss">
              <X aria-hidden="true" />
            </button>
          </div>
        ),
        { id, duration: SHOWN_MS, position: "top-center" },
      );
    },
    [groupTitle, router],
  );

  useEffect(() => {
    if (!inbox) return;
    const { openChatGroupId, prefs } = useMessageAlertStore.getState();
    const result = newMessageAlerts(seen.current, inbox, { myUserId: userId, openChatGroupId, prefs });
    seen.current = result.seen;
    if (result.alerts.length === 0) return;
    if (prefs.sound) playMessageSound();
    result.alerts.slice(0, 3).forEach((alert) => void show(alert));
  }, [inbox, userId, show]);

  return null;
}
