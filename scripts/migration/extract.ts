import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "csv-parse/sync";

export interface LegacyCustomer {
  customer_id: string;
  first_name: string;
  last_name: string;
  email: string;
  nationality: string;
  phone: string;
  account_no: string;
  platform: string;
  currency: string;
  balance: string;
  kyc_status: string;
  registered_at: string;
}

export async function extractCustomers(): Promise<LegacyCustomer[]> {
  const filePath = path.resolve(
    "scripts/migration/data/legacy_customers.csv"
  );

  const content = await readFile(filePath, "utf-8");

  const customers: LegacyCustomer[] = parse(content, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true,
  });

  return customers;
}