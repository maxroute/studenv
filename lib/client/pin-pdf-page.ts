"use client";

import { generateBlockId } from "@/lib/notes/block-ids";

/**
 * Adds a PDF page to the end of a page, for pinning from the Library, where
 * that page's editor isn't open. A newer save elsewhere is never overwritten.
 */
export async function pinPdfPage(noteId: string, pin: { assetId: string; page: number; title: string }): Promise<void> {
  const url = `/api/notes/${encodeURIComponent(noteId)}`;
  const read = await fetch(url);
  const note = (await read.json().catch(() => null))?.data;
  const content = note?.doc?.doc?.content;
  if (!read.ok || !Array.isArray(content)) throw new Error("The page could not be opened.");
  const block = { type: "pdfPage", attrs: { id: generateBlockId(), assetId: pin.assetId, page: pin.page, title: pin.title, strokes: [] } };
  const saved = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: note.title, baseVersion: note.version, doc: { ...note.doc, doc: { ...note.doc.doc, content: [...content, block] } } }),
  });
  if (!saved.ok) throw new Error("The page changed elsewhere. Please try pinning again.");
}
