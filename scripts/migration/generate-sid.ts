import { randomInt } from "node:crypto";
import { migrationPrisma } from "./migration-client";

export async function createSidGenerator() {
  const customers = await migrationPrisma.customer.findMany({
    select: {
      sid: true,
    },
  });

  const usedSids = new Set(
    customers.map((customer) => customer.sid)
  );

  return function generateSid(): string {
    for (let attempt = 0; attempt < 100; attempt++) {
      const sid = randomInt(
        100000,
        1000000
      ).toString();

      if (!usedSids.has(sid)) {
        usedSids.add(sid);

        return sid;
      }
    }

    throw new Error("CUSTOMER_SID_GENERATION_FAILED");
  };
}