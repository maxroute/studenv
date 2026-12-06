import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { prepareNoteDoc } from "./note-save";
import type { NoteNode } from "./note-format";
import {
  MAX_PAGE_BYTES,
  batchImport,
  planObsidianImport,
  readFrontMatter,
  vaultNotes,
  type ImportPage,
  type VaultFile,
} from "./obsidian-import";

function plan(files: VaultFile[], name = "My Vault") {
  let n = 0;
  return planObsidianImport(name, files, {
    generateId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
    generateBlockId: () => `b_${String(++n).padStart(10, "0")}`,
  });
}

function nodes(page: ImportPage): NoteNode[] {
  const out: NoteNode[] = [];
  const walk = (list: NoteNode[] | undefined) => {
    for (const node of list ?? []) {
      out.push(node);
      walk(node.content);
    }
  };
  walk(page.doc.doc.content);
  return out;
}

const text = (page: ImportPage) => nodes(page).filter((node) => node.type === "text").map((node) => node.text).join("");
const mentions = (page: ImportPage) => nodes(page).filter((node) => node.type === "mention").map((node) => node.attrs);
const byTitle = (pages: ImportPage[], title: string) => {
  const page = pages.find((candidate) => candidate.title === title);
  assert.ok(page, `no page titled ${title}`);
  return page;
};

describe("Obsidian import: vault structure", () => {
  it("skips hidden folders and files that are not Markdown, in vault order", () => {
    const notes = vaultNotes([
      { path: "Sub\\B.MD", text: "" },
      { path: "A.md", text: "" },
      { path: ".obsidian/workspace.md", text: "" },
      { path: ".trash/Old.md", text: "" },
      { path: "img/photo.png", text: "" },
    ]);
    assert.deepEqual(notes.map((note) => note.path), ["A.md", "Sub/B.MD"]);
  });

  it("orders a folder's notes before its subfolders, numbers naturally", () => {
    const notes = vaultNotes([
      { path: "Biology/Plants/Leaf.md", text: "" },
      { path: "Week 10.md", text: "" },
      { path: "Biology/Cells.md", text: "" },
      { path: "Week 2.md", text: "" },
      { path: "Biology/Animals.md", text: "" },
    ]);
    assert.deepEqual(notes.map((note) => note.path), ["Week 2.md", "Week 10.md", "Biology/Animals.md", "Biology/Cells.md", "Biology/Plants/Leaf.md"]);
  });

  it("makes every note a top-level page, in the vault collection and its folder's", () => {
    const result = plan([
      { path: "Top.md", text: "t" },
      { path: "Biology/Cells.md", text: "c" },
      { path: "Biology/Biology.md", text: "b" },
      { path: "Biology/Plants/Leaf.md", text: "l" },
      { path: "Chemistry/Atoms.md", text: "a" },
    ]);
    assert.deepEqual(result.collections.map((collection) => collection.title), ["My Vault", "Biology", "Biology / Plants", "Chemistry"]);
    const [vault, biology, plants, chemistry] = result.collections.map((collection) => collection.id);
    assert.deepEqual(result.pages.map((page) => [page.title, page.parentId, page.collectionIds]), [
      ["Top", null, [vault]],
      ["Biology", null, [vault, biology]],
      ["Cells", null, [vault, biology]],
      ["Leaf", null, [vault, plants]],
      ["Atoms", null, [vault, chemistry]],
    ]);
  });

  it("names no collection for a folder without notes of its own", () => {
    const result = plan([{ path: "School/Year 1/Maths.md", text: "m" }]);
    assert.deepEqual(result.collections.map((collection) => collection.title), ["My Vault", "School / Year 1"]);
  });

  it("keeps collection titles within 160 characters, ending with the folder's name", () => {
    const deep = `${Array.from({ length: 12 }, (_, i) => `A rather long folder name ${i}`).join("/")}/Note.md`;
    const result = plan([{ path: deep, text: "" }], "V".repeat(200));
    for (const collection of result.collections) assert.ok(collection.title.length <= 160, collection.title);
    assert.ok(result.collections[1].title.endsWith("A rather long folder name 11"));
    assert.ok(result.collections[1].title.startsWith("…"));
  });

  it("refuses an oversized vault", () => {
    const files = Array.from({ length: 3001 }, (_, i) => ({ path: `n${i}.md`, text: "" }));
    assert.throws(() => plan(files), /3001 notes/);
  });
});

describe("Obsidian import: links", () => {
  it("turns wikilinks into page mentions, with aliases, headings and blocks", () => {
    const { pages } = plan([
      { path: "Index.md", text: "See [[Cells]], [[Cells|the cell]] and [[Cells#Membrane]] or [[Cells^abc123]]." },
      { path: "Biology/Cells.md", text: "c" },
    ]);
    const cells = byTitle(pages, "Cells");
    assert.deepEqual(mentions(byTitle(pages, "Index")), [
      { ref: `note:${cells.id}`, label: "Cells" },
      { ref: `note:${cells.id}`, label: "the cell" },
      { ref: `note:${cells.id}`, label: "Cells" },
      { ref: `note:${cells.id}`, label: "Cells" },
    ]);
  });

  it("resolves paths, Markdown links to notes, case and front-matter aliases", () => {
    const { pages } = plan([
      {
        path: "Index.md",
        text: "[[Biology/Cells]] [[cells]] [Read this](Biology/Cells.md) [Mito](Mitochondria%20Notes.md) [[Powerhouse]]",
      },
      { path: "Biology/Cells.md", text: "c" },
      { path: "Mitochondria Notes.md", text: "---\naliases: [Powerhouse]\n---\nm" },
    ]);
    const cells = byTitle(pages, "Cells").id;
    const mito = byTitle(pages, "Mitochondria Notes").id;
    assert.deepEqual(
      mentions(byTitle(pages, "Index")).map((attrs) => attrs?.ref),
      [`note:${cells}`, `note:${cells}`, `note:${cells}`, `note:${mito}`, `note:${mito}`],
    );
  });

  it("prefers the shallowest note when names repeat", () => {
    const { pages } = plan([
      { path: "Index.md", text: "[[Notes]]" },
      { path: "Deep/Er/Notes.md", text: "deep" },
      { path: "A/Notes.md", text: "shallow" },
    ]);
    const shallow = pages.find((page) => page.source === "A/Notes.md");
    assert.equal(mentions(byTitle(pages, "Index"))[0]?.ref, `note:${shallow?.id}`);
  });

  it("keeps the text of links to notes that were not imported", () => {
    const { pages } = plan([{ path: "Index.md", text: "Read [[Missing note]] and [[Gone|this one]]." }]);
    assert.equal(text(byTitle(pages, "Index")), "Read Missing note and this one.");
    assert.equal(mentions(byTitle(pages, "Index")).length, 0);
  });

  it("marks attachments as not imported and leaves links in code alone", () => {
    const { pages } = plan([
      { path: "Index.md", text: "![[diagram.png]]\n\nUse `[[Index]]` here.\n\n```\n[[Index]]\n```" },
    ]);
    const all = text(byTitle(pages, "Index"));
    assert.ok(all.includes("[Attachment not imported: diagram.png]"));
    assert.ok(all.includes("Use [[Index]] here."));
    assert.ok(all.includes("[[Index]]\n") || all.endsWith("[[Index]]"));
    assert.equal(mentions(byTitle(pages, "Index")).length, 0);
  });
});

describe("Obsidian import: note content", () => {
  it("reads tags and aliases from front matter and removes it", () => {
    const list = readFrontMatter("---\ntitle: X\ntags:\n  - biology\n  - '#exam'\naliases: [Cell, \"Cells\"]\n---\nBody");
    assert.equal(list.body, "Body");
    assert.deepEqual(list.tags, ["biology", "exam"]);
    assert.deepEqual(list.aliases, ["Cell", "Cells"]);
    assert.equal(readFrontMatter("No front matter").body, "No front matter");
  });

  it("puts tags at the top and drops a heading that repeats the title", () => {
    const { pages } = plan([{ path: "Cells.md", text: "---\ntags: [bio]\n---\n# Cells\nBody text" }]);
    const page = byTitle(pages, "Cells");
    assert.equal(text(page), "Tags: #bioBody text");
    assert.equal(nodes(page).some((node) => node.type === "heading"), false);
  });

  it("keeps the next heading after dropping one that repeats the title", () => {
    const { pages } = plan([{ path: "Cells.md", text: "# Cells\n# Part 1\nBody" }]);
    const page = byTitle(pages, "Cells");
    assert.equal(text(page), "Part 1Body");
    assert.ok(nodes(page).some((node) => node.type === "heading"));
  });

  it("keeps a first heading that differs from the title", () => {
    const { pages } = plan([{ path: "Cells.md", text: "# Introduction\nBody" }]);
    const heading = nodes(byTitle(pages, "Cells")).find((node) => node.type === "heading");
    assert.equal(heading?.attrs?.level, 2);
  });

  it("removes comments, maps callouts and caps heading depth", () => {
    const { pages } = plan([
      { path: "N.md", text: "Keep %%hidden%% this\n%%\nall hidden\n%%\n#### Deep\n> [!todo]- Later\n> Do it\n- [ ] task\n- [x] done" },
    ]);
    const page = byTitle(pages, "N");
    const all = text(page);
    assert.ok(all.includes("Keep  this"));
    assert.equal(all.includes("hidden"), false);
    assert.ok(nodes(page).some((node) => node.type === "heading" && node.attrs?.level === 3));
    assert.ok(nodes(page).some((node) => node.type === "callout"));
    assert.ok(all.includes("task") && all.includes("done"));
  });

  it("makes every page a document the server accepts", () => {
    const { pages } = plan([
      { path: "A.md", text: "# A\n| x | y |\n|---|---|\n| [[B]] | 2 |\n\n- [[B|bee]] item\n\n**bold [[B]]**" },
      { path: "B.md", text: "" },
      { path: "Folder/C.md", text: "$$x^2$$" },
    ]);
    for (const page of pages) assert.doesNotThrow(() => prepareNoteDoc(page.doc), page.title);
    // A link inside bold text is still a link.
    assert.ok(mentions(byTitle(pages, "A")).length >= 3);
  });

  it("keeps an oversized note as a page with a short explanation", () => {
    const big = Array.from({ length: 3000 }, (_, i) => `Paragraph ${i} with some words in it.`).join("\n\n");
    const result = plan([{ path: "Huge.md", text: big }, { path: "Small.md", text: "[[Huge]]" }]);
    assert.deepEqual(result.tooLarge, ["Huge.md"]);
    const huge = byTitle(result.pages, "Huge");
    assert.ok(JSON.stringify(huge.doc).length < MAX_PAGE_BYTES);
    assert.ok(text(huge).includes("too large to import"));
    assert.equal(mentions(byTitle(result.pages, "Small"))[0]?.ref, `note:${huge.id}`);
  });
});

describe("Obsidian import: batches", () => {
  it("splits pages under the byte and count limits without reordering, naming each batch's collections", () => {
    const files = Array.from({ length: 120 }, (_, i) => ({ path: `Folder ${i % 7}/Note ${i}.md`, text: `Some text for note ${i}. `.repeat(20) }));
    const result = plan(files);
    const batches = batchImport(result, 20_000, 25);
    assert.ok(batches.length > 1);
    assert.deepEqual(batches.flatMap((batch) => batch.pages), result.pages);
    for (const batch of batches) {
      assert.ok(batch.pages.length <= 25);
      const sent = { pages: batch.pages.map(({ source: _source, ...rest }) => rest), collections: batch.collections };
      const bytes = new TextEncoder().encode(JSON.stringify(sent)).length;
      assert.ok(bytes <= 20_000, `batch of ${bytes} bytes`);
      const named = new Set(batch.collections.map((collection) => collection.id));
      for (const page of batch.pages) for (const id of page.collectionIds) assert.ok(named.has(id), "a page's collection is missing from its batch");
      assert.equal(named.size, batch.collections.length, "a collection is named twice in one batch");
    }
  });
});
