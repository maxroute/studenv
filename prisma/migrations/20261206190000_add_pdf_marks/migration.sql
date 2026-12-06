-- CreateTable
CREATE TABLE "PdfMarks" (
    "ownerId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "page" INTEGER NOT NULL,
    "marksJson" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PdfMarks_pkey" PRIMARY KEY ("ownerId","assetId","page")
);

-- CreateIndex
CREATE INDEX "PdfMarks_assetId_idx" ON "PdfMarks"("assetId");

-- AddForeignKey
ALTER TABLE "PdfMarks" ADD CONSTRAINT "PdfMarks_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdfMarks" ADD CONSTRAINT "PdfMarks_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "MediaAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

