"use client";

import { useEffect, useRef } from "react";
import { useFocusStore } from "@/hooks/useFocusStore";
import { androidFocusLink, isAndroidBrowser } from "@/lib/desktop/blocking";

/**
 * A focus session running (not paused, not a break) asks the desktop or Android
 * app to block, if blocking during focus is switched on there; it ends with the session.
 */
export function useBlockingFocus() {
  const running = useFocusStore((state) => state.activeSession?.type === "focus" && state.activeSession.pausedAt === null);
  useEffect(() => {
    void window.studenvBlocking?.focus(running).catch(() => undefined);
  }, [running]);

  // The Android app ends on time by itself. Browsers let a page reach an app only right after a tap.
  const until = useFocusStore((state) => (state.activeSession?.type === "focus" && state.activeSession.pausedAt === null ? state.activeSession.expectedEndAt : null));
  const told = useRef<number | null>(null);
  useEffect(() => {
    if (until === told.current) return;
    told.current = until;
    if (!isAndroidBrowser() || !navigator.userActivation?.isActive) return;
    const link = document.createElement("a");
    link.href = androidFocusLink(until);
    link.click();
  }, [until]);
}
