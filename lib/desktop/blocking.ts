/** What the desktop app tells the page about blocking (its preload script), shared by the screen and the focus link. */
export type BlockingConfig = { appsOn: boolean; sitesOn: boolean; focusOn: boolean; apps: string[]; sites: string[] };

export type BlockingStatus = {
  platform: string;
  supported: { apps: boolean; sites: boolean; notifications: boolean };
  config: BlockingConfig;
  active: boolean;
  until: number | null;
  source: "manual" | "focus" | null;
  sitesApplied: boolean;
};

export type BlockingStart = { ok: boolean; error?: string; problems?: string[]; status?: BlockingStatus };
export type BlockingStop = { ok: boolean; error: string | null; status: BlockingStatus };

export interface StudenvBlocking {
  status: () => Promise<BlockingStatus | null>;
  setConfig: (config: BlockingConfig) => Promise<BlockingStatus | null>;
  start: (minutes: number) => Promise<BlockingStart>;
  stop: () => Promise<BlockingStop>;
  focus: (running: boolean) => Promise<BlockingStatus | null>;
}

declare global {
  interface Window {
    studenvBlocking?: StudenvBlocking;
  }
}

/** True when this is the Android app's browser, which has its own blocking screen. */
export const isAndroidBrowser = () => typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
/** Opens the Android app's blocking screen. Without the app, the page that explains it opens instead. */
export const androidBlockingLink = (origin: string) =>
  `intent://block#Intent;scheme=studenv;package=online.studenv.app;S.browser_fallback_url=${encodeURIComponent(`${origin}/dashboard/block`)};end`;
/** Tells the Android app how long a focus session still runs, or that it is paused or over. Without the app nothing opens. */
export const androidFocusLink = (until: number | null) => (until === null ? "studenv://focus" : `studenv://focus?until=${until}`);
/** True on an iPhone or iPad, where a web app can't block anything. */
export const isAppleMobile = () => typeof navigator !== "undefined" && (/iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
