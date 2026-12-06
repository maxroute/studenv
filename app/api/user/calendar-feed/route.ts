import { NextRequest } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { getPublicAppUrl } from "@/lib/config/app-url";
import { apiError, apiSuccess } from "@/lib/security/headers";
import { apiRateLimiter, checkRateLimit } from "@/lib/security/rateLimit";
import { getErrorResponse, getRateLimitIdentifier } from "@/lib/security/request";
import { requireJsonContentType } from "@/lib/security/validate";
import * as calendarFeedService from "@/lib/services/calendar-feed.service";

export const dynamic = "force-dynamic";

// ─── GET /api/user/calendar-feed — Whether the user has a feed ─────
export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth();
    await checkRateLimit(apiRateLimiter, getRateLimitIdentifier(request, user.id));
    return apiSuccess(await calendarFeedService.getFeedStatus(user.id));
  } catch (error) {
    const err = getErrorResponse(error);
    return apiError(err.message, err.status, err.details);
  }
}

// ─── POST /api/user/calendar-feed — Make a new link (ends the old one) ─────
export async function POST(request: NextRequest) {
  try {
    await requireJsonContentType(request);
    const user = await requireAuth();
    await checkRateLimit(apiRateLimiter, getRateLimitIdentifier(request, user.id));
    const token = await calendarFeedService.createFeedToken(user.id);
    const url = new URL(`/api/calendar/feed/${token}`, getPublicAppUrl(request.nextUrl.origin)).href;
    // The link is shown once; only its hash is kept.
    return apiSuccess({ enabled: true, url }, { status: 201 });
  } catch (error) {
    const err = getErrorResponse(error);
    return apiError(err.message, err.status, err.details);
  }
}

// ─── DELETE /api/user/calendar-feed — Turn the feed off ─────
export async function DELETE(request: NextRequest) {
  try {
    const user = await requireAuth();
    await checkRateLimit(apiRateLimiter, getRateLimitIdentifier(request, user.id));
    await calendarFeedService.disableFeed(user.id);
    return apiSuccess({ enabled: false });
  } catch (error) {
    const err = getErrorResponse(error);
    return apiError(err.message, err.status, err.details);
  }
}
