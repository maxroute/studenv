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
        ["No page row", "Tasks"],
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
    assert.deepEqual(result.leftOut, [{ title: "Biology Notes", source: `${ROOT}.md`, pages: 7 }]);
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
      [id("Read chapter 1"), id("Cells"), id("Lab report"), id("No page row")],
    );
    const all = text(tasks);
    assert.ok(all.includes('Pages 1-20, "key"'));
    assert.ok(all.includes("two lines ¦ pipe"));
    // A row the export has no page for gets one, linked like the others.
    assert.ok(mentions(tasks).some((attrs) => attrs?.label === "No page row"));
  });

  it("keeps each database's columns and its rows' cells as properties", () => {
    const result = plan();
    const tasks = byTitle(result.pages, "Tasks");
    const database = result.properties.find((entry) => entry.databaseId === tasks.id);
    assert.ok(database, "the Tasks database has properties");
    assert.equal(database.columns.some((column) => column.name === "Status"), true);
    const read = byTitle(result.pages, "Read chapter 1");
    const row = database.rows.find((entry) => entry.id === read.id);
    assert.equal(row?.values.Status, "Done");
    // Every row of the properties is a page made by this import.
    const ids = new Set(result.pages.map((page) => page.id));
    assert.ok(database.rows.every((entry) => ids.has(entry.id)));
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

describe("Notion import: databases exported without their pages", () => {
  const csvOnly: NotionFile[] = [
    {
      path: "Mission Database 3b1c14df820980c18decdce3fdfa7ce5_all.csv",
      text:
        "\uFEFFMission,DSA,Day,Projects\n" +
        'Mission 0,,0,\n' +
        'Mission 1,"Two Sum (#1) (https://app.notion.com/p/Two-Sum-1-3b7c14df820980d89dbae0fe0136f0ea?pvs=21), Add Two (#2) (https://app.notion.com/p/Add-Two-2-3b7c14df8209809f9615fdcd6e368905?pvs=21)",1,Untitled (https://app.notion.com/p/3b2c14df8209800ab4fdce5a2a86f492?pvs=21)\n' +
        "Mission 1,,9,\n",
    },
  ];

  it("gives every row a page of its properties, linked from the table", () => {
    const result = plan(csvOnly);
    assert.equal(result.rowsWithoutPages, 3);
    const database = byTitle(result.pages, "Mission Database");
    const rows = result.pages.filter((page) => page.parentId === database.id);
    assert.deepEqual(rows.map((page) => page.title), ["Mission 0", "Mission 1", "Mission 1"]);
    assert.deepEqual(
      mentions(database).map((attrs) => attrs?.ref),
      rows.map((page) => `note:${page.id}`),
    );
    const second = rows[1];
    assert.ok(text(second).startsWith("DSA: Two Sum (#1), Add Two (#2)Day: 1Projects: Untitled"));
    assert.ok(text(rows[2]).includes("Day: 9"));
  });

  it("turns app.notion.com links, with brackets in their names, into web links", () => {
    const result = plan(csvOnly);
    const second = result.pages.filter((page) => page.title === "Mission 1")[0];
    const links = nodes(second)
      .filter((node) => node.type === "text" && node.marks?.some((mark) => mark.type === "link"))
      .map((node) => node.text);
    assert.deepEqual(links, ["Two Sum (#1)", "Add Two (#2)", "Untitled"]);
    assert.equal(text(second).includes("https://"), false);
  });

  it("shortens a long cell by its shown text without cutting a link", () => {
    const many = Array.from({ length: 12 }, (_, i) => `Problem number ${i} (#${i}) (https://app.notion.com/p/Problem-${i}-3b7c14df820980d89dbae0fe0136f0e${i % 10}?pvs=21)`).join(", ");
    const result = plan([{ path: "D 3b1c14df820980c18decdce3fdfa7ce5.csv", text: `Name,DSA\nRow,"${many}"\n` }]);
    const table = byTitle(result.pages, "D");
    assert.equal(text(table).includes("https://"), false);
    assert.ok(text(table).includes("…"));
    const links = nodes(table).filter((node) => node.type === "text" && node.marks?.some((mark) => mark.type === "link"));
    assert.ok(links.length > 3 && links.length < 12);
    for (const link of links) assert.match(link.text ?? "", /^Problem number \d+ \(#\d+\)$/);
  });

  it("makes pages only for the rows that came without one", () => {
    assert.equal(plan().rowsWithoutPages, 1);
  });
});

describe("Notion import: folders named without their page's id", () => {
  // Newer exports name a page's folder "Title/", not "Title <id>/".
  const ROOT_PAGE = "🏛 PROJECT OLYMPUS 3b1c14df820980d28dcde03bb89ab7c6";
  const files: NotionFile[] = [
    { path: `${ROOT_PAGE}.md`, text: `# 🏛 PROJECT OLYMPUS\n\n[🎯 Missions](${enc("🏛 PROJECT OLYMPUS/🎯 Missions 3b1c14df8209805489faeee78c12f2c6.md")})` },
    { path: "🏛 PROJECT OLYMPUS/🎯 Missions 3b1c14df8209805489faeee78c12f2c6.md", text: `# 🎯 Missions\n\n[Mission Database](${enc("🎯 Missions/Mission Database 3b1c14df820980c18decdce3fdfa7ce5.csv")})` },
    { path: "🏛 PROJECT OLYMPUS/🎯 Missions/Mission Database 3b1c14df820980c18decdce3fdfa7ce5_all.csv", text: "Mission,Day\nMission 1,1\n" },
    { path: "🏛 PROJECT OLYMPUS/🎯 Missions/Mission Database/Mission 1 3b1c14df820980cbae66e8161555fa1e.md", text: "# Mission 1\n\nDay: 1\n\nWork." },
    { path: "🏛 PROJECT OLYMPUS/🧠 DSA 3b7c14df820980efba41e00286d34d38_all.csv", text: "Name,mission\nMove Zeroes — #283,Mission 1\n" },
    {
      path: "🏛 PROJECT OLYMPUS/🧠 DSA/Move Zeroes — #283 3b7c14df82098031be5cdad8688a5cff.md",
      text: `# Move Zeroes — #283\n\nmission: Mission 1 (../${enc("🎯 Missions/Mission Database/Mission 1 3b1c14df820980cbae66e8161555fa1e.md")})`,
    },
  ];

  it("nests each page under the page or database its folder is named after", () => {
    const result = plan(files);
    const parentOf = (title: string) => {
      const parentId = byTitle(result.pages, title).parentId;
      return parentId ? result.pages.find((page) => page.id === parentId)?.title : null;
    };
    assert.equal(result.topLevel, 1);
    assert.equal(parentOf("🏛 PROJECT OLYMPUS"), null);
    assert.equal(parentOf("🎯 Missions"), "🏛 PROJECT OLYMPUS");
    assert.equal(parentOf("Mission Database"), "🎯 Missions");
    assert.equal(parentOf("Mission 1"), "Mission Database");
    assert.equal(parentOf("🧠 DSA"), "🏛 PROJECT OLYMPUS");
    assert.equal(parentOf("Move Zeroes — #283"), "🧠 DSA");
    assert.equal(result.rowsWithoutPages, 0);
    assert.deepEqual(mentions(byTitle(result.pages, "Move Zeroes — #283")).map((attrs) => attrs?.ref), [`note:${byTitle(result.pages, "Mission 1").id}`]);
  });

  it("links cells and pages whose paths keep a name's brackets and #", () => {
    const concat = "Concatenation of Array (#1929) 3b7c14df820980d89dbae0fe0136f0ea";
    // Notion leaves "(", ")" and "#" unescaped in these paths.
    const path = `${enc("🧠 DSA/Concatenation of Array ")}(#1929)%203b7c14df820980d89dbae0fe0136f0ea.md`;
    const result = plan([
      { path: "🏛 PROJECT OLYMPUS/Missions 3b1c14df820980c18decdce3fdfa7ce5_all.csv", text: `Mission,DSA\nMission 1,"Concatenation of Array (#1929) (${path}), Move Zeroes (x.md)"\n` },
      { path: `🏛 PROJECT OLYMPUS/Notes 3b1c14df820980d28dcde03bb89ab7c7.md`, text: `# Notes\n\nSee [Concatenation of Array (#1929)](${path}).` },
      { path: `🏛 PROJECT OLYMPUS/🧠 DSA/${concat}.md`, text: "# Concatenation of Array (#1929)\n\nEasy." },
    ]);
    const target = `note:${byTitle(result.pages, "Concatenation of Array (#1929)").id}`;
    for (const title of ["Missions", "Notes"]) {
      const page = byTitle(result.pages, title);
      assert.ok(mentions(page).some((attrs) => attrs?.ref === target), `${title} doesn't link to the problem`);
      assert.equal(text(page).includes("%"), false, `${title} shows a raw path`);
    }
  });
});

describe("Notion import: web addresses in properties and cells", () => {
  const URL_LINK = "https://leetcode.com/problems/valid-anagram/?utm_source=chatgpt.com";
  const files: NotionFile[] = [
    { path: "🧠 DSA 3b7c14df820980efba41e00286d34d38_all.csv", text: `Problem,link\nValid Anagram — #242,${URL_LINK}\n` },
    { path: "🧠 DSA/Valid Anagram — #242 3b8c14df820980bbbb2ded3452b38323.md", text: `# Valid Anagram — #242\n\nDifficulty Level: Easy\nlink: ${URL_LINK}\n\nNotes.` },
  ];
  const links = (page: ImportPage) =>
    nodes(page).flatMap((node) => {
      const link = node.marks?.find((mark) => mark.type === "link");
      return link ? [[node.text, link.attrs?.href]] : [];
    });

  it("links an address written as a property's value", () => {
    const page = byTitle(plan(files).pages, "Valid Anagram — #242");
    assert.deepEqual(links(page), [["leetcode.com/problems/valid-anagram", URL_LINK]]);
  });

  it("links an address in a table cell", () => {
    const table = byTitle(plan(files).pages, "🧠 DSA");
    assert.deepEqual(links(table), [["leetcode.com/problems/valid-anagram", URL_LINK]]);
  });
});

describe("Notion import: a page of links to other pages", () => {
  const OLYMPUS = "🏛 PROJECT OLYMPUS 3b1c14df820980d28dcde03bb89ab7c6";
  const page = (links: string) => ({ path: `${OLYMPUS}.md`, text: `# 🏛 PROJECT OLYMPUS\n\nTarget: Offer Letter\n\n${links}` });
  const SYSTEM = "[**⚙ SYSTEM**\n](https://app.notion.com/p/SYSTEM-3b1c14df8209800284c3ffb09ec0125c?pvs=21)";
  const DSA = "[ 🧠 DSA](https://app.notion.com/p/3b7c14df820980efba41e00286d34d38?pvs=21)";

  it("keeps a link whose text Notion broke onto two lines, bold and without its stars", () => {
    const result = plan([page(`${SYSTEM}\n\n${DSA}`)]);
    const root = byTitle(result.pages, "🏛 PROJECT OLYMPUS");
    assert.equal(text(root).includes("*"), false);
    assert.equal(text(root).includes("https://"), false);
    const system = nodes(root).find((node) => node.text === "⚙ SYSTEM");
    assert.ok(system, "no ⚙ SYSTEM text");
    assert.deepEqual(system.marks?.map((mark) => mark.type).sort(), ["bold", "link"]);
  });

  it("links to a page that is in the export inside Studenv, by its Notion id", () => {
    const result = plan([
      page(`${SYSTEM}\n\n${DSA}`),
      { path: `${OLYMPUS}/⚙ SYSTEM 3b1c14df8209800284c3ffb09ec0125c.md`, text: "# ⚙ SYSTEM\n\nRules." },
      { path: "🧠 DSA 3b7c14df820980efba41e00286d34d38.csv", text: "Name\nTwo Sum\n" },
    ]);
    const root = byTitle(result.pages, "🏛 PROJECT OLYMPUS");
    assert.deepEqual(
      mentions(root).map((attrs) => attrs?.ref),
      [`note:${byTitle(result.pages, "⚙ SYSTEM").id}`, `note:${byTitle(result.pages, "🧠 DSA").id}`],
    );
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
