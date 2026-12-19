
import { Request, Response } from "express";
import { FileCategory } from "../generated/prisma/client.js";

import { uploadFile } from "../services/file.service.js";
import { FILE_UPLOAD_CONFIG } from "../config/file-upload.config.js";

// ----------------------------------------------------
// COMMON FILE UPLOAD
// ----------------------------------------------------

export const fileUpload = async (
  req: Request,
  res: Response
) => {
  try {
    const userId = req.user!.id;
    const category = req.body?.category;

    // ----------------------------------------------------
    // VALIDATE CATEGORY
    // ----------------------------------------------------

    if (
      typeof category !== "string" ||
      !Object.hasOwn(FILE_UPLOAD_CONFIG, category)
    ) {
      return res.status(400).json({
        statusCode: 400,
        message: "Invalid file category",
        data: null,
      });
    }

    // ----------------------------------------------------
    // VALIDATE FILE
    // ----------------------------------------------------

    if (!req.file) {
      return res.status(400).json({
        statusCode: 400,
        message: "File is required",
        data: null,
      });
    }

    // ----------------------------------------------------
    // UPLOAD FILE
    // ----------------------------------------------------

    const uploadedFile = await uploadFile(
      userId,
      category as FileCategory,
      req.file
    );

    // ----------------------------------------------------
    // RESPONSE
    // ----------------------------------------------------

    return res.status(201).json({
      statusCode: 201,
      message: "File uploaded successfully",
      data: uploadedFile,
    });
  } catch (error) {
    if (error instanceof Error) {
      const validationErrors = [
        "Invalid file category",
        "File is required",
        "File size exceeds allowed limit",
        "Unsupported file type",
      ];

      if (validationErrors.includes(error.message)) {
        return res.status(400).json({
          statusCode: 400,
          message: error.message,
          data: null,
        });
      }
    }

    console.error("File upload error:", error);

    return res.status(500).json({
      statusCode: 500,
      message: "Internal server error",
      data: null,
    });
  }
};
