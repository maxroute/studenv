import { prisma } from "@/lib/db/prisma";
import { buildCalendarFeed } from "@/lib/calendar/ics";
import { generateSecureToken, hashToken } from "@/lib/security/crypto";

/** The feed link's secret: 32 random bytes as hex. */
const FEED_TOKEN = /^[0-9a-f]{64}$/;
/** Far more tasks than a planner holds; keeps one feed request bounded. */
const MAX_FEED_TASKS = 2000;

export function isFeedToken(value: string): boolean {
  return FEED_TOKEN.test(value);
}

/** Whether the user has a feed. The link itself cannot be shown again. */
export async function getFeedStatus(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { calendarFeedTokenHash: true },
  });
  return { enabled: Boolean(user?.calendarFeedTokenHash) };
}

/** Makes a new feed secret, which also ends any earlier link. Returns the raw secret once. */
export async function createFeedToken(userId: string): Promise<string> {
  const token = generateSecureToken(32);
  await prisma.user.update({
    where: { id: userId },
    data: { calendarFeedTokenHash: hashToken(token) },
  });
  return token;
}

/** Turns the feed off; calendars subscribed to it stop getting updates. */
export async function disableFeed(userId: string) {
  await prisma.user.update({
    where: { id: userId },
    data: { calendarFeedTokenHash: null },
  });
}

/** The feed for a link's secret, or null when no feed has that secret. */
export async function buildFeedForToken(token: string, plannerUrl: string): Promise<string | null> {
  if (!isFeedToken(token)) return null;
  const user = await prisma.user.findUnique({
    where: { calendarFeedTokenHash: hashToken(token) },
    select: { id: true },
  });
  if (!user) return null;

  const tasks = await prisma.task.findMany({
    where: { userId: user.id, dueDate: { not: null }, status: { not: "cancelled" } },
    select: {
      id: true,
      title: true,
      description: true,
      notes: true,
      status: true,
      dueDate: true,
      dueTime: true,
      estimatedDuration: true,
      completedAt: true,
      updatedAt: true,
    },
    orderBy: { dueDate: "desc" },
    take: MAX_FEED_TASKS,
  });

  return buildCalendarFeed(tasks, { now: new Date(), plannerUrl });
}
