import type { NextRequest } from "next/server";
import { requireJsonContentType, validateId } from "@/lib/security/validate";
import * as propertyService from "@/lib/services/note-property.service";
import { handleNoteRequest } from "../../../handle";

type RouteContext = { params: { id: string; propertyId: string } };

/** Renames a property or changes its choices. */
export async function PATCH(request: NextRequest, { params }: RouteContext) {
  return handleNoteRequest(request, async (user) => {
    await requireJsonContentType(request);
    const body: unknown = await request.json().catch(() => null);
    const input = body && typeof body === "object" ? (body as { name?: unknown; options?: unknown }) : {};
    return propertyService.updateColumn(user.id, validateId(params.id), validateId(params.propertyId), { name: input.name, options: input.options });
  });
}

/** Removes a property, and every value of it. */
export async function DELETE(request: NextRequest, { params }: RouteContext) {
  return handleNoteRequest(request, (user) => propertyService.deleteColumn(user.id, validateId(params.id), validateId(params.propertyId)));
}
