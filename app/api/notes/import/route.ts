import type { NextRequest } from "next/server";
import { importNotePagesSchema } from "@/lib/models/note.model";
import { getRequestContext } from "@/lib/security/request";
import { requireJsonContentType, validateBody } from "@/lib/security/validate";
import * as noteService from "@/lib/services/note.service";
import { handleNoteRequest } from "../handle";

// ─── GET /api/notes/import — Room on the Shelf for imported pages ─────
export async function GET(request: NextRequest) {
  return handleNoteRequest(request, (user) => noteService.importRoom(user.id, user.plan));
}

// ─── POST /api/notes/import — Create one batch of imported pages ─────
export async function POST(request: NextRequest) {
  return handleNoteRequest(
    request,
    async (user) => {
      await requireJsonContentType(request);
      const body = await validateBody(request, importNotePagesSchema);
      return noteService.importNotePages(user.id, user.plan, body, getRequestContext(request));
    },
    { status: 201 },
  );
}
