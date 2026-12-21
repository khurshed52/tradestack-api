import { extractCustomers } from "./extract";
import { legacyCustomerSchema } from "./validate";
import { transformCustomer } from "./transform";
import { detectDuplicates } from "./detect-duplicates";
import { migrationPrisma } from "./migration-client";

async function main() {
  const extracted = await extractCustomers();

  const customers = extracted.map((record) => {
    const validated = legacyCustomerSchema.parse(record);

    return transformCustomer(validated);
  });

  const conflicts = await detectDuplicates(customers);

  const conflictingIds = new Set(
    conflicts.map((c) => c.legacyId)
  );

  console.table({
    totalCustomers: customers.length,

    csvConflicts: conflicts.filter(
      (c) => c.source === "CSV"
    ).length,

    databaseConflicts: conflicts.filter(
      (c) => c.source === "DATABASE"
    ).length,

    conflictingCustomers: conflictingIds.size,

    eligibleCustomers: customers.filter(
      (c) => !conflictingIds.has(c.legacyId)
    ).length,
  });

  if (conflicts.length > 0) {
    console.log("\nDetected conflicts:");
    console.table(conflicts);
  } else {
    console.log("\nNo duplicate records detected.");
  }
}

main()
  .catch((error) => {
    console.error("Duplicate detection failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await migrationPrisma.$disconnect();
  });