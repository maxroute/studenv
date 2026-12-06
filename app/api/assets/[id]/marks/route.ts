import { NextRequest } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { apiError, apiSuccess } from "@/lib/security/headers";
import { apiRateLimiter, checkRateLimit } from "@/lib/security/rateLimit";
import { getErrorResponse, getRateLimitIdentifier } from "@/lib/security/request";
import { validateId } from "@/lib/security/validate";
import * as pdfMarksService from "@/lib/services/pdf-marks.service";

type RouteContext = { params: { id: string } };

/** The student's marks on every page of one of their PDFs. */
export async function GET(request: NextRequest, { params }: RouteContext) {
  try {
    const user = await requireAuth();
    await checkRateLimit(apiRateLimiter, getRateLimitIdentifier(request, user.id));
    return apiSuccess(await pdfMarksService.listMarks(user.id, validateId(params.id)));
  } catch (error) {
    const err = getErrorResponse(error);
    return apiError(err.message, err.status, err.details);
  }
}
