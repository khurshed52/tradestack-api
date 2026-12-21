import { writeFile } from "node:fs/promises";
import path from "node:path";
import { getSourceChecksum } from "./checksum";

async function main() {
  const checksum = await getSourceChecksum();

  const filePath = path.resolve(
    "scripts/migration/reports/source-checksum.txt"
  );

  await writeFile(filePath, checksum, {
    encoding: "utf-8",
    mode: 0o600,
    flag: "wx",
  });

  console.log("SHA-256:", checksum);
  console.log("Source checksum saved successfully.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});