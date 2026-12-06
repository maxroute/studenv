import { prisma } from "@/lib/db/prisma";

/** Most candidates looked at; the service picks the real matches from these. */
const CANDIDATES = 30;

/** The user's pages whose titles contain any of `words`, most recently edited first. */
export async function pagesTitled(ownerId: string, words: readonly string[]): Promise<Array<{ id: string; title: string }>> {
  if (words.length === 0) return [];
  return prisma.note.findMany({
    where: { ownerId, deletedAt: null, OR: words.map((word) => ({ title: { contains: word, mode: "insensitive" as const } })) },
    orderBy: { updatedAt: "desc" },
    select: { id: true, title: true },
    take: CANDIDATES,
  });
}

/** The user's canvases whose titles contain any of `words`, most recently edited first. */
export async function boardsTitled(ownerId: string, words: readonly string[]): Promise<Array<{ id: string; title: string }>> {
  if (words.length === 0) return [];
  return prisma.workspace.findMany({
    where: { ownerId, OR: words.map((word) => ({ title: { contains: word, mode: "insensitive" as const } })) },
    orderBy: { updatedAt: "desc" },
    select: { id: true, title: true },
    take: CANDIDATES,
  });
}

/** The user's open planner tasks due between two days (inclusive, "YYYY-MM-DD"). */
export async function openTasksBetween(userId: string, from: string, to: string): Promise<Array<{ id: string; title: string; day: string | null; time: string | null }>> {
  const tasks = await prisma.task.findMany({
    where: {
      userId,
      status: { in: ["pending", "in_progress"] },
      dueDate: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T23:59:59.999Z`) },
    },
    select: { id: true, title: true, dueDate: true, dueTime: true },
    take: 500,
  });
  return tasks.map((task) => ({ id: task.id, title: task.title, day: task.dueDate ? task.dueDate.toISOString().slice(0, 10) : null, time: task.dueTime }));
}
