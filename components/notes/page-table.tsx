"use client";

import Link from "next/link";
import useSWR from "swr";
import { Plus } from "lucide-react";
import { createEmptyPage } from "@/lib/client/create-page";
import { fail, send, ValueEditor, type Column } from "./page-properties";

type Table = { columns: Column[]; rows: Array<{ id: string; title: string; updatedAt: string; values: Record<string, unknown> }> };

async function load(url: string): Promise<Table> {
  const response = await fetch(url);
  const json = await response.json().catch(() => null);
  if (!response.ok || !json?.ok) throw new Error("Not available");
  return json.data;
}

/**
 * The pages inside a page, as a table: a row for each, a column for each of the
 * page's properties. Cells are edited in place; a row's title opens its page.
 * Shown only when the page has properties to put in columns.
 */
export function PageTable({ noteId }: { noteId: string }) {
  const { data, mutate } = useSWR(`/api/notes/${noteId}/table`, load, { revalidateOnFocus: false });
  const pages = useSWR<Array<{ id: string; title: string }>>("/api/notes", async (url: string) => (await (await fetch(url)).json()).data, { revalidateOnFocus: false });
  if (!data || data.columns.length === 0) return null;

  async function setCell(rowId: string, column: Column, next: unknown) {
    const previous = data;
    void mutate(
      data && { ...data, rows: data.rows.map((row) => (row.id === rowId ? { ...row, values: { ...row.values, [column.id]: next ?? undefined } } : row)) },
      { revalidate: false },
    );
    try {
      await send(`/api/notes/${rowId}/properties/${column.id}/value`, "PUT", { value: next });
      await mutate();
    } catch (error) {
      void mutate(previous, { revalidate: false });
      fail(error);
    }
  }

  async function addRow() {
    try {
      await createEmptyPage(noteId);
      await mutate();
    } catch (error) {
      fail(error);
    }
  }

  return (
    <section className="page-table" aria-label="Pages inside this page, as a table">
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">Page</th>
              {data.columns.map((column) => (
                <th key={column.id} scope="col">{column.name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => (
              <tr key={row.id}>
                <th scope="row">
                  <Link href={`/notes/${row.id}`}>{row.title || "Untitled"}</Link>
                </th>
                {data.columns.map((column) => (
                  <td key={column.id}>
                    <ValueEditor compact column={column} databaseId={noteId} value={row.values[column.id]} pages={pages.data ?? []} onChange={(next) => void setCell(row.id, column, next)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button type="button" className="prop-add-button" onClick={() => void addRow()}>
        <Plus size={13} aria-hidden="true" /> New page
      </button>
    </section>
  );
}
