// ---------------------------------------------------------------------------
// Notion export ("Markdown & CSV") -> Studenv pages
// ---------------------------------------------------------------------------
//
// Pure: no React, no DOM, no database. Runs in the browser on the files of a
// Notion export (unzipped by zip-reader, or a picked folder) and plans what to
// create, in the same shape as the Obsidian import, so the same server route
// and batching carry it:
//
//   - every exported page is a page; a page's sub-pages (the files in the
//     folder named like it, "Page 1a2b…/") are nested pages under it, linked
//     from it where Notion linked them, and at its end otherwise;
//   - a database ("Tasks 1a2b….csv", or its "_all.csv" with every row) is a
//     page with a table of its rows; each row's page is nested under it, with
//     the row's properties listed at its top;
//   - top-level pages and databases go on the Shelf, in one collection for
//     the import; only they take a Shelf item.
//
// Links between pages ([text](Other%20Page%201a2b….md), links to databases'
// .csv files and notion.so links) become page mentions when the target is
// imported, and relation values ("Name (Name%201a2b….md)") become mentions in
// tables and property lists. Images and other files become a placeholder line
// (attachments come later). Notion's <aside> callouts and <details> toggles
// are mapped to what markdownToNote understands; content headings move one
// level down, under the page title.

import { generateBlockId } from "./block-ids";
import { planDatabaseProperties, type ImportedProperties } from "./import-properties";
import { markdownToNote } from "./markdown-to-note";
import type { NoteDocEnvelope, NoteNode } from "./note-format";
import {
  MAX_COLLECTION_TITLE,
  MAX_IMPORT_NOTES,
  MAX_PAGE_BYTES,
  TOKEN_CLOSE,
  TOKEN_OPEN,
  envelopeOf,
  replaceLinkTokens,
  type ImportCollection,
  type ImportPage,
  type ImportPlan,
  type PlanOptions,
  type VaultFile,
} from "./obsidian-import";

export type NotionFile = VaultFile;

export type NotionPlanOptions = PlanOptions & {
  /** Most top-level pages to take (the free plan's room); the rest are left out with their sub-pages. */
  maxTopLevel?: number;
};

export type NotionLeftOut = { title: string; source: string; pages: number };

export type NotionPlan = ImportPlan & {
  /** Top-level pages left out because of maxTopLevel, each with how many pages it holds in all. */
  leftOut: NotionLeftOut[];
  /** Databases imported as table pages. */
  databases: number;
  /**
   * Database rows the export has no page for (exported without "Include
   * subpages"): each gets a page made from its properties.
   */
  rowsWithoutPages: number;
  /** Top-level pages and databases imported (Shelf items used). */
  topLevel: number;
  /** Each database's columns and its rows' values, applied as properties once the pages exist. */
  properties: ImportedProperties[];
};

/** Columns a database page's table shows; every property stays on the row pages. */
export const MAX_TABLE_COLUMNS = 8;
const MAX_CELL = 200;

const NOTION_ID = /[0-9a-f]{32}/gi;
/** notion.so, notion.site and app.notion.com links (Notion writes the last in newer exports). */
const NOTION_URL = /^https?:\/\/(?:[a-z0-9-]+\.)*notion\.(?:so|site|com)\//i;
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const keyOf = (value: string) => value.normalize("NFC").trim().toLowerCase();

type Kind = "page" | "database";

type Entry = {
  kind: Kind;
  path: string;
  /** Path without its extension (and without "_all" for a database): a page's sub-pages live in the folder of this name. */
  stem: string;
  dir: string;
  notionId: string | null;
  title: string;
  text: string;
  parent: Entry | null;
  children: Entry[];
  id: string;
  /** Pages this one links to, in order (for ordering its sub-pages). */
  linked: Entry[];
};

type LinkToken = { text: string; href: string; source: string };

// ── names and paths ──────────────────────────────────────────────────────────

function splitPath(path: string) {
  const parts = path.split("/");
  const file = parts.pop() ?? path;
  return { dir: parts.join("/"), file };
}

/** "Biology 1a2b…32 hex" -> its Notion id. */
function notionIdOf(name: string): string | null {
  const match = /(?:^|[\s-])([0-9a-f]{32})$/i.exec(name.trim());
  return match ? match[1].toLowerCase() : null;
}

/** A file or folder name without its Notion id. */
function displayName(name: string): string {
  return name.replace(/\s*[0-9a-f]{32}$/i, "").trim() || "Untitled";
}

function stemOf(path: string): string {
  return path.replace(/(_all)?\.csv$/i, "").replace(/\.md$/i, "");
}

/** Joins a link's relative path to the folder it was written in. */
function joinPath(dir: string, relative: string): string {
  const out = dir ? dir.split("/") : [];
  for (const part of relative.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

// ── CSV ──────────────────────────────────────────────────────────────────────

/** RFC 4180 rows: quoted fields may hold commas, quotes ("") and line breaks. */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field === "") quoted = true;
    else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += char;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((cell) => cell.trim()));
}

// ── Notion Markdown -> markdownToNote's subset ───────────────────────────────

const CALLOUT_BY_EMOJI: [RegExp, string][] = [
  [/^(💡|✨|🧠)/u, "idea"],
  [/^(⚠️|⚠|❗|‼️|🚨|❌|⛔)/u, "warning"],
  [/^(✅|✔️|☑️|🎉)/u, "success"],
  [/^(🔑|📌|⭐)/u, "key"],
  [/^(❓|🤔)/u, "why"],
];
const LEADING_ICON = /^(?:<img[^>]*>\s*|\p{Extended_Pictographic}[️‍\p{Extended_Pictographic}\p{Emoji_Modifier}]*\s*)/u;
const IMAGE = /!\[([^\]\n]*)\]\(([^)\n]+)\)/g;
const LINK = /(?<!!)\[([^\]\n]*)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/g;
/** A relation or link value in a table cell or property: "Name (Name%201a2b….md)". */
// The name may hold its own brackets: "Two Sum (#1) (https://app.notion.com/p/…)".
const RELATION = /((?:[^,()\n]|\([^()\n]*\))+?)\s\(((?:[^()\s]|\([^()\s]*\))+?\.(?:md|csv)|https?:\/\/(?:[a-z0-9-]+\.)*notion\.(?:so|site|com)\/[^()\s]+)\)/g;
const PROPERTY = /^([^:\n]{1,100}?):(?:\s+(.*))?$/;

function calloutType(firstLine: string): string {
  for (const [pattern, type] of CALLOUT_BY_EMOJI) if (pattern.test(firstLine)) return type;
  return "note";
}

function tokenize(tokens: LinkToken[], text: string, href: string, source: string): string {
  tokens.push({ text, href, source });
  return `${TOKEN_OPEN}${tokens.length - 1}${TOKEN_CLOSE}`;
}

/** Links and images in one line of text become tokens; web links stay Markdown links. */
function tokenizeLinks(line: string, tokens: LinkToken[]): string {
  return line
    .replace(IMAGE, (source, alt: string, href: string) => {
      if (/^https?:/i.test(href)) return `[${alt.trim() || "Image"}](${href})`;
      return tokenize(tokens, alt, href, source);
    })
    .replace(LINK, (source, text: string, href: string) => {
      if (/^(mailto:|tel:|#)/i.test(href)) return source;
      if (/^https?:/i.test(href) && !NOTION_URL.test(href)) return source;
      // "[**Name**](…)": the stars go around the link, so the name is bold rather than shown with stars.
      const emphasis = /^(\*\*|__|\*|_)(\S(?:.*\S)?)\1$/.exec(text.trim());
      if (emphasis) return `${emphasis[1]}${tokenize(tokens, emphasis[2], href, source)}${emphasis[1]}`;
      return tokenize(tokens, text, href, source);
    });
}

// A bare web address in a property or cell: not one inside a link token or ending in punctuation.
const BARE_URL = /(^|[\s,])(https?:\/\/[^\s<>()\uE000\uE001]*[^\s<>().,;:!?'"\uE000\uE001])/g;

/** "leetcode.com/problems/valid-anagram" for a long address: no scheme, query or trailing slash. */
function urlLabel(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.host.replace(/^www\./, "")}${parsed.pathname}`.replace(/\/$/, "");
  } catch {
    return url;
  }
}

/** A property's value or a cell: relations, links, then bare addresses become link tokens. */
function valueToLinks(value: string, tokens: LinkToken[]): string {
  return tokenizeLinks(relationsToLinks(value), tokens).replace(BARE_URL, (_all, before: string, url: string) => `${before}${tokenize(tokens, urlLabel(url), url, url)}`);
}

function relationsToLinks(value: string): string {
  // The space after a comma stays outside the link.
  return value.replace(RELATION, (_all, name: string, href: string) => `${/^\s*/.exec(name)?.[0] ?? ""}[${name.trim()}](${href})`);
}

function cell(value: string, tokens: LinkToken[]): string {
  const text = value.replace(/\s*\n\s*/g, " ").replace(/\|/g, "¦").trim();
  const linked = valueToLinks(text, tokens);
  // Shortened by what shows, after links are made, so a link is never cut in half.
  let shown = 0;
  let out = "";
  for (const part of linked.split(new RegExp(`(${TOKEN_OPEN}\\d+${TOKEN_CLOSE})`))) {
    const token = part.startsWith(TOKEN_OPEN) ? tokens[Number(part.slice(1, -1))] : null;
    const length = token ? token.text.length : part.length;
    if (shown + length > MAX_CELL) return `${out}${token ? "" : part.slice(0, Math.max(0, MAX_CELL - shown))}…`;
    out += part;
    shown += length;
  }
  return out;
}

type Prepared = { title: string | null; markdown: string };

/** One page's Markdown, title removed and Notion-only syntax rewritten; links collected as tokens. */
export function prepareNotionMarkdown(source: string, tokens: LinkToken[], options: { properties?: boolean } = {}): Prepared {
  const lines = source
    .replace(/^﻿/, "")
    .replace(/\r\n?/g, "\n")
    // Notion can end a link's text with a line break ("[**Bold**\n](url)"); lines are read one at a time.
    .replace(/\[([^[\]\n]+?)[ \t]*\n[ \t]*\]\(/g, "[$1](")
    .split("\n");
  let title: string | null = null;
  const first = lines.findIndex((line) => line.trim());
  const heading = first >= 0 ? /^#\s+(.+)$/.exec(lines[first].trim()) : null;
  if (heading) {
    title = heading[1].trim();
    lines.splice(first, 1);
  }

  const out: string[] = [];
  let index = 0;

  // A database row's properties come first, one "Name: value" per line.
  if (options.properties) {
    while (index < lines.length && !lines[index].trim()) index += 1;
    let found = 0;
    while (index < lines.length && lines[index].trim()) {
      const property = PROPERTY.exec(lines[index].trim());
      if (!property || /^https?$/i.test(property[1])) break;
      out.push(`- **${property[1].trim()}:** ${valueToLinks(property[2]?.trim() ?? "", tokens)}`);
      index += 1;
      found += 1;
    }
    if (found > 0) out.push("");
  }

  let fence: string | null = null;
  let callout: string[] | null = null;
  for (; index < lines.length; index++) {
    const raw = lines[index];
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(raw);
    if (fence) {
      (callout ?? out).push(callout ? `> ${raw}` : raw);
      if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) fence = null;
      continue;
    }
    if (fenceMatch) {
      fence = fenceMatch[1];
      (callout ?? out).push(callout ? `> ${raw}` : raw);
      continue;
    }

    const trimmed = raw.trim();
    if (/^<aside>$/i.test(trimmed)) {
      callout = [];
      continue;
    }
    if (/^<\/aside>$/i.test(trimmed)) {
      if (callout) {
        const firstLine = callout.findIndex((line) => line.replace(/^>\s?/, "").trim());
        if (firstLine >= 0) {
          const body = callout[firstLine].replace(/^>\s?/, "");
          const type = calloutType(body.trim());
          callout[firstLine] = `> [!${type}] ${body.trim().replace(LEADING_ICON, "")}`;
          // Lines above the first text are blank: drop them so the marker starts the callout.
          out.push(...callout.slice(firstLine), "");
        }
      }
      callout = null;
      continue;
    }

    let line = raw;
    // Toggles: the summary is kept as a bold paragraph, its content follows as its own.
    line = line.replace(/<\/?details>/gi, "");
    line = line.replace(/<summary>([\s\S]*?)<\/summary>/gi, (_all, summary: string) => `**${summary.replace(/<[^>]+>/g, "").trim()}**\n`);
    line = line.replace(/<br\s*\/?>/gi, " ");
    if (!line.trim() && trimmed) continue;
    // Content headings sit under the page title.
    line = line.replace(/^(\s*)(#{1,5})(\s+)/, "$1#$2$3");
    line = tokenizeLinks(line, tokens);
    if (callout) callout.push(line.trim() ? `> ${line}` : ">");
    else out.push(line);
  }
  // An <aside> left open: keep its text.
  if (callout) out.push(...callout);
  return { title, markdown: out.join("\n") };
}

// ── the export ───────────────────────────────────────────────────────────────

function collectionTitle(value: string): string {
  const title = value.replace(/\s+/g, " ").trim() || "Notion import";
  return title.length > MAX_COLLECTION_TITLE ? title.slice(0, MAX_COLLECTION_TITLE) : title;
}

/** The pages (.md) and databases (.csv, preferring "_all.csv") of an export, hidden files left out. */
function readEntries(files: readonly NotionFile[]): Entry[] {
  const pages: Entry[] = [];
  const databases = new Map<string, { file: NotionFile; all: boolean }>();
  for (const raw of files) {
    const path = raw.path.replace(/\\/g, "/").replace(/^\/+/, "");
    if (path.split("/").some((part) => part.startsWith(".") || part === "__MACOSX")) continue;
    if (/\.md$/i.test(path)) {
      pages.push(entry("page", path, raw.text));
    } else if (/\.csv$/i.test(path)) {
      const all = /_all\.csv$/i.test(path);
      const stem = stemOf(path);
      const known = databases.get(keyOf(stem));
      if (!known || (all && !known.all)) databases.set(keyOf(stem), { file: { path, text: raw.text }, all });
    }
  }
  return [...pages, ...[...databases.values()].map(({ file }) => entry("database", file.path, file.text))];
}

function entry(kind: Kind, path: string, text: string): Entry {
  const stem = stemOf(path);
  const { dir, file } = splitPath(stem);
  return {
    kind,
    path,
    stem,
    dir,
    notionId: notionIdOf(file),
    title: displayName(file),
    text,
    parent: null,
    children: [],
    id: "",
    linked: [],
  };
}

type Index = { byStem: Map<string, Entry>; byNotionId: Map<string, Entry>; byFolder: Map<string, Entry> };

function resolveHref(index: Index, dir: string, href: string): Entry | "file" | null {
  if (/^https?:/i.test(href)) {
    const ids = href.replace(/[?#].*$/, "").match(NOTION_ID);
    return ids ? index.byNotionId.get(ids[ids.length - 1].toLowerCase()) ?? null : null;
  }
  // Notion keeps "#" and brackets of a name in the path ("Array%20(#1929)%20….md"): an anchor only follows the extension.
  const file = /^(.*?\.(?:md|csv))(?:[?#].*)?$/i.exec(href)?.[1] ?? href.replace(/[?#].*$/, "");
  const path = joinPath(dir, decode(file));
  if (!/\.(md|csv)$/i.test(path)) return "file";
  const found = index.byStem.get(keyOf(stemOf(path)));
  if (found) return found;
  const id = notionIdOf(splitPath(stemOf(path)).file);
  return id ? index.byNotionId.get(id) ?? null : null;
}

/** The page or database whose folder holds this entry, if it was exported. */
function findParent(index: Index, entry: Entry): Entry | null {
  let dir = entry.dir;
  while (dir) {
    const byStem = index.byStem.get(keyOf(dir));
    if (byStem && byStem !== entry) return byStem;
    const id = notionIdOf(splitPath(dir).file);
    const byId = id ? index.byNotionId.get(id) : undefined;
    if (byId && byId !== entry) return byId;
    // Newer exports name the folder after the page without its id: "Title/" next to "Title <id>.md".
    const byFolder = index.byFolder.get(keyOf(dir));
    if (byFolder && byFolder !== entry) return byFolder;
    dir = splitPath(dir).dir;
  }
  return null;
}

function countAll(entry: Entry): number {
  return 1 + entry.children.reduce((total, child) => total + countAll(child), 0);
}

function sizeOf(doc: NoteDocEnvelope): number {
  return new TextEncoder().encode(JSON.stringify(doc)).length;
}

/**
 * Plans the import of a Notion export: pages nest as in Notion, databases
 * become table pages with their rows nested under them, and every top-level
 * page or database goes on the Shelf in one collection (`collectionName`).
 * Pages come parents first, each top-level page followed by everything under
 * it, so cutting the list after a top-level page's pages never orphans one.
 */
export function planNotionImport(collectionName: string, files: readonly NotionFile[], options: NotionPlanOptions = {}): NotionPlan {
  const newId = options.generateId ?? (() => crypto.randomUUID());
  const newBlockId = options.generateBlockId ?? generateBlockId;
  const entries = readEntries(files);
  if (entries.length > MAX_IMPORT_NOTES) {
    throw new Error(`This export has ${entries.length} pages. Import up to ${MAX_IMPORT_NOTES} at a time: export fewer pages from Notion.`);
  }

  const index: Index = { byStem: new Map(), byNotionId: new Map(), byFolder: new Map() };
  for (const item of entries) {
    index.byStem.set(keyOf(item.stem), item);
    if (item.notionId && !index.byNotionId.has(item.notionId)) index.byNotionId.set(item.notionId, item);
    const folder = keyOf(item.dir ? `${item.dir}/${item.title}` : item.title);
    if (item.notionId && !index.byFolder.has(folder)) index.byFolder.set(folder, item);
  }

  // Each page's own text, prepared once: its title and links decide order and nesting.
  const prepared = new Map<Entry, { markdown: string; tokens: LinkToken[] }>();
  const tables = new Map<Entry, string[][]>();
  for (const item of entries) item.parent = findParent(index, item);
  for (const item of entries) {
    if (item.kind === "page") {
      const tokens: LinkToken[] = [];
      const { title, markdown } = prepareNotionMarkdown(item.text, tokens, { properties: item.parent?.kind === "database" });
      if (title) item.title = title;
      prepared.set(item, { markdown, tokens });
    } else {
      tables.set(item, parseCsv(item.text));
    }
    item.parent?.children.push(item);
  }

  // Rows without a page of their own in the export get one made from their properties, so every row opens.
  const madeRows = new Set<Entry>();
  /** Each row page's place in its database's table, so pages keep the table's order, duplicates included. */
  const rowPosition = new Map<Entry, number>();
  for (const database of entries.filter((item) => item.kind === "database")) {
    const [header = [], ...rows] = tables.get(database) ?? [];
    const exported = [...database.children];
    const used = new Map<string, number>();
    for (const [position, row] of rows.entries()) {
      const name = (row[0] ?? "").trim() || "Untitled";
      const key = keyOf(name);
      const own = exported.find((child) => !rowPosition.has(child) && keyOf(child.title) === key);
      if (own) {
        rowPosition.set(own, position);
        continue;
      }
      const copy = (used.get(key) ?? 0) + 1;
      used.set(key, copy);
      const stem = `${database.stem}/${name.replace(/\//g, " ")}${copy > 1 ? ` (${copy})` : ""}`;
      const properties = header
        .slice(1)
        .map((column, i) => [column.trim(), (row[i + 1] ?? "").replace(/\s*\n\s*/g, " ").trim()])
        .filter(([column, value]) => column && value)
        .map(([column, value]) => `${column}: ${value}`);
      // Links in the row's cells are relative to the database's folder, as in the CSV.
      const page: Entry = { ...entry("page", `${stem}.md`, ""), dir: database.dir, title: name, parent: database };
      const tokens: LinkToken[] = [];
      prepared.set(page, { markdown: prepareNotionMarkdown(`# ${name}\n\n${properties.join("\n")}`, tokens, { properties: true }).markdown, tokens });
      index.byStem.set(keyOf(stem), page);
      database.children.push(page);
      entries.push(page);
      rowPosition.set(page, position);
      madeRows.add(page);
    }
  }
  if (entries.length > MAX_IMPORT_NOTES) {
    throw new Error(`This export has ${entries.length} pages and database rows. Import up to ${MAX_IMPORT_NOTES} at a time: export fewer pages from Notion.`);
  }
  for (const item of entries) {
    const own = prepared.get(item);
    if (!own) continue;
    for (const token of own.tokens) {
      const target = resolveHref(index, item.dir, token.href);
      if (target && target !== "file") item.linked.push(target);
    }
  }

  // Sub-pages in the order their parent links them, then by name; a database's rows in table order.
  const sortChildren = (item: Entry) => {
    const position =
      item.kind === "database"
        ? (child: Entry) => rowPosition.get(child) ?? Number.MAX_SAFE_INTEGER
        : (child: Entry) => {
            const at = item.linked.indexOf(child);
            return at < 0 ? Number.MAX_SAFE_INTEGER : at;
          };
    item.children.sort((a, b) => position(a) - position(b) || collator.compare(a.title, b.title) || collator.compare(a.path, b.path));
    item.children.forEach(sortChildren);
  };
  const tops = entries
    .filter((item) => !item.parent)
    .sort((a, b) => collator.compare(a.title, b.title) || collator.compare(a.path, b.path));
  tops.forEach(sortChildren);

  const keptTops = tops.slice(0, options.maxTopLevel ?? tops.length);
  const leftOut = tops.slice(keptTops.length).map((item) => ({ title: item.title, source: item.path, pages: countAll(item) }));
  const order: Entry[] = [];
  const walk = (item: Entry) => {
    order.push(item);
    item.children.forEach(walk);
  };
  keptTops.forEach(walk);
  const kept = new Set(order);
  for (const item of order) item.id = newId();

  const collection: ImportCollection = { id: newId(), title: collectionTitle(collectionName) };
  const tooLarge: string[] = [];

  const render = (tokens: LinkToken[], dir: string, linkedHere: Set<Entry>) => (n: number, inCode: boolean, marks: NoteNode["marks"]): NoteNode[] => {
    const token = tokens[n];
    if (!token) return [];
    const asText = (value: string, extra: NoteNode["marks"] = []): NoteNode[] => {
      const all = [...(marks ?? []), ...(extra ?? [])];
      return value ? [{ type: "text", text: value, ...(all.length ? { marks: all } : {}) }] : [];
    };
    if (inCode) return asText(token.source);
    const target = resolveHref(index, dir, token.href);
    if (target === "file") {
      const name = decode(token.href.split("/").pop() ?? token.href);
      return asText(`[Attachment not imported: ${name}]`);
    }
    if (target && kept.has(target)) {
      linkedHere.add(target);
      return [{ type: "mention", attrs: { ref: `note:${target.id}`, label: token.text.trim() || target.title } }];
    }
    // A notion.so link to a page that wasn't exported stays a web link.
    if (/^https?:/i.test(token.href)) return asText(token.text || token.href, [{ type: "link", attrs: { href: token.href, ref: null } }]);
    return asText(token.text.trim() || displayName(decode(splitPath(stemOf(token.href)).file)));
  };

  const build = (markdown: string, tokens: LinkToken[], dir: string, linkedHere: Set<Entry>) => {
    const { blocks } = markdownToNote(markdown, { generateId: newBlockId });
    return replaceLinkTokens(blocks, render(tokens, dir, linkedHere));
  };

  const mentionLine = (child: Entry): NoteNode => ({
    type: "paragraph",
    attrs: { id: newBlockId() },
    content: [{ type: "mention", attrs: { ref: `note:${child.id}`, label: child.title } }],
  });

  const tableMarkdown = (item: Entry, tokens: LinkToken[], asList: boolean): string => {
    const [header = [], ...rows] = tables.get(item) ?? [];
    const width = Math.min(Math.max(header.length, 1), MAX_TABLE_COLUMNS);
    const rowPages = new Map<string, Entry[]>();
    for (const child of item.children) {
      const key = keyOf(child.title);
      rowPages.set(key, [...(rowPages.get(key) ?? []), child]);
    }
    const used = new Set<Entry>();
    const nameCell = (name: string) => {
      const page = rowPages.get(keyOf(name))?.find((candidate) => !used.has(candidate));
      if (!page) return cell(name, tokens) || "Untitled";
      used.add(page);
      // Relative to the database's folder, like the links Notion writes in its cells.
      const relative = item.dir ? page.path.slice(item.dir.length + 1) : page.path;
      return tokenize(tokens, page.title, relative.split("/").map(encodeURIComponent).join("/"), name);
    };
    const lines: string[] = [];
    if (asList) {
      for (const row of rows) lines.push(`- ${nameCell(row[0] ?? "")}`);
      for (const child of item.children) if (!used.has(child)) lines.push(`- ${nameCell(child.title)}`);
      return lines.join("\n");
    }
    const columns = header.slice(0, width).map((name) => cell(name, tokens) || " ");
    lines.push(`| ${columns.join(" | ")} |`, `| ${columns.map(() => "---").join(" | ")} |`);
    for (const row of rows) {
      const values = [nameCell(row[0] ?? ""), ...row.slice(1, width).map((value) => cell(value, tokens))];
      lines.push(`| ${Array.from({ length: width }, (_, i) => values[i] || " ").join(" | ")} |`);
    }
    for (const child of item.children) {
      if (!used.has(child)) lines.push(`| ${[nameCell(child.title), ...Array.from({ length: width - 1 }, () => " ")].join(" | ")} |`);
    }
    const more = header.length - width;
    if (more > 0) lines.push("", `${more} more ${more === 1 ? "property is" : "properties are"} on each row's page.`);
    return lines.join("\n");
  };

  const tooLargeDoc = (what: string, bytes: number): NoteDocEnvelope =>
    envelopeOf(
      [
        {
          type: "paragraph",
          attrs: { id: newBlockId() },
          content: [
            {
              type: "text",
              text: `This ${what} was too large to import (about ${Math.ceil(bytes / 1024)} KB).${
                what === "database" ? " Its rows are the pages under this one." : " Its sub-pages and the links to it still work; copy its text in from Notion in parts."
              }`,
            },
          ],
        },
      ],
      newBlockId,
    );

  const pages: ImportPage[] = order.map((item) => {
    const linkedHere = new Set<Entry>();
    let doc: NoteDocEnvelope;
    if (item.kind === "database") {
      const attempt = (asList: boolean) => {
        const tokens: LinkToken[] = [];
        return envelopeOf(build(tableMarkdown(item, tokens, asList), tokens, item.dir, linkedHere), newBlockId);
      };
      doc = attempt(false);
      if (sizeOf(doc) > MAX_PAGE_BYTES) doc = attempt(true);
      if (sizeOf(doc) > MAX_PAGE_BYTES) {
        tooLarge.push(item.path);
        doc = tooLargeDoc("database", sizeOf(doc));
      }
    } else {
      const own = prepared.get(item) ?? { markdown: "", tokens: [] };
      const blocks = build(own.markdown, own.tokens, item.dir, linkedHere);
      // Sub-pages the page doesn't link to are linked at its end, so each can be reached from it.
      for (const child of item.children) if (!linkedHere.has(child)) blocks.push(mentionLine(child));
      doc = envelopeOf(blocks, newBlockId);
      if (sizeOf(doc) > MAX_PAGE_BYTES) {
        tooLarge.push(item.path);
        const bytes = sizeOf(doc);
        doc = envelopeOf([...tooLargeDoc("page", bytes).doc.content, ...item.children.map(mentionLine)], newBlockId);
      }
    }
    return {
      id: item.id,
      parentId: item.parent ? item.parent.id : null,
      title: item.title,
      doc,
      collectionIds: item.parent ? [] : [collection.id],
      source: item.path,
    };
  });

  // A database's columns become properties, its cells the rows' values.
  const properties: ImportedProperties[] = [];
  for (const database of order.filter((item) => item.kind === "database")) {
    const [header = [], ...tableRows] = tables.get(database) ?? [];
    const pagesOf = (cell: string): string[] =>
      [...cell.matchAll(new RegExp(RELATION.source, "g"))].flatMap((found) => {
        const target = resolveHref(index, database.dir, found[2]);
        return target && target !== "file" && kept.has(target) ? [target.id] : [];
      });
    const rowPages = database.children
      .filter((child) => rowPosition.has(child) && kept.has(child))
      .map((child) => ({ id: child.id, cells: tableRows[rowPosition.get(child) ?? -1] ?? [] }));
    if (rowPages.length === 0) continue;
    const planned = planDatabaseProperties(database.id, header, rowPages, pagesOf);
    if (planned.columns.length > 0) properties.push(planned);
  }

  return {
    pages,
    collections: [collection],
    tooLarge,
    leftOut,
    properties,
    databases: order.filter((item) => item.kind === "database").length,
    rowsWithoutPages: order.filter((item) => madeRows.has(item)).length,
    topLevel: keptTops.length,
  };
}
