// Page properties (Notion's database columns): their types, select options
// and values, as stored in NoteProperty.optionsJson and
// NotePropertyValue.valueJson.
//
// Pure: no React, no database. Anything read back that no longer fits is
// dropped, never thrown, so an old or hand-edited row can't break a page.

export const PROPERTY_TYPES = ["text", "url", "checkbox", "select", "multi_select", "date", "number", "page"] as const;
export type PropertyType = (typeof PROPERTY_TYPES)[number];

export const PROPERTY_COLORS = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const;
export type PropertyColor = (typeof PROPERTY_COLORS)[number];

export type PropertyOption = { id: string; name: string; color: PropertyColor };

/** A page's value for one property; the shape follows the property's type. */
export type PropertyValue =
  | { type: "text"; value: string }
  | { type: "url"; value: string }
  | { type: "checkbox"; value: boolean }
  | { type: "select"; value: string }
  | { type: "multi_select"; value: string[] }
  | { type: "date"; value: { start: string; end?: string } }
  | { type: "number"; value: number }
  | { type: "page"; value: string[] };

export const MAX_PROPERTY_NAME = 200;
export const MAX_TEXT_VALUE = 2000;
export const MAX_OPTIONS = 100;
export const MAX_OPTION_NAME = 100;
export const MAX_LIST_VALUES = 50;

export function isPropertyType(value: unknown): value is PropertyType {
  return typeof value === "string" && (PROPERTY_TYPES as readonly string[]).includes(value);
}

function isColor(value: unknown): value is PropertyColor {
  return typeof value === "string" && (PROPERTY_COLORS as readonly string[]).includes(value);
}

function readJson(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}

const cleanName = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** A property's name, tidied; empty when there is nothing left. */
export function cleanPropertyName(value: unknown): string {
  return cleanName(value, MAX_PROPERTY_NAME);
}

/** Select options from storage or a request: bad entries, repeats (by id or name) and extras are dropped. */
export function parseOptions(input: unknown): PropertyOption[] {
  const list = typeof input === "string" ? readJson(input) : input;
  if (!Array.isArray(list)) return [];
  const options: PropertyOption[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const entry of list) {
    if (options.length >= MAX_OPTIONS) break;
    if (!entry || typeof entry !== "object") continue;
    const record: Record<string, unknown> = { ...entry };
    const id = typeof record.id === "string" ? record.id.trim().slice(0, 64) : "";
    const name = cleanName(record.name, MAX_OPTION_NAME);
    const key = name.toLowerCase();
    if (!id || !name || ids.has(id) || names.has(key)) continue;
    ids.add(id);
    names.add(key);
    options.push({ id, name, color: isColor(record.color) ? record.color : "gray" });
  }
  return options;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/**
 * A day written as "2026-12-07" or "December 7, 2026", and an optional end after
 * an arrow or a dash ("December 7, 2026 → December 9, 2026"). Null for anything else.
 */
export function looseDay(text: string): { start: string; end?: string } | null {
  const one = (part: string): string | null => {
    const trimmed = part.trim();
    if (isDay(trimmed.slice(0, 10)) && /^\d{4}-\d{2}-\d{2}(\b|T|\s|$)/.test(trimmed)) return trimmed.slice(0, 10);
    const named = /^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(?:\s+\d{1,2}:\d{2}.*)?$/.exec(trimmed);
    if (!named) return null;
    const month = MONTHS.findIndex((name) => name.startsWith(named[1].toLowerCase()) && named[1].length >= 3);
    if (month < 0) return null;
    const day = `${named[3]}-${String(month + 1).padStart(2, "0")}-${named[2].padStart(2, "0")}`;
    return isDay(day) ? day : null;
  };
  const [first, second] = text.split(/\s*(?:→|->|\u2013|\u2014)\s*/);
  const start = one(first ?? "");
  if (!start) return null;
  const end = second ? one(second) : null;
  if (second && !end) return null;
  return end && end > start ? { start, end } : { start };
}

/** "2026-12-07": a real calendar day, nothing else. */
function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function webAddress(value: unknown): string | null {
  const text = cleanName(value, MAX_TEXT_VALUE);
  if (!text) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function idList(value: unknown, keep: (id: string) => boolean): string[] {
  if (!Array.isArray(value)) return [];
  const ids: string[] = [];
  for (const entry of value) {
    if (typeof entry === "string" && keep(entry) && !ids.includes(entry)) ids.push(entry);
    if (ids.length >= MAX_LIST_VALUES) break;
  }
  return ids;
}

/**
 * A value for a property of `type`, from a request or storage. Null means
 * "no value" (empty, wrong shape, or an option that no longer exists), which
 * the caller stores by removing the row.
 */
export function normalizeValue(type: PropertyType, input: unknown, options: readonly PropertyOption[] = []): PropertyValue | null {
  const known = (id: string) => options.some((option) => option.id === id);
  switch (type) {
    case "text": {
      const value = typeof input === "string" ? input.trim().slice(0, MAX_TEXT_VALUE) : "";
      return value ? { type, value } : null;
    }
    case "url": {
      const value = webAddress(input);
      return value ? { type, value } : null;
    }
    case "checkbox":
      return typeof input === "boolean" ? { type, value: input } : null;
    case "select":
      return typeof input === "string" && known(input) ? { type, value: input } : null;
    case "multi_select": {
      const value = idList(input, known);
      return value.length ? { type, value } : null;
    }
    case "date": {
      if (!input || typeof input !== "object" || Array.isArray(input)) return null;
      const record: Record<string, unknown> = { ...input };
      if (!isDay(record.start)) return null;
      return isDay(record.end) && record.end > record.start ? { type, value: { start: record.start, end: record.end } } : { type, value: { start: record.start } };
    }
    case "number":
      return typeof input === "number" && Number.isFinite(input) ? { type, value: input } : null;
    case "page": {
      const value = idList(input, (id) => /^[a-z0-9]{1,64}$/i.test(id));
      return value.length ? { type, value } : null;
    }
  }
}

/** What goes in NotePropertyValue.valueJson. */
export function serializeValue(value: PropertyValue): string {
  return JSON.stringify(value.value);
}

/** A stored value read back for its property's current type and options; null when it no longer fits. */
export function parseValue(type: PropertyType, json: string, options: readonly PropertyOption[] = []): PropertyValue | null {
  return normalizeValue(type, readJson(json), options);
}

/** Checkbox words Notion and spreadsheets export. */
const YES = new Set(["yes", "true", "checked", "✓", "x"]);
const NO = new Set(["no", "false", "unchecked", ""]);

/**
 * The type a column's exported text looks like, for importers: Yes/No →
 * checkbox, numbers → number, days → date, web addresses → url, page links →
 * page, a few repeated values → select, comma lists of repeated values →
 * multi-select, otherwise text.
 */
export function guessPropertyType(cells: readonly string[], isPageLink: (cell: string) => boolean = () => false): PropertyType {
  const values = cells.map((cell) => cell.trim()).filter(Boolean);
  if (!values.length) return "text";
  // Notion writes "No" for every unticked box, so a column of only "No" is a checkbox too.
  if (cells.every((cell) => YES.has(cell.trim().toLowerCase()) || NO.has(cell.trim().toLowerCase()))) return "checkbox";
  if (values.every((value) => /^-?\d+(\.\d+)?$/.test(value.replace(/,/g, "")))) return "number";
  if (values.every((value) => looseDay(value) !== null)) return "date";
  if (values.every(isPageLink)) return "page";
  if (values.every((value) => /^https?:\/\/\S+$/i.test(value))) return "url";
  const parts = values.flatMap((value) => value.split(",").map((part) => part.trim()).filter(Boolean));
  const distinct = new Set(parts.map((part) => part.toLowerCase()));
  const repeats = distinct.size <= Math.max(1, Math.floor(parts.length / 2)) && distinct.size <= 20;
  if (repeats && values.some((value) => value.includes(","))) return "multi_select";
  if (repeats && values.every((value) => value.length <= MAX_OPTION_NAME)) return "select";
  return "text";
}
