import { migrationPrisma } from "./migration-client";
import { extractCustomers } from "./extract";
import { legacyCustomerSchema } from "./validate";
import { transformCustomer } from "./transform";
import { detectDuplicates } from "./detect-duplicates";
import { generatePasswordHash } from "./generate-password";
import { readManifest } from "./read-manifest";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { getSourceChecksum } from "./checksum";
class RollbackTestError extends Error {}

async function main() {
  const rollbackTest = process.argv.includes(
    "--rollback-test"
  );

  const commit = process.argv.includes("--commit");

  if (rollbackTest === commit) {
    throw new Error(
      "Specify exactly one: --rollback-test or --commit"
    );
  }

  console.log(
    rollbackTest
      ? "Starting rollback test..."
      : "Starting actual migration..."
  );

  // 1. Verify database destination.
  const [target] = await migrationPrisma.$queryRaw<
    { database: string }[]
  >`SELECT current_database() AS database`;

  if (target?.database !== "trading_restore_test") {
    throw new Error("Unexpected migration database");
  }

  // 2. Read prepared manifest.
  const manifest = await readManifest();

  const expectedChecksum = (
  await readFile(
    path.resolve(
      "scripts/migration/reports/source-checksum.txt"
    ),
    "utf-8"
  )
).trim();

const actualChecksum = await getSourceChecksum();

if (expectedChecksum !== actualChecksum) {
  throw new Error(
    "Migration blocked: source CSV has changed"
  );
}

console.log("Source checksum verified.");

  // 3. Extract and validate CSV.
  const extracted = await extractCustomers();

  const customers = extracted.map((record) =>
    transformCustomer(
      legacyCustomerSchema.parse(record)
    )
  );

  if (customers.length !== manifest.totalCustomers) {
    throw new Error("Customer count mismatch");
  }

  const mappings = new Map(
    manifest.mappings.map((mapping) => [
      mapping.legacyId,
      mapping,
    ])
  );

  // 4. Restore prepared numeric SIDs.
  const records = customers.map((record) => {
    const mapping = mappings.get(record.legacyId);

    if (!mapping) {
      throw new Error(
        `Missing mapping: ${record.legacyId}`
      );
    }

    if (
      mapping.accountNumber !==
        record.tradingAccount.accountNumber ||
      mapping.currency !==
        record.tradingAccount.currency ||
      mapping.sourceBalance !==
        record.reconciliation.sourceBalance.toFixed(2)
    ) {
      throw new Error(
        `Source data mismatch: ${record.legacyId}`
      );
    }

    return {
      ...record,
      mapping,
      customer: {
        ...record.customer,
        sid: mapping.sid,
      },
    };
  });

  // 5. Recheck duplicates using actual numeric SIDs.
  const conflicts = await detectDuplicates(records);

  if (conflicts.length > 0) {
    console.table(conflicts);

    throw new Error("Migration conflicts detected");
  }

  // 6. Prepare password hashes outside transaction.
  const prepared:any = [];

  for (const [index, record] of records.entries()) {
    const passwordHash = await generatePasswordHash();

    prepared.push({
      user: {
        ...record.user,
        id: record.mapping.userId,
        passwordHash,
      },

      customer: {
        ...record.customer,
        id: record.mapping.customerId,
        userId: record.mapping.userId,
      },

      tradingAccount: {
        ...record.tradingAccount,
        id: record.mapping.tradingAccountId,
        customerId: record.mapping.customerId,
      },
    });

    if ((index + 1) % 10 === 0) {
      console.log(
        `Prepared ${index + 1}/${records.length}`
      );
    }
  }

  // 7. Start atomic database transaction.
  console.log("\nOpening database transaction...");

  try {
    const result = await migrationPrisma.$transaction(
      async (tx) => {
        const users = await tx.user.createMany({
          data: prepared.map((record:any) => record.user),
        });

        console.log("Inserted users:", users.count);

        const customers = await tx.customer.createMany({
          data: prepared.map(
            (record:any) => record.customer
          ),
        });

        console.log(
          "Inserted customers:",
          customers.count
        );

        const accounts =
          await tx.tradingAccount.createMany({
            data: prepared.map(
              (record:any) => record.tradingAccount
            ),
          });

        console.log(
          "Inserted accounts:",
          accounts.count
        );

        if (
          users.count !== prepared.length ||
          customers.count !== prepared.length ||
          accounts.count !== prepared.length
        ) {
          throw new Error("Inserted record count mismatch");
        }

        // Intentionally fail to test atomic rollback.
        if (rollbackTest) {
          throw new RollbackTestError(
            "Intentional rollback test"
          );
        }

        return {
          users: users.count,
          customers: customers.count,
          accounts: accounts.count,
        };
      },
      {
        maxWait: 10000,
        timeout: 30000,
      }
    );

    console.log("\nTransaction committed successfully");

    console.table(result);
  } catch (error) {
    if (error instanceof RollbackTestError) {
      console.log(
        "\nIntentional rollback completed successfully."
      );
    } else {
      throw error;
    }
  }
}

main()
  .catch((error) => {
    console.error("Migration failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await migrationPrisma.$disconnect();
  });