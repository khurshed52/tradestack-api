
import { Worker, UnrecoverableError } from "bullmq";

import {
  getBullMQRedisConnection,
} from "../../config/bullmq.config.js";

import {
  FILE_CLEANUP_QUEUE_NAME,
  FILE_CLEANUP_JOB_NAME,
} from "../queues/file-cleanup.queue.js";

import type {
  FileCleanupJobData,
} from "../queues/file-cleanup.queue.js";

import {
  cleanupAbandonedFiles,
} from "../../services/orphan-file-cleanup.service.js";

// ======================================================
// JOB TYPES
// ======================================================

type FileCleanupJobName =
  typeof FILE_CLEANUP_JOB_NAME;

type FileCleanupJobResult = Awaited<
  ReturnType<typeof cleanupAbandonedFiles>
>;

// ======================================================
// FILE CLEANUP WORKER
// ======================================================

export const fileCleanupWorker = new Worker<
  FileCleanupJobData,
  FileCleanupJobResult,
  FileCleanupJobName
>(
  FILE_CLEANUP_QUEUE_NAME,

  async (job) => {
    // ==================================================
    // VALIDATE JOB
    // ==================================================

    if (
      job.name !== FILE_CLEANUP_JOB_NAME ||
      !["scheduled", "manual"].includes(
        job.data?.source
      )
    ) {
      throw new UnrecoverableError(
        "Invalid or unsupported file cleanup job"
      );
    }

    console.log(
      `[File Cleanup Worker] Processing job ${job.id}`,
      {
        source: job.data.source,
        attempt: job.attemptsMade + 1,
      }
    );

    // ==================================================
    // EXECUTE CLEANUP
    // ==================================================

    const result = await cleanupAbandonedFiles();

    // ==================================================
    // HANDLE PARTIAL FAILURES
    // ==================================================

    if (result.failed > 0) {
      throw new Error(
        `File cleanup failed for ${result.failed} file(s)`
      );
    }

    return result;
  },

  {
    connection: getBullMQRedisConnection(true),
    concurrency: 1,
    autorun: false,
  }
);

// ======================================================
// WORKER EVENTS
// ======================================================

fileCleanupWorker.on("completed", (job, result) => {
  console.log(
    `[File Cleanup Worker] Job ${job.id} completed`,
    result
  );
});

fileCleanupWorker.on("failed", (job, error) => {
  console.error(
    `[File Cleanup Worker] Job ${job?.id} failed:`,
    error.message
  );
});

fileCleanupWorker.on("error", (error) => {
  console.error(
    "[File Cleanup Worker] Error:",
    error.message
  );
});
