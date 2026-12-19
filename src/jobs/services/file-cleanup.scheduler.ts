
import {
  fileCleanupQueue,
  FILE_CLEANUP_JOB_NAME,
} from "../queues/file-cleanup.queue.js";

// ======================================================
// SCHEDULER CONFIGURATION
// ======================================================

const FILE_CLEANUP_SCHEDULER_ID =
  "hourly-file-cleanup";

const FILE_CLEANUP_INTERVAL_MS =
  60 * 60 * 1000;

// ======================================================
// REGISTER FILE CLEANUP SCHEDULER
// ======================================================

export async function registerFileCleanupScheduler(): Promise<void> {
  await fileCleanupQueue.setGlobalConcurrency(1);

  await fileCleanupQueue.upsertJobScheduler(
    FILE_CLEANUP_SCHEDULER_ID,

    {
      every: FILE_CLEANUP_INTERVAL_MS,
    },

    {
      name: FILE_CLEANUP_JOB_NAME,

      data: {
        source: "scheduled",
      },

      opts: {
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

  console.log(
    "[File Cleanup Scheduler] Hourly scheduler registered"
  );
}
