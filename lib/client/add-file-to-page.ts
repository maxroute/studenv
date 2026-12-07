"use client";

import { pickOne } from "@/components/notes/note-dialogs";
import { generateBlockId } from "@/lib/notes/block-ids";

async function data(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const json = await response.json().catch(() => null);
  if (!response.ok || !json?.ok) throw new Error(typeof json?.error === "string" ? json.error : "That didn't work. Please try again.");
  return json.data;
}

/** A new page of its own for a Library file (`item:<id>` or `asset:<id>`), with the file at its top. */
export async function createPageForFile(fileRef: string): Promise<void> {
  const [type, id] = fileRef.split(":");
  await data(`/api/${type === "item" ? "items" : "assets"}/${encodeURIComponent(id)}/page`, { method: "POST" });
}

/**
 * Puts a Library file at the end of a page the student picks. False when they
 * cancel. A newer save of that page elsewhere is never overwritten.
 */
export async function addFileToChosenPage(fileRef: string): Promise<boolean> {
  const pages: Array<{ id: string; title: string }> = await data("/api/notes");
  const noteId = await pickOne({
    title: "Add to which page?",
    placeholder: "Search pages",
    emptyText: "No page matches.",
    entries: pages.map((page) => ({ value: page.id, title: page.title || "Untitled" })),
  });
  if (!noteId) return false;
  const url = `/api/notes/${encodeURIComponent(noteId)}`;
  const note = await data(url);
  const block = { type: "embed", attrs: { id: generateBlockId(), ref: fileRef } };
  await data(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: note.title, baseVersion: note.version, doc: { ...note.doc, doc: { ...note.doc.doc, content: [...note.doc.doc.content, block] } } }),
  });
  return true;
}
