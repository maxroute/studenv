"use client";

import "./notes.css";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import useSWR from "swr";
import { FileText } from "lucide-react";
import { useNotePanelStore } from "@/hooks/use-note-panel-store";
import { NotePanel } from "./note-panel";

type FileUse = { ref: string; usedIn: Array<{ type: "page" | "board"; id: string; title: string }> };

async function listFiles(url: string): Promise<FileUse[]> {
  const response = await fetch(url);
  const json = await response.json().catch(() => null);
  if (!response.ok || !json?.ok) throw new Error("Not available");
  return json.data;
}

/**
 * In a file viewer: when the file is on a page, a button that opens that page
 * beside it, so the file and the notes can be worked on together.
 */
export function FileNote({ fileRef }: { fileRef: string }) {
  const { data } = useSWR("/api/library/files", listFiles);
  const page = data?.find((file) => file.ref === fileRef)?.usedIn.find((use) => use.type === "page");
  const open = useNotePanelStore((state) => state.noteId !== null);
  const openPage = useNotePanelStore((state) => state.open);
  const close = useNotePanelStore((state) => state.close);

  // The viewer makes room while the page is open.
  useEffect(() => {
    document.body.classList.toggle("file-note-open", open);
    return () => document.body.classList.remove("file-note-open");
  }, [open]);
  // Leaving the file closes its page.
  useEffect(() => close, [close, fileRef]);

  if (!page) return null;
  return createPortal(
    open ? (
      <NotePanel />
    ) : (
      <button type="button" className="file-note-button" onClick={() => openPage(page.id)} aria-label={`Open the page ${page.title}`} title={page.title}>
        <FileText size={18} aria-hidden="true" />
        Notes
      </button>
    ),
    document.body,
  );
}
