import type { NextRequest } from "next/server";
import { noteIdsSchema } from "@/lib/models/note.model";
import { requireJsonContentType, validateBody } from "@/lib/security/validate";
import * as noteService from "@/lib/services/note.service";
import { handleNoteRequest } from "../handle";

// ─── POST /api/notes/restore — Bring several pages back from the trash ─────
export async function POST(request: NextRequest) {
  return handleNoteRequest(request, async (user) => {
    await requireJsonContentType(request);
    const { ids } = await validateBody(request, noteIdsSchema);
    return noteService.restoreNotes(user.id, ids);
  });
}
