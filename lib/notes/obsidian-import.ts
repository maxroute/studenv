// ---------------------------------------------------------------------------
// Obsidian vault -> Studenv pages and collections
// ---------------------------------------------------------------------------
//
// Pure: no React, no DOM, no database. Runs in the browser, which reads the
// vault folder the student picked, and plans what to create:
//
//   - a page on the Shelf for every Markdown note, converted by
//     markdownToNote (unchanged) after Obsidian-only syntax is turned into
//     what it understands;
//   - a collection named after the vault, holding every imported note;
//   - a collection for every folder that has notes, named by its path
//     ("Biology / Plants"), since collections don't nest.
//
// [[Wikilinks]] (with |alias, #heading or ^block) and [text](Note.md) links
// become page mentions when the target is imported; otherwise their text is
// kept. ![[image.png]] embeds become a placeholder line (attachments come
// later). Front matter is removed; its tags are kept as a line at the top and
// its aliases are used to resolve links. Hidden folders (.obsidian, .trash)
// and anything that is not .md are skipped.
//
// Page and collection ids are made here (UUIDs), so links can point at pages
// before they exist and a batch that is sent again is recognised by the server.

import { generateBlockId } from "./block-ids";
import { markdownToNote } from "./markdown-to-note";
import { NOTE_DOC_FORMAT, NOTE_DOC_VERSION, createEmptyNoteDoc, type NoteDocEnvelope, type NoteNode } from "./note-format";

export type VaultFile = {
  /** Path inside the vault, with "/" separators, e.g. "Biology/Cells.md". */
  path: string;
  text: string;
};

export type ImportPage = {
  id: string;
  /** Always null for an Obsidian note: every note is a page on the Shelf. */
  parentId: string | null;
  title: string;
  doc: NoteDocEnvelope;
  /** The collections it goes in: the vault's, then its folder's. */
  collectionIds: string[];
  /** The vault path it came from. */
  source: string;
};

export type ImportCollection = { id: string; title: string };

export type ImportPlan = {
  pages: ImportPage[];
  collections: ImportCollection[];
  /** Notes kept as a page but without their content, because they are too large. */
  tooLarge: string[];
};

export type PlanOptions = {
  generateId?: () => string;
  generateBlockId?: () => string;
};

/** Most notes one import takes. */
export const MAX_IMPORT_NOTES = 3000;
/**
 * Largest page, as JSON. Note saves are limited to 100 KB a request, so a
 * bigger page could not be saved from the editor either.
 */
export const MAX_PAGE_BYTES = 90_000;

const IMAGE_EXTENSIONS = /\.(png|jpe?g|gif|webp|svg|bmp|avif|heic|pdf|mp3|mp4|mov|webm|wav|m4a)$/i;
const CALLOUT_TYPES = new Set([
  "tip", "note", "info", "warning", "mistake", "caution", "important", "key", "remember", "success", "idea", "example", "fun", "why",
]);
/** Obsidian callout names our callouts don't have, mapped to the nearest style. */
const CALLOUT_ALIASES: Record<string, string> = {
  abstract: "note", summary: "note", tldr: "note", todo: "note", question: "why", help: "why", faq: "why",
  hint: "tip", check: "success", done: "success", failure: "warning", fail: "warning", missing: "warning",
  danger: "warning", error: "warning", bug: "warning", quote: "note", cite: "note",
};

// Wikilinks become private-use tokens that markdownToNote keeps as plain text.
export const TOKEN_OPEN = "\uE000";
export const TOKEN_CLOSE = "\uE001";
const TOKEN = /(\d+)/g;
const WIKILINK = /(!?)\[\[([^[\]\n]+?)\]\]/g;
const MD_NOTE_LINK = /(?<!!)\[([^\]\n]+)\]\((?!https?:|mailto:)([^)\s]+?\.md)(#[^)\s]*)?\)/gi;

type LinkToken = { embed: boolean; target: string; alias: string | null; source: string };

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const keyOf = (value: string) => value.normalize("NFC").trim().toLowerCase();

function isHidden(path: string): boolean {
  return path.split("/").some((part) => part.startsWith("."));
}

function baseName(path: string): string {
  const name = path.split("/").pop() ?? path;
  return name.replace(/\.md$/i, "");
}

function withoutMd(path: string): string {
  return path.replace(/\.md$/i, "");
}

// ── front matter ─────────────────────────────────────────────────────────────

type FrontMatter = { body: string; tags: string[]; aliases: string[] };

function listValue(lines: string[], key: string): string[] {
  const values: string[] = [];
  const index = lines.findIndex((line) => new RegExp(`^${key}\\s*:`, "i").test(line));
  if (index < 0) return values;
  const inline = lines[index].replace(new RegExp(`^${key}\\s*:`, "i"), "").trim();
  if (inline) {
    values.push(...inline.replace(/^\[|\]$/g, "").split(","));
  } else {
    for (let i = index + 1; i < lines.length; i++) {
      const item = /^\s*-\s+(.*)$/.exec(lines[i]);
      if (!item) break;
      values.push(item[1]);
    }
  }
  return values
    .map((value) => value.trim().replace(/^["']|["']$/g, "").replace(/^#/, "").trim())
    .filter(Boolean);
}

/** Removes YAML front matter, keeping its tags and aliases. */
export function readFrontMatter(text: string): FrontMatter {
  const normalized = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const match = /^---\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(normalized);
  if (!match) return { body: normalized, tags: [], aliases: [] };
  const lines = match[1].split("\n");
  return {
    body: normalized.slice(match[0].length),
    tags: listValue(lines, "tags"),
    aliases: listValue(lines, "aliases"),
  };
}

// ── Obsidian syntax -> markdownToNote's subset ───────────────────────────────

function calloutType(name: string): string {
  const key = name.toLowerCase();
  if (CALLOUT_TYPES.has(key)) return key;
  return CALLOUT_ALIASES[key] ?? "note";
}

/** Rewrites one note's Markdown, collecting its links as tokens. */
export function prepareObsidianMarkdown(markdown: string, tokens: LinkToken[]): string {
  const out: string[] = [];
  let fence: string | null = null;
  let inComment = false;

  for (const raw of markdown.split("\n")) {
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(raw);
    if (fence) {
      out.push(raw);
      if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) fence = null;
      continue;
    }
    if (fenceMatch && !inComment) {
      fence = fenceMatch[1];
      out.push(raw);
      continue;
    }

    // %% comments %% may span lines.
    let line = "";
    let rest = raw;
    while (rest) {
      const at = rest.indexOf("%%");
      if (at < 0) {
        if (!inComment) line += rest;
        break;
      }
      if (!inComment) line += rest.slice(0, at);
      inComment = !inComment;
      rest = rest.slice(at + 2);
    }
    if (inComment && !line.trim()) continue;

    // Headings deeper than ### are shown as ###.
    line = line.replace(/^(\s*)#{4,6}(\s+)/, "$1###$2");
    // > [!type]- Title  ->  > [!known] Title
    line = line.replace(/^(\s*>\s*)\[!([A-Za-z-]+)\][+-]?/, (_all, lead: string, name: string) => `${lead}[!${calloutType(name)}]`);
    line = line.replace(MD_NOTE_LINK, (source, text: string, target: string) => {
      let decoded = target;
      try {
        decoded = decodeURIComponent(target);
      } catch {
        // Keep the link as written.
      }
      tokens.push({ embed: false, target: withoutMd(decoded.replace(/^\.\//, "")), alias: text, source });
      return `${TOKEN_OPEN}${tokens.length - 1}${TOKEN_CLOSE}`;
    });
    line = line.replace(WIKILINK, (source, bang: string, inner: string) => {
      const [target, ...aliasParts] = inner.split("|");
      const alias = aliasParts.join("|").trim();
      tokens.push({ embed: bang === "!", target: target.trim(), alias: alias || null, source });
      return `${TOKEN_OPEN}${tokens.length - 1}${TOKEN_CLOSE}`;
    });
    out.push(line);
  }
  return out.join("\n");
}

// ── link resolution ──────────────────────────────────────────────────────────

type LinkIndex = {
  byPath: Map<string, { id: string; title: string }>;
  byName: Map<string, { id: string; title: string; path: string }[]>;
};

function resolveLink(index: LinkIndex, target: string): { id: string; title: string } | null {
  // "Note#Heading" and "Note^block" link to the note.
  const name = target.replace(/[#^].*$/, "").trim();
  if (!name) return null;
  const key = keyOf(withoutMd(name.replace(/^\.?\//, "")));
  const exact = index.byPath.get(key);
  if (exact) return exact;
  if (key.includes("/")) {
    // A partial path: the note whose path ends with it.
    for (const [path, page] of index.byPath) if (path.endsWith(`/${key}`)) return page;
    return null;
  }
  const named = index.byName.get(key);
  if (!named?.length) return null;
  // Same name in several folders: the shallowest wins, as in Obsidian.
  return [...named].sort((a, b) => a.path.split("/").length - b.path.split("/").length || collator.compare(a.path, b.path))[0];
}

function linkNodes(token: LinkToken, index: LinkIndex, inCode: boolean, marks: NoteNode["marks"]): NoteNode[] {
  const asText = (value: string): NoteNode[] => (value ? [{ type: "text", text: value, ...(marks?.length ? { marks } : {}) }] : []);
  if (inCode) return asText(token.source);
  const name = token.target.replace(/[#^].*$/, "").trim();
  if (token.embed && IMAGE_EXTENSIONS.test(name)) return asText(`[Attachment not imported: ${name}]`);
  const page = resolveLink(index, token.target);
  if (!page) return asText(token.alias ?? token.target);
  return [{ type: "mention", attrs: { ref: `note:${page.id}`, label: token.alias ?? page.title } }];
}

/**
 * Replaces link tokens (\uE000n\uE001) in text nodes, everywhere in the tree,
 * with what `render` gives for token n. Shared with the Notion import.
 */
export function replaceLinkTokens(
  nodes: NoteNode[],
  render: (token: number, inCode: boolean, marks: NoteNode["marks"]) => NoteNode[],
): NoteNode[] {
  const out: NoteNode[] = [];
  for (const node of nodes) {
    if (node.type === "text" && node.text && node.text.includes(TOKEN_OPEN)) {
      const inCode = node.marks?.some((mark) => mark.type === "code") ?? false;
      let last = 0;
      for (const match of node.text.matchAll(TOKEN)) {
        const at = match.index ?? 0;
        if (at > last) out.push({ ...node, text: node.text.slice(last, at) });
        out.push(...render(Number(match[1]), inCode, node.marks));
        last = at + match[0].length;
      }
      if (last < node.text.length) out.push({ ...node, text: node.text.slice(last) });
      continue;
    }
    out.push(node.content ? { ...node, content: replaceLinkTokens(node.content, render) } : node);
  }
  return out;
}

function replaceTokens(nodes: NoteNode[], tokens: LinkToken[], index: LinkIndex): NoteNode[] {
  return replaceLinkTokens(nodes, (n, inCode, marks) => {
    const token = tokens[n];
    return token ? linkNodes(token, index, inCode, marks) : [];
  });
}

// ── one note ─────────────────────────────────────────────────────────────────

export function envelopeOf(blocks: NoteNode[], newBlockId: () => string): NoteDocEnvelope {
  if (blocks.length === 0) return createEmptyNoteDoc(newBlockId);
  return { format: NOTE_DOC_FORMAT, version: NOTE_DOC_VERSION, doc: { type: "doc", content: blocks } };
}

function tooLargeDoc(newBlockId: () => string, bytes: number): NoteDocEnvelope {
  const kb = Math.ceil(bytes / 1024);
  return envelopeOf(
    [
      {
        type: "paragraph",
        attrs: { id: newBlockId() },
        content: [{ type: "text", text: `This note was too large to import (about ${kb} KB). Its links from other pages still work; copy its text in from Obsidian in parts.` }],
      },
    ],
    newBlockId,
  );
}

/** One note's page content. */
export function convertObsidianNote(text: string, title: string, index: LinkIndex, newBlockId: () => string = generateBlockId) {
  const { body, tags } = readFrontMatter(text);
  const lines = body.split("\n");
  // The file name is the title. A first heading that repeats it is dropped;
  // any other leading "# Heading" stays in the page as a heading, because
  // markdownToNote would otherwise take it as the title and remove it.
  const firstText = () => lines.findIndex((line) => line.trim());
  const leadingHeading = () => {
    const at = firstText();
    return at >= 0 ? { at, match: /^#\s+(.+)$/.exec(lines[at].trim()) } : null;
  };
  const repeated = leadingHeading();
  if (repeated?.match && keyOf(repeated.match[1]) === keyOf(title)) lines.splice(repeated.at, 1);
  const leading = leadingHeading();
  if (leading?.match) lines[leading.at] = `## ${leading.match[1]}`;
  if (tags.length) lines.unshift(`Tags: ${tags.map((tag) => `#${tag}`).join(" ")}`, "");

  const tokens: LinkToken[] = [];
  const markdown = prepareObsidianMarkdown(lines.join("\n"), tokens);
  const { blocks } = markdownToNote(markdown, { generateId: newBlockId });
  return envelopeOf(replaceTokens(blocks, tokens, index), newBlockId);
}

// ── the whole vault ──────────────────────────────────────────────────────────

/** Longest collection title (Collection.title is VarChar(160)). */
export const MAX_COLLECTION_TITLE = 160;

function collectionTitle(value: string): string {
  const title = value.replace(/\s+/g, " ").trim() || "Obsidian vault";
  // Keep the end of a long folder path: it names the folder itself.
  return title.length > MAX_COLLECTION_TITLE ? `…${title.slice(-(MAX_COLLECTION_TITLE - 1))}` : title;
}

/** The Markdown notes of a vault, without hidden folders, in vault order (by path). */
export function vaultNotes(files: readonly VaultFile[]): VaultFile[] {
  return files
    .map((file) => ({ ...file, path: file.path.replace(/\\/g, "/").replace(/^\/+/, "") }))
    .filter((file) => /\.md$/i.test(file.path) && !isHidden(file.path))
    .sort((a, b) => comparePaths(a.path, b.path));
}

/** Folder by folder, as a file list shows them: a folder's notes come before its subfolders'. */
function comparePaths(a: string, b: string): number {
  const left = a.split("/");
  const right = b.split("/");
  const shared = Math.min(left.length, right.length);
  for (let i = 0; i < shared; i++) {
    const lastLeft = i === left.length - 1;
    const lastRight = i === right.length - 1;
    if (lastLeft !== lastRight) return lastLeft ? -1 : 1;
    const order = collator.compare(lastLeft ? baseName(left[i]) : left[i], lastRight ? baseName(right[i]) : right[i]);
    if (order !== 0) return order;
  }
  return left.length - right.length;
}

/**
 * Plans the import: every note is a page on the Shelf; the vault is a
 * collection of all of them, and each folder is a collection of the notes
 * directly in it, named by its path ("Biology / Plants"), since collections
 * do not nest. Links resolve only to notes in `files`.
 */
export function planObsidianImport(vaultName: string, files: readonly VaultFile[], options: PlanOptions = {}): ImportPlan {
  const newId = options.generateId ?? (() => crypto.randomUUID());
  const newBlockId = options.generateBlockId ?? generateBlockId;
  const notes = vaultNotes(files);
  if (notes.length > MAX_IMPORT_NOTES) {
    throw new Error(`This vault has ${notes.length} notes. Import up to ${MAX_IMPORT_NOTES} at a time, one folder at a time.`);
  }

  // Ids first, so every link can be resolved.
  const index: LinkIndex = { byPath: new Map(), byName: new Map() };
  const ids = notes.map((note) => {
    const id = newId();
    const title = baseName(note.path);
    index.byPath.set(keyOf(withoutMd(note.path)), { id, title });
    for (const name of [title, ...readFrontMatter(note.text).aliases]) {
      const key = keyOf(name);
      index.byName.set(key, [...(index.byName.get(key) ?? []), { id, title, path: note.path }]);
    }
    return id;
  });

  const vault: ImportCollection = { id: newId(), title: collectionTitle(vaultName) };
  const collections: ImportCollection[] = [vault];
  const folderCollections = new Map<string, ImportCollection>();
  const pages: ImportPage[] = [];
  const tooLarge: string[] = [];

  notes.forEach((note, i) => {
    const title = baseName(note.path);
    const folder = note.path.split("/").slice(0, -1).join("/");
    const collectionIds = [vault.id];
    if (folder) {
      let collection = folderCollections.get(folder);
      if (!collection) {
        collection = { id: newId(), title: collectionTitle(folder.split("/").join(" / ")) };
        folderCollections.set(folder, collection);
        collections.push(collection);
      }
      collectionIds.push(collection.id);
    }
    let doc = convertObsidianNote(note.text, title, index, newBlockId);
    const bytes = new TextEncoder().encode(JSON.stringify(doc)).length;
    if (bytes > MAX_PAGE_BYTES) {
      doc = tooLargeDoc(newBlockId, bytes);
      tooLarge.push(note.path);
    }
    pages.push({ id: ids[i], parentId: null, title, doc, source: note.path, collectionIds });
  });

  return { pages, collections, tooLarge };
}

/** What one import request carries: pages, and the collections they go in. */
export type ImportBatch = { pages: ImportPage[]; collections: ImportCollection[] };

/**
 * Splits the plan into requests under the server's body limit, in order. Each
 * page is a few database round trips, so a batch also stays small enough to
 * finish well inside a hosting platform's request time limit. A batch names
 * every collection its pages go in, so it can be sent on its own.
 */
export function batchImport(plan: Pick<ImportPlan, "pages" | "collections">, maxBytes = 95_000, maxPages = 25): ImportBatch[] {
  const encoder = new TextEncoder();
  const byId = new Map(plan.collections.map((collection) => [collection.id, collection]));
  const sizeOf = (value: unknown) => encoder.encode(JSON.stringify(value)).length + 1;
  const empty = sizeOf({ pages: [], collections: [] });
  const batches: ImportBatch[] = [];
  let current: ImportBatch = { pages: [], collections: [] };
  let size = empty;
  // The page as sent, plus the collections this batch doesn't name yet.
  const cost = (page: ImportPage) => {
    const { source: _source, ...sent } = page;
    const missing = page.collectionIds
      .map((id) => byId.get(id))
      .filter((collection): collection is ImportCollection => !!collection && !current.collections.includes(collection));
    return { missing, bytes: sizeOf(sent) + missing.reduce((total, collection) => total + sizeOf(collection), 0) };
  };
  for (const page of plan.pages) {
    let next = cost(page);
    if (current.pages.length > 0 && (size + next.bytes > maxBytes || current.pages.length >= maxPages)) {
      batches.push(current);
      current = { pages: [], collections: [] };
      size = empty;
      next = cost(page);
    }
    current.pages.push(page);
    current.collections.push(...next.missing);
    size += next.bytes;
  }
  if (current.pages.length > 0) batches.push(current);
  return batches;
}
