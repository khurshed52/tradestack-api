import { randomUUID } from "node:crypto";
import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";

import { migrationPrisma } from "./migration-client";
import { extractCustomers } from "./extract";
import { legacyCustomerSchema } from "./validate";
import { transformCustomer } from "./transform";
import { detectDuplicates } from "./detect-duplicates";
import { createSidGenerator } from "./generate-sid";
import { generatePasswordHash } from "./generate-password";

async function main() {
  console.log("Preparing migration...");

  // Verify destination database.
  const [target] = await migrationPrisma.$queryRaw<
    { database: string }[]
  >`SELECT current_database() AS database`;

  if (target?.database !== "trading_restore_test") {
    throw new Error("Unexpected migration database");
  }

  // Extract, validate and transform.
  const extracted = await extractCustomers();

  const customers = extracted.map((record) =>
    transformCustomer(
      legacyCustomerSchema.parse(record)
    )
  );

  if (customers.length !== 100) {
    throw new Error("Expected exactly 100 customers");
  }

  // Recheck duplicates.
  const conflicts = await detectDuplicates(customers);

  if (conflicts.length > 0) {
    throw new Error("Migration conflicts detected");
  }

  const generateSid = await createSidGenerator();

  const prepared = [];

  for (const [index, record] of customers.entries()) {
    const userId = randomUUID();
    const customerId = randomUUID();
    const accountId = randomUUID();

    const sid = generateSid();

    const passwordHash = await generatePasswordHash();

    prepared.push({
      legacyId: record.legacyId,

      user: {
        ...record.user,
        id: userId,
        passwordHash,
      },

      customer: {
        ...record.customer,
        id: customerId,
        userId,
        sid,
      },

      tradingAccount: {
        ...record.tradingAccount,
        id: accountId,
        customerId,
      },

      reconciliation: record.reconciliation,
    });

    if ((index + 1) % 10 === 0) {
      console.log(
        `Prepared ${index + 1}/${customers.length}`
      );
    }
  }

  // Create a manifest without password hashes.
  const manifest = {
    migrationId: randomUUID(),
    database: target.database,
    status: "PREPARED",
    preparedAt: new Date().toISOString(),
    totalCustomers: prepared.length,

    mappings: prepared.map((record) => ({
      legacyId: record.legacyId,
      userId: record.user.id,
      customerId: record.customer.id,
      sid: record.customer.sid,
      tradingAccountId: record.tradingAccount.id,
      accountNumber: record.tradingAccount.accountNumber,
      sourceBalance:
        record.reconciliation.sourceBalance.toFixed(2),
      currency: record.tradingAccount.currency,
    })),
  };

  const directory = path.resolve(
    "scripts/migration/reports"
  );

  await mkdir(directory, {
    recursive: true,
    mode: 0o700,
  });

  const manifestPath = path.join(
    directory,
    "migration-manifest.json"
  );

  await writeFile(
    manifestPath,
    JSON.stringify(manifest, null, 2),
    {
      encoding: "utf-8",
      mode: 0o600,
      flag: "wx",
    }
  );

  console.table({
    preparedUsers: prepared.length,
    preparedCustomers: prepared.length,
    preparedAccounts: prepared.length,
    uniqueSids: new Set(
      prepared.map((r) => r.customer.sid)
    ).size,
  });

  console.log("\nManifest saved:", manifestPath);
  console.log("No database records were modified.");
}

main()
  .catch((error) => {
    console.error("Preparation failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await migrationPrisma.$disconnect();
  });