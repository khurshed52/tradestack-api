
import prisma from "../db/db.config.js";
import { deletePendingFile } from "./file-cleanup.service.js";

// ----------------------------------------------------
// CLEANUP CONFIGURATION
// ----------------------------------------------------

const FILE_RETENTION_HOURS = 24;
const CLEANUP_BATCH_SIZE = 50;

// ----------------------------------------------------
// CLEANUP ABANDONED FILES
// ----------------------------------------------------

export async function cleanupAbandonedFiles() {
  const cutoffDate = new Date(
    Date.now() - FILE_RETENTION_HOURS * 60 * 60 * 1000
  );

  // 1. Find expired pending uploads.
  const expiredFiles = await prisma.fileUpload.findMany({
    where: {
      category: "PROFILE_IMAGE",
      status: "PENDING",
      createdAt: {
        lt: cutoffDate,
      },
    },
    select: {
      id: true,
    },
    orderBy: {
      createdAt: "asc",
    },
    take: CLEANUP_BATCH_SIZE,
  });

  // 2. Atomically reserve expired files for deletion.
  const reservedFiles = await prisma.fileUpload.updateMany({
    where: {
      id: {
        in: expiredFiles.map((file) => file.id),
      },
      status: "PENDING",
      createdAt: {
        lt: cutoffDate,
      },
    },
    data: {
      status: "DELETE_PENDING",
    },
  });

  // 3. Find files awaiting deletion, including failed
  // cleanup attempts from previous runs.
  const filesToDelete = await prisma.fileUpload.findMany({
    where: {
      category: "PROFILE_IMAGE",
      status: "DELETE_PENDING",
    },
    select: {
      id: true,
    },
    orderBy: {
      updatedAt: "asc",
    },
    take: CLEANUP_BATCH_SIZE,
  });

  let deletedCount = 0;
  let failedCount = 0;

  // 4. Process files sequentially.
  for (const file of filesToDelete) {
    const deleted = await deletePendingFile(file.id);

    if (deleted) {
      deletedCount++;
    } else {
      failedCount++;
    }
  }

  // 5. Return cleanup summary.
  const result = {
    expiredFilesFound: expiredFiles.length,
    reservedForDeletion: reservedFiles.count,
    processed: filesToDelete.length,
    deleted: deletedCount,
    failed: failedCount,
  };

  console.log("File cleanup completed:", result);

  return result;
}
