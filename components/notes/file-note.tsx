"use client";

import "./notes.css";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import useSWR from "swr";
import { AlignLeft, FileText, Layers, Sparkles } from "lucide-react";
import { useRanganStore } from "@/hooks/use-rangan-store";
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
export function FileNote({ fileRef }: { fileRef: string }) {
  const { data } = useSWR("/api/library/files", listFiles);
  const file = data?.find((entry) => entry.ref === fileRef);
  const page = file?.usedIn.find((use) => use.type === "page");
  // Summaries and quizzes need a file's text: PDFs and videos with a transcript.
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

  /** Opens Rangan beside the file, so the student never leaves it. */
  function rangan(question?: string) {
    const store = useRanganStore.getState();
    store.openPanel();
    if (question) void store.ask(question);
  }

  if (!file) return null;
  return createPortal(
    open ? (
      <NotePanel />
    ) : (
      // One button, so the file's own controls stay clear; the choices open above it.
      <details className="file-actions" onClick={(event) => {
        if (event.target instanceof Element && event.target.closest(".file-actions-list button")) event.currentTarget.open = false;
      }}>
        <summary className="file-note-button">
          <Sparkles size={18} aria-hidden="true" />
          Study
        </summary>
        <div className="file-actions-list">
        <button type="button" className="file-note-button" onClick={() => rangan()}>
          <Sparkles size={18} aria-hidden="true" />
          Ask Rangan
        </button>
        {studyable ? (
          <>
            <button type="button" className="file-note-button" onClick={() => rangan(`Summarise "${file.title}" from my library.`)}>
              <AlignLeft size={18} aria-hidden="true" />
              Summary
            </button>
            <button type="button" className="file-note-button" onClick={() => rangan(`Quiz me on "${file.title}" from my library.`)}>
              <Layers size={18} aria-hidden="true" />
              Quiz me
            </button>
          </>
        ) : null}
        {page ? (
          <button type="button" className="file-note-button" onClick={() => openPage(page.id)} aria-label={`Open the page ${page.title}`} title={page.title}>
            <FileText size={18} aria-hidden="true" />
            Notes
          </button>
        ) : null}
        </div>
      </details>
    ),
    document.body,
  );
}
