// ---------------------------------------------------------------------------
// Is there already one? Pages, canvases and planner tasks the student has
// that match what Rangan is about to make.
// ---------------------------------------------------------------------------
//
// Pure. Rangan still makes what was asked for; these only let it say "you
// already have …" so the student can open or add to the old one instead of
// ending up with two.

const STOP = new Set([
  "a", "an", "the", "and", "or", "of", "on", "in", "into", "to", "for", "with", "about", "by", "at", "from",
  "my", "your", "our", "notes", "note", "page", "pages", "board", "canvas", "map", "mind", "guide", "basics",
  "introduction", "intro", "overview", "explained", "class", "chapter", "lesson", "plan", "roadmap", "untitled",
]);

/** The words that carry a title's meaning, lower case, without emoji, punctuation or filler. */
export function titleWords(title: string): string[] {
  return title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .map((word) => (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word))
    .filter((word) => word.length >= 2 && !STOP.has(word));
}

/**
 * Titles about the same subject: every meaning word of the shorter one is in
 * the longer one. "SQL Joins" matches "SQL joins explained"; "SQL" alone does
 * not match "SQL joins", which is narrower.
 */
export function sameSubject(a: string, b: string): boolean {
  const left = new Set(titleWords(a));
  const right = new Set(titleWords(b));
  if (left.size === 0 || right.size === 0) return false;
  const [small, large] = left.size <= right.size ? [left, right] : [right, left];
  const shared = [...small].filter((word) => large.has(word)).length;
  // All of the shorter title, and not a one-word title inside a much longer one.
  return shared === small.size && (small.size >= 2 || large.size <= 3);
}

/** The student's pages or canvases about the same subject as `subject` or `title`, best first, at most three. */
export function similarItems<T extends { id: string; title: string }>(subject: string, title: string | null, candidates: readonly T[], skip: readonly string[] = []): T[] {
  return candidates
    .filter((candidate) => !skip.includes(candidate.id) && (sameSubject(subject, candidate.title) || (title ? sameSubject(title, candidate.title) : false)))
    .slice(0, 3);
}

export type PlannerTask = { id: string; title: string; day: string | null; time: string | null };

const DAY_MS = 86_400_000;

/**
 * The planner task a draft repeats: the same task (same meaning words, in any
 * order) due within a week of it, the nearest first. Null when it is new.
 */
export function repeatedTask(draft: { title: string; day: string }, tasks: readonly PlannerTask[]): PlannerTask | null {
  const words = titleWords(draft.title).sort().join(" ");
  if (!words) return null;
  const due = Date.parse(`${draft.day}T00:00:00Z`);
  const same = tasks
    .filter((task) => titleWords(task.title).sort().join(" ") === words)
    .map((task) => ({ task, gap: task.day ? Math.abs(Date.parse(`${task.day}T00:00:00Z`) - due) / DAY_MS : 0 }))
    .filter((entry) => entry.gap <= 7)
    .sort((a, b) => a.gap - b.gap);
  return same[0]?.task ?? null;
}

/**
 * Words from a follow-up that name what it is about, so "add a quiz to the
 * page" means the page even when tasks were made after it.
 */
export function namedKind(message: string): "page" | "board" | "tasks" | null {
  if (/\b(page|note|notes|doc|document)\b/i.test(message)) return "page";
  if (/\b(board|canvas|mind ?map|map|flowchart|diagram|roadmap|whiteboard)\b/i.test(message)) return "board";
  if (/\b(tasks?|planner|to-?dos?|reminders?)\b/i.test(message)) return "tasks";
  return null;
}
