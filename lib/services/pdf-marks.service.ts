import { ValidationHttpError } from "@/lib/security/validate";
import * as assetService from "@/lib/services/asset.service";
import * as pdfMarksRepository from "@/lib/repositories/pdf-marks.repository";
import { parseStoredMarks, type Mark } from "@/lib/pdf/marks";

export type PageMarks = { page: number; version: number; marks: Mark[] };

/** Only the student's own PDFs can carry their marks; anything else reads as not found. */
async function requireOwnedPdf(userId: string, assetId: string) {
  const asset = await assetService.getAsset(assetId);
  if (asset.ownerId !== userId || asset.kind !== "pdf") {
    const error = new Error("PDF not found.");
    Object.assign(error, { status: 404 });
    throw error;
  }
}

export async function listMarks(userId: string, assetId: string): Promise<PageMarks[]> {
  await requireOwnedPdf(userId, assetId);
  const pages = await pdfMarksRepository.listPages(userId, assetId);
  return pages.map((row) => ({ page: row.page, version: row.version, marks: parseStoredMarks(row.marksJson) }));
}

/**
 * Saves one page's marks. When another device saved the page first, nothing is
 * written and the reply (409) carries the newer marks, for the client to put
 * its own changes on top and save again.
 */
export async function savePageMarks(userId: string, assetId: string, page: number, version: number, marks: Mark[]): Promise<PageMarks> {
  await requireOwnedPdf(userId, assetId);
  const saved = await pdfMarksRepository.savePageIfUnchanged(userId, assetId, page, version, JSON.stringify(marks));
  if (saved !== null) return { page, version: saved, marks };
  const current = await pdfMarksRepository.findPage(userId, assetId, page);
  throw new ValidationHttpError("These marks changed on another device.", 409, {
    page,
    version: current?.version ?? 0,
    marks: current ? parseStoredMarks(current.marksJson) : [],
  });
}
