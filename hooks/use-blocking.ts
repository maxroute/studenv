"use client";

import { useCallback, useEffect, useState } from "react";
import type { BlockingConfig, BlockingStatus } from "@/lib/desktop/blocking";

/** Blocking in the desktop app: its state, kept fresh, and the calls to change it. `available` is false in a browser. */
export function useBlocking() {
  const [status, setStatus] = useState<BlockingStatus | null>(null);
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const bridge = window.studenvBlocking;
    if (!bridge) return;
    setStatus(await bridge.status().catch(() => null));
  }, []);

  useEffect(() => {
    setAvailable(Boolean(window.studenvBlocking));
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const run = async <T,>(work: () => Promise<T>): Promise<T | null> => {
    setBusy(true);
    try {
      return await work();
    } catch {
      return null;
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  return {
    available,
    status,
    busy,
    setConfig: (config: BlockingConfig) => run(async () => window.studenvBlocking?.setConfig(config) ?? null),
    start: (minutes: number) => run(async () => window.studenvBlocking?.start(minutes) ?? null),
    stop: () => run(async () => window.studenvBlocking?.stop() ?? null),
  };
}
