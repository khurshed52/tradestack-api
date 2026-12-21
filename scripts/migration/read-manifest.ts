import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

const mappingSchema = z.object({
  legacyId: z.string().regex(/^OLD-\d+$/),
  userId: z.string().uuid(),
  customerId: z.string().uuid(),
  sid: z.string().regex(/^[1-9]\d{5}$/),
  tradingAccountId: z.string().uuid(),
  accountNumber: z.string().min(1),
  sourceBalance: z.string().regex(/^\d+\.\d{2}$/),
  currency: z.literal("USD"),
});

const manifestSchema = z.object({
  migrationId: z.string().uuid(),
  database: z.literal("trading_restore_test"),
  status: z.literal("PREPARED"),
  preparedAt: z.string(),
  totalCustomers: z.literal(100),
  mappings: z.array(mappingSchema).length(100),
});

export async function readManifest() {
  const filePath = path.resolve(
    "scripts/migration/reports/migration-manifest.json"
  );

  const content = await readFile(filePath, "utf-8");

  const manifest = manifestSchema.parse(
    JSON.parse(content)
  );

  const fields = [
    "legacyId",
    "userId",
    "customerId",
    "sid",
    "tradingAccountId",
    "accountNumber",
  ] as const;

  for (const field of fields) {
    const values = manifest.mappings.map(
      (mapping) => mapping[field]
    );

    if (new Set(values).size !== values.length) {
      throw new Error(
        `Duplicate manifest field: ${field}`
      );
    }
  }

  return manifest;
}