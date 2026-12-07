"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";
import ReactMarkdown from "react-markdown";
import toast from "react-hot-toast";
import { BookOpen, Cpu, FileText, Globe, History, Layers, LayoutDashboard, ListChecks, ListTree, Loader2, NotebookText, PlayCircle, RotateCcw, Send, SquarePen, X } from "lucide-react";
import { matchingCommands, parseCommand } from "@/lib/rangan/commands";
import { isRanganModelChoice, RANGAN_MODEL_CHOICES, readModelChoice, saveModelChoice, type RanganModelChoice } from "@/lib/rangan/models";
import { useNotePanelStore } from "@/hooks/use-note-panel-store";
import { useRanganStore, type RanganCitationView, type RanganTurn } from "@/hooks/use-rangan-store";
import { CITATION_HREF_PREFIX, linkCitations, type OpenTarget } from "@/lib/rangan/citations";
import { RanganLogo } from "./rangan-launcher";
import { openBoard } from "./board-actions";
import { useOpenPage } from "@/hooks/use-open-page";
import { progressLabel } from "@/lib/rangan/progress";
import { RanganExploreCard } from "./rangan-explore-card";
import { RanganBoardEditCard, RanganMapCard } from "./rangan-map-card";
import { RanganPageDraftCard, RanganPageEditCard } from "./rangan-page-card";
import { RanganPlanCard } from "./rangan-plan-card";
import { RanganTaskCard } from "./rangan-task-card";
import { RanganHistory } from "./rangan-history";
import { RanganTalkButton, RanganVoiceBar, RanganVoiceProblem, stopVoice, useVoiceStore } from "./rangan-voice";
import { RanganSourcePicker, RanganStudyResult, STUDY_ACTION_LABEL, type StudyAction } from "./rangan-study";
import { isExploreRequest } from "@/lib/rangan/discover";
import { splitBeyond } from "@/lib/rangan/trust";
import { resetLabel } from "@/lib/rangan/usage";
import type { RanganUsageSummary } from "@/lib/models/rangan.model";
import "./rangan.css";

const NotePdfViewer = dynamic(() => import("@/components/notes/note-pdf-viewer").then((mod) => mod.NotePdfViewer), {
  ssr: false,
});

const EXAMPLES = [
  "What did I write about this topic?",
  "Explain recursion with an example",
  "/note photosynthesis for class 10",
  "/plan my revision for the next two weeks",
];

const SOURCE_LABEL: Record<string, string> = { note: "Page", pdf: "PDF", transcript: "Video", item: "Shelf", board: "Board", web: "Wikipedia" };
/** Where a source sits in the order Rangan looks: what is open first, then the library, then the web. */
const openLabel = (sourceType: string) => (sourceType === "board" ? "This board" : "This page");

type PdfOpen = { assetId: string; title: string; page: number };

function SourceIcon({ type }: { type: string }) {
  if (type === "pdf") return <FileText size={14} aria-hidden />;
  if (type === "note") return <NotebookText size={14} aria-hidden />;
  if (type === "web") return <Globe size={14} aria-hidden />;
  if (type === "board") return <LayoutDashboard size={14} aria-hidden />;
  return <BookOpen size={14} aria-hidden />;
}

function Answer({ turn, onOpen }: { turn: Extract<RanganTurn, { role: "assistant" }>; onOpen: (citation: RanganCitationView) => void }) {
  const byNumber = new Map(turn.citations.map((citation) => [citation.n, citation]));
  const numbers = turn.citations.map((citation) => citation.n);
  const { sourced, beyond } = splitBeyond(turn.content);
  const fromWeb = turn.citations.some((citation) => citation.sourceType === "web");
  const markdown = (text: string) => (
    <ReactMarkdown
      disallowedElements={["img"]}
      components={{
        a: ({ href, children }) => {
          if (href?.startsWith(CITATION_HREF_PREFIX)) {
            const citation = byNumber.get(Number(href.slice(CITATION_HREF_PREFIX.length)));
            if (!citation) return <>{children}</>;
            return (
              <button
                type="button"
                className={`rangan-cite${citation.sourceType === "web" ? " web" : ""}`}
                title={`${citation.title}${citation.heading ? ` › ${citation.heading}` : ""}`}
                onClick={() => onOpen(citation)}
                disabled={!citation.open}
              >
                {citation.n}
              </button>
            );
          }
          const safe = href && /^https?:\/\//i.test(href);
          return safe ? (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ) : (
            <>{children}</>
          );
        },
      }}
    >
      {linkCitations(text, numbers)}
    </ReactMarkdown>
  );
  return (
    <div className="rangan-answer">
      {sourced.trim() ? markdown(sourced) : null}
      {beyond ? (
        <div className="rangan-beyond" role="note">
          <div className="rangan-beyond-label">Beyond your sources · not checked, so verify this</div>
          {markdown(beyond)}
        </div>
      ) : null}
      {turn.partial ? (
        <p className="rangan-partial">This is long, so Rangan summarized evenly spaced parts of it.</p>
      ) : null}
      {turn.support && turn.support.removed > 0 ? (
        <p className="rangan-partial">
          Rangan checked its sources and took off {turn.support.removed} citation{turn.support.removed === 1 ? "" : "s"} the source didn&apos;t
          support. Treat those sentences as unchecked.
        </p>
      ) : null}
      {turn.support && !turn.support.checked ? (
        <p className="rangan-partial">Rangan couldn&apos;t double-check its citations this time. Open the sources to confirm.</p>
      ) : null}
      {turn.citations.length > 0 ? (
        <div className="rangan-sources" aria-label="Sources">
          <div className="rangan-sources-label">{fromWeb ? "Sources" : turn.citations.every((citation) => citation.origin === "open") ? `From ${openLabel(turn.citations[0].sourceType).toLowerCase()}` : "From your library"}</div>
          {turn.citations.map((citation) => (
            <button
              key={citation.n}
              type="button"
              className="rangan-source"
              onClick={() => onOpen(citation)}
              disabled={!citation.open}
            >
              <span className="rangan-source-n">{citation.n}</span>
              <span className="rangan-source-body">
                <span className="rangan-source-title">
                  <SourceIcon type={citation.sourceType} />
                  <span className="rangan-source-name">{citation.title || "Untitled"}</span>
                  <span className="rangan-source-kind">
                    {citation.origin === "open"
                      ? openLabel(citation.sourceType)
                      : citation.open?.kind === "pdf"
                        ? `p. ${citation.open.page}`
                        : SOURCE_LABEL[citation.sourceType] ?? ""}
                  </span>
                </span>
                {citation.heading && citation.open?.kind !== "pdf" ? (
                  <span className="rangan-source-heading">{citation.heading}</span>
                ) : null}
                <span className="rangan-source-snippet">{citation.snippet}</span>
              </span>
            </button>
          ))}
        </div>
      ) : null}
      {turn.video ? (
        <a className="rangan-answer-video" href={`https://www.youtube.com/watch?v=${encodeURIComponent(turn.video.videoId)}`} target="_blank" rel="noopener noreferrer">
          <PlayCircle size={16} aria-hidden />
          <span>
            <span className="rangan-plan-meta">Watch a lesson on YouTube</span>
            <strong>{turn.video.title}</strong>
            {turn.video.channel ? <span className="rangan-plan-meta">{turn.video.channel}</span> : null}
          </span>
        </a>
      ) : null}
    </div>
  );
}

/**
 * How many of today's questions are left, and when that resets in the
 * reader's own time. A change shows for a moment ("Used 1", "1 given back"),
 * so it is clear what each request cost.
 */
function UsagePill({ usage }: { usage: RanganUsageSummary }) {
  const previous = useRef<{ used: number; resetAt: string } | null>(null);
  const [change, setChange] = useState<string | null>(null);

  useEffect(() => {
    const before = previous.current;
    previous.current = { used: usage.used, resetAt: usage.resetAt };
    // Only a change within the same day; a new day's reset is not "given back".
    if (!before || before.resetAt !== usage.resetAt || before.used === usage.used) return;
    const delta = usage.used - before.used;
    setChange(delta > 0 ? `Used ${delta}` : `${-delta} given back`);
    const timer = window.setTimeout(() => setChange(null), 2800);
    return () => window.clearTimeout(timer);
  }, [usage.used, usage.resetAt]);

  const reset = resetLabel(usage.resetAt);
  return (
    <span className={`rangan-usage${usage.remaining <= 3 ? " low" : ""}`} title={reset ? `Resets at ${reset} your time (midnight UTC)` : "Resets at midnight UTC"}>
      {usage.remaining} of {usage.limit} left today
      {usage.remaining <= 3 && reset ? <span className="rangan-usage-reset"> · resets {reset}</span> : null}
      {change ? (
        <span className="rangan-usage-change" role="status">
          {" "}
          · {change}
        </span>
      ) : null}
    </span>
  );
}

/** Rangan's side panel: ask about your library, get answers that cite it. */
export function RanganPanel() {
  const router = useRouter();
  const pathname = usePathname();
  const { turns, pending, usage, close, ask, retry, clear, summarize, explore, tip } = useRanganStore();
  const boardNoteId = useNotePanelStore((state) => state.noteId);
  const [draft, setDraft] = useState("");
  const [pdf, setPdf] = useState<PdfOpen | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [showHistory, setShowHistory] = useState(false);
  /** A study tool in use: choosing what from the library, or its quiz or flashcards. */
  const [study, setStudy] = useState<
    | { step: "pick"; action: StudyAction }
    | { step: "result"; action: Exclude<StudyAction, "summarize">; source: { ref: string; title: string }; runId: string }
    | null
  >(null);
  const voiceMode = useVoiceStore((state) => state.mode);

  // Closing the panel ends voice typing or voice mode: the microphone is never left on.
  useEffect(() => () => stopVoice(), []);
  const loadingConversation = useRanganStore((state) => state.loadingConversation);
  const file = useRanganStore((state) => state.file);
  const setFile = useRanganStore((state) => state.setFile);
  const followUp = useRanganStore((state) => state.followUp);

  // "Add X to it" about a saved page or board: open it, wait until it is on screen, then ask again there.
  useEffect(() => {
    if (!followUp) return;
    const { open, request } = followUp;
    const href = open.type === "page" ? `/notes/${encodeURIComponent(open.noteId)}` : `/workspaces/${encodeURIComponent(open.boardId)}`;
    const isOpen = () => (open.type === "page" ? useOpenPage.getState().page?.noteId === open.noteId : openBoard()?.id === open.boardId);
    if (!isOpen()) router.push(href);
    const started = Date.now();
    const timer = window.setInterval(() => {
      if (isOpen()) {
        window.clearInterval(timer);
        useRanganStore.getState().clearFollowUp();
        void retry(request);
      } else if (Date.now() - started > 15_000) {
        window.clearInterval(timer);
        useRanganStore.getState().clearFollowUp();
        toast.error("That didn't open in time. Open it and ask again.");
      }
    }, 300);
    return () => window.clearInterval(timer);
  }, [followUp, retry, router]);
  const onBoard = pathname?.startsWith("/workspaces/") ?? false;
  const spent = usage !== null && usage.remaining <= 0;
  // The page in front of the student: the open page, or the page in the board's side panel.
  const pageMatch = pathname?.match(/^\/notes\/([^/?#]+)/);
  const currentNoteId = pageMatch ? decodeURIComponent(pageMatch[1]) : onBoard ? boardNoteId : null;

  useEffect(() => {
    // With a mouse or trackpad, the box is ready to type in. On a phone, focusing it
    // brought up the keyboard over a panel still sliding in (Android): the student taps
    // the box, Talk or a study tool when they want.
    if (window.matchMedia("(pointer: fine)").matches) inputRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTo({ top: list.scrollHeight, behavior: "smooth" });
  }, [turns.length, pending]);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !pdf) close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, pdf]);

  const isNarrow = () => typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches;

  /** Runs a study tool on a source: a summary in the chat, or a quiz or flashcards in the panel. */
  const runStudy = (action: StudyAction, source: { ref: string; title: string }) => {
    if (action === "summarize") {
      setStudy(null);
      void summarize(source.ref, `Summarize ${source.title || "this"}`);
      return;
    }
    setStudy({ step: "result", action, source, runId: `${Date.now()}-${Math.random().toString(36).slice(2)}` });
  };

  /** A study tool from the chips: on the open page, or picked from the library. */
  const startStudy = (action: StudyAction) => {
    setShowHistory(false);
    if (file) runStudy(action, file);
    else if (currentNoteId) runStudy(action, { ref: `note:${currentNoteId}`, title: action === "summarize" ? "this page" : useOpenPage.getState().page?.title || "this page" });
    else setStudy({ step: "pick", action });
  };

  const openCitation = (citation: RanganCitationView) => {
    const target: OpenTarget | null = citation.open;
    if (!target) return;
    if (target.kind === "pdf") {
      setPdf({ assetId: target.assetId, title: citation.title, page: target.page });
      return;
    }
    if (target.kind === "note") {
      if (onBoard) {
        // Stay on the board: the note opens in the board's side panel.
        close();
        useNotePanelStore.getState().open(target.noteId);
        return;
      }
      if (isNarrow()) close();
      router.push(`/notes/${encodeURIComponent(target.noteId)}${target.blockId ? `#${target.blockId}` : ""}`);
      return;
    }
    if (target.kind === "web") {
      window.open(target.url, "_blank", "noopener,noreferrer");
      return;
    }
    if (target.kind === "board" && pathname === `/workspaces/${target.boardId}`) {
      // Already on that board.
      if (isNarrow()) close();
      return;
    }
    const href = target.kind === "board" ? `/workspaces/${encodeURIComponent(target.boardId)}` : `/shelf/${encodeURIComponent(target.itemId)}`;
    if (onBoard) {
      window.open(href, "_blank", "noopener");
      return;
    }
    if (isNarrow()) close();
    router.push(href);
  };

  /** Sends a question, typed or spoken. */
  const send = (text: string) => {
    const question = text.trim();
    if (!question || pending || spent) return;
    setShowHistory(false);
    // "/summarize", "/quiz", "/flashcards" and "/explore" open their own tools.
    const parsed = parseCommand(question);
    if (parsed?.command === "summarize" || parsed?.command === "quiz" || parsed?.command === "flashcards") {
      startStudy(parsed.command);
      return;
    }
    if (parsed?.command === "explore") {
      void explore(currentNoteId ? `note:${currentNoteId}` : undefined, "/explore");
      return;
    }
    // "What should I explore next?" gets a card built from the page in front of the student.
    if (!file && isExploreRequest(question)) void explore(currentNoteId ? `note:${currentNoteId}` : undefined, question);
    else void ask(question);
  };

  const submit = () => {
    if (!draft.trim() || pending || spent) return;
    setDraft("");
    send(draft);
  };

  const commandMenu = matchingCommands(draft);
  const pickCommand = (name: string) => {
    setDraft(`/${name} `);
    inputRef.current?.focus();
  };

  const onInputKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Tab or Enter on a half-typed command completes the first match.
    if ((event.key === "Tab" || event.key === "Enter") && !event.shiftKey && commandMenu.length > 0 && !parseCommand(draft)) {
      event.preventDefault();
      pickCommand(commandMenu[0].name);
      return;
    }
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  let body: ReactNode;
  if (showHistory) {
    body = <RanganHistory onDone={() => setShowHistory(false)} />;
  } else if (loadingConversation) {
    body = (
      <div className="rangan-thinking" aria-live="polite">
        <Loader2 size={15} className="rangan-spin" aria-hidden /> Opening your chat…
      </div>
    );
  } else if (turns.length === 0 && !pending) {
    body = (
      <div className="rangan-empty">
        <RanganLogo size={64} className="rangan-empty-logo" />
        <p className="rangan-empty-title">Ask Rangan anything</p>
        <p className="rangan-empty-text">Questions, explanations and plans, with links when your pages, PDFs or videos have the answer. Type / to make pages, boards, tasks and study plans.</p>
        <div className="rangan-examples">
          {EXAMPLES.map((example) => (
            <button
              key={example}
              type="button"
              className="rangan-example"
              onClick={() => {
                setDraft(example);
                inputRef.current?.focus();
              }}
            >
              {example}
            </button>
          ))}
        </div>
      </div>
    );
  } else {
    body = (
      <>
        {turns.map((turn) =>
          turn.role === "user" ? (
            <div key={turn.id} className="rangan-question">
              {turn.quote ? <blockquote className="rangan-quote">{turn.quote}</blockquote> : null}
              {turn.content}
            </div>
          ) : turn.role === "assistant" ? (
            <Answer key={turn.id} turn={turn} onOpen={openCitation} />
          ) : turn.role === "page" ? (
            <RanganPageDraftCard
              key={turn.id}
              turn={turn}
              onBoard={onBoard}
              onNavigate={() => {
                if (isNarrow() && !onBoard) close();
              }}
            />
          ) : turn.role === "map" ? (
            <RanganMapCard
              key={turn.id}
              turn={turn}
              onNavigate={() => {
                if (isNarrow()) close();
              }}
            />
          ) : turn.role === "board-edit" ? (
            <RanganBoardEditCard key={turn.id} turn={turn} />
          ) : turn.role === "edit" ? (
            <RanganPageEditCard key={turn.id} turn={turn} />
          ) : turn.role === "explore" ? (
            <RanganExploreCard
              key={turn.id}
              turn={turn}
              onOpen={(link) => openCitation({ ...link, n: 0 })}
              onAsk={(question) => void ask(question)}
              onBoard={onBoard}
              onNavigate={() => {
                if (isNarrow() && !onBoard) close();
              }}
            />
          ) : turn.role === "task" ? (
            <RanganTaskCard
              key={turn.id}
              turn={turn}
              onNavigate={() => {
                if (isNarrow() || onBoard) close();
              }}
            />
          ) : turn.role === "plan" ? (
            <RanganPlanCard
              key={turn.id}
              turn={turn}
              onNavigate={() => {
                // The planner page replaces what's in front; on phones the panel would cover it.
                if (isNarrow() || onBoard) close();
              }}
            />
          ) : (
            <div key={turn.id} className="rangan-error" role="alert">
              <span>{turn.content}</span>
              {turn.retry ? (
                <button type="button" className="rangan-retry" onClick={() => turn.retry && void retry(turn.retry)}>
                  <RotateCcw size={13} aria-hidden /> Try again
                </button>
              ) : null}
            </div>
          ),
        )}
        {pending ? (
          <div className="rangan-thinking" aria-live="polite">
            <Loader2 size={15} className="rangan-spin" aria-hidden /> <RanganProgress />
          </div>
        ) : null}
      </>
    );
  }

  return createPortal(
    <>
      <aside className="rangan-panel" aria-label="Rangan" data-workspace-overlay="true">
        <header className="rangan-header">
          <div className="rangan-heading">
            <RanganLogo size={28} className="rangan-header-logo" />
            <span className="rangan-name">Rangan</span>
            {usage ? <UsagePill usage={usage} /> : null}
          </div>
          <div className="rangan-header-actions">
            {turns.length > 0 && !showHistory ? (
              <button type="button" className="rangan-icon-btn" onClick={clear} aria-label="New chat" title="New chat (this one stays in your chats)" disabled={pending}>
                <SquarePen size={16} />
              </button>
            ) : null}
            <button
              type="button"
              className={`rangan-icon-btn${showHistory ? " on" : ""}`}
              onClick={() => setShowHistory((shown) => !shown)}
              aria-label={showHistory ? "Back to the chat" : "Your chats"}
              aria-pressed={showHistory}
              title="Your chats"
            >
              <History size={17} />
            </button>
            <button type="button" className="rangan-icon-btn" onClick={close} aria-label="Close Rangan" title="Close (Esc)">
              <X size={18} />
            </button>
          </div>
        </header>

        <div className="rangan-messages" ref={listRef}>
          {study?.step === "pick" ? (
            <RanganSourcePicker action={study.action} onBack={() => setStudy(null)} onPick={(source) => runStudy(study.action, { ref: source.ref, title: source.title })} />
          ) : study?.step === "result" ? (
            <RanganStudyResult runId={study.runId} action={study.action} source={study.source} onDone={() => setStudy(null)} onOpenPdf={setPdf} />
          ) : (
            body
          )}
        </div>

        <form
          className="rangan-compose"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <RanganVoiceProblem />
          <RanganVoiceBar />
          {file ? (
            <p className="rangan-file">
              <span>Looking at: {file.title}</span>
              <button type="button" onClick={() => setFile(null)} aria-label="Stop looking at this file" title="Stop looking at this file">
                <X size={13} aria-hidden />
              </button>
            </p>
          ) : null}
          {!spent && voiceMode !== "conversation" && !study ? (
            <div className="rangan-chips" role="group" aria-label="Study tools">
              {(["summarize", "quiz", "flashcards"] as const).map((action) => (
                <button
                  key={action}
                  type="button"
                  className="rangan-chip"
                  disabled={pending}
                  onClick={() => startStudy(action)}
                  title={file ? `${STUDY_ACTION_LABEL[action]} this file` : currentNoteId ? `${STUDY_ACTION_LABEL[action]} this page` : `${STUDY_ACTION_LABEL[action]}: pick from your library`}
                >
                  {action === "summarize" ? <ListTree size={14} aria-hidden /> : action === "quiz" ? <ListChecks size={14} aria-hidden /> : <Layers size={14} aria-hidden />} {STUDY_ACTION_LABEL[action]}
                </button>
              ))}
            </div>
          ) : null}
          {tip && !pending ? <p className="rangan-tip">{tip}</p> : null}
          {commandMenu.length > 0 ? (
            <div className="rangan-commands" role="listbox" aria-label="Commands">
              {commandMenu.map((entry) => (
                <button key={entry.name} type="button" role="option" aria-selected={false} className="rangan-command" onClick={() => pickCommand(entry.name)}>
                  <span className="rangan-command-name">/{entry.name}</span>
                  <span className="rangan-command-label">{entry.label}</span>
                </button>
              ))}
            </div>
          ) : null}
          <div className="rangan-input-row">
            <textarea
              ref={inputRef}
              className="rangan-input"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={onInputKey}
              placeholder={spent ? "You've used today's questions" : voiceMode === "conversation" ? "Talk is on: just speak" : "Ask anything, or type / for commands"}
              aria-label="Ask Rangan"
              rows={1}
              maxLength={2_000}
              disabled={spent}
            />
            <RanganTalkButton send={send} disabled={pending || spent} />
            <button type="submit" className="rangan-send" aria-label="Send" disabled={!draft.trim() || pending || spent}>
              {pending ? <Loader2 size={16} className="rangan-spin" /> : <Send size={16} />}
            </button>
          </div>
          <div className="rangan-foot">
            <RanganModelPicker />
            <p className="rangan-privacy">Rangan can make mistakes. Always verify important information.</p>
          </div>
        </form>
      </aside>
      {pdf ? <NotePdfViewer assetId={pdf.assetId} title={pdf.title} initialPage={pdf.page} onClose={() => setPdf(null)} /> : null}
    </>,
    document.body,
  );
}

/** Which model answers: "Auto" runs the usual free chain; a pick is tried first. Remembered on this device. */
function RanganModelPicker() {
  const [choice, setChoice] = useState<RanganModelChoice>("auto");
  useEffect(() => setChoice(readModelChoice()), []);
  const current = RANGAN_MODEL_CHOICES.find((option) => option.id === choice);
  return (
    <label className="rangan-model" title={current?.hint}>
      <Cpu size={13} aria-hidden />
      <span className="rangan-sr">Model</span>
      <select
        value={choice}
        onChange={(event) => {
          const next = event.target.value;
          if (!isRanganModelChoice(next)) return;
          setChoice(next);
          saveModelChoice(next);
        }}
        aria-label="Rangan's model"
      >
        {RANGAN_MODEL_CHOICES.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** What Rangan is doing while a request is in flight, a step at a time. */
function RanganProgress() {
  const request = useRanganStore((state) => state.pendingRequest);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    setSeconds(0);
    const started = Date.now();
    const timer = window.setInterval(() => setSeconds((Date.now() - started) / 1000), 1000);
    return () => window.clearInterval(timer);
  }, [request]);
  if (!request) return <>Thinking…</>;
  const where = { pageOpen: Boolean(useOpenPage.getState().page), boardOpen: Boolean(openBoard()) };
  return <>{progressLabel(request, where, seconds)}</>;
}
