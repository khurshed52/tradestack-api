import { z } from "zod";

export const legacyCustomerSchema = z.object({
  customer_id: z.string().regex(/^OLD-\d+$/),

  first_name: z.string().trim().min(1),

  last_name: z.string().trim().min(1),

  email: z.string().trim().email().toLowerCase(),

  nationality: z.string().regex(/^[A-Z]{2}$/),

  phone: z.string().regex(/^\+[1-9]\d{7,14}$/),

  account_no: z.string().trim().min(1),

  platform: z.enum(["MT4", "MT5"]),

  currency: z.literal("USD"),

  balance: z.string().regex(/^\d{1,16}(\.\d{1,2})?$/),

  kyc_status: z.enum([
    "PENDING",
    "VERIFIED",
    "REJECTED",
  ]),

  registered_at: z.string().refine(
    (value) => !Number.isNaN(Date.parse(value)),
    "Invalid registration date"
  ),
});

export type ValidatedLegacyCustomer = z.infer<
  typeof legacyCustomerSchema
>;