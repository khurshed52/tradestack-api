import { migrationPrisma } from "./migration-client";
import { transformCustomer } from "./transform";

type TransformedCustomer = ReturnType<
  typeof transformCustomer
>;

export interface MigrationConflict {
  legacyId: string;
  field: string;
  value: string;
  source: "CSV" | "DATABASE";
}

export async function detectDuplicates(
  customers: TransformedCustomer[]
): Promise<MigrationConflict[]> {
  const conflicts: MigrationConflict[] = [];

  // Track values appearing inside the CSV.
  const seen = new Map<string, number>();

  function getFields(record: TransformedCustomer) {
    return {
      legacyId: record.legacyId,
      email: record.user.email,
      phone: record.customer.phoneNumber,
      sid: record.customer.sid,
      accountNumber: record.tradingAccount.accountNumber,
    };
  }

  // Phase 1: Count occurrences inside CSV.
  for (const record of customers) {
    for (const [field, value] of Object.entries(
      getFields(record)
    )) {
      const key = `${field}:${value}`;

      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
  }

  // Phase 2: Report all conflicting CSV records.
  for (const record of customers) {
    for (const [field, value] of Object.entries(
      getFields(record)
    )) {
      const key = `${field}:${value}`;

      if ((seen.get(key) ?? 0) > 1) {
        conflicts.push({
          legacyId: record.legacyId,
          field,
          value,
          source: "CSV",
        });
      }
    }
  }

  const emails = customers.map((c) => c.user.email);

  const phones = customers.map(
    (c) => c.customer.phoneNumber
  );

  const sids = customers.map((c) => c.customer.sid);

  const accountNumbers = customers.map(
    (c) => c.tradingAccount.accountNumber
  );

  // Phase 3: Search existing database records.
  const [users, existingCustomers, accounts] =
    await Promise.all([
      migrationPrisma.user.findMany({
        where: {
          OR: emails.map((email) => ({
            email: {
              equals: email,
              mode: "insensitive",
            },
          })),
        },
        select: {
          email: true,
        },
      }),

      migrationPrisma.customer.findMany({
        where: {
          OR: [
            ...emails.map((email) => ({
              email: {
                equals: email,
                mode: "insensitive" as const,
              },
            })),
            { phoneNumber: { in: phones } },
            { sid: { in: sids } },
          ],
        },
        select: {
          email: true,
          phoneNumber: true,
          sid: true,
        },
      }),

      migrationPrisma.tradingAccount.findMany({
        where: {
          accountNumber: {
            in: accountNumbers,
          },
        },
        select: {
          accountNumber: true,
        },
      }),
    ]);

  // Convert existing values into Sets.
  const existingEmails = new Set([
    ...users.map((u) => u.email.toLowerCase()),
    ...existingCustomers.map(
      (c) => c.email.toLowerCase()
    ),
  ]);

  const existingPhones = new Set(
    existingCustomers.map((c) => c.phoneNumber)
  );

  const existingSids = new Set(
    existingCustomers.map((c) => c.sid)
  );

  const existingAccounts = new Set(
    accounts.map((a) => a.accountNumber)
  );

  // Phase 4: Compare CSV against database.
  for (const record of customers) {
    const checks = [
      {
        field: "email",
        value: record.user.email,
        exists: existingEmails.has(record.user.email),
      },
      {
        field: "phone",
        value: record.customer.phoneNumber,
        exists: existingPhones.has(
          record.customer.phoneNumber
        ),
      },
      {
        field: "sid",
        value: record.customer.sid,
        exists: existingSids.has(record.customer.sid),
      },
      {
        field: "accountNumber",
        value: record.tradingAccount.accountNumber,
        exists: existingAccounts.has(
          record.tradingAccount.accountNumber
        ),
      },
    ];

    for (const check of checks) {
      if (check.exists) {
        conflicts.push({
          legacyId: record.legacyId,
          field: check.field,
          value: check.value,
          source: "DATABASE",
        });
      }
    }
  }

  return conflicts;
}