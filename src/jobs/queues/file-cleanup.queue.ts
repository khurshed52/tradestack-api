
import { Queue } from "bullmq";
import { getBullMQRedisConnection } from "../../config/bullmq.config.js";

// ----------------------------------------------------
// JOB DATA
// ----------------------------------------------------

export type FileCleanupJobData = {
  source: "scheduled" | "manual";
};

// ----------------------------------------------------
// QUEUE CONFIGURATION
// ----------------------------------------------------

export const FILE_CLEANUP_QUEUE_NAME =
  "tradestack-file-cleanup";

export const FILE_CLEANUP_JOB_NAME =
  "cleanup-abandoned-files";

// ----------------------------------------------------
// FILE CLEANUP QUEUE
// ----------------------------------------------------

export const fileCleanupQueue =
  new Queue<FileCleanupJobData>(
    FILE_CLEANUP_QUEUE_NAME,
    {
      connection: getBullMQRedisConnection(),

      defaultJobOptions: {
        attempts: 3,

        backoff: {
          type: "exponential",
          delay: 5000,
        },

        removeOnComplete: {
          age: 24 * 60 * 60,
          count: 100,
        },

        removeOnFail: {
          age: 7 * 24 * 60 * 60,
          count: 500,
        },
      },
    }
  );

// ----------------------------------------------------
// ERROR HANDLING
// ----------------------------------------------------

fileCleanupQueue.on("error", (error) => {
  console.error(
    "[File Cleanup Queue] Error:",
    error.message
  );
});
