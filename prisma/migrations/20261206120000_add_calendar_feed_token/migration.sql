-- The private calendar feed link (Settings ▸ Calendar). Only a SHA-256 of the
-- link's secret is stored. Null, the default, means the user has no feed.
-- AlterTable
ALTER TABLE "User" ADD COLUMN     "calendarFeedTokenHash" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "User_calendarFeedTokenHash_key" ON "User"("calendarFeedTokenHash");
