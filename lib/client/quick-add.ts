"use client";

import { saveLinkToShelf } from "@/components/notes/resource-actions";
import { normalizeWebAddress } from "@/components/notes/note-dialogs";
import { inferUploadAssetKind } from "@/lib/utils/media-assets";
import { uploadWorkspaceAsset } from "@/lib/utils/multipart-upload";

/**
 * Adding to the library without making a page first: each file or link gets
 * its own page (the file at the top, room for notes below), ready to open.
 */

export type QuickAddResult = { ok: true; noteId: string; title: string } | { ok: false; title: string; message: string };

async function readNoteId(response: Response | null): Promise<{ noteId?: string; error?: string }> {
  const json = await response?.json().catch(() => null);
  const noteId = json?.data?.noteId;
  return { noteId: typeof noteId === "string" ? noteId : undefined, error: typeof json?.error === "string" ? json.error : undefined };
}

/** True for files Studenv can show: PDFs, images, video and audio. */
export function canAddFile(file: File): boolean {
  return Boolean(inferUploadAssetKind(file.type, file.name));
}

/** Uploads one file and makes its page. */
export async function addFile(file: File, signal?: AbortSignal): Promise<QuickAddResult> {
  const title = file.name || "File";
  if (!canAddFile(file)) return { ok: false, title, message: "Only PDFs, images, video and audio can be added." };
  try {
    const uploaded = await uploadWorkspaceAsset(file, signal);
    const response = await fetch(`/api/assets/${encodeURIComponent(uploaded.assetId)}/page`, { method: "POST", signal }).catch(() => null);
    const { noteId, error } = await readNoteId(response);
    if (!response?.ok || !noteId) return { ok: false, title, message: error ?? "The file was uploaded, but its page could not be made." };
    return { ok: true, noteId, title };
  } catch (error) {
    return { ok: false, title, message: error instanceof Error ? error.message : "The file could not be uploaded." };
  }
}

/** A web address typed or pasted by the student, made absolute; null when it isn't one (an email address isn't). */
export function linkFrom(text: string): string | null {
  const href = normalizeWebAddress(text);
  return href && !href.startsWith("mailto:") ? href : null;
}

/** Saves a link (web page, YouTube video, online PDF) and makes its page. */
export async function addLink(href: string): Promise<QuickAddResult> {
  const saved = await saveLinkToShelf(href);
  if (!saved.ok) return { ok: false, title: href, message: saved.message };
  const response = await fetch(`/api/items/${encodeURIComponent(saved.itemId)}/page`, { method: "POST" }).catch(() => null);
  const { noteId, error } = await readNoteId(response);
  if (!response?.ok || !noteId) return { ok: false, title: href, message: error ?? "The link was saved, but its page could not be made." };
  return { ok: true, noteId, title: href };
}
