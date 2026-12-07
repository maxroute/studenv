"use client";

/**
 * Reads one of the student's PDFs full screen, with study tools: highlighter,
 * pen, underline, sticky notes and an eraser, undo and redo, zoom and page
 * jump, and search. Marks are saved to the account page by page (lib/pdf/marks.ts), so
 * they follow the student to every device.
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
import { ChevronDown, ChevronUp, Eraser, Hand, Highlighter, Minus, PenLine, Plus, Redo2, Search, StickyNote, Underline, Undo2, X, AlignLeft, Pin } from "lucide-react";
import { getClientPdfJs } from "@/lib/utils/pdf";
import { applyMarkOps, markAt, thinPoints, roundFraction, type Mark, type MarkColor, type MarkOp } from "@/lib/pdf/marks";
import { findOnPage, isPdfTextItem, normalizeQuery, type MatchBox, type PdfTextItem, type ViewportTransform } from "@/lib/pdf/search";
import { useRanganStore } from "@/hooks/use-rangan-store";
import styles from "./study-pdf-viewer.module.css";

type Tool = "hand" | "highlight" | "pen" | "underline" | "note" | "eraser";
type PageInfo = { aspect: number };
type Draft = { page: number; points: Array<[number, number]> };
type HistoryEntry = { page: number; op: MarkOp; undo: MarkOp };
type SaveState = "saved" | "saving" | "error";
type PageText = { items: PdfTextItem[]; transform: ViewportTransform; width: number; height: number };
type SearchHit = { page: number; boxes: MatchBox[] };

const COLOR_VALUES: Record<MarkColor, string> = {
  yellow: "#facc15",
  green: "#4ade80",
  blue: "#60a5fa",
  pink: "#f472b6",
  orange: "#fb923c",
  red: "#ef4444",
  black: "#1f2937",
};
const TOOL_COLORS: Record<Exclude<Tool, "hand" | "eraser">, MarkColor[]> = {
  highlight: ["yellow", "green", "blue", "pink", "orange"],
  pen: ["black", "red", "blue", "green"],
  underline: ["red", "blue", "black", "green"],
  note: ["yellow", "pink", "green", "blue"],
};
const TOOLS: Array<{ id: Tool; label: string; Icon: typeof Hand }> = [
  { id: "hand", label: "Scroll", Icon: Hand },
  { id: "highlight", label: "Highlighter", Icon: Highlighter },
  { id: "pen", label: "Pen", Icon: PenLine },
  { id: "underline", label: "Underline", Icon: Underline },
  { id: "note", label: "Note", Icon: StickyNote },
  { id: "eraser", label: "Eraser", Icon: Eraser },
];
const STROKE_WIDTH: Record<"highlight" | "pen", number> = { highlight: 0.022, pen: 0.0035 };
const ZOOMS = [0.6, 0.8, 1, 1.25, 1.5, 2, 2.5];
const SAVE_DELAY_MS = 900;
const SEARCH_DELAY_MS = 250;

const newId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().replace(/-/g, "").slice(0, 24) : `${Date.now()}${Math.random().toString(36).slice(2, 10)}`);

type SavedPage = { page: number; version: number; marks: Mark[] };

function isSavedPage(value: unknown): value is SavedPage {
  return !!value && typeof value === "object" && "page" in value && typeof value.page === "number" && "version" in value && typeof value.version === "number" && "marks" in value && Array.isArray(value.marks);
}

function isPageMarksList(value: unknown): value is SavedPage[] {
  return Array.isArray(value) && value.every(isSavedPage);
}

type StudyPdfViewerProps = {
  assetId: string;
  title: string;
  onClose: () => void;
  /** Pins a page into the open page; the viewer stays open so more can be pinned. */
  onPin?: (page: number) => void;
  initialPage?: number;
  /** Opened from a page or from Rangan: sits above their panels. */
  onTop?: boolean;
};

export function StudyPdfViewer({ assetId, title, onClose, onPin, initialPage = 1, onTop = false }: StudyPdfViewerProps) {
  const [pinned, setPinned] = useState<number | null>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState<PageInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("hand");
  const [colors, setColors] = useState<Record<keyof typeof TOOL_COLORS, MarkColor>>({ highlight: "yellow", pen: "black", underline: "red", note: "yellow" });
  const [zoom, setZoom] = useState(1);
  const [baseWidth, setBaseWidth] = useState(800);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editingNote, setEditingNote] = useState<{ page: number; id: string } | null>(null);
  const [, setRevision] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [activeHit, setActiveHit] = useState(0);
  const [searching, setSearching] = useState(false);

  const scroller = useRef<HTMLDivElement>(null);
  const marksRef = useRef<Record<number, Mark[]>>({});
  const versionsRef = useRef<Record<number, number>>({});
  const pendingRef = useRef<Record<number, MarkOp[]>>({});
  const timersRef = useRef<Record<number, ReturnType<typeof setTimeout>>>({});
  const savingRef = useRef<Set<number>>(new Set());
  const undoRef = useRef<HistoryEntry[]>([]);
  const redoRef = useRef<HistoryEntry[]>([]);
  const drawingRef = useRef<{ pointerId: number; page: number; erased: boolean } | null>(null);
  const textRef = useRef<Record<number, PageText>>({});
  const searchInput = useRef<HTMLInputElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  const width = Math.round(baseWidth * zoom);

  // Back (phone) and Escape close the viewer, like the other viewers.
  useEffect(() => {
    if (!window.history.state?.studenvPdfViewer) window.history.pushState({ ...window.history.state, studenvPdfViewer: true }, "");
    const onPop = () => closeRef.current();
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const measure = () => setBaseWidth(Math.max(280, Math.min(element.clientWidth - 32, 900)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The PDF and the student's marks.
  useEffect(() => {
    let active = true;
    let task: PDFDocumentLoadingTask | null = null;
    (async () => {
      const [pdfjs, marksResponse] = await Promise.all([getClientPdfJs(), fetch(`/api/assets/${encodeURIComponent(assetId)}/marks`)]);
      const marksJson: unknown = await marksResponse.json().catch(() => null);
      const saved = marksJson && typeof marksJson === "object" && "data" in marksJson ? marksJson.data : null;
      if (isPageMarksList(saved)) {
        for (const entry of saved) {
          marksRef.current[entry.page] = entry.marks;
          versionsRef.current[entry.page] = entry.version;
        }
      }
      if (!active) return;
      // Fetched in pieces as pages are needed, so a large book opens without downloading all of it first.
      const loading: PDFDocumentLoadingTask = pdfjs.getDocument({
        url: `/api/assets/${encodeURIComponent(assetId)}/content`,
        rangeChunkSize: 1024 * 1024,
        disableAutoFetch: true,
        disableStream: true,
      });
      task = loading;
      const document = await loading.promise;
      const aspectOf = async (number: number) => {
        const viewport = (await document.getPage(number)).getViewport({ scale: 1 });
        return viewport.height / viewport.width;
      };
      // Show at once, every page shaped like the first; the true shapes follow.
      const first = await aspectOf(1);
      if (!active) return;
      const infos: PageInfo[] = Array.from({ length: document.numPages }, () => ({ aspect: first }));
      setPdf(document);
      setPages(infos);
      const measured: PageInfo[] = [{ aspect: first }];
      for (let number = 2; number <= document.numPages && active; number += 1) measured.push({ aspect: await aspectOf(number) });
      if (active && measured.some((page) => Math.abs(page.aspect - first) > 0.01)) setPages(measured);
    })().catch((reason: unknown) => {
      if (!active) return;
      const gone = typeof reason === "object" && reason !== null && "status" in reason && reason.status === 404;
      setError(gone ? "This PDF's file is missing. Try uploading it again." : "The PDF could not be opened. Please try again.");
    });
    return () => {
      active = false;
      void task?.destroy();
    };
  }, [assetId]);

  const savePage = useCallback(
    async (page: number, attempt = 0): Promise<void> => {
      if (savingRef.current.has(page)) return;
      const sent = pendingRef.current[page] ?? [];
      if (sent.length === 0) return;
      savingRef.current.add(page);
      pendingRef.current[page] = [];
      setSaveState("saving");
      try {
        const response = await fetch(`/api/assets/${encodeURIComponent(assetId)}/marks/${page}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ version: versionsRef.current[page] ?? 0, marks: marksRef.current[page] ?? [] }),
        });
        const json: unknown = await response.json().catch(() => null);
        const body = json && typeof json === "object" ? json : null;
        savingRef.current.delete(page);
        if (response.ok && body && "data" in body && isSavedPage(body.data)) {
          const saved = body.data;
          versionsRef.current[page] = saved.version;
        } else if (response.status === 409 && body && "details" in body && isSavedPage(body.details) && attempt < 3) {
          // Another device saved first: its marks, with this device's changes on top.
          const newer = body.details;
          const ops = [...sent, ...(pendingRef.current[page] ?? [])];
          versionsRef.current[page] = newer.version;
          marksRef.current[page] = applyMarkOps(newer.marks, ops);
          pendingRef.current[page] = ops;
          refresh();
          return savePage(page, attempt + 1);
        } else {
          throw new Error("save failed");
        }
        if ((pendingRef.current[page] ?? []).length > 0) return savePage(page);
        if (savingRef.current.size === 0 && Object.values(pendingRef.current).every((ops) => ops.length === 0)) setSaveState("saved");
      } catch {
        savingRef.current.delete(page);
        pendingRef.current[page] = [...sent, ...(pendingRef.current[page] ?? [])];
        setSaveState("error");
        clearTimeout(timersRef.current[page]);
        timersRef.current[page] = setTimeout(() => void savePage(page), 5000);
      }
    },
    [assetId, refresh],
  );

  const scheduleSave = useCallback(
    (page: number) => {
      clearTimeout(timersRef.current[page]);
      setSaveState("saving");
      timersRef.current[page] = setTimeout(() => void savePage(page), SAVE_DELAY_MS);
    },
    [savePage],
  );

  // Unsaved marks are sent when the viewer closes.
  useEffect(
    () => () => {
      for (const [page, ops] of Object.entries(pendingRef.current)) {
        if (ops.length === 0) continue;
        const number = Number(page);
        void fetch(`/api/assets/${encodeURIComponent(assetId)}/marks/${number}`, {
          method: "PUT",
          keepalive: true,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ version: versionsRef.current[number] ?? 0, marks: marksRef.current[number] ?? [] }),
        });
      }
    },
    [assetId],
  );

  const applyOp = useCallback(
    (page: number, op: MarkOp, undo: MarkOp, record = true) => {
      marksRef.current[page] = applyMarkOps(marksRef.current[page] ?? [], [op]);
      pendingRef.current[page] = [...(pendingRef.current[page] ?? []), op];
      if (record) {
        undoRef.current.push({ page, op, undo });
        redoRef.current = [];
      }
      refresh();
      scheduleSave(page);
    },
    [refresh, scheduleSave],
  );

  const addMark = (page: number, mark: Mark) => applyOp(page, { type: "add", mark }, { type: "remove", id: mark.id });
  const removeMark = (page: number, mark: Mark) => applyOp(page, { type: "remove", id: mark.id }, { type: "add", mark });

  const undo = useCallback(() => {
    const entry = undoRef.current.pop();
    if (!entry) return;
    redoRef.current.push(entry);
    applyOp(entry.page, entry.undo, entry.op, false);
  }, [applyOp]);
  const redo = useCallback(() => {
    const entry = redoRef.current.pop();
    if (!entry) return;
    undoRef.current.push(entry);
    applyOp(entry.page, entry.op, entry.undo, false);
  }, [applyOp]);

  // Search: each page's text is read once, then every query runs on it.
  useEffect(() => {
    const needle = normalizeQuery(query);
    if (!pdf || !searchOpen || !needle) {
      setHits([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(async () => {
      const found: SearchHit[] = [];
      for (let page = 1; page <= pdf.numPages && !cancelled; page += 1) {
        let text = textRef.current[page];
        if (!text) {
          const pdfPage = await pdf.getPage(page);
          const viewport = pdfPage.getViewport({ scale: 1 });
          const content = await pdfPage.getTextContent();
          const [a, b, c, d, e, f] = viewport.transform;
          const items: PdfTextItem[] = [];
          for (const entry of content.items) if (isPdfTextItem(entry)) items.push(entry);
          text = { items, transform: [a, b, c, d, e, f], width: viewport.width, height: viewport.height };
          textRef.current[page] = text;
        }
        for (const boxes of findOnPage(text.items, needle, text.transform, text.width, text.height)) found.push({ page, boxes });
      }
      if (cancelled) return;
      setHits(found);
      setActiveHit(0);
      setSearching(false);
    }, SEARCH_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [pdf, query, searchOpen]);

  // The chosen match is scrolled into the middle of the screen.
  useEffect(() => {
    const element = scroller.current;
    const hit = hits[activeHit];
    if (!element || !hit) return;
    const pageElement = document.getElementById(`pdf-page-${assetId}-${hit.page}`);
    if (!pageElement) return;
    const box = hit.boxes[0];
    const target = pageElement.offsetTop + box.y * pageElement.offsetHeight - element.clientHeight / 2;
    const left = pageElement.offsetLeft + box.x * pageElement.offsetWidth - element.clientWidth / 2;
    element.scrollTo({ top: Math.max(0, target), left: Math.max(0, left) });
  }, [hits, activeHit, assetId, width]);

  const stepHit = (direction: 1 | -1) => setActiveHit((index) => (hits.length === 0 ? 0 : (index + direction + hits.length) % hits.length));
  const openSearch = () => {
    setSearchOpen(true);
    requestAnimationFrame(() => searchInput.current?.select());
  };
  const closeSearch = () => {
    setSearchOpen(false);
    setQuery("");
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing = event.target instanceof HTMLElement && (event.target.isContentEditable || ["INPUT", "TEXTAREA"].includes(event.target.tagName));
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        setSearchOpen(true);
        requestAnimationFrame(() => searchInput.current?.select());
        return;
      }
      if (event.key === "Escape" && event.target === searchInput.current) {
        setSearchOpen(false);
        setQuery("");
        return;
      }
      if (event.key === "Escape" && !typing) window.history.back();
      if (typing || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "z") return;
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo]);

  // Which page is in view, for the page box.
  useEffect(() => {
    const element = scroller.current;
    if (!element || pages.length === 0) return;
    const onScroll = () => {
      const middle = element.scrollTop + element.clientHeight / 3;
      let top = 0;
      for (let index = 0; index < pages.length; index += 1) {
        top += width * pages[index].aspect + 16;
        if (top > middle) {
          setCurrentPage(index + 1);
          setPageInput(String(index + 1));
          return;
        }
      }
    };
    element.addEventListener("scroll", onScroll, { passive: true });
    return () => element.removeEventListener("scroll", onScroll);
  }, [pages, width]);

  const goToPage = (value: string) => {
    const number = Math.min(Math.max(Math.round(Number(value)) || 1, 1), pages.length || 1);
    document.getElementById(`pdf-page-${assetId}-${number}`)?.scrollIntoView({ block: "start" });
    setPageInput(String(number));
  };

  // Open on the page asked for, once the pages are laid out.
  const jumped = useRef(false);
  useEffect(() => {
    if (jumped.current || initialPage <= 1 || pages.length === 0) return;
    jumped.current = true;
    requestAnimationFrame(() => document.getElementById(`pdf-page-${assetId}-${initialPage}`)?.scrollIntoView({ block: "start" }));
  }, [assetId, initialPage, pages]);

  const pin = () => {
    onPin?.(currentPage);
    setPinned(currentPage);
    window.setTimeout(() => setPinned((value) => (value === currentPage ? null : value)), 1600);
  };

  // The reader sits above Rangan's panel here, so it closes before the summary opens.
  const summarize = () => {
    window.history.back();
    void useRanganStore.getState().summarize(`asset:${assetId}`, `Summarize “${title}”`);
  };

  const pointOf = (event: ReactPointerEvent<SVGSVGElement>): [number, number] => {
    const box = event.currentTarget.getBoundingClientRect();
    return [roundFraction((event.clientX - box.left) / box.width), roundFraction((event.clientY - box.top) / box.height)];
  };

  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>, page: number, aspect: number) => {
    if (tool === "hand" || drawingRef.current) return;
    const [x, y] = pointOf(event);
    if (tool === "note") {
      // Keeps the click from taking focus away from the note's new text box.
      event.preventDefault();
      const id = newId();
      addMark(page, { id, kind: "note", color: colors.note, at: [x, y], text: "" });
      setEditingNote({ page, id });
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    drawingRef.current = { pointerId: event.pointerId, page, erased: false };
    if (tool === "eraser") {
      const hit = markAt(marksRef.current[page] ?? [], x, y, aspect, 0.012);
      if (hit) removeMark(page, hit);
      return;
    }
    setDraft({ page, points: [[x, y]] });
  };

  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>, page: number, aspect: number) => {
    const drawing = drawingRef.current;
    if (!drawing || drawing.pointerId !== event.pointerId || drawing.page !== page) return;
    const point = pointOf(event);
    if (tool === "eraser") {
      const hit = markAt(marksRef.current[page] ?? [], point[0], point[1], aspect, 0.012);
      if (hit) removeMark(page, hit);
      return;
    }
    setDraft((current) => {
      if (!current) return current;
      if (tool === "underline") return { ...current, points: [current.points[0], point] };
      return { ...current, points: [...current.points, point] };
    });
  };

  const finishStroke = (event: ReactPointerEvent<SVGSVGElement>, keep: boolean) => {
    const drawing = drawingRef.current;
    if (!drawing || drawing.pointerId !== event.pointerId) return;
    drawingRef.current = null;
    const current = draft;
    setDraft(null);
    if (!keep || !current || tool === "eraser") return;
    if (tool === "underline") {
      const end = current.points[current.points.length - 1];
      if (current.points.length < 2 || Math.hypot(end[0] - current.points[0][0], end[1] - current.points[0][1]) < 0.01) return;
      addMark(current.page, { id: newId(), kind: "underline", color: colors.underline, from: current.points[0], to: end });
    } else if (tool === "highlight" || tool === "pen") {
      addMark(current.page, { id: newId(), kind: tool, color: colors[tool], width: STROKE_WIDTH[tool], points: thinPoints(current.points) });
    }
  };

  const updateNote = (page: number, id: string, text: string) => {
    const mark = (marksRef.current[page] ?? []).find((entry) => entry.id === id);
    if (!mark || mark.kind !== "note" || mark.text === text) return;
    applyOp(page, { type: "add", mark: { ...mark, text } }, { type: "add", mark });
  };

  const colorTool = tool === "hand" || tool === "eraser" ? null : tool;

  return createPortal(
    <div className={styles.viewer} style={onTop ? { zIndex: 12500 } : undefined} data-file-viewer="" role="dialog" aria-modal="true" aria-label={title}>
      <header className={styles.head}>
        <span className={styles.title}>{title}</span>
        <span className={styles.status} aria-live="polite">{saveState === "saving" ? "Saving…" : saveState === "error" ? "Not saved, retrying" : "Saved"}</span>
        {onPin ? (
          <button type="button" className={styles.action} onClick={pin} disabled={pages.length === 0}>
            <Pin aria-hidden="true" /> {pinned === currentPage ? "Pinned" : `Pin page ${currentPage}`}
          </button>
        ) : null}
        <button type="button" className={styles.action} onClick={summarize} disabled={pages.length === 0}>
          <AlignLeft aria-hidden="true" /> Summarize
        </button>
        <button type="button" className={styles.iconButton} onClick={() => (searchOpen ? closeSearch() : openSearch())} aria-label="Search in PDF" aria-pressed={searchOpen} title="Search (Ctrl+F)">
          <Search aria-hidden="true" />
        </button>
        <button type="button" className={styles.iconButton} onClick={() => window.history.back()} aria-label="Close">
          <X aria-hidden="true" />
        </button>
      </header>

      {searchOpen ? (
        <form
          className={styles.searchBar}
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            stepHit(1);
          }}
        >
          <Search aria-hidden="true" className={styles.searchIcon} />
          <input
            ref={searchInput}
            className={styles.searchInput}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && event.shiftKey) {
                event.preventDefault();
                stepHit(-1);
              }
            }}
            placeholder="Search in this PDF"
            aria-label="Search in this PDF"
            enterKeyHint="search"
          />
          <span className={styles.searchCount} aria-live="polite">
            {!normalizeQuery(query) || !pdf ? "" : searching ? "Searching…" : hits.length === 0 ? "No matches" : `${activeHit + 1} of ${hits.length}`}
          </span>
          <button type="button" className={styles.toolButton} onClick={() => stepHit(-1)} disabled={hits.length === 0} aria-label="Previous match">
            <ChevronUp aria-hidden="true" />
          </button>
          <button type="button" className={styles.toolButton} onClick={() => stepHit(1)} disabled={hits.length === 0} aria-label="Next match">
            <ChevronDown aria-hidden="true" />
          </button>
          <button type="button" className={styles.toolButton} onClick={closeSearch} aria-label="Close search">
            <X aria-hidden="true" />
          </button>
        </form>
      ) : null}

      <div ref={scroller} className={styles.scroller}>
        {error ? <p className={styles.note}>{error}</p> : null}
        {!error && !pdf ? <p className={styles.note}>Opening…</p> : null}
        {pdf
          ? pages.map((info, index) => {
              const page = index + 1;
              const marks = marksRef.current[page] ?? [];
              return (
                <div key={page} id={`pdf-page-${assetId}-${page}`} className={styles.page} style={{ width, height: Math.round(width * info.aspect) }}>
                  <PdfPageCanvas pdf={pdf} page={page} width={width} />
                  {hits.map((hit, hitIndex) =>
                    hit.page === page
                      ? hit.boxes.map((box, boxIndex) => (
                          <span
                            key={`hit-${hitIndex}-${boxIndex}`}
                            className={hitIndex === activeHit ? `${styles.hit} ${styles.hitActive}` : styles.hit}
                            style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }}
                            aria-hidden="true"
                          />
                        ))
                      : null,
                  )}
                  <svg
                    className={styles.marks}
                    data-tool={tool}
                    viewBox="0 0 1 1"
                    preserveAspectRatio="none"
                    onPointerDown={(event) => onPointerDown(event, page, info.aspect)}
                    onPointerMove={(event) => onPointerMove(event, page, info.aspect)}
                    onPointerUp={(event) => finishStroke(event, true)}
                    onPointerCancel={(event) => finishStroke(event, false)}
                    onLostPointerCapture={(event) => finishStroke(event, true)}
                  >
                    {marks.map((mark) => (
                      <MarkShape key={mark.id} mark={mark} pageWidth={width} />
                    ))}
                    {draft && draft.page === page && colorTool && colorTool !== "note" ? (
                      <MarkShape
                        pageWidth={width}
                        mark={
                          colorTool === "underline"
                            ? { id: "draft", kind: "underline", color: colors.underline, from: draft.points[0], to: draft.points[draft.points.length - 1] }
                            : { id: "draft", kind: colorTool, color: colors[colorTool], width: STROKE_WIDTH[colorTool], points: draft.points }
                        }
                      />
                    ) : null}
                  </svg>
                  {marks.map((mark) =>
                    mark.kind === "note" ? (
                      <button
                        key={`note-${mark.id}`}
                        type="button"
                        className={styles.noteMark}
                        style={{ left: `${mark.at[0] * 100}%`, top: `${mark.at[1] * 100}%`, background: COLOR_VALUES[mark.color] }}
                        onClick={() => (tool === "eraser" ? removeMark(page, mark) : setEditingNote({ page, id: mark.id }))}
                        aria-label={mark.text ? `Note: ${mark.text}` : "Empty note"}
                        title={mark.text}
                      >
                        <StickyNote aria-hidden="true" />
                      </button>
                    ) : null,
                  )}
                  {editingNote && editingNote.page === page
                    ? marks
                        .filter((mark) => mark.id === editingNote.id && mark.kind === "note")
                        .map((mark) =>
                          mark.kind === "note" ? (
                            <div key={`edit-${mark.id}`} className={styles.noteEditor} style={{ left: `min(${mark.at[0] * 100}%, calc(100% - 240px))`, top: `${mark.at[1] * 100}%` }}>
                              <textarea
                                autoFocus
                                defaultValue={mark.text}
                                maxLength={2000}
                                placeholder="Write a note…"
                                onBlur={(event) => {
                                  updateNote(page, mark.id, event.target.value);
                                  setEditingNote(null);
                                }}
                              />
                            </div>
                          ) : null,
                        )
                    : null}
                </div>
              );
            })
          : null}
      </div>

      <div className={styles.toolbar} role="toolbar" aria-label="PDF tools">
        <div className={styles.group}>
          {TOOLS.map(({ id, label, Icon }) => (
            <button key={id} type="button" className={styles.toolButton} aria-pressed={tool === id} aria-label={label} title={label} onClick={() => setTool(id)}>
              <Icon aria-hidden="true" />
            </button>
          ))}
        </div>
        {colorTool ? (
          <div className={styles.group}>
            {TOOL_COLORS[colorTool].map((color) => (
              <button
                key={color}
                type="button"
                className={styles.swatch}
                style={{ background: COLOR_VALUES[color] }}
                aria-pressed={colors[colorTool] === color}
                aria-label={`${color} ${colorTool}`}
                onClick={() => setColors((current) => ({ ...current, [colorTool]: color }))}
              />
            ))}
          </div>
        ) : null}
        <div className={styles.group}>
          <button type="button" className={styles.toolButton} onClick={undo} aria-label="Undo" title="Undo">
            <Undo2 aria-hidden="true" />
          </button>
          <button type="button" className={styles.toolButton} onClick={redo} aria-label="Redo" title="Redo">
            <Redo2 aria-hidden="true" />
          </button>
        </div>
        <div className={styles.group}>
          <button type="button" className={styles.toolButton} onClick={() => setZoom((value) => ZOOMS[Math.max(0, ZOOMS.indexOf(value) - 1)] ?? value)} aria-label="Zoom out" title="Zoom out">
            <Minus aria-hidden="true" />
          </button>
          <span className={styles.zoom}>{Math.round(zoom * 100)}%</span>
          <button type="button" className={styles.toolButton} onClick={() => setZoom((value) => ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(value) + 1)] ?? value)} aria-label="Zoom in" title="Zoom in">
            <Plus aria-hidden="true" />
          </button>
        </div>
        <form
          className={styles.group}
          onSubmit={(event) => {
            event.preventDefault();
            goToPage(pageInput);
          }}
        >
          <input className={styles.pageInput} inputMode="numeric" value={pageInput} onChange={(event) => setPageInput(event.target.value)} onBlur={() => setPageInput(String(currentPage))} aria-label="Page number" />
          <span className={styles.zoom}>/ {pages.length || "…"}</span>
        </form>
      </div>
    </div>,
    document.body,
  );
}

/** One mark drawn in page fractions; widths are a fraction of the page width, drawn in screen pixels so the stretched y axis doesn't distort them. */
function MarkShape({ mark, pageWidth }: { mark: Mark; pageWidth: number }) {
  const color = COLOR_VALUES[mark.color];
  if (mark.kind === "note") return null;
  if (mark.kind === "underline") {
    return <line x1={mark.from[0]} y1={mark.from[1]} x2={mark.to[0]} y2={mark.to[1]} stroke={color} strokeWidth={Math.max(2, pageWidth * 0.003)} strokeLinecap="round" vectorEffect="non-scaling-stroke" />;
  }
  const points = mark.points.map(([x, y]) => `${x},${y}`).join(" ");
  return (
    <polyline
      points={mark.points.length === 1 ? `${points} ${points}` : points}
      fill="none"
      stroke={color}
      strokeOpacity={mark.kind === "highlight" ? 0.38 : 1}
      strokeWidth={Math.max(1, pageWidth * mark.width)}
      strokeLinecap={mark.kind === "highlight" ? "butt" : "round"}
      strokeLinejoin="round"
      vectorEffect="non-scaling-stroke"
    />
  );
}

/** Draws a page when it comes near the screen, again when the zoom changes. */
function PdfPageCanvas({ pdf, page, width }: { pdf: PDFDocumentProxy; page: number; width: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => entry && setVisible(entry.isIntersecting), { rootMargin: "800px 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let render: { cancel: () => void } | null = null;
    (async () => {
      const pdfPage = await pdf.getPage(page);
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const scale = width / pdfPage.getViewport({ scale: 1 }).width;
      const viewport = pdfPage.getViewport({ scale: scale * ratio });
      const element = canvas.current;
      const context = element?.getContext("2d");
      if (!element || !context || cancelled) return;
      element.width = Math.floor(viewport.width);
      element.height = Math.floor(viewport.height);
      const task = pdfPage.render({ canvasContext: context, viewport, canvas: element });
      render = task;
      await task.promise;
    })().catch(() => undefined);
    return () => {
      cancelled = true;
      render?.cancel();
    };
  }, [pdf, page, width, visible]);

  return <canvas ref={canvas} className={styles.canvas} aria-hidden="true" />;
}
