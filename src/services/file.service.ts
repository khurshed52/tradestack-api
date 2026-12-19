
import { randomUUID } from "node:crypto";
import { FileCategory } from "../generated/prisma/client.js";

import prisma from "../db/db.config.js";

import { FILE_UPLOAD_CONFIG } from "../config/file-upload.config.js";

import {
  uploadFileToS3,
  deleteFileFromS3,
} from "../services/s3.service.js";

// ----------------------------------------------------
// UPLOAD FILE
// ----------------------------------------------------

export async function uploadFile(
  userId: string,
  category: FileCategory,
  file: Express.Multer.File
) {
  // ----------------------------------------------------
  // CATEGORY VALIDATION
  // ----------------------------------------------------

  if (!Object.hasOwn(FILE_UPLOAD_CONFIG, category)) {
    throw new Error("Invalid file category");
  }

  const config = FILE_UPLOAD_CONFIG[category];

  // ----------------------------------------------------
  // FILE SIZE VALIDATION
  // ----------------------------------------------------

  if (!file || !file.buffer || file.buffer.length === 0) {
    throw new Error("File is required");
  }

  if (file.buffer.length > config.maxSize) {
    throw new Error("File size exceeds allowed limit");
  }

  // ----------------------------------------------------
  // FILE CONTENT VALIDATION
  // ----------------------------------------------------

  const { fileTypeFromBuffer } = await import("file-type");

  const detectedType = await fileTypeFromBuffer(
    file.buffer
  );

  if (
    !detectedType ||
    !config.allowedMimeTypes.includes(detectedType.mime)
  ) {
    throw new Error("Unsupported file type");
  }

  // ----------------------------------------------------
  // GENERATE UNIQUE S3 KEY
  // ----------------------------------------------------

  const fileKey =
    `${config.folder}/${userId}/${randomUUID()}.${detectedType.ext}`;

  // ----------------------------------------------------
  // UPLOAD TO AWS S3
  // ----------------------------------------------------

  await uploadFileToS3(
    fileKey,
    file.buffer,
    detectedType.mime
  );

  // ----------------------------------------------------
  // SAVE FILE METADATA
  // ----------------------------------------------------

  try {
    const uploadedFile = await prisma.fileUpload.create({
      data: {
        userId,
        fileName: file.originalname,
        fileKey,
        mimeType: detectedType.mime,
        size: file.buffer.length,
        category,
        status: "PENDING",
      },
    });

    return {
      fileId: uploadedFile.id,
      fileName: uploadedFile.fileName,
      fileKey: uploadedFile.fileKey,
      mimeType: uploadedFile.mimeType,
      size: uploadedFile.size,
      category: uploadedFile.category,
    };
  } catch (error) {
    // Compensating action if database insertion fails
    try {
      await deleteFileFromS3(fileKey);
    } catch (cleanupError) {
      console.error(
        "Failed to clean up uploaded S3 object:",
        fileKey
      );
    }

    throw error;
  }
}
