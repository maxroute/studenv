"use client";

import { useEffect, useState, type ReactNode } from "react";
import { downloadPlatform, type DownloadPlatform } from "@/lib/downloads/platform";
import styles from "./beta.module.css";

// Change the tag here for each new release.
const RELEASE = "https://github.com/maxroute/studenv/releases/download/v1.0.0-beta.6";

type App = {
  platform: DownloadPlatform;
  name: string;
  needs: string;
  files: { label: string; file: string }[];
  steps: ReactNode[];
};

const APPS: App[] = [
  {
    platform: "android",
    name: "Android",
    needs: "Needs an up-to-date Chrome. It installs over Beta 3 or later. Uninstall any older test app that showed an address bar first.",
    files: [{ label: "Download for Android", file: "Studenv-android.apk" }],
    steps: [
      "Open the downloaded file.",
      <>If asked, allow installs from your browser, then tap <b>Install</b>.</>,
      <>If Play Protect warns about an unknown developer, choose <b>More details → Install anyway</b>.</>,
    ],
  },
  {
    platform: "ios",
    name: "iPhone and iPad",
    needs: "Installs from Safari. There is no file to download.",
    files: [],
    steps: [
      <>In <b>Safari</b>, open <b>studenv-online.vercel.app</b>.</>,
      <>Tap <b>Share</b>, then <b>Add to Home Screen</b> (under <b>View More</b> if you don’t see it).</>,
      <>Keep <b>Open as Web App</b> on, then tap <b>Add</b>.</>,
    ],
  },
  {
    platform: "windows",
    name: "Windows",
    needs: "For 64-bit Windows 10 and 11.",
    files: [{ label: "Download for Windows", file: "Studenv-windows-setup.exe" }],
    steps: [
      "Run the downloaded file.",
      <>If you see <b>Windows protected your PC</b>, choose <b>More info → Run anyway</b>.</>,
      "Some PCs with Smart App Control block apps like this one. Use Studenv in your browser there.",
    ],
  },
  {
    platform: "mac",
    name: "Mac",
    needs: "For macOS 13 or later. About This Mac shows whether yours has an Apple chip or an Intel processor.",
    files: [
      { label: "Apple chip", file: "Studenv-mac-apple-silicon.dmg" },
      { label: "Intel", file: "Studenv-mac-intel.dmg" },
    ],
    steps: [
      <>Open the file and drag <b>Studenv</b> onto <b>Applications</b>.</>,
      "Open Studenv. When macOS says it can’t check the app, close the message.",
      <>Open <b>System Settings → Privacy &amp; Security</b> and choose <b>Open Anyway</b>.</>,
    ],
  },
];

export function BetaDownloads() {
  const [mine, setMine] = useState<DownloadPlatform | null>(null);

  useEffect(() => {
    setMine(downloadPlatform(navigator.userAgent, navigator.maxTouchPoints));
  }, []);

  // The visitor's own device comes first.
  const apps = [...APPS].sort((a, b) => Number(b.platform === mine) - Number(a.platform === mine));

  return (
    <div className={styles.grid}>
      {apps.map((app) => {
        const yours = app.platform === mine;
        return (
          <article key={app.platform} className={yours ? `${styles.card} ${styles.yours}` : styles.card}>
            {yours ? <span className={styles.badge}>Your device</span> : null}
            <h2>{app.name}</h2>
            <p>{app.needs}</p>
            {app.files.length > 0 ? (
              <div className={styles.actions}>
                {app.files.map(({ label, file }) => (
                  <a key={file} href={`${RELEASE}/${file}`}>
                    {label}
                  </a>
                ))}
              </div>
            ) : null}
            {/* On an iPhone the steps are the download, so they start open. */}
            <details open={yours && app.platform === "ios"}>
              <summary>How to install</summary>
              <ol>
                {app.steps.map((step, index) => (
                  <li key={index}>{step}</li>
                ))}
              </ol>
            </details>
          </article>
        );
      })}
    </div>
  );
}
