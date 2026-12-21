import { extractCustomers } from "./extract";
import { legacyCustomerSchema } from "./validate";
import { transformCustomer } from "./transform";

async function main() {
  const customers = await extractCustomers();

  const valid = [];
  const invalid = [];

  for (const [index, customer] of customers.entries()) {
    const result = legacyCustomerSchema.safeParse(customer);

    if (!result.success) {
      invalid.push({
        row: index + 2,
        legacyId: customer.customer_id,
        errors: result.error.issues,
      });

      continue;
    }

    valid.push(transformCustomer(result.data));
  }

  console.table({
    extracted: customers.length,
    valid: valid.length,
    invalid: invalid.length,
  });

  console.log("\nFirst transformed customer:");

  console.log(JSON.stringify(valid[0], null, 2));

  if (invalid.length > 0) {
    console.log("\nValidation errors:");
    console.dir(invalid, { depth: null });
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error("Transformation failed:", error);
  process.exitCode = 1;
});