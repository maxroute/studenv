"use client";

import "./notes.css";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import useSWR from "swr";
import { FileInput, FilePlus2, FileText, BookOpen } from "lucide-react";
import { RanganLogo } from "@/components/rangan/rangan-launcher";
import toast from "react-hot-toast";
import { useRanganStore } from "@/hooks/use-rangan-store";
import { addFileToChosenPage, createPageForFile } from "@/lib/client/add-file-to-page";
import { itemPdfAssetId } from "@/lib/client/pdf-asset";
import { useNotePanelStore } from "@/hooks/use-note-panel-store";
import { NotePanel } from "./note-panel";

type FileUse = { ref: string; title: string; kind: string; usedIn: Array<{ type: "page" | "board"; id: string; title: string }> };

async function listFiles(url: string): Promise<FileUse[]> {
  const response = await fetch(url);
  const json = await response.json().catch(() => null);
  if (!response.ok || !json?.ok) throw new Error("Not available");
  return json.data;
}

/** The stored file behind a viewer's reference, with a video's transcript fetched; null when there is none. */
async function readableAsset(fileRef: string, kind: string): Promise<string | null> {
  const [type, id] = fileRef.split(":");
  const assetId = type === "asset" ? id : await itemPdfAssetId(id);
  if (assetId && kind === "video") await fetch(`/api/assets/${encodeURIComponent(assetId)}/transcript`, { method: "POST" }).catch(() => null);
  return assetId ?? null;
}

/**
 * In a file viewer, one Study button: Rangan, looking at this file only, and
 * the file's page beside it when it has one.
 */
export function FileNote({ fileRef, title, notes = true }: { fileRef: string; /** For a PDF the Library lists under its saved item. */ title?: string; notes?: boolean }) {
  const { data, mutate } = useSWR("/api/library/files", listFiles);
  const listed = data?.find((entry) => entry.ref === fileRef);
  const file: FileUse | undefined = listed ?? (data && title ? { ref: fileRef, title, kind: "pdf", usedIn: [] } : undefined);
  const page = notes ? file?.usedIn.find((use) => use.type === "page") : undefined;
  const readable = file?.kind === "pdf" || file?.kind === "video";
  const open = useNotePanelStore((state) => state.noteId !== null);
  const openPage = useNotePanelStore((state) => state.open);
  const close = useNotePanelStore((state) => state.close);
  const [preparing, setPreparing] = useState(false);

  // The viewer makes room while the page is open.
  useEffect(() => {
    document.body.classList.toggle("file-note-open", open);
    return () => document.body.classList.remove("file-note-open");
  }, [open]);
  // Leaving the file closes its page, and Rangan stops looking at it.
  useEffect(
    () => () => {
      close();
      useRanganStore.getState().setFile(null);
    },
    [close, fileRef],
  );

  async function askRangan(title: string, kind: string) {
    setPreparing(true);
    const assetId = await readableAsset(fileRef, kind);
    setPreparing(false);
    if (!assetId) {
      toast.error("Rangan can't read this file yet.");
      return;
    }
    const store = useRanganStore.getState();
    store.setFile({ ref: `asset:${assetId}`, title });
    store.openPanel();
  }

  async function putOnPage(work: () => Promise<unknown>) {
    try {
      await work();
      await mutate();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That didn't work. Please try again.");
    }
  }

  // A Library file on no page can get one, or join one.
  const loose = notes && listed && !page;
  if (!file || (!page && !readable && !loose)) return null;
  return createPortal(
    open ? (
      <NotePanel />
    ) : (
      // One button, so the file's own controls stay clear; the choices open above it.
      <details
        className="file-actions"
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest(".file-actions-list button")) event.currentTarget.open = false;
        }}
      >
        <summary className="file-note-button">
          <BookOpen size={18} aria-hidden="true" />
          {preparing ? "Reading…" : "Study"}
        </summary>
        <div className="file-actions-list">
          {readable ? (
            <button type="button" className="file-note-button" disabled={preparing} onClick={() => void askRangan(file.title, file.kind)}>
              <RanganLogo size={18} />
              Ask Rangan
            </button>
          ) : null}
          {loose ? (
            <>
              <button type="button" className="file-note-button" onClick={() => void putOnPage(() => createPageForFile(fileRef))}>
                <FilePlus2 size={18} aria-hidden="true" />
                New page for notes
              </button>
              <button type="button" className="file-note-button" onClick={() => void putOnPage(() => addFileToChosenPage(fileRef))}>
                <FileInput size={18} aria-hidden="true" />
                Add to a page…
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
