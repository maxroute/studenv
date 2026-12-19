"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import dynamic from "next/dynamic";
import useSWR from "swr";
import toast from "react-hot-toast";
import { BookOpen, Check, ChevronDown, ChevronRight, FileText, FileUp, HardDrive, Image as ImageIcon, LayoutGrid, Link2, List, Music, PlaySquare, Plus, Search, Star, Trash2 } from "lucide-react";
import { CreateCollectionModal } from "@/components/collections/create-collection-modal";
import { FilterField, FilterPopover } from "@/components/ui/filter-popover";
import { PageLoader } from "@/components/ui/page-loader";
import { useShellStore } from "@/components/shell/shell-store";
import { askConfirm } from "@/components/notes/note-dialogs";
import { PageMenu, send } from "./page-menu";
import { NewMenu } from "@/components/shell/new-menu";
import { FileNote } from "@/components/notes/file-note";
import { useOpenPages } from "./use-open-pages";
import { itemPdfAssetId } from "@/lib/client/pdf-asset";
import { usePlaybackStore } from "@/hooks/usePlaybackStore";
import { useAppStore } from "@/hooks/useAppStore";
import { useCollections } from "@/hooks/useCollections";
import { useItems } from "@/hooks/useItems";
import { useSearch } from "@/hooks/useSearch";
import { filterEntries, libraryEntries, subPageEntries, treeRows, type FileKind, type LibraryEntry, type LibraryKind, type LibraryTab } from "@/lib/client/library-entries";
import { trashLabel, trashSelection } from "@/lib/client/library-trash";
import { openItemPage } from "@/lib/client/open-item-page";
import { pinPdfPage } from "@/lib/client/pin-pdf-page";
import type { MovablePage } from "@/lib/client/page-move";
import { buildItemUpdatePayload } from "@/lib/utils/item-patch";
import { formatBytes } from "@/lib/utils/format-bytes";
import { getYouTubePlaybackSource } from "@/lib/utils/youtube";
import type { ViewableFile } from "@/components/study/group-file-viewer";
import type { DashboardNav, ItemFilters, ItemRecord, ItemStatus } from "@/types";
import styles from "./library-screen.module.css";

const FileViewer = dynamic(() => import("@/components/study/group-file-viewer").then((mod) => mod.GroupFileViewer), { ssr: false });
const PdfViewer = dynamic(() => import("@/components/pdf/study-pdf-viewer").then((mod) => mod.StudyPdfViewer), { ssr: false });

/** What an upload is served as, for the viewer to pick how to show it. */
const VIEWER_TYPES: Partial<Record<LibraryKind, string>> = { pdf: "application/pdf", video: "video/mp4", audio: "audio/mpeg", image: "image/png" };

const TABS: Array<{ key: LibraryTab; label: string; nav: DashboardNav }> = [
  { key: "all", label: "All", nav: "all" },
  { key: "pages", label: "Pages", nav: "type:note" },
  { key: "boards", label: "Boards", nav: "type:board" },
  { key: "files", label: "Files", nav: "type:file" },
  { key: "starred", label: "Starred", nav: "starred" },
];

const KINDS: Record<LibraryKind, { label: string; icon: typeof FileText }> = {
  page: { label: "Page", icon: FileText },
  board: { label: "Board", icon: LayoutGrid },
  pdf: { label: "PDF", icon: BookOpen },
  video: { label: "Video", icon: PlaySquare },
  link: { label: "Link", icon: Link2 },
  image: { label: "Image", icon: ImageIcon },
  audio: { label: "Audio", icon: Music },
};

const FILE_KINDS: FileKind[] = ["pdf", "video", "link", "image", "audio"];
const STATUS_LABELS: Record<ItemStatus, string> = { unread: "Unread", reading: "Reading", done: "Done" };
const SORTS: Array<{ key: NonNullable<ItemFilters["sort"]>; label: string }> = [
  { key: "newest", label: "Recently updated" },
  { key: "oldest", label: "Oldest first" },
  { key: "title", label: "A → Z" },
  { key: "status", label: "By status" },
];
const TYPE_NAVS: Partial<Record<DashboardNav, FileKind>> = { "type:pdf": "pdf", "type:video": "video", "type:article": "link", "type:image": "image", "type:audio": "audio" };

async function dataFetcher(url: string) {
  const response = await fetch(url);
  const json = await response.json().catch(() => null);
  if (!response.ok || !json?.ok) throw new Error(json?.error ?? "Not available");
  return json.data;
}

const shortDate = (value: string) => new Date(value).toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric" });

/** Everything the student has saved, in one list. */
export function LibraryScreen() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const openAdd = useShellStore((state) => state.openAdd);
  // Files dragged over the Library: dropping them anywhere adds them, each with its own page.
  const [dropping, setDropping] = useState(false);
  const carriesFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");
  const { filters, setFilter, setNav } = useAppStore();
  const query = useSearch(filters.q ?? "", 180);
  const { data: loadedItems, items, error: itemsError, mutate, updateItem } = useItems({});
  const pages = useSWR<MovablePage[]>("/api/notes", dataFetcher);
  const { openPages, togglePage, openPage } = useOpenPages();
  const boards = useSWR<Array<{ id: string; title: string; updatedAt: string }>>("/api/library/boards", dataFetcher);
  const files = useSWR<Array<{ ref: string; title: string; kind: FileKind; createdAt: string; usedIn: Array<{ type: "page" | "board"; id: string }> }>>("/api/library/files", dataFetcher);
  const storage = useSWR<{ usedBytes: number; limitBytes: number | null }>("/api/library/storage", dataFetcher);
  const { collections, createCollection } = useCollections();
  const [collectionOpen, setCollectionOpen] = useState(false);
  const [viewing, setViewing] = useState<(ViewableFile & { assetId?: string }) | null>(null);
  const [readingPdf, setReadingPdf] = useState<{ assetId: string; title: string; itemId?: string } | null>(null);
  // Choosing pages to delete together: rows get a checkbox, and a tap ticks instead of opening.
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const stopSelecting = useCallback(() => {
    setSelecting(false);
    setSelected(new Set());
  }, []);

  const nav = filters.nav ?? "all";
  const collectionId = nav.startsWith("collection:") ? nav.slice("collection:".length) : null;
  const collection = collections.find((entry) => entry.id === collectionId) ?? null;
  const fileKind = TYPE_NAVS[nav];
  const tab: LibraryTab = fileKind || nav === "type:file" ? "files" : (TABS.find((entry) => entry.nav === nav)?.key ?? "all");
  // The reading-status shortcuts of older links narrow the same status filter.
  const status = filters.status ?? (nav.startsWith("status:") ? (nav.slice("status:".length) as ItemStatus) : undefined);

  // Files and boards waiting out their Undo time are already off the list.
  const [waiting, setWaiting] = useState<ReadonlySet<string>>(new Set());
  const entries = useMemo(
    () => libraryEntries({ items, pages: pages.data ?? [], boards: boards.data ?? [], files: files.data ?? [] }).filter((entry) => !waiting.has(entry.key)),
    [items, pages.data, boards.data, files.data, waiting],
  );
  // Searching also looks through the pages inside other pages.
  const searched = useMemo(() => (query.trim() ? [...entries, ...subPageEntries(pages.data ?? [])] : entries), [entries, pages.data, query]);
  const shown = useMemo(
    () =>
      filterEntries(searched, {
        tab,
        fileKind,
        collectionItemIds: collectionId ? (collection?.itemIds ?? []) : undefined,
        tag: filters.tag,
        status,
        query,
        sort: filters.sort,
      }),
    [searched, tab, fileKind, collectionId, collection, filters.tag, status, query, filters.sort],
  );
  const tags = useMemo(() => [...new Set(entries.flatMap((entry) => entry.tags))].sort((a, b) => a.localeCompare(b)), [entries]);

  // The Pages tab has its own address, so links can open it and a reload stays on it.
  const requestedTab = searchParams.get("tab");
  useEffect(() => {
    const wanted = TABS.find((entry) => entry.key === requestedTab);
    if (wanted) setNav(wanted.nav);
  }, [requestedTab, setNav]);

  function chooseTab(entry: (typeof TABS)[number]) {
    stopSelecting();
    setNav(entry.nav);
    window.history.replaceState(null, "", entry.key === "all" ? "/shelf" : `/shelf?tab=${entry.key}`);
  }

  const requestedCollection = searchParams.get("collection");
  useEffect(() => {
    if (requestedCollection) setNav(`collection:${requestedCollection}`);
  }, [requestedCollection, setNav]);

  const failed = !loadedItems && Boolean(itemsError);
  const loading = !loadedItems && !itemsError;
  const partFailed = Boolean(pages.error || boards.error || files.error);

  async function toggleStar(entry: LibraryEntry) {
    const item = items.find((candidate) => candidate.id === entry.itemId);
    if (!item) return;
    const change: Partial<ItemRecord> = { starred: !item.starred };
    await mutate((current) => current?.map((candidate) => (candidate.id === item.id ? { ...candidate, ...change } : candidate)) ?? [], { revalidate: false });
    try {
      await updateItem(item.id, buildItemUpdatePayload(item, change));
    } catch (error) {
      toast.error((error as Error).message);
      await mutate();
    }
  }

  /** A saved PDF or video, opened on its own in a viewer; false when it can't be. */
  async function openSavedFile(item: ItemRecord) {
    if (item.type === "video") {
      // The app's own video player: remembers where the student stopped.
      usePlaybackStore.getState().openPlayer(item.id);
      return true;
    }
    if (item.type !== "pdf") return false;
    const assetId = await itemPdfAssetId(item.id);
    if (!assetId) return false;
    setReadingPdf({ assetId, title: item.title, itemId: item.id });
    return true;
  }

  /** An upload or a saved video link: YouTube in the player, anything else in the file viewer. */
  async function openUpload(assetId: string, title: string, viewerType: string) {
    const fallback = `/api/assets/${encodeURIComponent(assetId)}/content`;
    // PDFs open with the study tools: highlighter, pen, notes.
    if (viewerType === "application/pdf") {
      setReadingPdf({ assetId, title });
      return;
    }
    if (!viewerType.startsWith("video/") && !viewerType.startsWith("audio/")) {
      setViewing({ url: fallback, name: title, mimeType: viewerType, assetId });
      return;
    }
    const response = await fetch(`/api/assets/${encodeURIComponent(assetId)}`).catch(() => null);
    const json = await response?.json().catch(() => null);
    const contentUrl = typeof json?.contentUrl === "string" ? json.contentUrl : fallback;
    // YouTube plays in the app's own video player, like saved videos.
    if (getYouTubePlaybackSource(contentUrl)) usePlaybackStore.getState().openUpload({ id: assetId, title, url: contentUrl });
    else setViewing({ assetId, url: contentUrl, name: title, mimeType: typeof json?.mimeType === "string" && json.mimeType ? json.mimeType : viewerType });
  }

  /** Pin page, offered when the open PDF is on a page: the pinned page goes to the end of it. */
  function pinInto(reading: { assetId: string; title: string; itemId?: string }) {
    const ref = reading.itemId ? `item:${reading.itemId}` : `asset:${reading.assetId}`;
    const page = files.data?.find((file) => file.ref === ref)?.usedIn.find((use) => use.type === "page");
    if (!page) return undefined;
    return (number: number) =>
      void pinPdfPage(page.id, { assetId: reading.assetId, page: number, title: reading.title }).then(
        () => toast.success(`Page ${number} pinned to the page.`),
        (error: unknown) => toast.error(error instanceof Error ? error.message : "The page could not be pinned."),
      );
  }

  async function openFromFiles(item: ItemRecord) {
    if (!(await openSavedFile(item))) void openItemPage(item, router.push);
  }

  function open(entry: LibraryEntry) {
    const item = entry.itemId ? items.find((candidate) => candidate.id === entry.itemId) : undefined;
    const viewerType = VIEWER_TYPES[entry.kind];
    // On Files, a file opens on its own in a viewer; an upload does so anywhere.
    if (!item && entry.key.startsWith("asset:") && viewerType) {
      void openUpload(entry.key.slice("asset:".length), entry.title, viewerType);
    } else if (item && tab === "files") void openFromFiles(item);
    else if (item) void openItemPage(item, router.push);
    else if (entry.href) router.push(entry.href);
    else toast("This file is not on a page or board yet.");
  }

  const used = storage.data?.usedBytes ?? 0;
  const limit = storage.data?.limitBytes ?? null;
  const grid = filters.view === "grid";
  // The Pages tab is a tree. Searching or filtering gives one flat list instead:
  // a tree with half its pages hidden would be confusing.
  const asTree = tab === "pages" && !query.trim() && !filters.tag && !status && !collectionId;
  const rows = useMemo(
    () => (asTree && !grid ? treeRows(shown, pages.data ?? [], openPages) : shown.map((entry) => ({ entry, depth: 0, open: false }))),
    [asTree, grid, shown, pages.data, openPages],
  );
  const reload = () => {
    void pages.mutate();
    void mutate();
    void files.mutate();
  };

  /**
   * Moves pages to the trash with the pages inside them. They leave the lists
   * at once; the server is asked in one request, and the lists are refreshed
   * behind it. If it fails they come back with the reason.
   */
  async function trashPages(noteIds: string[], title: string | null) {
    const { roots, removed, inside } = trashSelection(pages.data ?? [], noteIds);
    if (roots.length === 0) return;
    const itemIds = new Set(entries.flatMap((entry) => (entry.noteId && entry.itemId && removed.has(entry.noteId) ? [entry.itemId] : [])));
    // What leaves the lists, so Undo can put it straight back.
    const gonePages = (pages.data ?? []).filter((page) => removed.has(page.id));
    const goneItems = items.filter((item) => itemIds.has(item.id));
    void pages.mutate((current) => current?.filter((page) => !removed.has(page.id)), { revalidate: false });
    void mutate((current) => current?.filter((item) => !itemIds.has(item.id)), { revalidate: false });
    try {
      await send("/api/notes/trash", "POST", { ids: roots });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The pages could not be deleted.");
      reload();
      return;
    }
    reload();
    const what = trashLabel(noteIds.length, title);
    toast((message) => (
      <span className={styles.toast}>
        Moved {what}
        {inside > 0 ? ` and ${inside === 1 ? "the page" : `the ${inside} pages`} inside` : ""} to the trash.
        <button
          type="button"
          onClick={() => {
            toast.dismiss(message.id);
            void pages.mutate((current) => [...(current ?? []).filter((page) => !removed.has(page.id)), ...gonePages], { revalidate: false });
            void mutate((current) => [...goneItems, ...(current ?? []).filter((item) => !itemIds.has(item.id))], { revalidate: false });
            void send("/api/notes/restore", "POST", { ids: roots }).then(reload, () => {
              toast.error("The pages could not be restored.");
              reload();
            });
          }}
        >
          Undo
        </button>
      </span>
    ), { duration: 8000 });
  }

  const selectable = useMemo(() => rows.map(({ entry }) => entry.key), [rows]);
  const allSelected = selectable.length > 0 && selectable.every((id) => selected.has(id));

  function toggleSelected(noteId: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(noteId)) next.delete(noteId);
      else next.add(noteId);
      return next;
    });
  }

  /**
   * Deletes rows of any kind. Pages go to the trash, as before. A saved file,
   * an upload or a board leaves the list at once and is deleted for good after
   * eight seconds, unless Undo is pressed first; leaving the screen sends the
   * waiting deletes straight away.
   */
  const pending = useRef(new Map<string, { entry: LibraryEntry; timer: number }>());
  const deleteNow = useCallback(async (entry: LibraryEntry) => {
    const [type, id] = entry.key.split(":");
    const url = type === "board" ? `/api/workspace/${id}` : type === "asset" ? `/api/assets/${id}` : `/api/items/${entry.itemId ?? id}`;
    await fetch(url, { method: "DELETE", keepalive: true });
  }, []);

  async function deleteEntries(chosen: LibraryEntry[]) {
    const pagesToTrash = chosen.filter((entry) => entry.kind === "page" && entry.noteId);
    const others = chosen.filter((entry) => !(entry.kind === "page" && entry.noteId));
    if (pagesToTrash.length) await trashPages(pagesToTrash.map((entry) => entry.noteId as string), pagesToTrash.length === 1 ? pagesToTrash[0].title : null);
    if (others.length === 0) return;
    const keys = others.map((entry) => entry.key);
    setWaiting((current) => new Set([...current, ...keys]));
    const finish = () => {
      for (const entry of others) {
        const waitingDelete = pending.current.get(entry.key);
        if (!waitingDelete) continue;
        window.clearTimeout(waitingDelete.timer);
        pending.current.delete(entry.key);
        void deleteNow(entry).then(() => {
          setWaiting((current) => {
            const next = new Set(current);
            next.delete(entry.key);
            return next;
          });
          reload();
          void boards.mutate();
        });
      }
    };
    const timer = window.setTimeout(finish, 8000);
    for (const entry of others) pending.current.set(entry.key, { entry, timer });
    toast((message) => (
      <span className={styles.toast}>
        Deleted {others.length === 1 ? `“${others[0].title}”` : `${others.length} items`}.
        <button
          type="button"
          onClick={() => {
            toast.dismiss(message.id);
            window.clearTimeout(timer);
            for (const key of keys) pending.current.delete(key);
            setWaiting((current) => {
              const next = new Set(current);
              for (const key of keys) next.delete(key);
              return next;
            });
          }}
        >
          Undo
        </button>
      </span>
    ), { duration: 8000 });
  }

  // Leaving the Library sends what is waiting; the person did choose to delete it.
  useEffect(() => {
    const waitingDeletes = pending.current;
    return () => {
      for (const { entry, timer } of waitingDeletes.values()) {
        window.clearTimeout(timer);
        void deleteNow(entry);
      }
      waitingDeletes.clear();
    };
  }, [deleteNow]);

  async function deleteSelected() {
    const chosen = entries.filter((entry) => selected.has(entry.key));
    if (chosen.length === 0) return;
    const forGood = chosen.filter((entry) => !(entry.kind === "page" && entry.noteId)).length;
    const sure = await askConfirm({
      title: `Delete ${chosen.length === 1 ? `“${chosen[0].title}”` : `${chosen.length} items`}?`,
      message: forGood > 0 ? `Pages go to the trash. ${forGood === 1 ? "The file or board" : "Files and boards"} will be deleted for good after a few seconds unless you press Undo.` : "Pages go to the trash, and you can undo this right after.",
      confirmText: "Delete",
      danger: true,
    });
    if (!sure) return;
    stopSelecting();
    await deleteEntries(chosen);
  }

  // Escape leaves selecting.
  useEffect(() => {
    if (!selecting) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") stopSelecting();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selecting, stopSelecting]);

  const narrowed = Boolean(query || filters.tag || status || collectionId || tab !== "all");

  return (
    <div
      className={styles.library}
      onDragEnter={(event) => {
        if (!carriesFiles(event.nativeEvent)) return;
        event.preventDefault();
        setDropping(true);
      }}
      onDragOver={(event) => {
        if (carriesFiles(event.nativeEvent)) event.preventDefault();
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={(event) => {
        if (!carriesFiles(event.nativeEvent)) return;
        event.preventDefault();
        setDropping(false);
        const dropped = Array.from(event.dataTransfer.files);
        if (dropped.length) openAdd(dropped);
      }}
    >
      {dropping ? (
        <div className={styles.dropCover} aria-hidden="true">
          <FileUp size={30} />
          <span>Drop to add to your library</span>
        </div>
      ) : null}
      <header className={styles.header}>
        <div>
          <h1>Library</h1>
          <span>{loading ? "Loading…" : failed ? "Connecting…" : `${shown.length} ${shown.length === 1 ? "entry" : "entries"}`}</span>
        </div>
        <div className={styles.headerTools}>
          <label className={styles.search}>
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              aria-label="Search the library"
              placeholder="Search your library…"
              value={filters.q ?? ""}
              onChange={(event) => setFilter("q", event.target.value || undefined)}
            />
          </label>
          <FilterPopover
            active={[fileKind, collectionId, filters.tag, status].filter(Boolean).length}
            onClear={() => setNav(tab === "files" ? "type:file" : (TABS.find((entry) => entry.key === tab)?.nav ?? "all"))}
          >
            {tab === "files" ? (
              <FilterField label="File type">
                <select value={fileKind ?? ""} onChange={(event) => setNav((event.target.value ? `type:${event.target.value === "link" ? "article" : event.target.value}` : "type:file") as DashboardNav)}>
                  <option value="">All file types</option>
                  {FILE_KINDS.map((kind) => (
                    <option key={kind} value={kind}>{KINDS[kind].label}</option>
                  ))}
                </select>
              </FilterField>
            ) : null}
            <FilterField label="Collection">
              <select value={collectionId ?? ""} onChange={(event) => setNav(event.target.value ? `collection:${event.target.value}` : "all")}>
                <option value="">All collections</option>
                {collections.map((entry) => (
                  <option key={entry.id} value={entry.id}>{entry.title} ({entry.itemCount})</option>
                ))}
              </select>
            </FilterField>
            <FilterField label="Tag">
              <select value={filters.tag ?? ""} onChange={(event) => setFilter("tag", event.target.value || undefined)}>
                <option value="">All tags</option>
                {tags.map((tag) => (
                  <option key={tag} value={tag}>#{tag}</option>
                ))}
              </select>
            </FilterField>
            <FilterField label="Status">
              <select
                value={status ?? ""}
                onChange={(event) => {
                  if (nav.startsWith("status:")) setNav("all");
                  setFilter("status", (event.target.value || undefined) as ItemStatus | undefined);
                }}
              >
                <option value="">Any status</option>
                {(Object.keys(STATUS_LABELS) as ItemStatus[]).map((key) => (
                  <option key={key} value={key}>{STATUS_LABELS[key]}</option>
                ))}
              </select>
            </FilterField>
            <FilterField label="Sort by">
              <select value={filters.sort ?? "newest"} onChange={(event) => setFilter("sort", event.target.value as ItemFilters["sort"])}>
                {SORTS.map((entry) => (
                  <option key={entry.key} value={entry.key}>{entry.label}</option>
                ))}
              </select>
            </FilterField>
            <button type="button" className={styles.panelButton} onClick={() => setCollectionOpen(true)}>
              <Plus size={14} aria-hidden="true" /> New collection
            </button>
            <div className={styles.panelLinks}>
              <Link href="/library/collections">Collections</Link>
              <Link href="/library/tags">Tags</Link>
              <Link href="/library/files">Where files are used</Link>
            </div>
          </FilterPopover>
          <div className={styles.view} role="group" aria-label="Layout">
            <button type="button" aria-label="List" aria-pressed={!grid} className={!grid ? styles.on : undefined} onClick={() => setFilter("view", "list")}>
              <List size={15} aria-hidden="true" />
            </button>
            <button type="button" aria-label="Grid" aria-pressed={grid} className={grid ? styles.on : undefined} onClick={() => setFilter("view", "grid")}>
              <LayoutGrid size={15} aria-hidden="true" />
            </button>
          </div>
          <div className={styles.newWrap}>
            <NewMenu buttonClassName={styles.add}>
              <Plus size={15} aria-hidden="true" /> New
            </NewMenu>
          </div>
        </div>
      </header>

      <div className={styles.tabs} role="group" aria-label="Show">
        {TABS.map((entry) => (
          <button key={entry.key} type="button" aria-pressed={tab === entry.key} className={tab === entry.key ? styles.on : undefined} onClick={() => chooseTab(entry)}>
            {entry.label}
          </button>
        ))}
        <Link href="/flashcards">Flashcards</Link>
      </div>

      <div className={styles.scroll}>
        {partFailed ? <p className={styles.notice} role="status">Some of your library could not be loaded, so this list may be incomplete.</p> : null}
        {failed ? (
          <div className={styles.empty} role="status">
            <strong>Still connecting…</strong>
            <span>Your library is taking longer than usual.</span>
            <button type="button" onClick={() => void mutate()}>Try again</button>
          </div>
        ) : loading ? (
          <PageLoader label="Opening your library" />
        ) : shown.length === 0 ? (
          <div className={styles.empty}>
            <strong>{narrowed ? "Nothing matches" : "Your library is empty"}</strong>
            <span>{narrowed ? "Try another tab, or clear the search and filters." : "Add a file or link, or use New to start a page. Drop files anywhere here to add them."}</span>
            {narrowed ? <button type="button" onClick={() => setNav("all")}>Show everything</button> : null}
          </div>
        ) : (
          <ul className={grid ? styles.grid : styles.list}>
            {rows.map(({ entry, depth, open: expanded }) => {
              const kind = KINDS[entry.kind];
              const Icon = kind.icon;
              const inside = `${entry.subPages} sub-page${entry.subPages === 1 ? "" : "s"}`;
              const pick = selecting ? entry.key : null;
              const picked = pick !== null && selected.has(pick);
              return (
                <li key={entry.key} style={{ "--depth": depth } as CSSProperties} className={picked ? styles.picked : undefined}>
                  {selecting ? (
                    pick ? (
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={picked}
                        aria-label={`Select ${entry.title}`}
                        className={styles.check}
                        onClick={() => toggleSelected(pick)}
                      >
                        <span aria-hidden="true">{picked ? <Check size={13} strokeWidth={3} /> : null}</span>
                      </button>
                    ) : (
                      <span className={styles.checkGap} />
                    )
                  ) : null}
                  {asTree && !grid ? (
                    entry.subPages > 0 && entry.noteId ? (
                      <button
                        type="button"
                        className={styles.twist}
                        aria-label={`${expanded ? "Hide" : "Show"} the pages inside ${entry.title}`}
                        aria-expanded={expanded}
                        onClick={() => togglePage(entry.noteId as string)}
                      >
                        {expanded ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
                      </button>
                    ) : (
                      <span className={styles.twistGap} />
                    )
                  ) : null}
                  <button
                    type="button"
                    className={styles.open}
                    aria-disabled={selecting && !pick ? true : undefined}
                    onClick={() => {
                      if (!selecting) open(entry);
                      else if (pick) toggleSelected(pick);
                    }}
                  >
                    <span className={`${styles.kind} ${styles[entry.kind]}`}>
                      <Icon size={12} aria-hidden="true" />
                      {kind.label}
                    </span>
                    <span className={styles.name}>
                      <span>{entry.title}</span>
                      {entry.parentTitle ? <small>in {entry.parentTitle}</small> : null}
                      {entry.subPages > 0 && !grid ? <small>{inside}</small> : null}
                      {entry.tags.length ? <small>{entry.tags.map((tag) => `#${tag}`).join(" ")}</small> : null}
                    </span>
                    <span className={styles.state}>{entry.status ? STATUS_LABELS[entry.status] : ""}</span>
                    <span className={styles.date}>{shortDate(entry.updatedAt)}</span>
                  </button>
                  {grid && entry.subPages > 0 && entry.noteId ? (
                    // A card has no room for a tree: this opens the list with its pages showing.
                    <button
                      type="button"
                      className={styles.cardSubPages}
                      onClick={() => {
                        openPage(entry.noteId as string);
                        chooseTab(TABS[1]);
                        setFilter("view", "list");
                      }}
                    >
                      {inside} <ChevronRight size={12} aria-hidden="true" />
                    </button>
                  ) : null}
                  <PageMenu
                      noteId={entry.noteId}
                      title={entry.title}
                      pages={pages.data ?? []}
                      resource={entry.kind !== "page"}
                      onChanged={reload}
                      onAdded={openPage}
                      onSelect={() => {
                        setSelecting(true);
                        setSelected(new Set([entry.key]));
                      }}
                      onDelete={() => void deleteEntries([entry])}
                    />
                  {entry.itemId ? (
                    <button
                      type="button"
                      className={`${styles.star}${entry.starred ? ` ${styles.starred}` : ""}`}
                      aria-label={entry.starred ? `Remove star from ${entry.title}` : `Star ${entry.title}`}
                      aria-pressed={entry.starred}
                      onClick={() => void toggleStar(entry)}
                    >
                      <Star size={15} aria-hidden="true" fill={entry.starred ? "currentColor" : "none"} />
                    </button>
                  ) : (
                    <span className={styles.starGap} />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {selecting ? (
        <div className={styles.selectBar} role="toolbar" aria-label="Selected items">
          <span role="status">{selectable.length === 0 ? "Nothing here to select" : selected.size === 0 ? "Tick what to delete" : `${selected.size} selected`}</span>
          <button type="button" onClick={() => setSelected(allSelected ? new Set() : new Set(selectable))} disabled={selectable.length === 0}>
            {allSelected ? "Select none" : "Select all"}
          </button>
          <button type="button" className={styles.selectDelete} onClick={() => void deleteSelected()} disabled={selected.size === 0}>
            <Trash2 size={14} aria-hidden="true" /> Delete
          </button>
          <button type="button" onClick={stopSelecting}>
            Cancel
          </button>
        </div>
      ) : null}

      <footer className={styles.footer}>
        <Link href="/library/storage">
          <HardDrive size={14} aria-hidden="true" />
          Storage {storage.data ? (limit ? `${formatBytes(used)} / ${formatBytes(limit)}` : formatBytes(used)) : "…"}
        </Link>
      </footer>

      <CreateCollectionModal
        open={collectionOpen}
        items={items}
        initialSelectedIds={[]}
        onClose={() => setCollectionOpen(false)}
        onSave={async (payload) => {
          const result = await createCollection(payload);
          const created = Array.isArray(result) ? (result.find((entry) => !entry.id.startsWith("temp-")) ?? result[0]) : undefined;
          if (created) setNav(`collection:${created.id}`);
        }}
      />
      {viewing ? <FileViewer file={viewing} onClose={() => setViewing(null)} /> : null}
      {viewing?.assetId ? <FileNote fileRef={`asset:${viewing.assetId}`} /> : null}
      {readingPdf ? <FileNote fileRef={readingPdf.itemId ? `item:${readingPdf.itemId}` : `asset:${readingPdf.assetId}`} /> : null}
      {readingPdf ? <PdfViewer assetId={readingPdf.assetId} title={readingPdf.title} onClose={() => setReadingPdf(null)} onPin={pinInto(readingPdf)} /> : null}
    </div>
  );
}
