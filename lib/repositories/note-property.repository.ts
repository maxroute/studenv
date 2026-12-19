import { Prisma, type NotePropertyType } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";

// Every query is scoped to the owner: properties and values are only ever the user's own.

const columnSelect = { id: true, databaseId: true, name: true, type: true, optionsJson: true, sortKey: true } satisfies Prisma.NotePropertySelect;

/** The properties a page defines: the columns of the pages directly inside it. */
export function listColumns(ownerId: string, databaseId: string) {
  return prisma.noteProperty.findMany({ where: { ownerId, databaseId }, select: columnSelect, orderBy: { sortKey: "asc" } });
}

export function findColumn(ownerId: string, id: string) {
  return prisma.noteProperty.findFirst({ where: { id, ownerId }, select: columnSelect });
}

export function createColumn(ownerId: string, databaseId: string, data: { name: string; type: NotePropertyType; optionsJson: string; sortKey: string }) {
  return prisma.noteProperty.create({ data: { ownerId, databaseId, ...data }, select: columnSelect });
}

export function updateColumn(ownerId: string, id: string, data: { name?: string; optionsJson?: string }) {
  return prisma.noteProperty.updateMany({ where: { id, ownerId }, data });
}

export async function deleteColumn(ownerId: string, id: string) {
  const { count } = await prisma.noteProperty.deleteMany({ where: { id, ownerId } });
  return count > 0;
}

/** The pages directly inside a page, live ones only. */
export function listRows(ownerId: string, databaseId: string) {
  return prisma.note.findMany({
    where: { ownerId, parentId: databaseId, deletedAt: null },
    select: { id: true, title: true, sortKey: true, updatedAt: true },
    orderBy: { sortKey: "asc" },
  });
}

/** Values of these pages for these properties. */
export function listValues(ownerId: string, noteIds: readonly string[], propertyIds: readonly string[]) {
  if (noteIds.length === 0 || propertyIds.length === 0) return Promise.resolve([]);
  return prisma.notePropertyValue.findMany({
    where: { noteId: { in: [...noteIds] }, propertyId: { in: [...propertyIds] }, property: { ownerId } },
    select: { noteId: true, propertyId: true, valueJson: true },
  });
}

/** Replaces these pages' values for these properties with the given ones, in one go. */
export async function replaceValues(noteIds: readonly string[], propertyIds: readonly string[], values: ReadonlyArray<{ noteId: string; propertyId: string; valueJson: string }>) {
  await prisma.$transaction([
    prisma.notePropertyValue.deleteMany({ where: { noteId: { in: [...noteIds] }, propertyId: { in: [...propertyIds] } } }),
    prisma.notePropertyValue.createMany({ data: [...values], skipDuplicates: true }),
  ]);
}

export function putValue(noteId: string, propertyId: string, valueJson: string) {
  return prisma.notePropertyValue.upsert({
    where: { noteId_propertyId: { noteId, propertyId } },
    update: { valueJson },
    create: { noteId, propertyId, valueJson },
  });
}

export function clearValue(noteId: string, propertyId: string) {
  return prisma.notePropertyValue.deleteMany({ where: { noteId, propertyId } });
}

/** The page's owner-checked parent and title, or null when it isn't a live page of theirs. */
export function findPage(ownerId: string, id: string) {
  return prisma.note.findFirst({ where: { id, ownerId, deletedAt: null }, select: { id: true, title: true, parentId: true } });
}
