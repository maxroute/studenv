"use client";

import { useEffect, useRef, useState } from "react";
import useSWR from "swr";
import { usePlaybackStore } from "@/hooks/usePlaybackStore";
import { parseNoteDoc } from "@/lib/notes/note-format";
import { noteDocToPlainText } from "@/lib/notes/plain-text";
import { getClientPdfJs } from "@/lib/utils/pdf";
import { getYouTubePlaybackSource } from "@/lib/utils/youtube";
import styles from "./home.module.css";

/**
 * What a "Jump back in" card shows: the thing itself. A video's picture, a PDF's
 * first page, a link's own preview image, or the opening words of a page or
 * board. Only when there is nothing to show does it fall back to a letter.
 */

export type PreviewSource =
  | { type: "page"; id: string }
  | { type: "board"; id: string }
  | { type: "item"; id: string; itemType: string; url: string | null; excerpt: string | null };

type Preview = { kind: "image"; src: string } | { kind: "pdf"; assetId: string } | { kind: "text"; text: string } | { kind: "none" };

const NONE: Preview = { kind: "none" };

async function json(url: string, init?: RequestInit): Promise<any> {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw new Error("Not available");
  return "data" in body && "ok" in body ? body.data : body;
}

const picture = (videoId: string): Preview => ({ kind: "image", src: `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/mqdefault.jpg` });
const words = (text: string): Preview => (text.trim() ? { kind: "text", text: text.trim().slice(0, 220) } : NONE);

async function ofItem(source: Extract<PreviewSource, { type: "item" }>, playlistVideo: string | null): Promise<Preview> {
  const youtube = source.url ? getYouTubePlaybackSource(source.url) : null;
  const videoId = youtube?.videoId ?? playlistVideo ?? /youtu\.be\/([A-Za-z0-9_-]{11})/.exec(source.url ?? "")?.[1];
  if (videoId) return picture(videoId);
  if (source.url && /\.(png|jpe?g|gif|webp|avif)(\?|#|$)/i.test(source.url)) return { kind: "image", src: source.url };
  const asset = await json(`/api/items/${encodeURIComponent(source.id)}/asset`, { method: "POST" }).catch(() => null);
  if (source.itemType === "pdf") return asset?.assetId ? { kind: "pdf", assetId: asset.assetId } : NONE;
  const found = asset?.assetId ? await json(`/api/assets/${encodeURIComponent(asset.assetId)}/preview`).catch(() => null) : null;
  if (typeof found?.image === "string" && found.image.startsWith("https://")) return { kind: "image", src: found.image };
  return words(found?.description ?? source.excerpt ?? "");
}

/** A page shows the first file or video on it, or else how it begins. */
async function ofPage(id: string): Promise<Preview> {
  const note = await json(`/api/notes/${encodeURIComponent(id)}`);
  const raw = JSON.stringify(note.doc);
  const video = /youtu\.be\/([A-Za-z0-9_-]{11})/.exec(raw)?.[1];
  const ref = /"ref":"(item|asset):([A-Za-z0-9_-]+)"/.exec(raw);
  if (ref?.[1] === "item") {
    const item = await json(`/api/items/${ref[2]}`).catch(() => null);
    if (item) {
      const first = usePlaybackStore.getState().progressByItemId[ref[2]]?.playlist?.videoIds?.[0] ?? null;
      const preview = await ofItem({ type: "item", id: ref[2], itemType: item.type, url: item.url ?? null, excerpt: item.excerpt ?? null }, first).catch(() => NONE);
      if (preview.kind === "image" || preview.kind === "pdf") return preview;
    }
  } else if (ref) {
    const asset = await json(`/api/assets/${ref[2]}`).catch(() => null);
    if (asset?.kind === "pdf") return { kind: "pdf", assetId: ref[2] };
    if (asset?.kind === "image" && asset.contentUrl) return { kind: "image", src: asset.contentUrl };
    const youtube = asset?.contentUrl ? getYouTubePlaybackSource(asset.contentUrl)?.videoId : null;
    if (youtube) return picture(youtube);
  }
  if (video) return picture(video);
  return words(noteDocToPlainText(parseNoteDoc(note.doc).envelope.doc));
}

/** A board shows the words on it. */
async function ofBoard(id: string): Promise<Preview> {
  const board = await json(`/api/workspace/${encodeURIComponent(id)}`);
  const found: string[] = [];
  const walk = (value: unknown, key: string) => {
    if (found.length >= 8) return;
    if (typeof value === "string") {
      if ((key === "text" || key === "label") && value.trim()) found.push(value.trim());
      else if (/json$/i.test(key)) {
        try {
          walk(JSON.parse(value), "");
        } catch {
          // Not JSON after all.
        }
      }
    } else if (value && typeof value === "object") {
      for (const [name, inner] of Object.entries(value)) walk(inner, name);
    }
  };
  walk(board, "");
  return words(found.join("  ·  "));
}

/** The first page of a PDF, fetched in pieces so a large book isn't downloaded for a thumbnail. */
function PdfThumb({ assetId, fallback }: { assetId: string; fallback: React.ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    let task: { destroy: () => unknown } | null = null;
    void (async () => {
      const pdfjs = await getClientPdfJs();
      const loading = pdfjs.getDocument({ url: `/api/assets/${encodeURIComponent(assetId)}/content`, disableAutoFetch: true, disableStream: true, rangeChunkSize: 256 * 1024 });
      task = loading;
      const page = await (await loading.promise).getPage(1);
      if (!active || !canvas.current) return;
      const viewport = page.getViewport({ scale: 400 / page.getViewport({ scale: 1 }).width });
      canvas.current.width = viewport.width;
      canvas.current.height = viewport.height;
      await page.render({ canvasContext: canvas.current.getContext("2d"), viewport }).promise;
    })().catch(() => active && setFailed(true));
    return () => {
      active = false;
      void task?.destroy();
    };
  }, [assetId]);
  return failed ? <>{fallback}</> : <canvas ref={canvas} />;
}

export function CardPreview({ source, title }: { source: PreviewSource; title: string }) {
  // A playlist has no picture of its own: its first video's stands in.
  const playlistVideo = usePlaybackStore((state) => (source.type === "item" ? state.progressByItemId[source.id]?.playlist?.videoIds?.[0] ?? null : null));
  const { data } = useSWR(
    ["card-preview", source.type, source.id, playlistVideo],
    () => (source.type === "page" ? ofPage(source.id) : source.type === "board" ? ofBoard(source.id) : ofItem(source, playlistVideo)),
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );
  const [broken, setBroken] = useState(false);
  const letter = <em>{Array.from(title.trim())[0]?.toUpperCase() ?? "·"}</em>;

  if (data?.kind === "image" && !broken) {
    // eslint-disable-next-line @next/next/no-img-element -- remote and signed addresses next/image cannot optimise
    return <img src={data.src} alt="" loading="lazy" onError={() => setBroken(true)} />;
  }
  if (data?.kind === "pdf") return <PdfThumb assetId={data.assetId} fallback={letter} />;
  if (data?.kind === "text") return <span className={styles.paper}>{data.text}</span>;
  return letter;
}
