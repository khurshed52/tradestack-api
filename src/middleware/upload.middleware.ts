import multer from "multer";
import { FILE_UPLOAD_CONFIG } from "../config/file-upload.config.js";

// Maximum upload size across supported categories
const MAX_UPLOAD_SIZE = Math.max(
  ...Object.values(FILE_UPLOAD_CONFIG).map(
    (config) => config.maxSize
  )
);

export const upload = multer({
  storage: multer.memoryStorage(),

  limits: {
    fileSize: MAX_UPLOAD_SIZE,
    files: 1,
    fields: 5,
    fieldSize: 1024,
    parts: 6,
  },
});