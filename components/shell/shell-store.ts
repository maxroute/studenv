"use client";

import { create } from "zustand";

const COLLAPSED_KEY = "studenv-sidebar-collapsed";

type ShellState = {
  searchOpen: boolean;
  setSearchOpen: (open: boolean) => void;
  /** The "Add file or link" box, with any files dropped to open it. */
  addOpen: boolean;
  addFiles: File[];
  openAdd: (files?: File[]) => void;
  closeAdd: () => void;
  /** The desktop sidebar shrunk to its icons. Remembered on this device. */
  collapsed: boolean;
  toggleCollapsed: () => void;
  restoreCollapsed: () => void;
};

export const useShellStore = create<ShellState>((set, get) => ({
  searchOpen: false,
  setSearchOpen: (searchOpen) => set({ searchOpen }),
  addOpen: false,
  addFiles: [],
  openAdd: (files = []) => set({ addOpen: true, addFiles: files }),
  closeAdd: () => set({ addOpen: false, addFiles: [] }),
  collapsed: false,
  toggleCollapsed: () => {
    const collapsed = !get().collapsed;
    set({ collapsed });
    try {
      window.localStorage.setItem(COLLAPSED_KEY, collapsed ? "1" : "0");
    } catch {}
  },
  restoreCollapsed: () => {
    try {
      set({ collapsed: window.localStorage.getItem(COLLAPSED_KEY) === "1" });
    } catch {}
  },
}));
