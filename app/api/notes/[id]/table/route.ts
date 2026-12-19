import type { NextRequest } from "next/server";
import { validateId } from "@/lib/security/validate";
import * as propertyService from "@/lib/services/note-property.service";
import { handleNoteRequest } from "../../handle";

type RouteContext = { params: { id: string } };

/** The pages inside this page as a table: their titles and values for this page's properties. */
export async function GET(request: NextRequest, { params }: RouteContext) {
  return handleNoteRequest(request, (user) => propertyService.getTable(user.id, validateId(params.id)));
}
