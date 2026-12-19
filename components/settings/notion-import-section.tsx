"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { Button } from "@/components/ui/button";
import { apiFetcher } from "@/lib/client/fetcher";
import { askConfirm } from "@/components/notes/note-dialogs";
import "@/components/notes/note-dialogs.css";
import styles from "./notion-import-section.module.css";
import { batchImport, type ImportBatch } from "@/lib/notes/obsidian-import";
import { planNotionImport, type NotionFile, type NotionPlan } from "@/lib/notes/notion-import";
import { listZipDeep, ZipError } from "@/lib/notes/zip-reader";

/** Bigger pages and tables are not read: they could not fit in one page anyway. */
const MAX_PAGE_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TABLE_FILE_BYTES = 8 * 1024 * 1024;
const MAX_TRIES = 5;
/** Left-out pages listed by name in the summary. */
const LIST_LIMIT = 10;

type Room = { itemsUsed: number; itemLimit: number | null };
type BatchResult = { created: number; skipped: number; notImported: number; limitReached: boolean };
type LeftOut = { title: string; pages: number };

type Done = {
  state: "done";
  imported: number;
  topLevel: number;
  databases: number;
  collectionTitle: string;
  collectionId: string;
  tooLarge: number;
  skippedFiles: number;
  leftOut: LeftOut[];
};

type Progress =
  | { state: "idle" }
  | { state: "reading" }
  | { state: "importing"; done: number; total: number }
  | { state: "failed"; done: number; total: number; message: string }
  | Done;

type Pending = {
  plan: NotionPlan;
  batches: ImportBatch[];
  next: number;
  done: number;
  skippedFiles: number;
  leftOut: LeftOut[];
};

/** A file of the export, by its path inside it, read only when needed. */
type Source = { path: string; size: number; text: () => Promise<string> };

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
const isPage = (path: string) => /\.md$/i.test(path);
const PROPERTY_BATCH = 150;
const isTable = (path: string) => /\.csv$/i.test(path);
const hidden = (path: string) => path.split("/").some((part) => part.startsWith(".") || part === "__MACOSX");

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

/** Adds each imported database's columns and values as properties; false if any batch failed (the import itself stands). */
async function applyProperties(databases: NotionPlan["properties"], imported: ReadonlySet<string>): Promise<boolean> {
  let ok = true;
  for (const database of databases) {
    if (!imported.has(database.databaseId)) continue;
    const rows = database.rows.filter((row) => imported.has(row.id));
    for (let from = 0; from < rows.length; from += PROPERTY_BATCH) {
      try {
        await apiFetcher(`/api/notes/${database.databaseId}/properties/import`, { method: "POST", body: JSON.stringify({ columns: database.columns, rows: rows.slice(from, from + PROPERTY_BATCH) }) });
      } catch {
        ok = false;
      }
    }
  }
  return ok;
}

/** The files inside a zip, including Notion's "…-Part-1.zip" files inside it. */
async function zipSources(file: Blob): Promise<Source[]> {
  const entries = await listZipDeep(file);
  return entries.map((entry) => ({ path: entry.path, size: entry.size, text: async () => (await entry.blob()).text() }));
}

/** A picked folder's files, without the folder's own name; zips in it are opened. */
async function folderSources(files: File[]): Promise<Source[]> {
  const sources: Source[] = [];
  for (const file of files) {
    const parts = (file.webkitRelativePath || file.name).split("/");
    const path = parts.slice(parts.length > 1 ? 1 : 0).join("/");
    if (/\.zip$/i.test(path) && !hidden(path)) {
      const folder = path.split("/").slice(0, -1).join("/");
      for (const inner of await zipSources(file)) sources.push({ ...inner, path: folder ? `${folder}/${inner.path}` : inner.path });
    } else {
      sources.push({ path, size: file.size, text: () => file.text() });
    }
  }
  return sources;
}

function collectionName(): string {
  const date = new Date().toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  return `Notion import · ${date}`;
}

/** Settings ▸ Data & Import: a Notion export becomes pages, sub-pages and database tables. */
export function NotionImportSection() {
  const zipRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const pendingRef = useRef<Pending | null>(null);
  const [progress, setProgress] = useState<Progress>({ state: "idle" });
  const busy = progress.state === "reading" || progress.state === "importing";

  useEffect(() => {
    // Folder picking isn't in React's input types; the attribute works in Chrome, Safari, Edge and the desktop app.
    folderRef.current?.setAttribute("webkitdirectory", "");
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
          // The Shelf filled up while importing: the top-level pages not reached are left out, with their sub-pages.
          const rest = pending.batches.slice(pending.next).flatMap((left) => left.pages).slice(handled);
          const tops = rest.filter((page) => page.parentId === null);
          pending.leftOut.unshift(...tops.map((page) => ({ title: page.title, pages: 1 })));
          pending.next = pending.batches.length;
          break;
        }
        pending.next += 1;
        setProgress({ state: "importing", done: pending.done, total });
      }
      pendingRef.current = null;
      const imported = pending.plan.pages.slice(0, pending.done);
      // The pages exist now: each database's columns and cells become its properties.
      if (!(await applyProperties(pending.plan.properties, new Set(imported.map((page) => page.id))))) {
        toast.error("The pages were imported, but their property columns could not be added.");
      }
      setProgress({
        state: "done",
        imported: pending.done,
        topLevel: imported.filter((page) => page.parentId === null).length,
        databases: pending.plan.databases,
        collectionTitle: pending.plan.collections[0].title,
        collectionId: pending.plan.collections[0].id,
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

  const start = async (read: () => Promise<Source[]>) => {
    setProgress({ state: "reading" });
    try {
      const sources = (await read()).filter((source) => !hidden(source.path));
      const wanted = sources.filter(
        (source) => (isPage(source.path) && source.size <= MAX_PAGE_FILE_BYTES) || (isTable(source.path) && source.size <= MAX_TABLE_FILE_BYTES),
      );
      const skippedFiles = sources.length - wanted.length;
      if (!wanted.some((source) => isPage(source.path) || isTable(source.path))) {
        setProgress({ state: "idle" });
        toast.error("No Notion pages found. Export from Notion as “Markdown & CSV” and pick that .zip file.");
        return;
      }

      const room = await apiFetcher<Room>("/api/notes/import");
      const free = room.itemLimit === null ? undefined : Math.max(0, room.itemLimit - room.itemsUsed);
      if (free === 0) {
        setProgress({ state: "idle" });
        toast.error(`Your Shelf is full (${room.itemsUsed} of ${room.itemLimit} items on the free plan), so nothing can be imported.`);
        return;
      }
      const files: NotionFile[] = await Promise.all(wanted.map(async (source) => ({ path: source.path, text: await source.text() })));
      const plan = planNotionImport(collectionName(), files, { maxTopLevel: free });
      const nested = plan.pages.length - plan.topLevel;

      setProgress({ state: "idle" });
      const sure = await askConfirm({
        title: "Import this Notion export?",
        message: [
          `${plural(plan.pages.length, "page")} will be imported: ${plural(plan.topLevel, "page")} on your Shelf in a new collection “${plan.collections[0].title}”${
            nested > 0 ? `, and ${nested} nested under them as in Notion` : ""
          }.`,
          plan.databases > 0 ? `${plural(plan.databases, "database")} become${plan.databases === 1 ? "s" : ""} a page with a table of its rows.` : "",
          plan.rowsWithoutPages > 0
            ? `${plural(plan.rowsWithoutPages, "database row")} came without ${plan.rowsWithoutPages === 1 ? "its" : "their"} own page, so ${
                plan.rowsWithoutPages === 1 ? "it gets a page" : "each gets a page"
              } showing only its properties. To bring what's written inside them, export again from Notion with “Include subpages” on.`
            : "",
          plan.leftOut.length > 0
            ? `Your free plan has room for ${plural(plan.topLevel, "more item")}, so the other ${plural(plan.leftOut.length, "top-level page")} won't be imported; you'll see which.`
            : "",
          skippedFiles > 0 ? `${plural(skippedFiles, "other file")} (images, PDFs and so on) won't be imported yet.` : "",
          "Importing the same export again makes a second copy.",
        ]
          .filter(Boolean)
          .join(" "),
        confirmText: "Import",
      });
      if (!sure) return;
      pendingRef.current = {
        plan,
        batches: batchImport(plan),
        next: 0,
        done: 0,
        skippedFiles,
        leftOut: plan.leftOut.map(({ title, pages }) => ({ title, pages })),
      };
      await run();
    } catch (error) {
      setProgress({ state: "idle" });
      const message =
        error instanceof ZipError
          ? `${error.message} Unzip the export and pick its folder instead.`
          : error instanceof Error
            ? error.message
            : "Couldn't read that export.";
      toast.error(message);
    }
  };

  const onZip = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) void start(() => zipSources(file));
  };

  const onFolder = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length > 0) void start(() => folderSources(files));
  };

  return (
    <section className="panel settings-panel">
      <div className="panel-head">
        <h2>Import from Notion</h2>
        <p>
          Pages keep their sub-pages, databases become a page with a table of their rows, and links between pages still
          work. Images and other files aren&apos;t imported yet.
        </p>
      </div>

      <div className={styles.steps}>
        <p className={styles.stepsTitle}>Export from Notion (works on the free plan)</p>
        <ol>
          <li>In Notion, open the page you want to bring over. Its sub-pages come with it.</li>
          <li>
            Click <strong>•••</strong> at the top right of the page and choose <strong>Export</strong>.
          </li>
          <li>
            Set the format to <strong>Markdown &amp; CSV</strong> and turn on <strong>Include subpages</strong>.
          </li>
          <li>
            Click <strong>Export</strong>. Notion downloads a .zip file; a big export may arrive as an email link instead.
          </li>
          <li>Back here, choose that .zip. There&apos;s no need to unzip it.</li>
        </ol>
        <p className={styles.stepsHint}>
          To bring everything, export each top-level page this way, or use “Export all workspace content” in Notion&apos;s
          Settings if your workspace shows it.
        </p>
      </div>

      <input ref={zipRef} type="file" accept=".zip,application/zip" hidden onChange={onZip} />
      <input ref={folderRef} type="file" multiple hidden onChange={onFolder} />

      {progress.state === "importing" ? (
        <p className="field-hint" role="status">
          Importing… {progress.done} of {progress.total} pages. Keep this page open.
        </p>
      ) : null}
      {progress.state === "reading" ? <p className="field-hint" role="status">Reading your export…</p> : null}
      {progress.state === "failed" ? (
        <div className="settings-form-grid">
          <p className="field-full field-hint" role="alert">
            The import stopped after {progress.done} of {progress.total} pages: {progress.message} The pages already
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
          <Button type="button" variant={progress.state === "done" ? "ghost" : "primary"} disabled={busy} onClick={() => zipRef.current?.click()}>
            {progress.state === "done" ? "Import another export" : "Choose Notion export (.zip)"}
          </Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => folderRef.current?.click()}>
            Choose unzipped folder
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function ImportSummary({ done }: { done: Done }) {
  const named = done.leftOut.slice(0, LIST_LIMIT).map((page) => page.title);
  const more = done.leftOut.length - named.length;
  return (
    <div className="settings-form-grid">
      <p className="field-full field-hint" role="status">
        Imported {plural(done.imported, "page")}: {plural(done.topLevel, "page")} on your Shelf
        {done.imported > done.topLevel ? ` and ${done.imported - done.topLevel} nested under them` : ""}
        {done.databases > 0 ? `, with ${plural(done.databases, "database")} as ${done.databases === 1 ? "a table page" : "table pages"}` : ""}.
        {done.tooLarge > 0 ? ` ${plural(done.tooLarge, "page")} came in as a short explanation because they were too large.` : ""}
        {done.skippedFiles > 0 ? ` ${plural(done.skippedFiles, "other file")} skipped.` : ""}
      </p>
      {done.leftOut.length > 0 ? (
        <p className="field-full field-hint" role="alert">
          Your Shelf is full, so {plural(done.leftOut.length, "top-level page")} weren&apos;t imported: {named.join(", ")}
          {more > 0 ? ` and ${more} more` : ""}. To bring them in later, free up room or upgrade, then export just those
          pages from Notion; importing this export again would copy the pages already here.
        </p>
      ) : null}
      <div className="field-full panel-actions settings-action-row">
        <Link className="sb-button" href={`/shelf?collection=${done.collectionId}`}>
          Open “{done.collectionTitle}”
        </Link>
      </div>
    </div>
  );
}
