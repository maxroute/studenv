"use client";

import { useRouter, usePathname } from "next/navigation";
import { useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import { mutate } from "swr";
import { Check, FileUp, Link2, Loader2, TriangleAlert, X } from "lucide-react";
import { addFile, addLink, linkFrom, type QuickAddResult } from "@/lib/client/quick-add";
import { useShellStore } from "./shell-store";
import styles from "./quick-add.module.css";

const ACCEPT = "application/pdf,image/*,video/*,audio/*";

type Entry = { id: number; name: string; state: "working" } | ({ id: number; name: string } & ({ state: "done"; noteId: string } | { state: "failed"; message: string }));

/** The "Add file or link" box, from New or the Library. Mounted once in the app shell. */
export function QuickAdd() {
  const open = useShellStore((state) => state.addOpen);
  const files = useShellStore((state) => state.addFiles);
  const close = useShellStore((state) => state.closeAdd);
  const pathname = usePathname();
  const first = useRef(pathname);
  // Opening a page from the box moves on; the box goes with it.
  useEffect(() => {
    if (pathname !== first.current) close();
    first.current = pathname;
  }, [pathname, close]);
  return open ? <QuickAddDialog initialFiles={files} onClose={close} /> : null;
}

function QuickAddDialog({ initialFiles, onClose }: { initialFiles: File[]; onClose: () => void }) {
  const router = useRouter();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [link, setLink] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const nextId = useRef(0);
  const started = useRef(false);

  const working = entries.some((entry) => entry.state === "working");

  // The box closes first: another screen may have its own copy of it.
  function openPage(noteId: string) {
    onClose();
    router.push(`/notes/${encodeURIComponent(noteId)}`);
  }

  async function run(name: string, task: () => Promise<QuickAddResult>, openWhenAlone: boolean) {
    const id = nextId.current++;
    setEntries((current) => [...current, { id, name, state: "working" }]);
    const result = await task();
    setEntries((current) =>
      current.map((entry) => (entry.id !== id ? entry : result.ok ? { id, name, state: "done", noteId: result.noteId } : { id, name, state: "failed", message: result.message })),
    );
    if (result.ok) {
      void mutate((key) => typeof key === "string" && (key.startsWith("/api/items") || key.startsWith("/api/notes") || key.startsWith("/api/library")));
      // One thing added on its own opens straight away.
      if (openWhenAlone) openPage(result.noteId);
    }
  }

  function addFiles(list: readonly File[]) {
    const alone = list.length === 1 && entries.length === 0;
    for (const file of list) void run(file.name || "File", () => addFile(file), alone);
  }

  // Files dropped on the Library come in with the box, once.
  const addFilesNow = useRef(addFiles);
  addFilesNow.current = addFiles;
  useEffect(() => {
    if (started.current || initialFiles.length === 0) return;
    started.current = true;
    addFilesNow.current(initialFiles);
  }, [initialFiles]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function saveLink(event: FormEvent) {
    event.preventDefault();
    const href = linkFrom(link);
    if (!href) {
      setLinkError("That doesn't look like a web address. Try something like youtube.com/watch?v=… or a page's address.");
      return;
    }
    setLinkError(null);
    setLink("");
    void run(href.replace(/^https?:\/\//, ""), () => addLink(href), entries.length === 0);
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    const dropped = Array.from(event.dataTransfer.files);
    if (dropped.length) {
      addFiles(dropped);
      return;
    }
    // A link dragged from another tab.
    const text = event.dataTransfer.getData("text/uri-list") || event.dataTransfer.getData("text/plain");
    const href = linkFrom(text.split("\n")[0] ?? "");
    if (href) void run(href.replace(/^https?:\/\//, ""), () => addLink(href), entries.length === 0);
  }

  return (
    <div className={styles.backdrop} onPointerDown={(event) => event.target === event.currentTarget && !working && onClose()}>
      <div className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="quick-add-title">
        <div className={styles.head}>
          <h2 id="quick-add-title">Add to your library</h2>
          <button type="button" className={styles.close} onClick={onClose} aria-label="Close">
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        <p className={styles.lead}>Each file or link gets its own page, with room for your notes under it.</p>

        <div
          className={`${styles.drop}${dragging ? ` ${styles.dragging}` : ""}`}
          onDragEnter={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragOver={(event) => event.preventDefault()}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
          }}
          onDrop={onDrop}
        >
          <FileUp size={26} aria-hidden="true" />
          <span>Drop PDFs, images, videos or audio here</span>
          <button type="button" className={styles.pick} onClick={() => picker.current?.click()}>
            Choose files
          </button>
          <input
            ref={picker}
            type="file"
            multiple
            accept={ACCEPT}
            hidden
            onChange={(event) => {
              const chosen = Array.from(event.target.files ?? []);
              event.target.value = "";
              if (chosen.length) addFiles(chosen);
            }}
          />
        </div>

        <form className={styles.linkRow} onSubmit={saveLink}>
          <Link2 size={17} aria-hidden="true" />
          <input
            type="text"
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            placeholder="Paste a link: YouTube, an article, an online PDF…"
            aria-label="Link to save"
            value={link}
            onChange={(event) => {
              setLink(event.target.value);
              setLinkError(null);
            }}
          />
          <button type="submit" disabled={!link.trim()}>
            Save link
          </button>
        </form>
        {linkError ? (
          <p className={styles.error} role="alert">
            {linkError}
          </p>
        ) : null}

        {entries.length ? (
          <ul className={styles.list} aria-live="polite">
            {entries.map((entry) => (
              <li key={entry.id}>
                {entry.state === "working" ? (
                  <Loader2 size={15} className={styles.spin} aria-hidden="true" />
                ) : entry.state === "done" ? (
                  <Check size={15} className={styles.ok} aria-hidden="true" />
                ) : (
                  <TriangleAlert size={15} className={styles.bad} aria-hidden="true" />
                )}
                <span className={styles.name}>
                  {entry.name}
                  {entry.state === "failed" ? <small>{entry.message}</small> : entry.state === "working" ? <small>Adding…</small> : null}
                </span>
                {entry.state === "done" ? (
                  <button type="button" className={styles.open} onClick={() => openPage(entry.noteId)}>
                    Open
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
