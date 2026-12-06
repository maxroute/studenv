/** What moving a selection of pages to the trash takes away from the Library's lists. */
import { noteAncestors, noteSubtreeIds, type TreeNote } from "@/lib/notes/note-tree";

export type TrashSelection = {
  /** The selected pages that aren't inside another selected page: what the server is asked to trash. */
  roots: string[];
  /** Every page that leaves the lists: the selected ones and all the pages inside them. */
  removed: Set<string>;
  /** Pages inside the selection that weren't selected themselves. */
  inside: number;
};

export function trashSelection(pages: readonly TreeNote[], selected: Iterable<string>): TrashSelection {
  const chosen = new Set(selected);
  const roots = [...chosen].filter((id) => !noteAncestors(pages, id).some((parent) => chosen.has(parent.id)));
  const removed = new Set<string>();
  for (const id of roots) for (const inner of noteSubtreeIds(pages, id)) removed.add(inner);
  const selectedRemoved = [...chosen].filter((id) => removed.has(id)).length;
  return { roots, removed, inside: removed.size - selectedRemoved };
}

/** "3 pages", or "“Title”" for one. */
export function trashLabel(count: number, title: string | null): string {
  if (count === 1 && title) return `“${title}”`;
  return `${count} ${count === 1 ? "page" : "pages"}`;
}
