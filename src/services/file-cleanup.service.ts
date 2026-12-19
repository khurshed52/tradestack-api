
import prisma from "../db/db.config.js";
import { deleteFileFromS3 } from "./s3.service.js";

// ----------------------------------------------------
// DELETE FILE MARKED FOR CLEANUP
// ----------------------------------------------------

export async function deletePendingFile(
  fileId: string
): Promise<boolean> {
  try {
    // 1. Only process files reserved for deletion.
    const file = await prisma.fileUpload.findFirst({
      where: {
        id: fileId,
        status: "DELETE_PENDING",
      },
    });

    if (!file) {
      return false;
    }

    // 2. Additional protection for active profile images.
    const activeUser = await prisma.user.findFirst({
      where: {
        profileImageKey: file.fileKey,
      },
      select: {
        id: true,
      },
    });

    if (activeUser) {
      console.error(
        "Cannot delete an active profile image:",
        file.id
      );

      return false;
    }

    // 3. Delete the object from AWS S3.
    await deleteFileFromS3(file.fileKey);

    // 4. Update database metadata.
    await prisma.fileUpload.updateMany({
      where: {
        id: file.id,
        status: "DELETE_PENDING",
      },
      data: {
        status: "DELETED",
        deletedAt: new Date(),
      },
    });

    return true;
  } catch (error) {
    // Keep DELETE_PENDING so deletion can be retried.
    console.error("File cleanup failed:", {
      fileId,
      error:
        error instanceof Error
          ? error.message
          : "Unknown error",
    });

    return false;
  }
}
