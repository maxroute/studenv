import type { NextRequest } from "next/server";
import { requireJsonContentType, validateId } from "@/lib/security/validate";
import * as propertyService from "@/lib/services/note-property.service";
import { handleNoteRequest } from "../../../../handle";

type RouteContext = { params: { id: string; propertyId: string } };

/** Sets this page's value for one of its parent's properties; an empty value clears it. */
export async function PUT(request: NextRequest, { params }: RouteContext) {
  return handleNoteRequest(request, async (user) => {
    await requireJsonContentType(request);
    const body: unknown = await request.json().catch(() => null);
    const value = body && typeof body === "object" && "value" in body ? (body as { value: unknown }).value : null;
    return propertyService.setValue(user.id, validateId(params.id), validateId(params.propertyId), value);
  });
}
