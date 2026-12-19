"use client";

import { useEffect } from "react";
import { useFocusStore } from "@/hooks/useFocusStore";

/**
 * A focus session running (not paused, not a break) asks the desktop app to
 * block, if blocking during focus is switched on there; it ends with the session.
 */
export function useBlockingFocus() {
  const running = useFocusStore((state) => state.activeSession?.type === "focus" && state.activeSession.pausedAt === null);
  useEffect(() => {
    void window.studenvBlocking?.focus(running).catch(() => undefined);
  }, [running]);
}
