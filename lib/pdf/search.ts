/**
 * Finding words on a PDF page and where they sit, for search in the PDF
 * reader. Works on pdf.js text items; boxes come back as fractions of the
 * page (0 to 1), like marks, so they fit every zoom level.
 */

/** The parts of a pdf.js text item search needs. */
export type PdfTextItem = { str: string; transform: number[]; width: number; height: number };
/** A pdf.js viewport transform: PDF units to page pixels at scale 1. */
export type ViewportTransform = [number, number, number, number, number, number];
export type MatchBox = { x: number; y: number; w: number; h: number };
export type PageMatch = { page: number; boxes: MatchBox[] };

export function isPdfTextItem(value: unknown): value is PdfTextItem {
  return (
    !!value &&
    typeof value === "object" &&
    "str" in value &&
    typeof value.str === "string" &&
    "transform" in value &&
    Array.isArray(value.transform) &&
    value.transform.length >= 6 &&
    value.transform.every((entry: unknown) => typeof entry === "number") &&
    "width" in value &&
    typeof value.width === "number" &&
    "height" in value &&
    typeof value.height === "number"
  );
}

/** Lower case, one character for one, so positions in the folded text match the original. */
function fold(text: string) {
  let result = "";
  for (const char of text) {
    const lower = char.toLowerCase();
    result += lower.length === char.length ? lower : char;
  }
  return result;
}

export function normalizeQuery(query: string) {
  return fold(query.replace(/\s+/g, " ").trim());
}

/**
 * Every place `query` appears on one page, as boxes (a match across two text
 * items gives a box for each part). Items are joined with a space where
 * neither side has one, so words split between items are still found.
 */
export function findOnPage(items: readonly PdfTextItem[], query: string, transform: ViewportTransform, pageWidth: number, pageHeight: number): MatchBox[][] {
  const needle = normalizeQuery(query);
  if (!needle || pageWidth <= 0 || pageHeight <= 0) return [];

  let text = "";
  const spans: Array<{ start: number; item: PdfTextItem }> = [];
  for (const item of items) {
    if (!item.str) continue;
    if (text && !/\s$/.test(text) && !/^\s/.test(item.str)) text += " ";
    spans.push({ start: text.length, item });
    text += item.str.replace(/\s/g, " ");
  }
  const haystack = fold(text);

  const [a, b, c, d, e, f] = transform;
  const toPage = (x: number, y: number): [number, number] => [a * x + c * y + e, b * x + d * y + f];

  const matches: MatchBox[][] = [];
  for (let from = haystack.indexOf(needle); from !== -1; from = haystack.indexOf(needle, from + needle.length)) {
    const to = from + needle.length;
    const boxes: MatchBox[] = [];
    for (const { start, item } of spans) {
      const end = start + item.str.length;
      if (end <= from || start >= to || item.str.length === 0) continue;
      const first = Math.max(from, start) - start;
      const last = Math.min(to, end) - start;
      const [, , , , tx, ty] = item.transform;
      const perChar = item.width / item.str.length;
      const height = item.height || Math.hypot(item.transform[2], item.transform[3]);
      const [x1, y1] = toPage(tx + first * perChar, ty - height * 0.2);
      const [x2, y2] = toPage(tx + last * perChar, ty + height * 0.95);
      const left = Math.min(x1, x2);
      const top = Math.min(y1, y2);
      boxes.push({ x: left / pageWidth, y: top / pageHeight, w: Math.abs(x2 - x1) / pageWidth, h: Math.abs(y2 - y1) / pageHeight });
    }
    if (boxes.length > 0) matches.push(boxes);
  }
  return matches;
}
