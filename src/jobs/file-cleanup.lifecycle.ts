
import {
  fileCleanupQueue,
} from "./queues/file-cleanup.queue.js";

import {
  fileCleanupWorker,
} from "./workers/file-cleanup.worker.js";

import {
  registerFileCleanupScheduler,
} from "./services/file-cleanup.scheduler.js";

// ======================================================
// LIFECYCLE STATE
// ======================================================

let startupPromise: Promise<void> | undefined;
let shutdownPromise: Promise<void> | undefined;
let workerRun: Promise<void> | undefined;

let stopping = false;

// ======================================================
// START FILE CLEANUP PROCESSING
// ======================================================

export function startFileCleanupProcessing(): Promise<void> {
  if (stopping) {
    return Promise.reject(
      new Error("File cleanup is shutting down")
    );
  }

  if (startupPromise) {
    return startupPromise;
  }

  startupPromise = (async () => {
    await fileCleanupQueue.waitUntilReady();

    if (stopping) return;

    await registerFileCleanupScheduler();

    if (stopping) return;

    workerRun = fileCleanupWorker.run();

    void workerRun.catch((error) => {
      console.error(
        "[File Cleanup] Worker stopped unexpectedly:",
        error
      );
    });

    console.log(
      "[File Cleanup] Background processing started"
    );
  })();

  return startupPromise;
}

// ======================================================
// STOP FILE CLEANUP PROCESSING
// ======================================================

export function stopFileCleanupProcessing(): Promise<void> {
  if (shutdownPromise) {
    return shutdownPromise;
  }

  stopping = true;

  shutdownPromise = (async () => {
    try {
      await fileCleanupWorker.close();
    } finally {
      await fileCleanupQueue.close();
    }

    await Promise.allSettled([
      startupPromise,
      workerRun,
    ]);

    console.log(
      "[File Cleanup] Background processing stopped"
    );
  })();

  return shutdownPromise;
}
