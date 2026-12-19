"use client";

import Link from "next/link";
import { useState } from "react";
import toast from "react-hot-toast";
import { AppWindow, Bell, Globe, Smartphone, Timer, X } from "lucide-react";
import { useBlocking } from "@/hooks/use-blocking";
import { isAndroidBrowser, isAppleMobile, type BlockingConfig } from "@/lib/desktop/blocking";
import styles from "./blocking-screen.module.css";

const LENGTHS = [25, 50, 90];

const until = (time: number) => new Date(time).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

/** A switch with its own explanation; nothing is asked of the computer until it is turned on and used. */
function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={`${styles.switch}${on ? ` ${styles.on}` : ""}`} onClick={() => onChange(!on)}>
      <i aria-hidden="true" />
    </button>
  );
}

/** A list of names with a box to add one. */
function Names({ items, add, remove, placeholder, locked }: { items: string[]; add: (name: string) => void; remove: (name: string) => void; placeholder: string; locked: boolean }) {
  const [draft, setDraft] = useState("");
  return (
    <div className={styles.names}>
      <div className={styles.chips}>
        {items.map((name) => (
          <span key={name} className={styles.chip}>
            {name}
            <button type="button" disabled={locked} onClick={() => remove(name)} aria-label={`Stop blocking ${name}`}>
              <X size={12} aria-hidden="true" />
            </button>
          </span>
        ))}
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!draft.trim()) return;
          add(draft);
          setDraft("");
        }}
      >
        <input value={draft} disabled={locked} onChange={(event) => setDraft(event.target.value)} placeholder={placeholder} aria-label={placeholder} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        <button type="submit" disabled={locked || !draft.trim()}>Add</button>
      </form>
    </div>
  );
}

/** Where blocking is turned on, per kind. It works in the Studenv apps; the website alone can't block other apps. */
export function BlockingScreen() {
  const { available, status, busy, setConfig, start, stop } = useBlocking();
  const [custom, setCustom] = useState("");

  if (!available) {
    const android = isAndroidBrowser();
    return (
      <div className={styles.screen}>
        <h1>Block distractions</h1>
        {android ? (
          <section className={styles.card}>
            <Smartphone size={22} aria-hidden="true" />
            <div>
              <strong>Open blocking in the Studenv app</strong>
              <p>The Android app blocks the apps, websites, words, Shorts and Reels you choose, can pause you before an app opens, and holds notifications while a block lasts.</p>
              <a className={styles.go} href="intent://block#Intent;scheme=studenv;package=online.studenv.app;end">Open blocking settings</a>
            </div>
          </section>
        ) : isAppleMobile() ? (
          <section className={styles.card}>
            <Smartphone size={22} aria-hidden="true" />
            <div>
              <strong>Not on iPhone yet</strong>
              <p>Apple only lets an app from the App Store block other apps, and Studenv on iPhone is the website on your Home Screen. For now, Focus mode and Do Not Disturb in iPhone settings do this part.</p>
            </div>
          </section>
        ) : (
          <section className={styles.card}>
            <AppWindow size={22} aria-hidden="true" />
            <div>
              <strong>Blocking works in the Studenv app</strong>
              <p>A website can&apos;t close other apps or stop other sites by itself. In the Mac or Windows app you can block apps and websites, any time or during a focus session.</p>
              <Link className={styles.go} href="/beta">Get the app</Link>
            </div>
          </section>
        )}
      </div>
    );
  }

  const config = status?.config;
  const change = (patch: Partial<BlockingConfig>) => {
    if (config) void setConfig({ ...config, ...patch });
  };
  const addTo = (key: "apps" | "sites") => (name: string) => {
    if (!config) return;
    void setConfig({ ...config, [key]: [...config[key], name] }).then((next) => {
      if (next && next.config[key].length === config[key].length) toast.error(key === "apps" ? "That app can't be blocked." : "That isn't a website that can be blocked.");
    });
  };
  const removeFrom = (key: "apps" | "sites") => (name: string) => config && change({ [key]: config[key].filter((entry) => entry !== name) });

  const begin = async (minutes: number) => {
    const result = await start(minutes);
    if (result && !result.ok) toast.error(result.error ?? "Blocking could not start.");
    else if (result?.problems?.length) toast(result.problems.join(" "));
  };
  const end = async () => {
    const result = await stop();
    if (result && !result.ok && result.error) toast.error(result.error);
  };

  return (
    <div className={styles.screen}>
      <h1>Block distractions</h1>

      {status?.active ? (
        <section className={`${styles.card} ${styles.live}`} aria-live="polite">
          <Timer size={22} aria-hidden="true" />
          <div>
            <strong>Blocking until {status.until ? until(status.until) : "later"}</strong>
            <p>{status.source === "focus" ? "Started by your focus session." : "Started by you."}</p>
          </div>
          <button type="button" className={styles.stop} disabled={busy} onClick={() => void end()}>Stop blocking</button>
        </section>
      ) : null}

      {config ? (
        <>
          <section className={styles.card}>
            <AppWindow size={22} aria-hidden="true" />
            <div>
              <strong>Apps</strong>
              <p>Closes these apps while a block lasts.</p>
              {config.appsOn ? <Names items={config.apps} add={addTo("apps")} remove={removeFrom("apps")} placeholder="An app, like Discord" locked={Boolean(status?.active)} /> : null}
            </div>
            <Switch on={config.appsOn} onChange={(next) => change({ appsOn: next })} label="Block apps" disabled={status?.active} />
          </section>

          <section className={styles.card}>
            <Globe size={22} aria-hidden="true" />
            <div>
              <strong>Websites</strong>
              <p>{status?.supported.sites ? "Blocks these sites in every browser. Your computer asks for its password when a block starts and ends." : "Not available on this computer."}</p>
              {config.sitesOn ? <Names items={config.sites} add={addTo("sites")} remove={removeFrom("sites")} placeholder="A site, like youtube.com" locked={Boolean(status?.active)} /> : null}
            </div>
            <Switch on={config.sitesOn} onChange={(next) => change({ sitesOn: next })} label="Block websites" disabled={!status?.supported.sites || status?.active} />
          </section>

          <section className={`${styles.card} ${styles.off}`}>
            <Bell size={22} aria-hidden="true" />
            <div>
              <strong>Notifications</strong>
              <p>Hiding notifications works in the Android app. Not on computers yet.</p>
            </div>
          </section>

          <section className={styles.card}>
            <Timer size={22} aria-hidden="true" />
            <div>
              <strong>During focus sessions</strong>
              <p>Starts blocking when a focus session runs and stops when it ends or pauses.</p>
            </div>
            <Switch on={config.focusOn} onChange={(next) => change({ focusOn: next })} label="Block during focus sessions" />
          </section>

          {!status?.active ? (
            <section className={styles.start} aria-label="Block now">
              <strong>Block now for</strong>
              <div>
                {LENGTHS.map((minutes) => (
                  <button key={minutes} type="button" disabled={busy} onClick={() => void begin(minutes)}>{minutes} min</button>
                ))}
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    const minutes = Math.round(Number(custom));
                    if (minutes >= 1 && minutes <= 480) void begin(minutes);
                    else toast.error("Choose from 1 to 480 minutes.");
                  }}
                >
                  <input type="number" min={1} max={480} value={custom} onChange={(event) => setCustom(event.target.value)} placeholder="Minutes" aria-label="Minutes to block" />
                  <button type="submit" disabled={busy || !custom}>Start</button>
                </form>
              </div>
            </section>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
