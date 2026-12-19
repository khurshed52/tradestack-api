-- CreateEnum
CREATE TYPE "FileCategory" AS ENUM ('PROFILE_IMAGE');

-- CreateEnum
CREATE TYPE "FileUploadStatus" AS ENUM ('PENDING', 'ATTACHED', 'DELETED');

-- CreateTable
CREATE TABLE "FileUpload" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileKey" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "category" "FileCategory" NOT NULL,
    "status" "FileUploadStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "attachedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "FileUpload_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FileUpload_fileKey_key" ON "FileUpload"("fileKey");

-- CreateIndex
CREATE INDEX "FileUpload_userId_category_idx" ON "FileUpload"("userId", "category");

-- CreateIndex
CREATE INDEX "FileUpload_status_createdAt_idx" ON "FileUpload"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "FileUpload" ADD CONSTRAINT "FileUpload_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
