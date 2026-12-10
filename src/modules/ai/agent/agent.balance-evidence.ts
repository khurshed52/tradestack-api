
import { z } from "zod";

// --------------------------------
// ACCOUNT BALANCE EVIDENCE
// --------------------------------

const BalanceAccountSchema = z
  .object({
    accountNumberMasked: z
      .string()
      .regex(/^\*{4}.{4}$/),

    platform: z.string().min(1),

    currency: z.string().min(1),

    status: z.string().min(1),

    // Accept decimal values as strings
    // or finite numbers.
    balance: z.union([
      z.string().regex(/^-?\d+(\.\d+)?$/),
      z.number().finite(),
    ]),

    availableBalance: z.union([
      z.string().regex(/^-?\d+(\.\d+)?$/),
      z.number().finite(),
    ]),
  })
  .strict();

// --------------------------------
// BALANCE TOOL RESULT
// --------------------------------

const BalanceEvidenceSchema = z
  .object({
    accountCount: z.number()
      .int()
      .nonnegative(),

    accounts: z.array(
      BalanceAccountSchema
    ),
  })
  .strict();

export type BalanceEvidence = z.infer<
  typeof BalanceEvidenceSchema
>;

// --------------------------------
// VALIDATE BALANCE EVIDENCE
// --------------------------------

export function validateBalanceEvidence(
  result: unknown
):
  | {
      valid: true;
      evidence: BalanceEvidence;
    }
  | {
      valid: false;
      reason: string;
    } {
  const parsed =
    BalanceEvidenceSchema.safeParse(result);

  if (!parsed.success) {
    return {
      valid: false,
      reason: "INVALID_BALANCE_EVIDENCE",
    };
  }

  const evidence = parsed.data;

  if (
    evidence.accountCount !==
    evidence.accounts.length
  ) {
    return {
      valid: false,
      reason: "INCONSISTENT_BALANCE_ACCOUNT_COUNT",
    };
  }

  return {
    valid: true,
    evidence,
  };
}
