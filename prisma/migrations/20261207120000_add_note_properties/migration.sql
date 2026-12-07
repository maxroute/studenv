-- CreateEnum
CREATE TYPE "NotePropertyType" AS ENUM ('text', 'url', 'checkbox', 'select', 'multi_select', 'date', 'number', 'page');

-- CreateTable
CREATE TABLE "NoteProperty" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "databaseId" TEXT NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "type" "NotePropertyType" NOT NULL,
    "optionsJson" TEXT NOT NULL DEFAULT '[]',
    "sortKey" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NoteProperty_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotePropertyValue" (
    "noteId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "valueJson" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotePropertyValue_pkey" PRIMARY KEY ("noteId","propertyId")
);

-- CreateIndex
CREATE INDEX "NoteProperty_databaseId_sortKey_idx" ON "NoteProperty"("databaseId", "sortKey");

-- CreateIndex
CREATE INDEX "NoteProperty_ownerId_idx" ON "NoteProperty"("ownerId");

-- CreateIndex
CREATE INDEX "NotePropertyValue_propertyId_idx" ON "NotePropertyValue"("propertyId");

-- AddForeignKey
ALTER TABLE "NoteProperty" ADD CONSTRAINT "NoteProperty_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NoteProperty" ADD CONSTRAINT "NoteProperty_databaseId_fkey" FOREIGN KEY ("databaseId") REFERENCES "Note"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotePropertyValue" ADD CONSTRAINT "NotePropertyValue_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "Note"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotePropertyValue" ADD CONSTRAINT "NotePropertyValue_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "NoteProperty"("id") ON DELETE CASCADE ON UPDATE CASCADE;

