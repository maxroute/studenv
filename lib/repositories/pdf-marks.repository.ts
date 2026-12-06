import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";

export type StoredPageMarks = { page: number; marksJson: string; version: number };

/** Every page of marks one student has on one PDF. */
export function listPages(ownerId: string, assetId: string): Promise<StoredPageMarks[]> {
  return prisma.pdfMarks.findMany({
    where: { ownerId, assetId },
    select: { page: true, marksJson: true, version: true },
    orderBy: { page: "asc" },
  });
}

export function findPage(ownerId: string, assetId: string, page: number): Promise<StoredPageMarks | null> {
  return prisma.pdfMarks.findUnique({
    where: { ownerId_assetId_page: { ownerId, assetId, page } },
    select: { page: true, marksJson: true, version: true },
  });
}

/**
 * Saves a page only if nobody saved it since `version` (0: the page has no
 * marks saved yet). Returns the new version, or null when another save came
 * first, so a slower device can never overwrite newer marks.
 */
export async function savePageIfUnchanged(ownerId: string, assetId: string, page: number, version: number, marksJson: string): Promise<number | null> {
  if (version === 0) {
    try {
      await prisma.pdfMarks.create({ data: { ownerId, assetId, page, marksJson, version: 1 } });
      return 1;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return null;
      throw error;
    }
  }
  const result = await prisma.pdfMarks.updateMany({
    where: { ownerId, assetId, page, version },
    data: { marksJson, version: { increment: 1 } },
  });
  return result.count === 1 ? version + 1 : null;
}
