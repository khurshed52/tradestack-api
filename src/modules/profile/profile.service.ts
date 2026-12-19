
import { Prisma } from "../../generated/prisma/client.js";
import prisma from "../../db/db.config.js";

import { deletePendingFile } from "../../services/file-cleanup.service.js";

// ----------------------------------------------------
// ATTACH PROFILE IMAGE
// ----------------------------------------------------

export async function attachProfileImage(
  userId: string,
  fileKey: string
) {
  const result = await prisma.$transaction(
    async (tx) => {
      // 1. Verify file ownership, category and status.
      const uploadedFile = await tx.fileUpload.findFirst({
        where: {
          fileKey,
          userId,
          category: "PROFILE_IMAGE",
          status: "PENDING",
        },
      });

      if (!uploadedFile) {
        throw new Error("Invalid profile image");
      }

      // 2. Get existing profile image.
      const user = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: {
          profileImageKey: true,
        },
      });

      // 3. Mark new file as attached.
      await tx.fileUpload.update({
        where: {
          id: uploadedFile.id,
        },
        data: {
          status: "ATTACHED",
          attachedAt: new Date(),
        },
      });

      // 4. Update user profile.
      await tx.user.update({
        where: {
          id: userId,
        },
        data: {
          profileImageKey: uploadedFile.fileKey,
        },
      });

      let previousFileId: string | null = null;

      // 5. Reserve previous image for deletion.
      if (
        user.profileImageKey &&
        user.profileImageKey !== uploadedFile.fileKey
      ) {
        const previousFile = await tx.fileUpload.findFirst({
          where: {
            fileKey: user.profileImageKey,
            userId,
            category: "PROFILE_IMAGE",
            status: "ATTACHED",
          },
          select: {
            id: true,
          },
        });

        if (previousFile) {
          await tx.fileUpload.update({
            where: {
              id: previousFile.id,
            },
            data: {
              status: "DELETE_PENDING",
            },
          });

          previousFileId = previousFile.id;
        }
      }

      return {
        profileImageKey: uploadedFile.fileKey,
        previousImageKey: user.profileImageKey,
        previousFileId,
      };
    },
    {
      isolationLevel:
        Prisma.TransactionIsolationLevel.Serializable,
    }
  );

  // 6. Delete previous image after transaction commits.
  if (result.previousFileId) {
    await deletePendingFile(result.previousFileId);
  }

  // 7. Preserve existing service response.
  return {
    profileImageKey: result.profileImageKey,
    previousImageKey: result.previousImageKey,
  };
}
