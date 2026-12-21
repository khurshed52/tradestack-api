import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";

import { Prisma } from "../../src/generated/prisma/client";

import { migrationPrisma } from "./migration-client";
import { extractCustomers } from "./extract";
import { legacyCustomerSchema } from "./validate";
import { transformCustomer } from "./transform";
import { detectDuplicates } from "./detect-duplicates";

async function main() {
  console.log("Starting migration dry run...");

  // 1. Verify target database.
  const [target] = await migrationPrisma.$queryRaw<
    { database: string }[]
  >`SELECT current_database() AS database`;

  if (target?.database !== "trading_restore_test") {
    throw new Error("Unexpected migration database");
  }

  // 2. Extract source data.
  const extracted = await extractCustomers();

  // 3. Validate and transform.
  const valid = [];
  const invalid = [];

  for (const [index, record] of extracted.entries()) {
    const result = legacyCustomerSchema.safeParse(record);

    if (!result.success) {
      invalid.push({
        row: index + 2,
        legacyId: record.customer_id,
        errors: result.error.issues,
      });

      continue;
    }

    valid.push(transformCustomer(result.data));
  }

  // 4. Detect duplicates.
  const conflicts = await detectDuplicates(valid);

  const conflictingIds = new Set(
    conflicts.map((c) => c.legacyId)
  );

  const eligible = valid.filter(
    (c) => !conflictingIds.has(c.legacyId)
  );

  // 5. Calculate eligible source balances.
  const sourceBalance = eligible.reduce(
    (total, customer) =>
      total.plus(customer.reconciliation.sourceBalance),
    new Prisma.Decimal(0)
  );

  // 6. Capture existing database counts.
  const before = {
    users: await migrationPrisma.user.count(),
    customers: await migrationPrisma.customer.count(),
    accounts: await migrationPrisma.tradingAccount.count(),
    transactions:
      await migrationPrisma.fundTransaction.count(),
  };

  // 7. Block migration if any problems exist.
  const ready =
    extracted.length > 0 &&
    invalid.length === 0 &&
    conflicts.length === 0;

  const plannedCount = ready ? eligible.length : 0;

  // 8. Generate migration report.
  const report = {
    mode: "DRY_RUN",
    status: ready ? "READY" : "BLOCKED",
    database: target.database,
    generatedAt: new Date().toISOString(),

    summary: {
      extracted: extracted.length,
      valid: valid.length,
      invalid: invalid.length,
      conflicts: conflicts.length,
      eligible: eligible.length,
    },

    plannedInserts: {
      users: plannedCount,
      customers: plannedCount,
      tradingAccounts: plannedCount,
      fundTransactions: 0,
    },

    financialSummary: {
      currency: "USD",
      eligibleSourceBalance: sourceBalance.toFixed(2),
      plannedImportedBalance: "0.00",
      reconciliationRequired: true,
    },

    before,

    projectedAfter: {
      users: before.users + plannedCount,
      customers: before.customers + plannedCount,
      accounts: before.accounts + plannedCount,
      transactions: before.transactions,
    },

    invalidRecords: invalid,
    duplicateConflicts: conflicts,
  };

  // 9. Save report to local filesystem.
  const reportDirectory = path.resolve(
    "scripts/migration/reports"
  );

  await mkdir(reportDirectory, { recursive: true });

  const timestamp = new Date()
    .toISOString()
    .replace(/[:.]/g, "-");

  const reportPath = path.join(
    reportDirectory,
    `dry-run-${timestamp}.json`
  );

  await writeFile(
    reportPath,
    JSON.stringify(report, null, 2),
    { encoding: "utf-8", mode: 0o600 }
  );

  console.log(JSON.stringify(report, null, 2));

  console.log("\nReport saved:", reportPath);
  console.log("No database records were modified.");

  if (!ready) {
    process.exitCode = 1;
  }
}

main()
  .catch((error) => {
    console.error("Dry run failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await migrationPrisma.$disconnect();
  });