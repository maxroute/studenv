import { type NotePropertyType } from "@prisma/client";
import * as repository from "@/lib/repositories/note-property.repository";
import { sortKeyBetween } from "@/lib/notes/sort-key";
import {
  cleanPropertyName,
  isPropertyType,
  normalizeValue,
  parseOptions,
  parseValue,
  serializeValue,
  type PropertyOption,
  type PropertyType,
} from "@/lib/notes/properties";
import { generateBlockId } from "@/lib/notes/block-ids";

/** A page's properties: the columns it defines for the pages inside it, and its own values for its parent's columns. */

export const MAX_COLUMNS = 30;

const httpError = (message: string, status: number) => Object.assign(new Error(message), { status });

export type PropertyColumn = { id: string; name: string; type: PropertyType; options: PropertyOption[] };
export type PropertyValues = Record<string, unknown>;

type ColumnRow = { id: string; name: string; type: NotePropertyType; optionsJson: string };

const toColumn = (row: ColumnRow): PropertyColumn => ({ id: row.id, name: row.name, type: row.type, options: parseOptions(row.optionsJson) });

/** One page's values, each read back for its column's current type and options. */
function valuesOf(columns: readonly ColumnRow[], rows: ReadonlyArray<{ propertyId: string; valueJson: string }>): PropertyValues {
  const byId = new Map(columns.map((column) => [column.id, column]));
  const values: PropertyValues = {};
  for (const row of rows) {
    const column = byId.get(row.propertyId);
    const value = column ? parseValue(column.type, row.valueJson, parseOptions(column.optionsJson)) : null;
    if (column && value) values[column.id] = value.value;
  }
  return values;
}

async function ownedPage(userId: string, id: string) {
  const page = await repository.findPage(userId, id);
  if (!page) throw httpError("Page not found.", 404);
  return page;
}

/** What a page shows: its columns, and its place in its parent's table. */
export async function getForPage(userId: string, noteId: string) {
  const page = await ownedPage(userId, noteId);
  const columns = await repository.listColumns(userId, noteId);
  let row: { parentId: string; parentTitle: string; properties: PropertyColumn[]; values: PropertyValues } | null = null;
  if (page.parentId) {
    const parent = await ownedPage(userId, page.parentId);
    const parentColumns = await repository.listColumns(userId, parent.id);
    const values = await repository.listValues(userId, [noteId], parentColumns.map((column) => column.id));
    row = { parentId: parent.id, parentTitle: parent.title, properties: parentColumns.map(toColumn), values: valuesOf(parentColumns, values) };
  }
  return { columns: columns.map(toColumn), row };
}

export async function createColumn(userId: string, noteId: string, input: { name: unknown; type: unknown }) {
  await ownedPage(userId, noteId);
  const name = cleanPropertyName(input.name);
  if (!name) throw httpError("Give the property a name.", 400);
  if (!isPropertyType(input.type)) throw httpError("Choose what kind of property it is.", 400);
  const existing = await repository.listColumns(userId, noteId);
  if (existing.length >= MAX_COLUMNS) throw httpError(`A page can have at most ${MAX_COLUMNS} properties.`, 400);
  const last = existing.at(-1)?.sortKey ?? null;
  const created = await repository.createColumn(userId, noteId, { name, type: input.type, optionsJson: "[]", sortKey: sortKeyBetween(last, null) });
  return toColumn(created);
}

export async function updateColumn(userId: string, noteId: string, propertyId: string, input: { name?: unknown; options?: unknown }) {
  const column = await repository.findColumn(userId, propertyId);
  if (!column || column.databaseId !== noteId) throw httpError("Property not found.", 404);
  const data: { name?: string; optionsJson?: string } = {};
  if (input.name !== undefined) {
    const name = cleanPropertyName(input.name);
    if (!name) throw httpError("Give the property a name.", 400);
    data.name = name;
  }
  if (input.options !== undefined) {
    if (column.type !== "select" && column.type !== "multi_select") throw httpError("Only a choice property has options.", 400);
    data.optionsJson = JSON.stringify(parseOptions(input.options));
  }
  await repository.updateColumn(userId, propertyId, data);
  return toColumn({ ...column, ...data });
}

export async function deleteColumn(userId: string, noteId: string, propertyId: string) {
  const column = await repository.findColumn(userId, propertyId);
  if (!column || column.databaseId !== noteId) throw httpError("Property not found.", 404);
  await repository.deleteColumn(userId, propertyId);
  return { id: propertyId };
}

/** Sets (or, for an empty value, clears) a page's value for one of its parent's properties. */
export async function setValue(userId: string, noteId: string, propertyId: string, raw: unknown) {
  const page = await ownedPage(userId, noteId);
  const column = await repository.findColumn(userId, propertyId);
  if (!column || !page.parentId || column.databaseId !== page.parentId) throw httpError("Property not found.", 404);
  const value = normalizeValue(column.type, raw, parseOptions(column.optionsJson));
  if (!value) {
    await repository.clearValue(noteId, propertyId);
    return { value: null };
  }
  await repository.putValue(noteId, propertyId, serializeValue(value));
  return { value: value.value };
}

/** A new select option with a fresh id, for creating one on the spot. */
export const newOption = (name: string, color: PropertyOption["color"] = "gray"): PropertyOption => ({ id: generateBlockId(), name, color });

/** The table of a page: its columns and the pages inside it with their values. */
export async function getTable(userId: string, noteId: string) {
  await ownedPage(userId, noteId);
  const columns = await repository.listColumns(userId, noteId);
  const rows = await repository.listRows(userId, noteId);
  const values = await repository.listValues(userId, rows.map((row) => row.id), columns.map((column) => column.id));
  const byNote = new Map<string, Array<{ propertyId: string; valueJson: string }>>();
  for (const value of values) byNote.set(value.noteId, [...(byNote.get(value.noteId) ?? []), value]);
  return {
    columns: columns.map(toColumn),
    rows: rows.map((row) => ({ id: row.id, title: row.title, updatedAt: row.updatedAt.toISOString(), values: valuesOf(columns, byNote.get(row.id) ?? []) })),
  };
}
