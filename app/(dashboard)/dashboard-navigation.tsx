"use client";

import React from "react";
import { flushSync } from "react-dom";
import { usePathname, useRouter } from "next/navigation";

type DashboardNavigationContextValue = {
  pendingHref: string | null;
  beginNavigation: (href: string) => void;
  /** Goes to a screen and shows its outline at once, before its code and data arrive. */
  openScreen: (href: string) => void;
  /** The same for a link; other clicks (a new tab, say) stay the browser's. */
  openLink: (event: React.MouseEvent<HTMLAnchorElement>, href: string) => void;
};

/** A request lost on a phone's connection never answers. Then the screen is opened afresh. */
const LOST_MS = 10_000;

const DashboardNavigationContext =
  React.createContext<DashboardNavigationContextValue | null>(null);

export function DashboardNavigationProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [pendingHref, setPendingHref] = React.useState<string | null>(null);

  React.useEffect(() => {
    setPendingHref(null);
  }, [pathname]);

  /** The change of screen that is about to start, after the outline has been drawn. */
  const due = React.useRef(0);

  const beginNavigation = React.useCallback(
    (href: string) => {
      if (href !== pathname) {
        setPendingHref(href);
      }
    },
    [pathname],
  );

  React.useEffect(() => {
    if (!pendingHref) return;
    const timer = window.setTimeout(() => window.location.assign(pendingHref), LOST_MS);
    return () => window.clearTimeout(timer);
  }, [pendingHref]);

  const openScreen = React.useCallback(
    (href: string) => {
      router.prefetch(href);
      flushSync(() => setPendingHref(href.split("?")[0] === pathname ? null : href));
      window.cancelAnimationFrame(due.current);
      due.current = window.requestAnimationFrame(() => router.push(href));
    },
    [pathname, router],
  );

  const openLink = React.useCallback(
    (event: React.MouseEvent<HTMLAnchorElement>, href: string) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (pathname === href) {
        // Tapped the screen that is still open, while another was on its way: that one is
        // called off, and its outline has to go too, or it would stay for good.
        window.cancelAnimationFrame(due.current);
        setPendingHref(null);
        return;
      }
      event.preventDefault();
      openScreen(href);
    },
    [openScreen, pathname],
  );

  return (
    <DashboardNavigationContext.Provider value={{ pendingHref, beginNavigation, openScreen, openLink }}>
      {children}
    </DashboardNavigationContext.Provider>
  );
}

export function useDashboardNavigation(): DashboardNavigationContextValue {
  const value = React.useContext(DashboardNavigationContext);

  if (!value) {
    return {
      pendingHref: null,
      beginNavigation: () => undefined,
      openScreen: (href) => window.location.assign(href),
      openLink: () => undefined,
    };
  }

  return value;
}
