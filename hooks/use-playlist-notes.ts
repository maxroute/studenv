"use client";

import useSWR from "swr";
import { generateBlockId } from "@/lib/notes/block-ids";
import { createEmptyNoteDoc } from "@/lib/notes/note-format";

/**
 * Each video of a playlist keeps its own page, inside the playlist's page. A
 * page belongs to a video by the plain link to it at its top, so renaming or
 * moving words around keeps the two together.
 */

async function getData(url: string) {
  const response = await fetch(url);
  const json = await response.json().catch(() => null);
  if (!response.ok || !json?.ok) throw new Error("Not available");
  return json.data;
}

const videoLink = (videoId: string) => `https://youtu.be/${videoId}`;

async function pagesByVideo([, parentId, videoIds]: [string, string, string]): Promise<Record<string, string>> {
  const pages: Array<{ id: string; parentId?: string | null }> = await getData("/api/notes");
  const found: Record<string, string> = {};
  const wanted = videoIds.split(",").filter(Boolean);
  await Promise.all(
    pages
      .filter((page) => page.parentId === parentId)
      .map(async (page) => {
        const text = JSON.stringify((await getData(`/api/notes/${page.id}`)).doc);
        const video = wanted.find((id) => text.includes(`"${videoLink(id)}"`));
        if (video) found[video] ??= page.id;
      }),
  );
  return found;
}

/** The pages of a playlist's videos, by video id. */
export function usePlaylistNotes(parentId: string | null, videoIds: readonly string[]) {
  return useSWR(parentId && videoIds.length ? ["playlist-notes", parentId, videoIds.join(",")] : null, pagesByVideo, { revalidateOnFocus: false });
}

/** A new page for one video of a playlist, named after it, with anything given already written in it. */
export async function createVideoPage(parentId: string, video: { id: string; title: string }, blocks: unknown[] = []): Promise<string> {
  const link = { type: "text", text: `▶ ${video.title}`, marks: [{ type: "link", attrs: { href: videoLink(video.id) } }] };
  const content = [{ type: "paragraph", attrs: { id: generateBlockId() }, content: [link] }, ...blocks, { type: "paragraph", attrs: { id: generateBlockId() } }];
  const response = await fetch("/api/notes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: video.title.slice(0, 300), parentId, doc: { ...createEmptyNoteDoc(), doc: { type: "doc", content } } }),
  });
  const json = await response.json().catch(() => null);
  if (!response.ok || typeof json?.data?.id !== "string") throw new Error(json?.error ?? "The page could not be created.");
  return json.data.id;
}
