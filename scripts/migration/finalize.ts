import { writeFile } from "node:fs/promises";
import { Prisma } from "../../src/generated/prisma/client";
import { migrationPrisma } from "./migration-client";
import { readManifest } from "./read-manifest";

async function main() {
  const manifest = await readManifest();

  const result = await migrationPrisma.$transaction(
    async (tx) => {
      const [target] = await tx.$queryRaw<
        { database: string }[]
      >`SELECT current_database() AS database`;

      if (target?.database !== "trading_restore_test") {
        throw new Error("Unexpected database");
      }

      let sourceTotal = new Prisma.Decimal(0);
      let destinationTotal = new Prisma.Decimal(0);

      let updated = 0;
      let alreadyApplied = 0;

      const reconciliation = [];

      for (const mapping of manifest.mappings) {
        const account = await tx.tradingAccount.findUnique({
          where: {
            id: mapping.tradingAccountId,
          },
          include: {
            customer: {
              include: {
                user: true,
              },
            },
          },
        });

        if (!account) {
          throw new Error(
            `Account missing: ${mapping.legacyId}`
          );
        }

        // Verify identity and account safety.
        if (
          account.customerId !== mapping.customerId ||
          account.customer.userId !== mapping.userId ||
          account.customer.sid !== mapping.sid ||
          account.accountNumber !== mapping.accountNumber ||
          account.currency !== mapping.currency ||
          account.customer.isActive ||
          account.customer.user.isActive ||
          account.status !== "SUSPENDED" ||
          !account.reservedBalance.isZero()
        ) {
          throw new Error(
            `Account verification failed: ${mapping.legacyId}`
          );
        }

        const sourceBalance = new Prisma.Decimal(
          mapping.sourceBalance
        );

        sourceTotal = sourceTotal.plus(sourceBalance);

        // Idempotent opening balance application.
        if (account.balance.equals(sourceBalance)) {
          alreadyApplied++;
        } else if (account.balance.isZero()) {
          const changed = await tx.tradingAccount.updateMany({
            where: {
              id: account.id,
              balance: new Prisma.Decimal(0),
              reservedBalance: new Prisma.Decimal(0),
              status: "SUSPENDED",
            },
            data: {
              balance: sourceBalance,
            },
          });

          if (changed.count !== 1) {
            throw new Error("Concurrent account modification");
          }

          updated++;
        } else {
          throw new Error(
            `Unexpected balance: ${mapping.legacyId}`
          );
        }

        const verified = await tx.tradingAccount.findUniqueOrThrow({
          where: {
            id: account.id,
          },
        });

        if (!verified.balance.equals(sourceBalance)) {
          throw new Error("Balance reconciliation failed");
        }

        destinationTotal = destinationTotal.plus(
          verified.balance
        );

        reconciliation.push({
          legacyId: mapping.legacyId,
          accountNumber: mapping.accountNumber,
          sourceBalance: sourceBalance.toFixed(2),
          destinationBalance: verified.balance.toFixed(2),
          difference: sourceBalance
            .minus(verified.balance)
            .toFixed(2),
        });
      }

      const difference = sourceTotal.minus(destinationTotal);

      if (!difference.isZero()) {
        throw new Error("Financial reconciliation failed");
      }

      return {
        migrationId: manifest.migrationId,
        database: target.database,
        status: "COMPLETED",
        completedAt: new Date().toISOString(),
        verifiedCustomers: manifest.mappings.length,
        updatedAccounts: updated,
        alreadyApplied,
        sourceTotal: sourceTotal.toFixed(2),
        destinationTotal: destinationTotal.toFixed(2),
        difference: difference.toFixed(2),
        reconciliation,
      };
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      maxWait: 10000,
      timeout: 60000,
    }
  );

  await writeFile(
    "scripts/migration/reports/final-report.json",
    JSON.stringify(result, null, 2),
    {
      encoding: "utf-8",
      mode: 0o600,
    }
  );

  console.table({
    status: result.status,
    verifiedCustomers: result.verifiedCustomers,
    updatedAccounts: result.updatedAccounts,
    alreadyApplied: result.alreadyApplied,
    sourceTotal: result.sourceTotal,
    destinationTotal: result.destinationTotal,
    difference: result.difference,
  });

  console.log("Final migration report saved.");
}

main()
  .catch((error) => {
    console.error("Finalization failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await migrationPrisma.$disconnect();
  });