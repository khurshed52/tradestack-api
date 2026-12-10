
import { z } from "zod";

// --------------------------------
// TRANSACTION EVIDENCE SCHEMA
// --------------------------------

const TransactionTypeSchema = z.enum([
  "DEPOSIT",
  "WITHDRAWAL",
  "TRANSFER",
]);

const TransactionStatusSchema = z.enum([
  "PENDING",
  "COMPLETED",
  "FAILED",
  "REJECTED",
]);

const MaskedAccountSchema = z
  .string()
  .regex(/^\*{4}.{4}$/)
  .nullable();

const TransactionSchema = z
  .object({
    reference: z.string().min(1),

    type: TransactionTypeSchema,

    status: TransactionStatusSchema,

    amount: z
      .string()
      .regex(/^\d+(\.\d+)?$/),

    currency: z.string().min(1),

    accountNumberMasked:
      MaskedAccountSchema,

    sourceAccountMasked:
      MaskedAccountSchema,

    destinationAccountMasked:
      MaskedAccountSchema,

    approvalStatus:
      z.string().nullable(),

    createdAt: z.string().datetime(),

    completedAt:
      z.string().datetime().nullable(),
  })
  .strict();

// --------------------------------
// TOOL RESULT SCHEMA
// --------------------------------

const TransactionEvidenceSchema = z
  .object({
    totalMatchingTransactions:
      z.number().int().nonnegative(),

    returnedCount:
      z.number().int().nonnegative(),

    hasMore: z.boolean(),

    appliedFilters: z
      .object({
        type:
          TransactionTypeSchema.nullable(),

        status:
          TransactionStatusSchema.nullable(),
      })
      .strict(),

    transactions: z.array(
      TransactionSchema
    ).max(20),
  })
  .strict();

export type TransactionEvidence =
  z.infer<typeof TransactionEvidenceSchema>;

// --------------------------------
// VALIDATE TRANSACTION EVIDENCE
// --------------------------------

export function validateTransactionEvidence(
  result: unknown
):
  | {
      valid: true;
      evidence: TransactionEvidence;
    }
  | {
      valid: false;
      reason: string;
    } {
  const parsed =
    TransactionEvidenceSchema.safeParse(result);

  if (!parsed.success) {
    return {
      valid: false,
      reason: "INVALID_TRANSACTION_EVIDENCE",
    };
  }

  const evidence = parsed.data;

  if (
    evidence.returnedCount !==
    evidence.transactions.length
  ) {
    return {
      valid: false,
      reason: "INCONSISTENT_TRANSACTION_COUNT",
    };
  }

  if (
    evidence.totalMatchingTransactions <
    evidence.returnedCount
  ) {
    return {
      valid: false,
      reason: "INVALID_TRANSACTION_TOTAL",
    };
  }

  if (
    evidence.hasMore !==
    (evidence.totalMatchingTransactions >
      evidence.returnedCount)
  ) {
    return {
      valid: false,
      reason: "INVALID_TRANSACTION_PAGINATION",
    };
  }

  // All returned records must match
  // the authenticated service filters.

  for (const transaction of evidence.transactions) {
    const { type, status } =
      evidence.appliedFilters;

    if (
      type !== null &&
      transaction.type !== type
    ) {
      return {
        valid: false,
        reason: "TRANSACTION_TYPE_MISMATCH",
      };
    }

    if (
      status !== null &&
      transaction.status !== status
    ) {
      return {
        valid: false,
        reason: "TRANSACTION_STATUS_MISMATCH",
      };
    }
  }

  return {
    valid: true,
    evidence,
  };
}
