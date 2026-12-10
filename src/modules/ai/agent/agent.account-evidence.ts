
import { z } from "zod";

// --------------------------------
// TRADING ACCOUNT EVIDENCE
// --------------------------------

const TradingAccountSchema = z.object({
  accountNumberMasked: z
    .string()
    .regex(
      /^\*{4}.{4}$/,
      "Account number must be masked"
    ),

  platform: z.string().min(1),

  currency: z.string().min(1),

  status: z.string().min(1),
});

// --------------------------------
// ACCOUNT TOOL RESULT
// --------------------------------

const AccountEvidenceSchema = z.object({
  accountCount: z.number().int().nonnegative(),

  accounts: z.array(TradingAccountSchema),
});

export type AccountEvidence = z.infer<
  typeof AccountEvidenceSchema
>;

// --------------------------------
// VALIDATE ACCOUNT EVIDENCE
// --------------------------------

export function validateAccountEvidence(
  result: unknown
):
  | { valid: true; evidence: AccountEvidence }
  | { valid: false; reason: string } {
  const parsed =
    AccountEvidenceSchema.safeParse(result);

  if (!parsed.success) {
    return {
      valid: false,
      reason: "INVALID_ACCOUNT_EVIDENCE",
    };
  }

  const evidence = parsed.data;

  if (
    evidence.accountCount !==
    evidence.accounts.length
  ) {
    return {
      valid: false,
      reason: "INCONSISTENT_ACCOUNT_COUNT",
    };
  }

  return {
    valid: true,
    evidence,
  };
}
