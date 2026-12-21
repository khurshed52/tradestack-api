import { extractCustomers } from "./extract";

async function main() {
  console.log("Starting extraction...");

  const customers = await extractCustomers();

  console.log("Total extracted:", customers.length);

  console.log("\nFirst 3 customers:");
  console.table(customers.slice(0, 3));

  console.log("\nExtraction completed successfully");
}

main().catch((error) => {
  console.error("Extraction failed:", error);
  process.exitCode = 1;
});