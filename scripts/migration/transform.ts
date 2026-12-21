import { Prisma } from "../../src/generated/prisma/client";

import type { ValidatedLegacyCustomer } from "./validate";

export function transformCustomer(
  customer: ValidatedLegacyCustomer
) {
  return {
    legacyId: customer.customer_id,

    user: {
      email: customer.email,
      name: `${customer.first_name} ${customer.last_name}`,
      role: "USER" as const,
      isActive: false,
      createdAt: new Date(customer.registered_at),
    },

    customer: {
      sid: `MIG-${customer.customer_id}`,
      customerFirstName: customer.first_name,
      customerLastName: customer.last_name,
      email: customer.email,
      customerNationality: customer.nationality,
      phoneNumber: customer.phone,
      status: "REGISTERED" as const,
      isActive: false,
      consentAccepted: false,
      createdAt: new Date(customer.registered_at),
    },

    tradingAccount: {
      accountNumber: customer.account_no,
      platform: customer.platform,
      currency: customer.currency,
      balance: new Prisma.Decimal("0.00"),
      reservedBalance: new Prisma.Decimal("0.00"),
      status: "SUSPENDED" as const,
    },

    reconciliation: {
      sourceBalance: new Prisma.Decimal(customer.balance),
      sourceKycStatus: customer.kyc_status,
    },
  };
}