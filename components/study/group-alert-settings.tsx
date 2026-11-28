"use client";

import { Bell, BellOff } from "lucide-react";
import { useMessageAlertStore } from "@/hooks/use-message-alerts";
import { setGroupMuted } from "@/lib/study-groups/alerts";
import styles from "./group-alert-settings.module.css";

/** The notification switches in a group's info. Every member has them. */
export function GroupAlertSettings({ groupId }: { groupId: string }) {
  const prefs = useMessageAlertStore((state) => state.prefs);
  const change = useMessageAlertStore((state) => state.change);
  const muted = prefs.mutedGroupIds.includes(groupId);
  const on = prefs.enabled && !muted;

  return (
    <section className={styles.settings} aria-label="Notifications">
      <div className={styles.title}>
        {on ? <Bell aria-hidden="true" /> : <BellOff aria-hidden="true" />}
        Notifications
      </div>
      <label className={styles.row}>
        <span>This group</span>
        <input
          type="checkbox"
          role="switch"
          checked={!muted}
          disabled={!prefs.enabled}
          onChange={(event) => {
            const wanted = event.target.checked;
            change((current) => setGroupMuted(current, groupId, !wanted));
          }}
        />
      </label>
      <label className={styles.row}>
        <span>All groups</span>
        <input
          type="checkbox"
          role="switch"
          checked={prefs.enabled}
          onChange={(event) => {
            const enabled = event.target.checked;
            change((current) => ({ ...current, enabled }));
          }}
        />
      </label>
      <label className={styles.row}>
        <span>Sound</span>
        <input
          type="checkbox"
          role="switch"
          checked={prefs.sound}
          disabled={!prefs.enabled}
          onChange={(event) => {
            const sound = event.target.checked;
            change((current) => ({ ...current, sound }));
          }}
        />
      </label>
      <p className={styles.hint}>Alerts appear while Studenv is open. These choices are saved on this device.</p>
    </section>
  );
}
