import { create } from "zustand";

/**
 * A page the video player is editing while that same page is the screen behind
 * it. The page screen steps aside for as long as this is set, so there is only
 * ever one editor of it to save.
 */
export const useBorrowedNote = create<{ noteId: string | null }>(() => ({ noteId: null }));
