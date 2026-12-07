"use client";

import "./notes.css";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import useSWR from "swr";
import { useRouter } from "next/navigation";
import { FileText, Layers } from "lucide-react";
import { useNotePanelStore } from "@/hooks/use-note-panel-store";
import { NotePanel } from "./note-panel";

type FileUse = { ref: string; title: string; kind: string; usedIn: Array<{ type: "page" | "board"; id: string; title: string }> };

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
export function FileNote({ fileRef, onLeave }: { fileRef: string; onLeave?: () => void }) {
  const { data } = useSWR("/api/library/files", listFiles);
  const router = useRouter();
  const file = data?.find((entry) => entry.ref === fileRef);
  const page = file?.usedIn.find((use) => use.type === "page");
  // Quizzes and flashcards are made from a file's text: PDFs and videos with a transcript.
  const studyable = file?.kind === "pdf" || file?.kind === "video";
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

  function study() {
    if (!file) return;
    onLeave?.();
    router.push(`/flashcards?${new URLSearchParams({ make: fileRef, q: file.title })}`);
  }

  if (!page && !studyable) return null;
  return createPortal(
    open ? (
      <NotePanel />
    ) : (
      <div className="file-actions">
        {studyable ? (
          <button type="button" className="file-note-button" onClick={study} title="Quiz or flashcards from this file">
            <Layers size={18} aria-hidden="true" />
            Quiz me
          </button>
        ) : null}
        {page ? (
          <button type="button" className="file-note-button" onClick={() => openPage(page.id)} aria-label={`Open the page ${page.title}`} title={page.title}>
            <FileText size={18} aria-hidden="true" />
            Notes
          </button>
        ) : null}
      </div>
    ),
    document.body,
  );
}
