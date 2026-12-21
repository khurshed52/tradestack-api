import { migrationPrisma } from "./migration-client";

async function main() {
  const database = await migrationPrisma.$queryRaw<
    { database: string }[]
  >`SELECT current_database() AS database`;

  if (database[0]?.database !== "trading_restore_test") {
    throw new Error("Unexpected target database");
  }

  console.log("Connected database:", database[0].database);

  const users = await migrationPrisma.user.count();
  const customers = await migrationPrisma.customer.count();
  const accounts = await migrationPrisma.tradingAccount.count();
  const transactions = await migrationPrisma.fundTransaction.count();

  console.table({
    users,
    customers,
    accounts,
    transactions,
  });
}

main()
  .catch((error) => {
    console.error("Connection failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await migrationPrisma.$disconnect();
  });