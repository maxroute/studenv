import type { NextRequest } from "next/server";
import { noteIdsSchema } from "@/lib/models/note.model";
import { getRequestContext } from "@/lib/security/request";
import { requireJsonContentType, validateBody } from "@/lib/security/validate";
import * as noteService from "@/lib/services/note.service";
import { handleNoteRequest } from "../handle";

// ─── POST /api/notes/trash — Move several pages to the trash with their sub-pages ─────
export async function POST(request: NextRequest) {
  return handleNoteRequest(request, async (user) => {
    await requireJsonContentType(request);
    const { ids } = await validateBody(request, noteIdsSchema);
    return noteService.deleteNotes(user.id, ids, getRequestContext(request));
  });
}
