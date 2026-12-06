import { NextRequest, NextResponse } from "next/server";
import { getPublicAppUrl } from "@/lib/config/app-url";
import { ensureDatabaseReady } from "@/lib/db/prisma";
import { addSecurityHeaders } from "@/lib/security/headers";
import * as calendarFeedService from "@/lib/services/calendar-feed.service";

export const dynamic = "force-dynamic";

function plain(message: string, status: number) {
  const response = new NextResponse(message, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
  return addSecurityHeaders(response);
}

// ─── GET /api/calendar/feed/[token] — The private calendar feed ─────
// Calendar apps fetch this without a session: the link's secret is the access.
export async function GET(request: NextRequest, { params }: { params: { token: string } }) {
  try {
    if (!calendarFeedService.isFeedToken(params.token)) return plain("Calendar feed not found.", 404);
    await ensureDatabaseReady();
    const plannerUrl = new URL("/dashboard/planner", getPublicAppUrl(request.nextUrl.origin)).href;
    const feed = await calendarFeedService.buildFeedForToken(params.token, plannerUrl);
    if (feed === null) return plain("Calendar feed not found.", 404);

    const response = new NextResponse(feed, {
      status: 200,
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": 'inline; filename="studenv-tasks.ics"',
        // Private to the link's owner: never kept by a shared cache.
        "Cache-Control": "private, no-store",
      },
    });
    return addSecurityHeaders(response);
  } catch (error) {
    console.error("[CALENDAR_FEED_GET]", error);
    return plain("The calendar feed is unavailable right now.", 503);
  }
}
