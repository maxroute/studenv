import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { prepareNoteDoc } from "./note-save";
import type { NoteNode } from "./note-format";
import { batchImport, MAX_PAGE_BYTES, type ImportPage } from "./obsidian-import";
import { parseCsv, planNotionImport, type NotionFile } from "./notion-import";

const ROOT = "Biology Notes 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d";
const CELLS = "Cells 11111111111111111111111111111111";
const PLANTS = "Plants 22222222222222222222222222222222";
const TASKS = "Tasks 33333333333333333333333333333333";
const READ = "Read chapter 1 44444444444444444444444444444444";
const LAB = "Lab report 55555555555555555555555555555555";
const enc = (path: string) => path.split("/").map(encodeURIComponent).join("/");

/** An export as Notion writes it: "Markdown & CSV", sub-pages included. */
const EXPORT: NotionFile[] = [
  {
    path: `${ROOT}.md`,
    text: [
      "# Biology Notes",
      "",
      `Overview of the course. Start with [Cells](${enc(`${ROOT}/${CELLS}.md`)}).`,
      "",
      "<aside>",
      "💡 Remember the exam is in **May**.",
      "",
      "</aside>",
      "",
      "# Weekly tasks",
      "",
      `[Tasks](${enc(`${ROOT}/${TASKS}.csv`)})`,
      "",
      "- [ ] Read chapter 1",
      "- [x] Buy a notebook",
      "",
      `![diagram.png](${enc(`${ROOT}/diagram.png`)})`,
      "",
      "<details>",
      "<summary>Powerhouse of the cell?</summary>",
      "Mitochondria",
      "</details>",
      "",
      "See also [the cell page](https://www.notion.so/Cells-11111111111111111111111111111111?pvs=21) and [Google](https://google.com).",
    ].join("\n"),
  },
  { path: `${ROOT}/${CELLS}.md`, text: "# Cells\n\n## Membrane\n\nText `[x](Nope.md)`\n\n```\n[Cells](Cells.md)\n```" },
  { path: `${ROOT}/${PLANTS}.md`, text: "# Plants\n\nGreen." },
  { path: `${ROOT}/${TASKS}.csv`, text: "﻿Name,Status\nRead chapter 1,Done\n" },
  {
    path: `${ROOT}/${TASKS}_all.csv`,
    text: `﻿Name,Status,Topic,Notes\nRead chapter 1,Done,Cells (${enc(`${CELLS}.md`)}),"Pages 1-20, ""key"""\nLab report,In progress,,"two\nlines | pipe"\nNo page row,,,\n`,
  },
  { path: `${ROOT}/${TASKS}/${READ}.md`, text: `# Read chapter 1\n\nStatus: Done\nTopic: Cells (../${enc(`${CELLS}.md`)})\n\nThe reading.` },
  { path: `${ROOT}/${TASKS}/${LAB}.md`, text: "# Lab report\n\nStatus: In progress\n\nWrite it up." },
  { path: "Another Page 66666666666666666666666666666666.md", text: "# Another Page\n\nBack to [Biology Notes](Biology%20Notes%201a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d.md)." },
  { path: "__MACOSX/._x.md", text: "junk" },
];

function plan(files = EXPORT, options: { maxTopLevel?: number } = {}) {
  let n = 0;
  return planNotionImport("Notion import", files, {
    ...options,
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

describe("Notion import: structure", () => {
  it("nests sub-pages and database rows, parents first, each top-level page followed by its own", () => {
    const result = plan();
    assert.deepEqual(
      result.pages.map((page) => [page.title, page.parentId ? result.pages.find((p) => p.id === page.parentId)?.title : null]),
      [
        ["Another Page", null],
        ["Biology Notes", null],
        ["Cells", "Biology Notes"],
        ["Tasks", "Biology Notes"],
        ["Read chapter 1", "Tasks"],
        ["Lab report", "Tasks"],
        ["Plants", "Biology Notes"],
      ],
    );
    assert.equal(result.databases, 1);
    assert.equal(result.topLevel, 2);
    // Only top-level pages go on the Shelf, in the import's collection.
    const [collection] = result.collections;
    assert.equal(collection.title, "Notion import");
    for (const page of result.pages) assert.deepEqual(page.collectionIds, page.parentId ? [] : [collection.id]);
  });

  it("titles pages from their heading, else from the file name without its id", () => {
    const result = plan([{ path: "Untitled heading 77777777777777777777777777777777.md", text: "No heading here." }]);
    assert.equal(result.pages[0].title, "Untitled heading");
  });

  it("leaves out whole top-level pages past the free plan's room, and links to them become text", () => {
    const result = plan(EXPORT, { maxTopLevel: 1 });
    assert.deepEqual(result.pages.map((page) => page.title), ["Another Page"]);
    assert.deepEqual(result.leftOut, [{ title: "Biology Notes", source: `${ROOT}.md`, pages: 6 }]);
    const another = byTitle(result.pages, "Another Page");
    assert.equal(mentions(another).length, 0);
    assert.ok(text(another).includes("Back to Biology Notes."));
  });

  it("keeps a page whose parent folder wasn't exported at the top", () => {
    const result = plan([{ path: `Missing parent 88888888888888888888888888888888/${CELLS}.md`, text: "# Cells" }]);
    assert.equal(result.pages[0].parentId, null);
  });
});

describe("Notion import: links and content", () => {
  it("links sub-pages where Notion linked them and the rest at the end", () => {
    const { pages } = plan();
    const root = byTitle(pages, "Biology Notes");
    const refs = mentions(root).map((attrs) => attrs?.ref);
    const id = (title: string) => `note:${byTitle(pages, title).id}`;
    assert.deepEqual(refs, [id("Cells"), id("Tasks"), id("Cells"), id("Plants")]);
    const last = root.doc.doc.content.at(-1);
    assert.equal(last?.content?.[0]?.type, "mention");
  });

  it("maps callouts, to-dos, toggles, headings, attachments and web links", () => {
    const { pages } = plan();
    const root = byTitle(pages, "Biology Notes");
    const all = nodes(root);
    const callout = all.find((node) => node.type === "callout");
    assert.equal(callout?.attrs?.variant, "idea");
    assert.ok(text(root).includes("Remember the exam is in "));
    assert.equal(text(root).includes("💡"), false);
    assert.equal(all.filter((node) => node.type === "taskItem").length, 2);
    assert.ok(all.some((node) => node.type === "heading" && node.attrs?.level === 2));
    assert.ok(text(root).includes("[Attachment not imported: diagram.png]"));
    const summary = all.find((node) => node.type === "paragraph" && node.content?.[0]?.text === "Powerhouse of the cell?");
    assert.equal(summary?.content?.length, 1, "the toggle's content is a paragraph of its own");
    assert.equal(text(root).includes("<details>"), false);
    const link = all.find((node) => node.type === "text" && node.marks?.some((mark) => mark.type === "link"));
    assert.equal(link?.text, "Google");
  });

  it("keeps links inside code as written", () => {
    const cells = byTitle(plan().pages, "Cells");
    assert.ok(text(cells).includes("[x](Nope.md)"));
    assert.ok(text(cells).includes("[Cells](Cells.md)"));
    assert.equal(mentions(cells).length, 0);
    assert.ok(nodes(cells).some((node) => node.type === "heading" && node.attrs?.level === 3));
  });

  it("makes every page a document the server accepts", () => {
    for (const page of plan().pages) assert.doesNotThrow(() => prepareNoteDoc(page.doc), page.title);
  });
});

describe("Notion import: databases", () => {
  it("makes a table of every row from the _all CSV, linking rows to their pages", () => {
    const { pages } = plan();
    const tasks = byTitle(pages, "Tasks");
    const rows = nodes(tasks).filter((node) => node.type === "tableRow");
    assert.equal(rows.length, 4);
    const id = (title: string) => `note:${byTitle(pages, title).id}`;
    assert.deepEqual(
      mentions(tasks).map((attrs) => attrs?.ref),
      [id("Read chapter 1"), id("Cells"), id("Lab report")],
    );
    const all = text(tasks);
    assert.ok(all.includes('Pages 1-20, "key"'));
    assert.ok(all.includes("two lines ¦ pipe"));
    assert.ok(all.includes("No page row"));
  });

  it("lists a row's properties at the top of its page", () => {
    const { pages } = plan();
    const row = byTitle(pages, "Read chapter 1");
    const first = row.doc.doc.content[0];
    assert.equal(first.type, "bulletList");
    assert.ok(text(row).startsWith("Status: Done"));
    assert.equal(mentions(row)[0]?.ref, `note:${byTitle(pages, "Cells").id}`);
    assert.ok(text(row).includes("The reading."));
  });

  it("shows at most 8 columns and says where the rest are", () => {
    const header = Array.from({ length: 11 }, (_, i) => `P${i}`).join(",");
    const result = plan([{ path: "Big 99999999999999999999999999999999.csv", text: `${header}\n${header}\n` }]);
    const table = result.pages[0];
    const row = nodes(table).find((node) => node.type === "tableRow");
    assert.equal(row?.content?.length, 8);
    assert.ok(text(table).includes("3 more properties are on each row's page."));
  });

  it("falls back to a list, then a note, for databases too large for one page", () => {
    const rows = Array.from({ length: 1500 }, (_, i) => `Row ${i},${"long value ".repeat(8)}`).join("\n");
    const result = plan([{ path: "Huge 99999999999999999999999999999999.csv", text: `Name,Notes\n${rows}\n` }]);
    const page = result.pages[0];
    assert.ok(JSON.stringify(page.doc).length < MAX_PAGE_BYTES);
    assert.equal(nodes(page).some((node) => node.type === "table"), false);
  });
});

describe("Notion import: CSV and batches", () => {
  it("parses quoted fields, doubled quotes, line breaks and a byte order mark", () => {
    assert.deepEqual(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\n"multi\nline",\n\n'), [
      ["a", "b"],
      ["x, y", 'say "hi"'],
      ["multi\nline", ""],
    ]);
  });

  it("batches keep parents before their sub-pages", () => {
    const result = plan();
    const sent = new Set<string>();
    for (const batch of batchImport(result, 2_000, 2)) {
      for (const page of batch.pages) {
        if (page.parentId) assert.ok(sent.has(page.parentId), `${page.title} sent before its parent`);
        sent.add(page.id);
      }
    }
  });
});
