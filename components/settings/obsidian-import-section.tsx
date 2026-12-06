"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { Button } from "@/components/ui/button";
import { apiFetcher } from "@/lib/client/fetcher";
import { askConfirm } from "@/components/notes/note-dialogs";
import "@/components/notes/note-dialogs.css";
import { batchImport, planObsidianImport, vaultNotes, type ImportBatch, type ImportPlan } from "@/lib/notes/obsidian-import";

/** Bigger Markdown files are not read: they could not fit in one page anyway. */
const MAX_NOTE_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TRIES = 5;
/** Left-out notes listed by name in the summary. */
const LIST_LIMIT = 10;

type Room = { itemsUsed: number; itemLimit: number | null };
type BatchResult = { created: number; skipped: number; notImported: number; limitReached: boolean };

type Done = {
  state: "done";
  imported: number;
  collections: number;
  vaultName: string;
  vaultCollectionId: string;
  tooLarge: number;
  skippedFiles: number;
  /** Notes left out because the Shelf was full. */
  leftOut: string[];
};

type Progress =
  | { state: "idle" }
  | { state: "reading" }
  | { state: "importing"; done: number; total: number }
  | { state: "failed"; done: number; total: number; message: string }
  | Done;

type Pending = {
  plan: ImportPlan;
  batches: ImportBatch[];
  next: number;
  done: number;
  vaultName: string;
  skippedFiles: number;
  leftOut: string[];
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
const noteName = (path: string) => (path.split("/").pop() ?? path).replace(/\.md$/i, "");

function statusOf(error: unknown): number | null {
  if (!error || typeof error !== "object" || !("status" in error)) return null;
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" ? status : null;
}

async function sendBatch(batch: ImportBatch) {
  const body = JSON.stringify({
    pages: batch.pages.map(({ id, parentId, title, doc, collectionIds }) => ({ id, parentId, title, doc, collectionIds })),
    collections: batch.collections,
  });
  for (let attempt = 1; ; attempt++) {
    try {
      return await apiFetcher<BatchResult>("/api/notes/import", { method: "POST", body });
    } catch (error) {
      const status = statusOf(error);
      // Too many requests, or the server or connection briefly failing: wait and send the same batch again.
      const retry = status === 429 || status === null || status >= 500;
      if (!retry || attempt >= MAX_TRIES) throw error;
      await wait(status === 429 ? 20_000 : 2_000 * attempt);
    }
  }
}

/** Settings ▸ Data & Import: notes become Shelf pages, folders become collections. */
export function ObsidianImportSection() {
  const inputRef = useRef<HTMLInputElement>(null);
  const pendingRef = useRef<Pending | null>(null);
  const [progress, setProgress] = useState<Progress>({ state: "idle" });
  const busy = progress.state === "reading" || progress.state === "importing";

  useEffect(() => {
    // Folder picking isn't in React's input types; the attribute works in Chrome, Safari, Edge and the desktop app.
    inputRef.current?.setAttribute("webkitdirectory", "");
  }, []);

  const run = async () => {
    const pending = pendingRef.current;
    if (!pending) return;
    const total = pending.plan.pages.length;
    setProgress({ state: "importing", done: pending.done, total });
    try {
      while (pending.next < pending.batches.length) {
        const batch = pending.batches[pending.next];
        const result = await sendBatch(batch);
        const handled = batch.pages.length - result.notImported;
        pending.done += handled;
        if (result.limitReached) {
          // The Shelf filled up while importing: the rest is left out.
          const rest = pending.batches.slice(pending.next).flatMap((left) => left.pages).slice(handled);
          pending.leftOut.unshift(...rest.map((page) => page.source));
          pending.next = pending.batches.length;
          break;
        }
        pending.next += 1;
        setProgress({ state: "importing", done: pending.done, total });
      }
      pendingRef.current = null;
      const used = new Set(pending.plan.pages.slice(0, pending.done).flatMap((page) => page.collectionIds));
      setProgress({
        state: "done",
        imported: pending.done,
        collections: used.size,
        vaultName: pending.vaultName,
        vaultCollectionId: pending.plan.collections[0].id,
        tooLarge: pending.plan.tooLarge.length,
        skippedFiles: pending.skippedFiles,
        leftOut: pending.leftOut,
      });
    } catch (error) {
      setProgress({
        state: "failed",
        done: pending.done,
        total,
        message: error instanceof Error ? error.message : "The import stopped.",
      });
    }
  };

  const onPick = async (event: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (picked.length === 0) return;
    setProgress({ state: "reading" });
    try {
      // webkitRelativePath is "Vault/Folder/Note.md": the first part is the vault's name.
      const withPaths = picked.map((file) => {
        const parts = (file.webkitRelativePath || file.name).split("/");
        return { file, vaultName: parts.length > 1 ? parts[0] : "Obsidian vault", path: parts.slice(parts.length > 1 ? 1 : 0).join("/") };
      });
      const vaultName = withPaths[0].vaultName;
      const byPath = new Map(withPaths.map((entry) => [entry.path, entry]));
      const visible = withPaths.filter(({ path }) => !path.split("/").some((part) => part.startsWith(".")));
      // vaultNotes gives the notes in vault order, which decides what fits.
      const notes = vaultNotes(visible.map(({ path }) => ({ path, text: "" }))).filter(
        (note) => (byPath.get(note.path)?.file.size ?? 0) <= MAX_NOTE_FILE_BYTES,
      );
      const skippedFiles = visible.length - notes.length;
      if (notes.length === 0) {
        setProgress({ state: "idle" });
        toast.error("No Markdown notes found in that folder. Pick your Obsidian vault's folder.");
        return;
      }

      const room = await apiFetcher<Room>("/api/notes/import");
      const free = room.itemLimit === null ? notes.length : Math.max(0, room.itemLimit - room.itemsUsed);
      if (free === 0) {
        setProgress({ state: "idle" });
        toast.error(`Your Shelf is full (${room.itemsUsed} of ${room.itemLimit} items on the free plan), so no notes can be imported.`);
        return;
      }
      const fitting = notes.slice(0, free);
      const leftOut = notes.slice(free).map((note) => note.path);
      const files = await Promise.all(
        fitting.map(async ({ path }) => ({ path, text: (await byPath.get(path)?.file.text()) ?? "" })),
      );
      const plan = planObsidianImport(vaultName, files);
      const folders = plan.collections.length - 1;

      setProgress({ state: "idle" });
      const sure = await askConfirm({
        title: `Import “${vaultName}”?`,
        message: [
          `${plural(files.length, "note")} become pages on your Shelf, all in a new collection “${vaultName}”${
            folders > 0 ? `, and each folder becomes its own collection (${plural(folders, "folder")})` : ""
          }.`,
          leftOut.length > 0
            ? `Your free plan has room for ${plural(free, "more item")}, so the other ${plural(leftOut.length, "note")} won't be imported; you'll see which.`
            : "",
          skippedFiles > 0 ? `${plural(skippedFiles, "other file")} (images, PDFs and so on) won't be imported yet.` : "",
          "Importing the same vault again makes a second copy.",
        ]
          .filter(Boolean)
          .join(" "),
        confirmText: "Import",
      });
      if (!sure) return;
      pendingRef.current = { plan, batches: batchImport(plan), next: 0, done: 0, vaultName, skippedFiles, leftOut };
      await run();
    } catch (error) {
      setProgress({ state: "idle" });
      toast.error(error instanceof Error ? error.message : "Couldn't read that folder.");
    }
  };

  return (
    <section className="panel settings-panel">
      <div className="panel-head">
        <h2>Import from Obsidian</h2>
        <p>
          Pick your vault&apos;s folder. Notes become pages on your Shelf, folders become collections, and [[links]]
          between notes become page links. Images and other attachments aren&apos;t imported yet.
        </p>
      </div>

      <input ref={inputRef} type="file" multiple hidden onChange={(event) => void onPick(event)} />

      {progress.state === "importing" ? (
        <p className="field-hint" role="status">
          Importing… {progress.done} of {progress.total} notes. Keep this page open.
        </p>
      ) : null}
      {progress.state === "reading" ? <p className="field-hint" role="status">Reading your vault…</p> : null}
      {progress.state === "failed" ? (
        <div className="settings-form-grid">
          <p className="field-full field-hint" role="alert">
            The import stopped after {progress.done} of {progress.total} notes: {progress.message} The notes already
            imported are kept. Try again to continue where it stopped.
          </p>
          <div className="field-full panel-actions settings-action-row">
            <Button type="button" onClick={() => void run()}>
              Try again
            </Button>
          </div>
        </div>
      ) : null}
      {progress.state === "done" ? <ImportSummary done={progress} /> : null}

      {progress.state !== "failed" ? (
        <div className="panel-actions settings-action-row">
          <Button type="button" variant={progress.state === "done" ? "ghost" : "primary"} disabled={busy} onClick={() => inputRef.current?.click()}>
            {progress.state === "done" ? "Import another vault" : "Import Obsidian vault"}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function ImportSummary({ done }: { done: Done }) {
  const named = done.leftOut.slice(0, LIST_LIMIT).map(noteName);
  const more = done.leftOut.length - named.length;
  return (
    <div className="settings-form-grid">
      <p className="field-full field-hint" role="status">
        Imported “{done.vaultName}”: {plural(done.imported, "note")} in {plural(done.collections, "collection")}.
        {done.tooLarge > 0 ? ` ${plural(done.tooLarge, "note")} came in as a short explanation because they were too large.` : ""}
        {done.skippedFiles > 0 ? ` ${plural(done.skippedFiles, "other file")} skipped.` : ""}
      </p>
      {done.leftOut.length > 0 ? (
        <p className="field-full field-hint" role="alert">
          Your Shelf is full, so {plural(done.leftOut.length, "note")} weren&apos;t imported: {named.join(", ")}
          {more > 0 ? ` and ${more} more` : ""}. To bring them in later, free up room or upgrade, then add them from
          Obsidian; importing the whole vault again would copy the notes already here.
        </p>
      ) : null}
      <div className="field-full panel-actions settings-action-row">
        <Link className="sb-button" href={`/shelf?collection=${done.vaultCollectionId}`}>
          Open “{done.vaultName}”
        </Link>
      </div>
    </div>
  );
}
