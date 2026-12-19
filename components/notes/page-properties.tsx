"use client";

import { useState } from "react";
import useSWR from "swr";
import toast from "react-hot-toast";
import { Check, ChevronRight, Plus, Trash2, X } from "lucide-react";
import { pickOne } from "./note-dialogs";
import { PROPERTY_COLORS, PROPERTY_TYPES, type PropertyColor, type PropertyOption, type PropertyType } from "@/lib/notes/properties";

export type Column = { id: string; name: string; type: PropertyType; options: PropertyOption[] };
type Values = Record<string, unknown>;
type Properties = { columns: Column[]; row: { parentId: string; parentTitle: string; properties: Column[]; values: Values } | null };

const TYPE_LABEL: Record<PropertyType, string> = { text: "Text", url: "Link", checkbox: "Checkbox", select: "Select", multi_select: "Multi-select", date: "Date", number: "Number", page: "Page" };

export async function send(url: string, method: string, body?: unknown): Promise<unknown> {
  const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const json = await response.json().catch(() => null);
  if (!response.ok || !json?.ok) throw new Error(json?.error ?? "That didn't work. Please try again.");
  return json.data;
}

async function load(url: string): Promise<Properties> {
  const response = await fetch(url);
  const json = await response.json().catch(() => null);
  if (!response.ok || !json?.ok) throw new Error("Not available");
  return json.data;
}

export const fail = (error: unknown) => toast.error(error instanceof Error ? error.message : "That didn't work. Please try again.");
const asText = (value: unknown) => (typeof value === "string" ? value : "");
const asList = (value: unknown) => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []);

/** One value, edited in place. Each change is saved at once; an empty one clears it. */
export function ValueEditor({ column, databaseId, value, onChange, pages, compact = false }: { compact?: boolean; column: Column; /** The page that defines the column. */ databaseId: string; value: unknown; onChange: (next: unknown) => void; pages: Array<{ id: string; title: string }> }) {
  const [draft, setDraft] = useState<string | null>(null);

  if (column.type === "checkbox") {
    return <input type="checkbox" checked={value === true} onChange={(event) => onChange(event.target.checked)} aria-label={column.name} />;
  }
  if (column.type === "select" && compact) {
    return (
      <select className="prop-input" value={asText(value)} onChange={(event) => onChange(event.target.value || null)} aria-label={column.name}>
        <option value="">—</option>
        {column.options.map((option) => (
          <option key={option.id} value={option.id}>{option.name}</option>
        ))}
      </select>
    );
  }
  if (column.type === "select" || column.type === "multi_select") {
    const chosen = column.type === "select" ? (value ? [asText(value)] : []) : asList(value);
    const toggle = (id: string) => {
      if (column.type === "select") onChange(chosen[0] === id ? null : id);
      else onChange(chosen.includes(id) ? chosen.filter((entry) => entry !== id) : [...chosen, id]);
    };
    const create = async (name: string) => {
      const clean = name.trim().replace(/\s+/g, " ");
      if (!clean) return;
      const existing = column.options.find((option) => option.name.toLowerCase() === clean.toLowerCase());
      if (existing) return toggle(existing.id);
      const color = PROPERTY_COLORS[column.options.length % (PROPERTY_COLORS.length - 1) + 1] as PropertyColor;
      const option: PropertyOption = { id: `o${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, name: clean, color };
      try {
        await send(`/api/notes/${databaseId}/properties/${column.id}`, "PATCH", { options: [...column.options, option] });
        setDraft(null);
        onChange(column.type === "select" ? option.id : [...chosen, option.id]);
      } catch (error) {
        fail(error);
      }
    };
    return (
      <div className="prop-choices">
        {column.options.map((option) => (
          <button key={option.id} type="button" className={`prop-choice color-${option.color}${chosen.includes(option.id) ? " on" : ""}`} aria-pressed={chosen.includes(option.id)} onClick={() => toggle(option.id)}>
            {chosen.includes(option.id) ? <Check size={11} aria-hidden="true" /> : null}
            {option.name}
          </button>
        ))}
        <input
          className="prop-input prop-new"
          placeholder="New choice…"
          value={draft ?? ""}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void create(draft ?? "");
            }
          }}
          aria-label={`Add a choice to ${column.name}`}
        />
      </div>
    );
  }
  if (column.type === "page") {
    const linked = asList(value);
    return (
      <div className="prop-choices">
        {linked.map((id) => (
          <span key={id} className="prop-choice on">
            {pages.find((page) => page.id === id)?.title || "Untitled"}
            <button type="button" onClick={() => onChange(linked.filter((entry) => entry !== id))} aria-label="Remove link"><X size={11} /></button>
          </span>
        ))}
        <button
          type="button"
          className="prop-choice"
          onClick={async () => {
            const picked = await pickOne({ title: `Link a page: ${column.name}`, placeholder: "Search pages", emptyText: "No page matches.", entries: pages.filter((page) => !linked.includes(page.id)).map((page) => ({ value: page.id, title: page.title || "Untitled" })) });
            if (picked) onChange([...linked, picked]);
          }}
        >
          <Plus size={11} aria-hidden="true" /> Link
        </button>
      </div>
    );
  }
  if (column.type === "date") {
    const current = value && typeof value === "object" && "start" in value ? asText((value as { start: unknown }).start) : "";
    return <input className="prop-input" type="date" value={current} onChange={(event) => onChange(event.target.value ? { start: event.target.value } : null)} aria-label={column.name} />;
  }
  const isNumber = column.type === "number";
  const shown = draft ?? (isNumber ? (typeof value === "number" ? String(value) : "") : asText(value));
  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    const next = isNumber ? (draft.trim() === "" ? null : Number(draft)) : draft.trim() || null;
    if (JSON.stringify(next) !== JSON.stringify(value ?? null)) onChange(next);
  };
  return (
    <input
      className="prop-input"
      type={isNumber ? "number" : "text"}
      inputMode={column.type === "url" ? "url" : undefined}
      placeholder={column.type === "url" ? "https://…" : "Empty"}
      value={shown}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
      aria-label={column.name}
    />
  );
}

/**
 * A page's properties, collapsed until asked for: its own values for its
 * parent's properties, and the properties it defines for the pages inside it.
 */
export function PageProperties({ noteId }: { noteId: string }) {
  const { data, mutate } = useSWR(`/api/notes/${noteId}/properties`, load, { revalidateOnFocus: false });
  const pages = useSWR<Array<{ id: string; title: string }>>("/api/notes", async (url: string) => (await (await fetch(url)).json()).data, { revalidateOnFocus: false });
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState<{ name: string; type: PropertyType } | null>(null);
  if (!data) return null;

  const row = data.row && data.row.properties.length > 0 ? data.row : null;
  const set = Object.keys(row?.values ?? {}).length;
  const count = (row?.properties.length ?? 0) + data.columns.length;

  async function setValue(column: Column, next: unknown) {
    const previous = data;
    if (data?.row) void mutate({ ...data, row: { ...data.row, values: { ...data.row.values, [column.id]: next ?? undefined } } }, { revalidate: false });
    try {
      await send(`/api/notes/${noteId}/properties/${column.id}/value`, "PUT", { value: next });
      await mutate();
    } catch (error) {
      void mutate(previous, { revalidate: false });
      fail(error);
    }
  }

  async function addColumn() {
    if (!adding?.name.trim()) return;
    try {
      await send(`/api/notes/${noteId}/properties`, "POST", adding);
      setAdding(null);
      await mutate();
    } catch (error) {
      fail(error);
    }
  }

  return (
    <section className="page-properties" aria-label="Properties">
      <button type="button" className="prop-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronRight size={14} aria-hidden="true" className={open ? "turned" : undefined} />
        Properties{count ? ` · ${row ? `${set} of ${row.properties.length} set` : `${data.columns.length}`}` : ""}
      </button>
      {open ? (
        <div className="prop-body">
          {row ? (
            <div className="prop-rows" aria-label={`Properties from ${row.parentTitle}`}>
              {row.properties.map((column) => (
                <div key={column.id} className="prop-row">
                  <span className="prop-name">{column.name}</span>
                  <ValueEditor column={column} databaseId={row.parentId} value={row.values[column.id]} pages={pages.data ?? []} onChange={(next) => void setValue(column, next)} />
                </div>
              ))}
            </div>
          ) : null}

          <div className="prop-columns">
            <p className="prop-hint">{data.columns.length ? "Properties for the pages inside this one" : "Give the pages inside this one properties, like a status or a date."}</p>
            {data.columns.map((column) => (
              <div key={column.id} className="prop-row">
                <input
                  className="prop-input prop-rename"
                  defaultValue={column.name}
                  aria-label={`Rename ${column.name}`}
                  onBlur={async (event) => {
                    const name = event.currentTarget.value.trim();
                    if (!name || name === column.name) return void (event.currentTarget.value = column.name);
                    try {
                      await send(`/api/notes/${noteId}/properties/${column.id}`, "PATCH", { name });
                      await mutate();
                    } catch (error) {
                      event.currentTarget.value = column.name;
                      fail(error);
                    }
                  }}
                />
                <span className="prop-type">{TYPE_LABEL[column.type]}</span>
                <button
                  type="button"
                  className="prop-delete"
                  aria-label={`Delete ${column.name}`}
                  onClick={async () => {
                    try {
                      await send(`/api/notes/${noteId}/properties/${column.id}`, "DELETE");
                      await mutate();
                    } catch (error) {
                      fail(error);
                    }
                  }}
                >
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              </div>
            ))}
            {adding ? (
              <form
                className="prop-row prop-add"
                onSubmit={(event) => {
                  event.preventDefault();
                  void addColumn();
                }}
              >
                <input className="prop-input" autoFocus placeholder="Name" value={adding.name} onChange={(event) => setAdding({ ...adding, name: event.target.value })} aria-label="Property name" />
                <select className="prop-input" value={adding.type} onChange={(event) => setAdding({ ...adding, type: event.target.value as PropertyType })} aria-label="Property type">
                  {PROPERTY_TYPES.map((type) => (
                    <option key={type} value={type}>{TYPE_LABEL[type]}</option>
                  ))}
                </select>
                <button type="submit" className="prop-go" disabled={!adding.name.trim()}>Add</button>
                <button type="button" className="prop-cancel" onClick={() => setAdding(null)} aria-label="Cancel"><X size={13} /></button>
              </form>
            ) : (
              <button type="button" className="prop-add-button" onClick={() => setAdding({ name: "", type: "text" })}>
                <Plus size={13} aria-hidden="true" /> Add a property
              </button>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}
