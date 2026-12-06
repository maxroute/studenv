/**
 * A student's marks on a PDF page: highlighter and pen strokes, underlines and
 * sticky notes. Coordinates are fractions of the page (0 to 1, x across, y
 * down), so marks stay in place at every zoom level and screen size.
 */
import { z } from "zod";

export const MARK_COLORS = ["yellow", "green", "blue", "pink", "orange", "red", "black"] as const;
export type MarkColor = (typeof MARK_COLORS)[number];

/** Most marks one page keeps, and most points one stroke keeps. */
export const MAX_MARKS_PER_PAGE = 400;
export const MAX_POINTS_PER_STROKE = 1500;
export const MAX_NOTE_LENGTH = 2000;
/** Highest page number accepted (no real PDF a student reads is longer). */
export const MAX_PAGE = 5000;

const fraction = z.number().finite().min(0).max(1);
const id = z.string().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/);
const color = z.enum(MARK_COLORS);
const point = z.tuple([fraction, fraction]);

const strokeSchema = z.object({
  id,
  kind: z.enum(["highlight", "pen"]),
  color,
  /** Line width as a fraction of the page width. */
  width: z.number().finite().min(0.0005).max(0.08),
  points: z.array(point).min(1).max(MAX_POINTS_PER_STROKE),
}).strict();

const underlineSchema = z.object({ id, kind: z.literal("underline"), color, from: point, to: point }).strict();

const noteSchema = z.object({ id, kind: z.literal("note"), color, at: point, text: z.string().max(MAX_NOTE_LENGTH) }).strict();

export const markSchema = z.discriminatedUnion("kind", [
  strokeSchema.extend({ kind: z.literal("highlight") }),
  strokeSchema.extend({ kind: z.literal("pen") }),
  underlineSchema,
  noteSchema,
]);
export type Mark = z.infer<typeof markSchema>;

export const pageMarksSchema = z.array(markSchema).max(MAX_MARKS_PER_PAGE);

/** What the client sends to save one page: its marks and the version it started from (0 for a new page). */
export const savePageMarksSchema = z.object({
  version: z.number().int().min(0),
  marks: pageMarksSchema,
}).strict();

export const pageNumberSchema = z.coerce.number().int().min(1).max(MAX_PAGE);

/** Marks read back from the database; anything that no longer fits is dropped, never thrown. */
export function parseStoredMarks(json: string): Mark[] {
  try {
    const value: unknown = JSON.parse(json);
    if (!Array.isArray(value)) return [];
    const marks: Mark[] = [];
    for (const entry of value) {
      const parsed = markSchema.safeParse(entry);
      if (parsed.success) marks.push(parsed.data);
    }
    return marks.slice(0, MAX_MARKS_PER_PAGE);
  } catch {
    return [];
  }
}

/** A change made on this device and not yet saved. */
export type MarkOp = { type: "add"; mark: Mark } | { type: "remove"; id: string };

/**
 * The page after this device's unsaved changes. Used to put local changes on
 * top of what another device saved meanwhile, so neither side's work is lost:
 * an add replaces a mark with the same id, a remove of a mark that is already
 * gone does nothing.
 */
export function applyMarkOps(marks: readonly Mark[], ops: readonly MarkOp[]): Mark[] {
  let next = [...marks];
  for (const op of ops) {
    if (op.type === "add") next = [...next.filter((mark) => mark.id !== op.mark.id), op.mark];
    else next = next.filter((mark) => mark.id !== op.id);
  }
  return next.slice(-MAX_MARKS_PER_PAGE);
}

/** Rounds a coordinate so saved marks stay small (1/10000 of a page is far below a pixel). */
export const roundFraction = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 10000) / 10000;

/** Keeps a stroke under the point limit by dropping every other point until it fits. */
export function thinPoints(points: ReadonlyArray<readonly [number, number]>): Array<[number, number]> {
  let result = points.map(([x, y]): [number, number] => [roundFraction(x), roundFraction(y)]);
  while (result.length > MAX_POINTS_PER_STROKE) result = result.filter((_, index) => index % 2 === 0 || index === result.length - 1);
  return result;
}

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * The topmost mark under a point, for the eraser. `aspect` is the page's
 * height divided by its width, so distances are measured in real proportions;
 * `tolerance` is a fraction of the page width.
 */
export function markAt(marks: readonly Mark[], x: number, y: number, aspect: number, tolerance: number): Mark | null {
  const sy = (value: number) => value * aspect;
  for (let index = marks.length - 1; index >= 0; index -= 1) {
    const mark = marks[index];
    if (mark.kind === "note") {
      if (Math.hypot(x - mark.at[0], sy(y) - sy(mark.at[1])) <= tolerance * 2) return mark;
      continue;
    }
    const line = mark.kind === "underline" ? [mark.from, mark.to] : mark.points;
    const reach = tolerance + (mark.kind === "underline" ? 0 : mark.width / 2);
    if (line.length === 1 && Math.hypot(x - line[0][0], sy(y) - sy(line[0][1])) <= reach) return mark;
    for (let step = 1; step < line.length; step += 1) {
      const [ax, ay] = line[step - 1];
      const [bx, by] = line[step];
      if (distanceToSegment(x, sy(y), ax, sy(ay), bx, sy(by)) <= reach) return mark;
    }
  }
  return null;
}
