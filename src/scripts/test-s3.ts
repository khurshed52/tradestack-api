import "dotenv/config";
import {
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { s3Client } from "../config/s3.config.js";

async function testS3() {
  const bucket = process.env.AWS_S3_BUCKET;
  const key = `avatars/test/connectivity-${Date.now()}.txt`;

  try {
    await s3Client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: "Hello from TradePro backend!",
        ContentType: "text/plain",
      })
    );

    console.log("✅ S3 upload successful");

    const response = await s3Client.send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
      })
    );

    console.log("✅ S3 read successful");
    console.log(await response.Body?.transformToString());
  } finally {
    await s3Client.send(
      new DeleteObjectCommand({
        Bucket: bucket,
        Key: key,
      })
    );

    console.log("✅ S3 delete successful");
  }
}

testS3().catch((error) => {
  console.error("❌ S3 test failed:", error.message);
  process.exitCode = 1;
});