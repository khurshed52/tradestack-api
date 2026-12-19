
import {
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";

import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { s3Client } from "../config/s3.config.js";

// ----------------------------------------------------
// UPLOAD FILE
// ----------------------------------------------------

export async function uploadFileToS3(
  key: string,
  buffer: Buffer,
  mimeType: string
): Promise<string> {
  const command = new PutObjectCommand({
    Bucket: process.env.AWS_S3_BUCKET,
    Key: key,
    Body: buffer,
    ContentType: mimeType,
  });

  await s3Client.send(command);

  return key;
}

// ----------------------------------------------------
// GENERATE PRESIGNED URL
// ----------------------------------------------------

export async function getFileUrl(
  key: string,
  expiresIn: number = 900
): Promise<string> {
  const command = new GetObjectCommand({
    Bucket: process.env.AWS_S3_BUCKET,
    Key: key,
  });

  return getSignedUrl(s3Client, command, {
    expiresIn,
  });
}

// ----------------------------------------------------
// GET PROFILE IMAGE URL
// ----------------------------------------------------

export async function getProfileImageUrl(
  key: string
): Promise<string> {
  return getFileUrl(key);
}

// ----------------------------------------------------
// DELETE FILE
// ----------------------------------------------------

export async function deleteFileFromS3(
  key: string
): Promise<void> {
  const command = new DeleteObjectCommand({
    Bucket: process.env.AWS_S3_BUCKET,
    Key: key,
  });

  await s3Client.send(command);
}
