import type { NextRequest } from "next/server";
import { requireJsonContentType, validateId } from "@/lib/security/validate";
import * as propertyService from "@/lib/services/note-property.service";
import { handleNoteRequest } from "../../handle";

type RouteContext = { params: { id: string } };

/** The page's columns, and its own values for its parent's columns. */
export async function GET(request: NextRequest, { params }: RouteContext) {
  return handleNoteRequest(request, (user) => propertyService.getForPage(user.id, validateId(params.id)));
}

/** Adds a property to the page, for the pages inside it. */
export async function POST(request: NextRequest, { params }: RouteContext) {
  return handleNoteRequest(
    request,
    async (user) => {
      await requireJsonContentType(request);
      const body: unknown = await request.json().catch(() => null);
      const input = body && typeof body === "object" ? (body as { name?: unknown; type?: unknown }) : {};
      return propertyService.createColumn(user.id, validateId(params.id), { name: input.name, type: input.type });
    },
    { status: 201 },
  );
}
