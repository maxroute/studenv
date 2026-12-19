// ---------------------------------------------------------------------------
// A database's columns, read from its exported table
// ---------------------------------------------------------------------------
//
// Pure: no React, no database. Each column after the first (the title) becomes
// a property of the database page, typed by how its cells look, and each row's
// cells become that page's values. Choices are sent by name and made on the
// server; page links are sent as the imported pages' ids.

import { cleanPropertyName, guessPropertyType, looseDay, type PropertyType } from "./properties";

export const MAX_IMPORT_COLUMNS = 30;

export type ImportedColumn = { name: string; type: PropertyType };
export type ImportedRow = { id: string; values: Record<string, unknown> };
export type ImportedProperties = { databaseId: string; columns: ImportedColumn[]; rows: ImportedRow[] };

const YES = new Set(["yes", "true", "checked", "✓", "x"]);

/** One cell as the value its column's type takes; undefined when there is nothing to keep. */
function valueOf(type: PropertyType, cell: string, pagesOf: (cell: string) => string[]): unknown {
  const text = cell.trim();
  switch (type) {
    case "checkbox":
      return YES.has(text.toLowerCase());
    case "number": {
      const number = Number(text.replace(/,/g, ""));
      return text && Number.isFinite(number) ? number : undefined;
    }
    case "date":
      return looseDay(text) ?? undefined;
    case "select":
      return text || undefined;
    case "multi_select": {
      const names = text.split(",").map((part) => part.trim()).filter(Boolean);
      return names.length ? names : undefined;
    }
    case "page": {
      const ids = pagesOf(text);
      return ids.length ? ids : undefined;
    }
    default:
      return text || undefined;
  }
}

/**
 * The properties of one database. `rows` are the pages made for its table
 * rows, each with its row's cells (title first); `pagesOf` finds the imported
 * pages a relation cell points to.
 */
export function planDatabaseProperties(
  databaseId: string,
  header: readonly string[],
  rows: ReadonlyArray<{ id: string; cells: readonly string[] }>,
  pagesOf: (cell: string) => string[],
): ImportedProperties {
  const columns: Array<ImportedColumn & { index: number }> = [];
  const used = new Set<string>();
  for (let index = 1; index < header.length && columns.length < MAX_IMPORT_COLUMNS; index += 1) {
    const base = cleanPropertyName(header[index]);
    if (!base) continue;
    const cells = rows.map((row) => row.cells[index] ?? "");
    if (cells.every((cell) => !cell.trim())) continue;
    let name = base;
    for (let copy = 2; used.has(name.toLowerCase()); copy += 1) name = `${base} (${copy})`;
    used.add(name.toLowerCase());
    columns.push({ index, name, type: guessPropertyType(cells, (cell) => pagesOf(cell).length > 0) });
  }
  return {
    databaseId,
    columns: columns.map(({ name, type }) => ({ name, type })),
    rows: rows.map((row) => {
      const values: Record<string, unknown> = {};
      for (const column of columns) {
        const value = valueOf(column.type, row.cells[column.index] ?? "", pagesOf);
        if (value !== undefined) values[column.name] = value;
      }
      return { id: row.id, values };
    }),
  };
}
