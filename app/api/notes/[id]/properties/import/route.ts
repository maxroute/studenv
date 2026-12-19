import type { NextRequest } from "next/server";
import { z } from "zod";
import { PROPERTY_TYPES } from "@/lib/notes/properties";
import { requireJsonContentType, validateBody, validateId } from "@/lib/security/validate";
import * as propertyService from "@/lib/services/note-property.service";
import { handleNoteRequest } from "../../../handle";

type RouteContext = { params: { id: string } };

const importPropertiesSchema = z
  .object({
    columns: z.array(z.object({ name: z.string().max(300), type: z.enum(PROPERTY_TYPES) }).strict()).max(30),
    rows: z.array(z.object({ id: z.string().min(1).max(64), values: z.record(z.unknown()) }).strict()).max(200),
  })
  .strict();

/** An import's columns and cells for the database page and the pages inside it. */
export async function POST(request: NextRequest, { params }: RouteContext) {
  return handleNoteRequest(request, async (user) => {
    await requireJsonContentType(request);
    const body = await validateBody(request, importPropertiesSchema);
    return propertyService.importProperties(user.id, validateId(params.id), body);
  });
}
