import type { NextRequest } from "next/server";
import { getRequestContext } from "@/lib/security/request";
import { validateId } from "@/lib/security/validate";
import * as noteService from "@/lib/services/note.service";
import { handleNoteRequest } from "../../../notes/handle";

type RouteContext = { params: { id: string } };

/** A new page holding one of the user's uploaded files, for a file added on its own. */
export async function POST(request: NextRequest, { params }: RouteContext) {
  return handleNoteRequest(
    request,
    (user) => noteService.createPageForAsset(user.id, user.plan, validateId(params.id), getRequestContext(request)),
    { status: 201 },
  );
}
