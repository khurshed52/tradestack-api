import dotenv from "dotenv";
import { readFile, writeFile } from "node:fs/promises";
import { randomUUID, randomInt } from "node:crypto";
import { parse } from "csv-parse/sync";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  PrismaClient,
  Prisma,
} from "../../src/generated/prisma/client";

import { legacyCustomerSchema } from "./validate";
import { transformCustomer } from "./transform";
import { generatePasswordHash } from "./generate-password";

// 1. Dedicated production connection.
const env = dotenv.config({
  path: ".env.migration.production",
});

const connectionString =
  env.parsed?.MIGRATION_DATABASE_URL;

if (!connectionString) {
  throw new Error("Production database URL missing");
}

const url = new URL(connectionString);

const expectedHost =
  "ep-divine-truth-zad70y3e.c-2.eu-west-2.aws.neon.tech";

if (
  url.protocol !== "postgresql:" ||
  url.hostname !== expectedHost ||
  url.pathname !== "/neondb" ||
  !["require", "verify-full"].includes(
    url.searchParams.get("sslmode") ?? ""
  )
) {
  throw new Error("Unexpected production database URL");
}

const adapter = new PrismaPg({ connectionString });
const prisma = new PrismaClient({ adapter });

type PreparedCustomer = {
  legacyId: string;
  user: Prisma.UserCreateManyInput & {
    id: string;
  };
  customer: Prisma.CustomerCreateManyInput & {
    id: string;
  };
  tradingAccount: Prisma.TradingAccountCreateManyInput & {
    id: string;
  };
};

async function main() {
  if (!process.argv.includes("--commit-production")) {
    throw new Error(
      "Explicit --commit-production flag required"
    );
  }

  // 2. Verify destination.
  const [target] = await prisma.$queryRaw<
    { database: string }[]
  >`SELECT current_database() AS database`;

  if (target?.database !== "neondb") {
    throw new Error("Unexpected database");
  }

  console.log("Connected to production:", target.database);

  // 3. Extract and validate CSV.
  const content = await readFile(
    "scripts/migration/data/production_customer_101.csv",
    "utf-8"
  );

  const raw = parse(content, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true,
  }) as unknown[];

  const customers = raw.map((row) =>
    transformCustomer(legacyCustomerSchema.parse(row))
  );

  if (customers.length !== 1) {
    throw new Error("Exactly 1 customer required");
  }

  // Only allow the intended test customer.
  for (const record of customers) {
    if (
      record.legacyId !== "OLD-101" ||
      record.user.email !==
        "khurshedkhan52+20@gmail.com" ||
      record.tradingAccount.accountNumber !==
        "LEGACY-000101"
    ) {
      throw new Error("Unexpected migration customer");
    }
  }

  // 4. Detect duplicates within CSV.
  const uniqueFields = {
    legacyIds: customers.map((r) => r.legacyId),
    emails: customers.map((r) => r.user.email),
    phones: customers.map(
      (r) => r.customer.phoneNumber
    ),
    accounts: customers.map(
      (r) => r.tradingAccount.accountNumber
    ),
  };

  for (const [field, values] of Object.entries(uniqueFields)) {
    if (new Set(values).size !== values.length) {
      throw new Error(`Duplicate CSV field: ${field}`);
    }
  }

  // 5. Check existing production records.
  const existingUsers = await prisma.user.findMany({
    where: {
      email: {
        in: uniqueFields.emails,
        mode: "insensitive",
      },
    },
    select: { id: true },
  });

  const existingCustomers =
    await prisma.customer.findMany({
      where: {
        OR: [
          {
            email: {
              in: uniqueFields.emails,
              mode: "insensitive",
            },
          },
          {
            phoneNumber: {
              in: uniqueFields.phones,
            },
          },
        ],
      },
      select: { id: true },
    });

  const existingAccounts =
    await prisma.tradingAccount.findMany({
      where: {
        accountNumber: {
          in: uniqueFields.accounts,
        },
      },
      select: { id: true },
    });

  if (
    existingUsers.length ||
    existingCustomers.length ||
    existingAccounts.length
  ) {
    throw new Error(
      "Production conflicts detected. Migration stopped."
    );
  }

  // 6. Prepare fresh production identifiers.
  const existingSids = await prisma.customer.findMany({
    select: { sid: true },
  });

  const usedSids = new Set(
    existingSids.map((record) => record.sid)
  );

  function generateSid() {
    for (let i = 0; i < 100; i++) {
      const sid = randomInt(100000, 1000000).toString();

      if (!usedSids.has(sid)) {
        usedSids.add(sid);
        return sid;
      }
    }

    throw new Error("Unable to generate unique SID");
  }

  const prepared: PreparedCustomer[] = [];

  for (const record of customers) {
    const userId = randomUUID();
    const customerId = randomUUID();
    const accountId = randomUUID();

    prepared.push({
      legacyId: record.legacyId,

      user: {
        ...record.user,
        id: userId,
        passwordHash: await generatePasswordHash(),
        isActive: false,
      },

      customer: {
        ...record.customer,
        id: customerId,
        userId,
        sid: generateSid(),
        isActive: false,
        consentAccepted: false,
        status: "REGISTERED",
      },

      tradingAccount: {
        ...record.tradingAccount,
        id: accountId,
        customerId,
        balance: new Prisma.Decimal(0),
        reservedBalance: new Prisma.Decimal(0),
        status: "SUSPENDED",
      },
    });
  }

  const migrationId = randomUUID();

  const mappings = prepared.map((record) => ({
    legacyId: record.legacyId,
    userId: record.user.id,
    customerId: record.customer.id,
    sid: record.customer.sid,
    tradingAccountId: record.tradingAccount.id,
    accountNumber: record.tradingAccount.accountNumber,
  }));

  const reportPath =
    `scripts/migration/reports/production-${migrationId}.json`;

  // Save identifiers before committing.
  const manifest = {
    migrationId,
    database: target.database,
    host: expectedHost,
    status: "PREPARED",
    preparedAt: new Date().toISOString(),
    mappings,
  };

  await writeFile(
    reportPath,
    JSON.stringify(manifest, null, 2),
    {
      mode: 0o600,
      flag: "wx",
    }
  );

  // 7. Execute atomic production migration.
  const result = await prisma.$transaction(
    async (tx) => {
      const users = await tx.user.createMany({
        data: prepared.map((r) => r.user),
      });

      const customers = await tx.customer.createMany({
        data: prepared.map((r) => r.customer),
      });

      const accounts = await tx.tradingAccount.createMany({
        data: prepared.map((r) => r.tradingAccount),
      });

      if (
        users.count !== prepared.length ||
        customers.count !== prepared.length ||
        accounts.count !== prepared.length
      ) {
        throw new Error("Migration count mismatch");
      }

      return {
        users: users.count,
        customers: customers.count,
        accounts: accounts.count,
      };
    },
    {
      isolationLevel:
        Prisma.TransactionIsolationLevel.Serializable,
      maxWait: 15000,
      timeout: 30000,
    }
  );

  // 8. Save final report.
  await writeFile(
    reportPath,
    JSON.stringify(
      {
        ...manifest,
        status: "COMPLETED",
        completedAt: new Date().toISOString(),
        ...result,
        importedBalance: "0.00",
        financialTransactionsCreated: 0,
      },
      null,
      2
    ),
    {
      mode: 0o600,
    }
  );

  console.log("Production migration completed.");

  console.table(result);

  console.log("Report saved:", reportPath);
}

main()
  .catch((error) => {
    console.error(
      "Migration failed:",
      error instanceof Error ? error.message : error
    );

    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });