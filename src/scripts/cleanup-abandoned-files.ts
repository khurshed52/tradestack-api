
import "dotenv/config";

import prisma from "../db/db.config.js";
import { cleanupAbandonedFiles } from "../services/orphan-file-cleanup.service.js";

// ----------------------------------------------------
// MANUAL FILE CLEANUP SCRIPT
// ----------------------------------------------------

async function main() {
  console.log("Starting abandoned file cleanup...");
  console.log("Started at:", new Date().toISOString());

  try {
    const result = await cleanupAbandonedFiles();

    console.log("\nCleanup summary:");
    console.table(result);

    if (result.failed > 0) {
      process.exitCode = 1;
    }

    console.log("File cleanup finished.");
  } catch (error) {
    console.error("File cleanup execution failed:", error);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main();
