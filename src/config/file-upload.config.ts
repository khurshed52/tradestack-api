
import { FileCategory } from "../generated/prisma/client.js";

interface FileUploadConfig {
  folder: string;
  maxSize: number;
  allowedMimeTypes: string[];
}

export const FILE_UPLOAD_CONFIG: Record<
  FileCategory,
  FileUploadConfig
> = {
  PROFILE_IMAGE: {
    folder:
      process.env.NODE_ENV === "production"
        ? "production/avatars"
        : "avatars",
    maxSize: 2 * 1024 * 1024,
    allowedMimeTypes: [
      "image/jpeg",
      "image/png",
      "image/webp",
    ],
  },
};
