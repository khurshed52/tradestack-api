import dotenv from "dotenv";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../src/generated/prisma/client";

dotenv.config({ path: ".env.migration" });

const databaseUrl = process.env.MIGRATION_DATABASE_URL;

if (!databaseUrl) {
  throw new Error("MIGRATION_DATABASE_URL is missing");
}

const url = new URL(databaseUrl);

// Safety guard: only allow our local test database
if (
  !["localhost", "127.0.0.1"].includes(url.hostname) ||
  url.port !== "5432" ||
  url.pathname !== "/trading_restore_test"
) {
  throw new Error(
    "Migration blocked: only local trading_restore_test is allowed"
  );
}

const adapter = new PrismaPg({
  connectionString: databaseUrl,
});

export const migrationPrisma = new PrismaClient({
  adapter,
});