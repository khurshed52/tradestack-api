
import { z } from "zod";

const KycStatusSchema = z.enum([
  "REGISTERED",
  "PROFILE_COMPLETED",
  "IDENTITY_IN_PROGRESS",
  "IDENTITY_REJECTED",
  "IDENTITY_VERIFIED",
  "COMPLETED",
  "APPROVED",
  "REJECTED",
  "CUSTOMER_PROFILE_NOT_FOUND",
]);

const KycEvidenceSchema = z.object({
  status: KycStatusSchema,
  customerExists: z.boolean(),
  profileExists: z.boolean(),
  kycProfileExists: z.boolean(),
  profileCompleted: z.boolean(),
  identityVerified: z.boolean(),
  agreementStepCompleted: z.boolean(),
  nextStep: z.string(),
  rejectionReason: z.string().nullable(),
}).strict();

export type KycEvidence = z.infer<
  typeof KycEvidenceSchema
>;

export function validateKycEvidence(
  result: unknown
):
  | { valid: true; evidence: KycEvidence }
  | { valid: false; reason: string } {
  const parsed = KycEvidenceSchema.safeParse(result);

  if (!parsed.success) {
    return {
      valid: false,
      reason: "INVALID_KYC_EVIDENCE",
    };
  }

  const evidence = parsed.data;

  if (
    evidence.status === "CUSTOMER_PROFILE_NOT_FOUND" &&
    evidence.customerExists
  ) {
    return {
      valid: false,
      reason: "INCONSISTENT_KYC_EVIDENCE",
    };
  }

  if (
    evidence.status !== "CUSTOMER_PROFILE_NOT_FOUND" &&
    !evidence.customerExists
  ) {
    return {
      valid: false,
      reason: "INCONSISTENT_KYC_EVIDENCE",
    };
  }

  return {
    valid: true,
    evidence,
  };
}


export function validateKycFinalAnswer(
  answer: string,
  evidence: KycEvidence
): boolean {
  const normalizedAnswer = answer.replace(/[*`]/g, "").toUpperCase();
  const statuses = [...KycStatusSchema.options].sort((a, b) => b.length - a.length);

  // Check every explicit personal-status claim, not just the first one.
  // Natural language is not an enum token; semantic contradictions are also
  // checked by verifyAgentAnswer against authenticated evidence before delivery.
  const claims = normalizedAnswer.matchAll(
    /\bKYC\s+(?:VERIFICATION\s+)?STATUS\s*(?:IS\b|:)\s*([^.!?\n]+)/g
  );
  for (const match of claims) {
    const claim = match[1]!.replace(/^CURRENTLY\s+/, "").trim();
    const claimedStatus = statuses.find(status => {
      const label = status.replaceAll("_", " ");
      return new RegExp(`^(?:${status}|${label})(?=$|[^A-Z_])`).test(claim);
    });
    if (claimedStatus && claimedStatus !== evidence.status) return false;
    // Still reject invented enum codes rather than treating them as prose.
    if (!claimedStatus && /^[A-Z]+_[A-Z_]+\b/.test(claim)) return false;
  }
  return true;
}
