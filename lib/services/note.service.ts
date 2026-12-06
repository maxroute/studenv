import type { Plan, Prisma } from "@prisma/client";
import { siteConfig } from "@/config/site";
import type { CreateNoteInput, ImportNotePagesInput, MoveNoteInput, NoteDetail, SaveNoteInput } from "@/lib/models/note.model";
import { textToNoteDoc } from "@/lib/notes/legacy-text";
import { generateBlockId } from "@/lib/notes/block-ids";
import { createEmptyNoteDoc } from "@/lib/notes/note-format";
import { NoteDocError, normalizeNoteTitle, noteExcerpt, prepareNoteDoc, type PreparedNoteDoc } from "@/lib/notes/note-save";
import { revisionsToPrune, shouldCheckpoint } from "@/lib/notes/revision-policy";
import { sortKeyBetween } from "@/lib/notes/sort-key";
import { auditLog } from "@/lib/repositories/base.repository";
import * as noteRepository from "@/lib/repositories/note.repository";
import * as collectionRepository from "@/lib/repositories/collection.repository";
import { sanitizeText } from "@/lib/security/sanitize";
import { replaceNoteLinks } from "@/lib/services/link-index.service";
import type { Db } from "@/lib/repositories/note.repository";

type RequestContext = { ip?: string | null; userAgent?: string | null };

function httpError(message: string, status: number) {
  return Object.assign(new Error(message), { status });
}

/** A save based on an older version. The client stops autosaving and offers choices. */
export class NoteConflictError extends Error {
  readonly status = 409;
  constructor(readonly currentVersion: number, readonly updatedAt: Date) {
    super("This note was changed somewhere else.");
    this.name = "NoteConflictError";
  }
}

function asHttpError(error: unknown): unknown {
  return error instanceof NoteDocError ? httpError(error.message, error.status) : error;
}

function toDetail(note: NonNullable<Awaited<ReturnType<typeof noteRepository.findById>>>): NoteDetail {
  const { docJson, ...rest } = note;
  let doc: unknown = null;
  try {
    doc = JSON.parse(docJson);
  } catch {
    // Kept as raw text; parseNoteDoc on the client shows it as an unsupported block.
    doc = docJson;
  }
  return { ...rest, doc };
}

/** Hooks other stages attach to note writes inside the same transaction (link index, Stage 6). */
export type NoteWriteHook = (input: { ownerId: string; noteId: string; prepared: PreparedNoteDoc; db: Db }) => Promise<void>;
const writeHooks: NoteWriteHook[] = [];
export function onNoteWrite(hook: NoteWriteHook) {
  writeHooks.push(hook);
}
async function runWriteHooks(ownerId: string, noteId: string, prepared: PreparedNoteDoc, db: Db) {
  // The link index is rebuilt for this note in the same transaction (§3.3).
  await replaceNoteLinks(ownerId, noteId, prepared.refs, db);
  for (const hook of writeHooks) await hook({ ownerId, noteId, prepared, db });
}

export async function listNotes(userId: string) {
  return noteRepository.listActive(userId);
}

export async function getNote(userId: string, id: string): Promise<NoteDetail> {
  const note = await noteRepository.findById(userId, id);
  if (!note) throw httpError("Note not found.", 404);
  return toDetail(note);
}

async function assertParent(userId: string, parentId: string | null, db: Db) {
  if (!parentId) return;
  const parent = await noteRepository.findForUpdate(userId, parentId, db);
  if (!parent) throw httpError("Parent note not found.", 404);
}

export async function createNote(
  userId: string,
  plan: Plan,
  input: CreateNoteInput,
  context?: RequestContext,
): Promise<NoteDetail> {
  const note = await createNoteRecord(userId, plan, input);
  await auditLog({ userId, action: "CREATE_NOTE", resource: "note", resourceId: note.id, ipAddress: context?.ip, userAgent: context?.userAgent });
  return toDetail(note);
}

/** Creates one note in its own transaction; `id` is given only by imports. */
async function createNoteRecord(userId: string, plan: Plan, input: CreateNoteInput, id?: string) {
  const parentId = input.parentId ?? null;
  let prepared: PreparedNoteDoc;
  try {
    prepared = prepareNoteDoc(input.doc ?? createEmptyNoteDoc());
  } catch (error) {
    throw asHttpError(error);
  }
  const title = normalizeNoteTitle(input.title);

  const note = await noteRepository.transaction(async (tx) => {
    await assertParent(userId, parentId, tx);
    let itemId: string | null = null;
    // Only top-level notes get a Shelf entry (design doc §9 Q3).
    if (!parentId) {
      if (plan === "free" && (await noteRepository.countItems(userId, tx)) >= siteConfig.freeTierItemLimit) {
        throw httpError("Free tier item limit reached.", 403);
      }
      itemId = (await noteRepository.createNoteItem(userId, title, noteExcerpt(prepared.plainText), tx)).id;
    }
    const last = await noteRepository.lastSiblingKey(userId, parentId, tx);
    const created = await noteRepository.create(
      {
        ...(id ? { id } : {}),
        ownerId: userId,
        itemId,
        parentId,
        sortKey: sortKeyBetween(last?.sortKey ?? null, null),
        title,
        docJson: prepared.docJson,
        docFormat: prepared.docFormat,
        plainText: prepared.plainText,
      },
      tx,
    );
    await runWriteHooks(userId, created.id, prepared, tx);
    return created;
  });
  return note;
}

/** Room for imported pages: how many Shelf items the account has and may have (null: no limit). */
export async function importRoom(userId: string, plan: Plan) {
  const itemsUsed = await noteRepository.countItems(userId);
  return { itemsUsed, itemLimit: plan === "free" ? siteConfig.freeTierItemLimit : null };
}

/**
 * One batch of an import (Obsidian). Pages are created in order, each in its
 * own transaction, with the ids the import planned (so links between them
 * already point the right way); then their Shelf items are put in the batch's
 * collections, which are created on first use. Pages that already exist for
 * this user are skipped (their collections are still filled in), so a batch
 * sent again after a dropped connection makes no copies. On the free plan the
 * batch stops when the Shelf is full and says so.
 */
export async function importNotePages(
  userId: string,
  plan: Plan,
  input: ImportNotePagesInput,
  context?: RequestContext,
): Promise<{ created: number; skipped: number; notImported: number; limitReached: boolean }> {
  const { pages } = input;
  const owners = await noteRepository.findOwnersByIds(pages.map((page) => page.id));
  if (owners.some((owner) => owner.ownerId !== userId)) throw httpError("These pages can't be imported. Start the import again.", 409);

  const wanted = [...new Set(pages.flatMap((page) => page.collectionIds))];
  const collectionOwners = await collectionRepository.findOwnersByIds(wanted);
  if (collectionOwners.some((owner) => owner.userId !== userId)) throw httpError("These pages can't be imported. Start the import again.", 409);
  const existingCollections = new Set(collectionOwners.map((owner) => owner.id));
  const defined = new Map(input.collections.map((collection) => [collection.id, collection]));
  if (wanted.some((id) => !existingCollections.has(id) && !defined.has(id))) throw httpError("A collection for these pages is missing.", 400);

  const existing = new Set(owners.map((owner) => owner.id));
  let room = plan === "free" ? siteConfig.freeTierItemLimit - (await noteRepository.countItems(userId)) : Number.POSITIVE_INFINITY;
  const done: typeof pages = [];
  let created = 0;
  let limitReached = false;
  for (const page of pages) {
    if (!existing.has(page.id)) {
      // A top-level page takes a Shelf item; stop before the free plan refuses it.
      if (page.parentId === null && room <= 0) {
        limitReached = true;
        break;
      }
      await createNoteRecord(userId, plan, { title: page.title, parentId: page.parentId, doc: page.doc }, page.id);
      created += 1;
      if (page.parentId === null) room -= 1;
    }
    done.push(page);
  }

  const items = new Map(
    (await noteRepository.findItemIds(userId, done.map((page) => page.id))).map((note) => [note.id, note.itemId]),
  );
  const links = done.flatMap((page) => {
    const itemId = items.get(page.id);
    return itemId ? page.collectionIds.map((collectionId) => ({ collectionId, itemId })) : [];
  });
  if (links.length > 0) {
    const used = new Set(links.map((link) => link.collectionId));
    const toCreate = [...defined.values()]
      .filter((collection) => used.has(collection.id) && !existingCollections.has(collection.id))
      .map((collection) => ({ id: collection.id, title: (sanitizeText(collection.title) ?? "").slice(0, 160) || "Imported notes" }));
    await collectionRepository.addImportedItems(userId, toCreate, links);
  }

  if (created > 0) {
    await auditLog({ userId, action: "IMPORT_NOTES", resource: "note", resourceId: pages[0]?.id ?? null, ipAddress: context?.ip, userAgent: context?.userAgent });
  }
  return { created, skipped: done.length - created, notImported: pages.length - done.length, limitReached };
}

/** Checkpoint when due, then apply the retention policy to this note's revisions. */
async function checkpointIfDue(
  userId: string,
  note: { id: string; lastRevisionAt: Date | null },
  saved: { version: number; title: string; docJson: string; docFormat: number },
  now: Date,
  db: Db,
) {
  if (!shouldCheckpoint(note.lastRevisionAt, now)) return;
  await noteRepository.createRevision({ noteId: note.id, ...saved, reason: "checkpoint", createdBy: userId }, db);
  await noteRepository.update(userId, note.id, { lastRevisionAt: now }, db);
  const prune = revisionsToPrune(await noteRepository.listRevisionStamps(note.id, db), now);
  if (prune.length > 0) await noteRepository.deleteRevisions(note.id, prune, db);
}

export async function saveNote(userId: string, id: string, input: SaveNoteInput): Promise<NoteDetail> {
  let prepared: PreparedNoteDoc;
  try {
    prepared = prepareNoteDoc(input.doc);
  } catch (error) {
    throw asHttpError(error);
  }
  const title = normalizeNoteTitle(input.title);
  const now = new Date();

  const saved = await noteRepository.transaction(async (tx) => {
    const current = await noteRepository.findForUpdate(userId, id, tx);
    if (!current) throw httpError("Note not found.", 404);

    let baseVersion = input.baseVersion;
    if (input.overwrite) {
      // "Keep mine": keep the server copy as a revision before replacing it.
      await noteRepository.createRevision(
        { noteId: id, version: current.version, title: current.title, docJson: current.docJson, docFormat: current.docFormat, reason: "before_overwrite", createdBy: userId },
        tx,
      );
      baseVersion = current.version;
    }

    const data: Prisma.NoteUncheckedUpdateManyInput = {
      title,
      docJson: prepared.docJson,
      docFormat: prepared.docFormat,
      plainText: prepared.plainText,
      version: { increment: 1 },
    };
    const { count } = await noteRepository.updateIfVersion(userId, id, baseVersion, data, tx);
    if (count === 0) {
      const latest = await noteRepository.versionOf(userId, id, tx);
      if (!latest || latest.deletedAt) throw httpError("Note not found.", 404);
      throw new NoteConflictError(latest.version, latest.updatedAt);
    }

    if (current.itemId) {
      await noteRepository.updateNoteItem(userId, current.itemId, { title, excerpt: noteExcerpt(prepared.plainText) }, tx);
    }
    const newVersion = baseVersion + 1;
    await checkpointIfDue(userId, current, { version: newVersion, title, docJson: prepared.docJson, docFormat: prepared.docFormat }, now, tx);
    await runWriteHooks(userId, id, prepared, tx);
    return noteRepository.findById(userId, id, tx);
  });

  if (!saved) throw httpError("Note not found.", 404);
  return toDetail(saved);
}

export async function listRevisions(userId: string, id: string) {
  await getNote(userId, id);
  return noteRepository.listRevisions(userId, id);
}

export async function getRevision(userId: string, id: string, revisionId: string) {
  const revision = await noteRepository.findRevision(userId, id, revisionId);
  if (!revision) throw httpError("Revision not found.", 404);
  const { docJson, ...rest } = revision;
  let doc: unknown = docJson;
  try {
    doc = JSON.parse(docJson);
  } catch {
    // Left as raw text, as for notes.
  }
  return { ...rest, doc };
}

/** "Save version": a manual revision of the current content, always kept. */
export async function saveVersion(userId: string, id: string) {
  return noteRepository.transaction(async (tx) => {
    const current = await noteRepository.findForUpdate(userId, id, tx);
    if (!current) throw httpError("Note not found.", 404);
    const revision = await noteRepository.createRevision(
      { noteId: id, version: current.version, title: current.title, docJson: current.docJson, docFormat: current.docFormat, reason: "manual", createdBy: userId },
      tx,
    );
    await noteRepository.update(userId, id, { lastRevisionAt: new Date() }, tx);
    return revision;
  });
}

/** Restoring creates a new version from the old content; history is never rewritten. */
export async function restoreRevision(userId: string, id: string, revisionId: string): Promise<NoteDetail> {
  const restored = await noteRepository.transaction(async (tx) => {
    const current = await noteRepository.findForUpdate(userId, id, tx);
    if (!current) throw httpError("Note not found.", 404);
    const revision = await noteRepository.findRevision(userId, id, revisionId, tx);
    if (!revision) throw httpError("Revision not found.", 404);

    let prepared: PreparedNoteDoc;
    try {
      prepared = prepareNoteDoc(JSON.parse(revision.docJson));
    } catch (error) {
      throw asHttpError(error instanceof SyntaxError ? new NoteDocError("This revision cannot be restored.", 422) : error);
    }
    await noteRepository.createRevision(
      { noteId: id, version: current.version, title: current.title, docJson: current.docJson, docFormat: current.docFormat, reason: "before_restore", createdBy: userId },
      tx,
    );
    await noteRepository.updateIfVersion(
      userId,
      id,
      current.version,
      { title: revision.title, docJson: prepared.docJson, docFormat: prepared.docFormat, plainText: prepared.plainText, version: { increment: 1 }, lastRevisionAt: new Date() },
      tx,
    );
    if (current.itemId) {
      await noteRepository.updateNoteItem(userId, current.itemId, { title: revision.title, excerpt: noteExcerpt(prepared.plainText) }, tx);
    }
    await runWriteHooks(userId, id, prepared, tx);
    return noteRepository.findById(userId, id, tx);
  });
  if (!restored) throw httpError("Note not found.", 404);
  return toDetail(restored);
}

/** Moves a note to the trash with its sub-pages. */
export async function deleteNote(userId: string, id: string, context?: RequestContext) {
  await noteRepository.transaction(async (tx) => {
    const current = await noteRepository.findForUpdate(userId, id, tx);
    if (!current) throw httpError("Note not found.", 404);
    const ids = await noteRepository.subtreeIds(userId, id, tx);
    await noteRepository.setDeletedAt(userId, ids, new Date(), tx);
  });
  await auditLog({ userId, action: "DELETE_NOTE", resource: "note", resourceId: id, ipAddress: context?.ip, userAgent: context?.userAgent });
}

/** Brings a note and its sub-pages back from the trash. A trashed parent is restored too. */
export async function restoreNote(userId: string, id: string) {
  await noteRepository.transaction(async (tx) => {
    const note = await noteRepository.findById(userId, id, tx);
    if (!note) throw httpError("Note not found.", 404);
    if (!note.deletedAt) return;
    let parentId = note.parentId;
    const ancestors: string[] = [];
    while (parentId) {
      const parent = await noteRepository.findById(userId, parentId, tx);
      if (!parent || !parent.deletedAt) break;
      ancestors.push(parent.id);
      parentId = parent.parentId;
    }
    const ids = [...ancestors, ...(await noteRepository.subtreeIds(userId, id, tx))];
    await noteRepository.setDeletedAt(userId, ids, null, tx);

    // A top-level note whose Shelf entry was deleted gets a new one.
    const topId = ancestors.at(-1) ?? id;
    const top = await noteRepository.findForUpdate(userId, topId, tx);
    if (top && !top.parentId && !top.itemId) {
      const plainText = (await noteRepository.plainTextOf(userId, topId, tx)) ?? "";
      const item = await noteRepository.createNoteItem(userId, top.title, noteExcerpt(plainText), tx);
      await noteRepository.update(userId, topId, { itemId: item.id }, tx);
    }
  });
  return getNote(userId, id);
}

/**
 * Moves several notes to the trash with their sub-pages, in one transaction.
 * Notes already in the trash, or not the user's, are skipped; it fails only
 * when none is left. Returns the notes it trashed, for an undo.
 */
export async function deleteNotes(userId: string, ids: readonly string[], context?: RequestContext): Promise<{ ids: string[] }> {
  const trashed = await noteRepository.transaction(async (tx) => {
    const live = (await noteRepository.findManyForTrash(userId, [...new Set(ids)], tx)).filter((note) => !note.deletedAt);
    if (live.length === 0) throw httpError("Note not found.", 404);
    const roots = live.map((note) => note.id);
    await noteRepository.setDeletedAt(userId, await noteRepository.subtreeIdsOfMany(userId, roots, tx), new Date(), tx);
    return roots;
  });
  await auditLog({
    userId,
    action: "DELETE_NOTE",
    resource: "note",
    resourceId: trashed[0],
    ipAddress: context?.ip,
    userAgent: context?.userAgent,
    metadata: { ids: trashed },
  });
  return { ids: trashed };
}

/**
 * Brings several notes back from the trash with their sub-pages, in one
 * transaction, as restoreNote does for one: trashed parents come back too,
 * and a top-level note without a Shelf entry gets a new one.
 */
export async function restoreNotes(userId: string, ids: readonly string[]): Promise<{ ids: string[] }> {
  return noteRepository.transaction(async (tx) => {
    const roots = (await noteRepository.findManyForTrash(userId, [...new Set(ids)], tx)).filter((note) => note.deletedAt);
    if (roots.length === 0) return { ids: [] };

    // Trashed parents, level by level.
    const restored = new Set(roots.map((note) => note.id));
    let above = roots.flatMap((note) => (note.parentId && !restored.has(note.parentId) ? [note.parentId] : []));
    while (above.length > 0) {
      const parents = (await noteRepository.findManyForTrash(userId, above, tx)).filter((note) => note.deletedAt && !restored.has(note.id));
      for (const parent of parents) restored.add(parent.id);
      above = parents.flatMap((note) => (note.parentId && !restored.has(note.parentId) ? [note.parentId] : []));
    }

    const all = [...new Set([...restored, ...(await noteRepository.subtreeIdsOfMany(userId, roots.map((note) => note.id), tx))])];
    await noteRepository.setDeletedAt(userId, all, null, tx);

    const tops = (await noteRepository.findManyForTrash(userId, [...restored], tx)).filter((note) => !note.parentId && !note.itemId);
    for (const top of tops) {
      const plainText = (await noteRepository.plainTextOf(userId, top.id, tx)) ?? "";
      const item = await noteRepository.createNoteItem(userId, top.title, noteExcerpt(plainText), tx);
      await noteRepository.update(userId, top.id, { itemId: item.id }, tx);
    }
    return { ids: roots.map((note) => note.id) };
  });
}

// ── Shelf entries (Item.type = note) ───────────────────────────────────────

/**
 * Creates the Note behind a Shelf note item, with the item's plain-text notes
 * converted to a document (design doc §1.6). Used when a note is added on the
 * Shelf and by the migration script. Returns the existing note if there is one.
 */
export async function createNoteForItem(
  userId: string,
  item: { id: string; title: string; notes: string | null },
  options: { reason?: "migration"; db?: Db } = {},
) {
  const run = async (db: Db) => {
    const existing = await noteRepository.findByItemId(userId, item.id, db);
    if (existing) return existing;
    const prepared = prepareNoteDoc(textToNoteDoc(item.notes));
    const title = normalizeNoteTitle(item.title);
    const last = await noteRepository.lastSiblingKey(userId, null, db);
    const note = await noteRepository.create(
      {
        ownerId: userId,
        itemId: item.id,
        parentId: null,
        sortKey: sortKeyBetween(last?.sortKey ?? null, null),
        title,
        docJson: prepared.docJson,
        docFormat: prepared.docFormat,
        plainText: prepared.plainText,
        lastRevisionAt: options.reason ? new Date() : null,
      },
      db,
    );
    if (options.reason) {
      await noteRepository.createRevision(
        { noteId: note.id, version: note.version, title, docJson: prepared.docJson, docFormat: prepared.docFormat, reason: options.reason, createdBy: userId },
        db,
      );
    }
    await runWriteHooks(userId, note.id, prepared, db);
    return note;
  };
  return options.db ? run(options.db) : noteRepository.transaction(run);
}

/**
 * The page of any Shelf item, created the first time it is opened. A note
 * item's page is the note itself; a resource (PDF, video, link) gets a page
 * that starts with the resource and keeps the item's old plain-text notes
 * under it. A page that was moved to the trash comes back.
 */
export async function openPageForItem(userId: string, itemId: string) {
  const existing = await noteRepository.findByItemId(userId, itemId, noteRepository.db);
  if (existing) {
    if (existing.deletedAt) await restoreNote(userId, existing.id);
    return { noteId: existing.id };
  }
  const item = await noteRepository.ownedItem(userId, itemId, noteRepository.db);
  if (!item) throw httpError("Item not found.", 404);
  if (item.type === "note") {
    const note = await createNoteForItem(userId, item);
    return { noteId: note.id };
  }
  const note = await noteRepository.transaction(async (db) => {
    const again = await noteRepository.findByItemId(userId, item.id, db);
    if (again) return again;
    const envelope = textToNoteDoc(item.notes);
    envelope.doc.content.unshift({ type: "embed", attrs: { id: generateBlockId(), ref: `item:${item.id}` } });
    const prepared = prepareNoteDoc(envelope);
    const title = normalizeNoteTitle(item.title);
    const last = await noteRepository.lastSiblingKey(userId, null, db);
    const created = await noteRepository.create(
      {
        ownerId: userId,
        itemId: item.id,
        parentId: null,
        sortKey: sortKeyBetween(last?.sortKey ?? null, null),
        title,
        docJson: prepared.docJson,
        docFormat: prepared.docFormat,
        plainText: prepared.plainText,
      },
      db,
    );
    await runWriteHooks(userId, created.id, prepared, db);
    return created;
  });
  return { noteId: note.id };
}

/**
 * A new page that holds one uploaded file, named after it: a file added on
 * its own (from New or the Library) still opens as an ordinary page, with
 * room for notes under it.
 */
export async function createPageForAsset(userId: string, plan: Plan, assetId: string, context?: RequestContext) {
  const asset = await noteRepository.ownedAsset(userId, assetId, noteRepository.db);
  if (!asset) throw httpError("File not found.", 404);
  const doc = createEmptyNoteDoc();
  doc.doc.content.unshift({ type: "embed", attrs: { id: generateBlockId(), ref: `asset:${asset.id}` } });
  const note = await createNote(userId, plan, { title: asset.title, parentId: null, doc }, context);
  return { noteId: note.id };
}

/** A rename on the Shelf renames the note (as a new version, so open editors see a conflict). */
export async function renameNoteFromShelf(userId: string, noteId: string, title: string) {
  await noteRepository.update(userId, noteId, { title: normalizeNoteTitle(title), version: { increment: 1 } }, noteRepository.db);
}

/** Deleting a note's Shelf entry moves the note and its sub-pages to the trash. */
export async function trashNoteOfItem(userId: string, itemId: string) {
  await noteRepository.transaction(async (tx) => {
    const note = await noteRepository.findByItemId(userId, itemId, tx);
    if (!note || note.deletedAt) return;
    const ids = await noteRepository.subtreeIds(userId, note.id, tx);
    await noteRepository.setDeletedAt(userId, ids, new Date(), tx);
  });
}

/**
 * Moves a note in the page tree. Top-level notes have a Shelf entry and
 * nested ones do not (§9 Q3): nesting a note removes its entry unless it has
 * tags or collections, in which case the move is refused (409) so nothing the
 * user organised is lost silently.
 */
export async function moveNote(userId: string, plan: Plan, id: string, input: MoveNoteInput): Promise<NoteDetail> {
  const parentId = input.parentId;
  const moved = await noteRepository.transaction(async (tx) => {
    const current = await noteRepository.findForUpdate(userId, id, tx);
    if (!current) throw httpError("Note not found.", 404);
    if (parentId) {
      await assertParent(userId, parentId, tx);
      if ((await noteRepository.subtreeIds(userId, id, tx)).includes(parentId)) {
        throw httpError("A note cannot be moved inside itself.", 422);
      }
    }

    let sortKey: string;
    if (input.afterId) {
      const after = await noteRepository.findForUpdate(userId, input.afterId, tx);
      if (!after || after.parentId !== parentId || after.id === id) throw httpError("Sibling note not found.", 404);
      const next = await noteRepository.siblingAfter(userId, parentId, after.sortKey, id, tx);
      sortKey = sortKeyBetween(after.sortKey, next?.sortKey ?? null);
    } else {
      const first = await noteRepository.firstSibling(userId, parentId, id, tx);
      sortKey = sortKeyBetween(null, first?.sortKey ?? null);
    }

    let itemId = current.itemId;
    if (parentId && itemId) {
      // A resource's page is the resource on the Shelf: nesting would delete the PDF, video or link.
      const item = await noteRepository.ownedItem(userId, itemId, tx);
      if (item && item.type !== "note") {
        throw httpError("This page belongs to a Shelf resource and stays at the top level.", 409);
      }
      const organisation = await noteRepository.itemOrganisation(userId, itemId, tx);
      if (organisation && (organisation._count.itemTags > 0 || organisation._count.collectionItems > 0)) {
        throw httpError("This note has tags or collections on the Shelf. Remove them before nesting it.", 409);
      }
      await noteRepository.deleteItem(userId, itemId, tx);
      itemId = null;
    } else if (!parentId && !itemId) {
      if (plan === "free" && (await noteRepository.countItems(userId, tx)) >= siteConfig.freeTierItemLimit) {
        throw httpError("Free tier item limit reached.", 403);
      }
      const plainText = (await noteRepository.plainTextOf(userId, id, tx)) ?? "";
      itemId = (await noteRepository.createNoteItem(userId, current.title, noteExcerpt(plainText), tx)).id;
    }

    await noteRepository.update(userId, id, { parentId, sortKey, itemId }, tx);
    return noteRepository.findById(userId, id, tx);
  });
  if (!moved) throw httpError("Note not found.", 404);
  return toDetail(moved);
}
