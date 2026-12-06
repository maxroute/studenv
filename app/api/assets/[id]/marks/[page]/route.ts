import { NextRequest } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { pageNumberSchema, savePageMarksSchema } from "@/lib/pdf/marks";
import { apiError, apiSuccess } from "@/lib/security/headers";
import { apiRateLimiter, checkRateLimit } from "@/lib/security/rateLimit";
import { getErrorResponse, getRateLimitIdentifier } from "@/lib/security/request";
import { requireJsonContentType, validateBody, validateId, ValidationHttpError } from "@/lib/security/validate";
import * as pdfMarksService from "@/lib/services/pdf-marks.service";

type RouteContext = { params: { id: string; page: string } };

/** Saves the student's marks on one page of one of their PDFs. */
export async function PUT(request: NextRequest, { params }: RouteContext) {
  try {
    const user = await requireAuth();
    await checkRateLimit(apiRateLimiter, getRateLimitIdentifier(request, user.id));
    await requireJsonContentType(request);
    const page = pageNumberSchema.safeParse(params.page);
    if (!page.success) throw new ValidationHttpError("Invalid page.", 400);
    const body = await validateBody(request, savePageMarksSchema);
    return apiSuccess(await pdfMarksService.savePageMarks(user.id, validateId(params.id), page.data, body.version, body.marks));
  } catch (error) {
    const err = getErrorResponse(error);
    return apiError(err.message, err.status, err.details);
  }
}
