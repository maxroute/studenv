"use client";

import "@/components/notes/notes.css";

import { useEffect, useState, type MouseEvent } from "react";
import { usePathname } from "next/navigation";
import useSWR from "swr";
import toast from "react-hot-toast";
import { FileInput, FilePlus2, Pin } from "lucide-react";
import { RanganLogo } from "@/components/rangan/rangan-launcher";
import { NoteView, type NoteListEntry } from "@/components/notes/notes-app";
import { addFileToChosenPage, createPageForFile } from "@/lib/client/add-file-to-page";
import { useBorrowedNote } from "@/hooks/use-borrowed-note";
import { useOpenPage } from "@/hooks/use-open-page";
import { useRanganStore } from "@/hooks/use-rangan-store";
import { createVideoPage, usePlaylistNotes } from "@/hooks/use-playlist-notes";
import { itemPdfAssetId } from "@/lib/client/pdf-asset";

type FileUse = { ref: string; title: string; usedIn: Array<{ type: "page" | "board"; id: string }> };

async function getData<T>(url: string): Promise<T> {
  const response = await fetch(url);
  const json = await response.json().catch(() => null);
  if (!response.ok || !json?.ok) throw new Error("Not available");
  return json.data;
}

const clock = (seconds: number) => {
  const whole = Math.max(0, Math.floor(seconds));
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = String(whole % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
};

/** The moment a pinned link points at in this video, or null for any other link. */
function momentIn(href: string, videoId: string): number | null {
  try {
    const url = new URL(href);
    const time = url.searchParams.get("t");
    return url.hostname === "youtu.be" && url.pathname === `/${videoId}` && time && /^\d+$/.test(time) ? Number(time) : null;
  } catch {
    return null;
  }
}

type Props = {
  /** `item:<id>` or `asset:<id>`, as the Library lists the video. */
  fileRef: string;
  videoId: string | null;
  currentTime: number;
  onSeek: (seconds: number) => void;
  /** In a playlist: the video playing, which has its own page, and the list's ids. */
  video?: { id: string; title: string } | null;
  playlistIds?: readonly string[];
};

/**
 * The video's own page, beside it: write while watching, pin the moment being
 * watched (tap it later to jump back), and ask Rangan about this video.
 */
export function PlayerNotes({ fileRef, videoId, currentTime, onSeek, video = null, playlistIds = [] }: Props) {
  const files = useSWR<FileUse[]>("/api/library/files", getData);
  const file = files.data?.find((entry) => entry.ref === fileRef);
  const filePageId = file?.usedIn.find((use) => use.type === "page")?.id ?? null;
  // A playlist's page holds one page per video; the notes follow the video playing.
  const videoPages = usePlaylistNotes(video ? filePageId : null, playlistIds);
  const noteId = video ? videoPages.data?.[video.id] ?? null : filePageId;
  const notes = useSWR<NoteListEntry[]>(noteId ? "/api/notes" : null, getData);
  const [busy, setBusy] = useState(false);
  // Opened from this very page: it is saved, then steps aside while the player
  // edits it, so the notes are here and there is still only one editor.
  const behind = usePathname() === `/notes/${noteId}`;
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!noteId) return;
    if (!behind) {
      setReady(true);
      return;
    }
    let active = true;
    const open = useOpenPage.getState().page;
    void Promise.resolve(open?.noteId === noteId ? open.saveNow() : undefined).finally(() => {
      if (!active) return;
      useBorrowedNote.setState({ noteId });
      setReady(true);
    });
    return () => {
      active = false;
      setReady(false);
      useBorrowedNote.setState({ noteId: null });
    };
  }, [behind, noteId]);
  const [type, id] = fileRef.split(":");

  // Leaving the video, Rangan stops looking at it.
  useEffect(() => () => useRanganStore.getState().setFile(null), [fileRef]);

  async function putOnPage(work: () => Promise<unknown>) {
    setBusy(true);
    try {
      await work();
      await files.mutate();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That didn't work. Please try again.");
    }
    setBusy(false);
  }

  async function askRangan(title: string) {
    setBusy(true);
    const assetId = type === "asset" ? id : await itemPdfAssetId(id);
    if (assetId) await fetch(`/api/assets/${encodeURIComponent(assetId)}/transcript`, { method: "POST" }).catch(() => null);
    setBusy(false);
    if (!assetId) {
      toast.error("Rangan can't read this video yet.");
      return;
    }
    const store = useRanganStore.getState();
    store.setFile({ ref: `asset:${assetId}`, title });
    store.openPanel();
  }

  /** The first words or pin on a playlist video make its page. */
  async function startVideoPage(blocks: unknown[] = []) {
    if (!video || !filePageId) return;
    setBusy(true);
    try {
      await createVideoPage(filePageId, video, blocks);
      await videoPages.mutate();
      await notes.mutate();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The page could not be made.");
    }
    setBusy(false);
  }

  const momentBlock = (at: number) => ({
    type: "paragraph",
    content: [
      { type: "text", text: `▶ ${clock(at)}`, marks: [{ type: "link", attrs: { href: `https://youtu.be/${videoId}?t=${at}` } }] },
      { type: "text", text: " " },
    ],
  });

  function pinMoment() {
    if (video && filePageId && !noteId) {
      void startVideoPage([momentBlock(Math.floor(currentTime))]);
      return;
    }
    const page = useOpenPage.getState().page;
    if (!page || page.noteId !== noteId || !videoId || !page.editor.isEditable) {
      toast.error("The page is still opening.");
      return;
    }
    const at = Math.floor(currentTime);
    page.editor
      .chain()
      .insertContentAt(page.editor.state.doc.content.size, momentBlock(at))
      .run();
    toast.success(`${clock(at)} pinned to your notes.`);
  }

  // A pinned moment jumps the video instead of opening YouTube.
  function onClick(event: MouseEvent) {
    const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
    const at = link && videoId ? momentIn(link.getAttribute("href") ?? "", videoId) : null;
    if (at === null) return;
    event.preventDefault();
    event.stopPropagation();
    onSeek(at);
  }

  // A video that isn't saved in the Library has nowhere to keep notes.
  if (!file) return null;
  return (
    <section className="player-notes" aria-label="Notes for this video">
      <div className="player-notes-bar">
        <strong>Notes</strong>
        {(noteId || (video && filePageId)) && videoId ? (
          <button type="button" onClick={pinMoment}>
            <Pin size={14} aria-hidden="true" /> Pin {clock(currentTime)}
          </button>
        ) : null}
        {video ? null : (
          <button type="button" disabled={busy} onClick={() => void askRangan(file.title)}>
            <RanganLogo size={14} /> Ask Rangan
          </button>
        )}
      </div>
      {noteId && ready ? (
        <div
          className="player-notes-body"
          onClickCapture={onClick}
          // A click anywhere in the box starts writing at the end of the notes.
          onClick={(event) => {
            const page = useOpenPage.getState().page;
            if (page && page.noteId === noteId && event.target === event.currentTarget) page.editor.commands.focus("end");
          }}
        >
          <NoteView key={noteId} noteId={noteId} notes={notes.data ?? []} onSaved={() => void notes.mutate()} embedded />
        </div>
      ) : video && filePageId && !noteId ? (
        videoPages.data ? (
          <button type="button" className="player-notes-blank" disabled={busy} onClick={() => void startVideoPage()}>
            Write notes for “{video.title}”…
          </button>
        ) : (
          <p className="player-notes-behind">Opening your notes…</p>
        )
      ) : noteId ? (
        <p className="player-notes-behind">Opening your notes…</p>
      ) : (
        <div className="player-notes-choose">
          <p>This video isn&apos;t on a page yet.</p>
          <button type="button" className="player-notes-start" disabled={busy} onClick={() => void putOnPage(() => createPageForFile(fileRef))}>
            <FilePlus2 size={16} aria-hidden="true" /> New page
          </button>
          <button type="button" disabled={busy} onClick={() => void putOnPage(() => addFileToChosenPage(fileRef))}>
            <FileInput size={16} aria-hidden="true" /> Add to a page…
          </button>
        </div>
      )}
    </section>
  );
}
