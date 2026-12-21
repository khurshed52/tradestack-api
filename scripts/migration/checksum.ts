import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

export async function getSourceChecksum() {
  const filePath = path.resolve(
    "scripts/migration/data/legacy_customers.csv"
  );

  const content = await readFile(filePath);

  return createHash("sha256")
    .update(content)
    .digest("hex");
}