// ---------------------------------------------------------------------------
// The conversation as Rangan is told it: words, and what it made
// ---------------------------------------------------------------------------
//
// Pure. Chat answers are sent as they were. Pages, boards, edits, tasks and
// plans are cards, not text, so each is told as one line ("I wrote a page
// 'JWT basics'…"). Without that, "add the FS module to it" or "make a board
// on what you just wrote" has nothing to refer to.

import type { RanganTurn } from "@/hooks/use-rangan-store";
import { namedKind } from "@/lib/rangan/existing";

export type HistoryTurn = { role: "user" | "assistant"; content: string };

const list = (items: readonly string[], max = 8) => {
  const shown = items.map((item) => item.trim()).filter(Boolean).slice(0, max);
  return shown.length ? `${shown.join("; ")}${items.length > max ? "; …" : ""}` : "";
};

/** One turn as text, or null for turns that aren't part of the conversation (errors). */
export function historyText(turn: RanganTurn): HistoryTurn | null {
  switch (turn.role) {
    case "user":
      return { role: "user", content: turn.quote ? `About this selected text: "${turn.quote}"\n${turn.content}` : turn.content };
    case "assistant":
      return { role: "assistant", content: turn.content };
    case "page": {
      const sections = list(turn.draft.outline);
      const state = turn.noteId ? "The student created it." : "Not created yet.";
      return { role: "assistant", content: `I wrote a new page, "${turn.draft.title}". ${state}${sections ? ` Its sections: ${sections}.` : ""}` };
    }
    case "map": {
      const branches = list(turn.map.outline.filter((line) => !line.startsWith(" ")));
      const state = turn.boardId ? "The student created the board." : "Not created yet.";
      return { role: "assistant", content: `I drafted a board (mind map), "${turn.map.draft.title}". ${state}${branches ? ` Branches: ${branches}.` : ""}` };
    }
    case "edit":
      return { role: "assistant", content: `I suggested a change to the open page: ${turn.edit.summary} ${turn.applied ? "The student applied it." : "Not applied yet."}` };
    case "board-edit":
      return { role: "assistant", content: `I suggested a change to the open board: ${turn.edit.summary} ${turn.applied ? "The student applied it." : "Not applied yet."}` };
    case "task":
      return { role: "assistant", content: `I drafted planner tasks: ${list(turn.tasks.map((task) => `${task.title} (${task.day}${task.time ? ` ${task.time}` : ""})`))}. ${turn.saved ? "The student added them." : "Not added yet."}` };
    case "plan":
      return { role: "assistant", content: `I made a study plan: ${turn.plan.goal}. ${turn.saved ? "The student added it to the planner." : "Not added yet."}` };
    case "explore":
      return { role: "assistant", content: `I suggested what to explore next: ${list(turn.explore.gaps.map((gap) => gap.concept))}.` };
    default:
      return null;
  }
}

/** The last `turns` turns, each cut to `chars` characters, oldest first. */
export function conversationHistory(all: readonly RanganTurn[], turns: number, chars: number): HistoryTurn[] {
  return all
    .map(historyText)
    .filter((turn): turn is HistoryTurn => turn !== null && turn.content.trim().length > 0)
    .slice(-turns)
    .map((turn) => ({ role: turn.role, content: turn.content.slice(0, chars) }));
}

/** What Rangan last made, as the ask endpoint takes it. */
export type MadeThing =
  | { kind: "page"; title: string; markdown: string; noteId?: string }
  | { kind: "board"; title: string; outline: string[]; boardId?: string }
  | { kind: "tasks"; tasks: Array<{ title: string; day: string; time?: string; id?: string }>; saved: boolean };

/** How far back a made thing still counts as "it": a few exchanges, not the whole chat. */
const MADE_WITHIN_TURNS = 6;

/**
 * The page, board or tasks Rangan made most recently in the last few turns,
 * with the turn it came from, so "add X to it" changes that thing. When the
 * message names a kind ("add a quiz to the page"), the latest of that kind
 * is meant, even if something else was made after it.
 */
export function lastMade(all: readonly RanganTurn[], message = ""): { turnId: string; made: MadeThing } | null {
  const recent = all.slice(-MADE_WITHIN_TURNS);
  const named = namedKind(message);
  if (named) {
    const kind = { page: "page", board: "map", tasks: "task" }[named];
    const latest = [...recent].reverse().find((turn) => turn.role === kind);
    if (latest) return lastMade([latest]);
  }
  for (let index = recent.length - 1; index >= 0; index -= 1) {
    const turn = recent[index];
    if (turn.role === "page") {
      return { turnId: turn.id, made: { kind: "page", title: turn.draft.title.slice(0, 300), markdown: turn.draft.markdown.slice(0, 24_000), ...(turn.noteId ? { noteId: turn.noteId } : {}) } };
    }
    if (turn.role === "map") {
      return {
        turnId: turn.id,
        made: { kind: "board", title: turn.map.draft.title.slice(0, 300), outline: turn.map.outline.slice(0, 80).map((line) => line.slice(0, 300)), ...(turn.boardId ? { boardId: turn.boardId } : {}) },
      };
    }
    if (turn.role === "task") {
      return {
        turnId: turn.id,
        made: {
          kind: "tasks",
          tasks: turn.tasks.slice(0, 20).map((task, at) => ({ title: task.title.slice(0, 300), day: task.day, ...(task.time ? { time: task.time } : {}), ...(turn.ids?.[at] ? { id: turn.ids[at] } : {}) })),
          saved: turn.saved !== null,
        },
      };
    }
  }
  return null;
}
