"use client";

import { useRouter } from "next/navigation";
import { useRanganStore } from "@/hooks/use-rangan-store";

type Existing = { type: "page"; noteId: string; title: string } | { type: "board"; boardId: string; title: string };

/** A concrete change for the old page: the new draft's sections it doesn't cover yet, kept short. */
function addToQuestion(subject: string, outline: readonly string[]): string {
  const sections = outline.map((heading) => heading.replace(/^\d+\.\s*/, "").trim()).filter(Boolean).slice(0, 10);
  const parts = sections.length ? ` Cover these where the page doesn't yet: ${sections.join("; ")}.` : "";
  return `Add short sections on ${subject.slice(0, 200)} that this page is missing, after what is already there, without repeating it.${parts}`.slice(0, 1_500);
}

/**
 * "You already have …": the student's own pages or canvases on the same
 * subject as a draft, to open, or (for a page) to add to instead of making a
 * second one. The draft itself stays on offer.
 */
export function RanganExistingNote({ items, subject, outline = [], onNavigate }: { items: readonly Existing[]; subject: string; outline?: readonly string[]; onNavigate: () => void }) {
  const router = useRouter();
  const followInto = useRanganStore((state) => state.followInto);
  if (!items.length) return null;
  const first = items[0];
  const open = (item: Existing) => {
    onNavigate();
    router.push(item.type === "page" ? `/notes/${encodeURIComponent(item.noteId)}` : `/workspaces/${encodeURIComponent(item.boardId)}`);
  };
  return (
    <div className="rangan-existing" role="note">
      <span>
        You already have {items.length === 1 ? "" : `${items.length} on this, like `}
        {first.type === "page" ? "the page" : "the canvas"} &ldquo;{first.title}&rdquo;.
      </span>
      <button type="button" className="rangan-chip" onClick={() => open(first)}>
        Open it
      </button>
      {first.type === "page" ? (
        <button
          type="button"
          className="rangan-chip"
          onClick={() =>
            followInto(
              { type: "page", noteId: first.noteId },
              { kind: "ask", question: addToQuestion(subject, outline), command: "edit" },
            )
          }
        >
          Add to it instead
        </button>
      ) : null}
    </div>
  );
}
