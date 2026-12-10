
import { z } from "zod";

// --------------------------------
// RETRIEVED DOCUMENT SOURCE
// --------------------------------

const RagSourceSchema = z.object({
  sourceId: z.string().trim().min(1),

  documentId: z.string().trim().min(1),

  chunkId: z.string().trim().min(1),

  title: z.string().trim().min(1),

  // Category may be unavailable for some
  // approved document chunks.
  category: z.string().nullable().optional(),

  // Preserve the actual document version.
  // Do not invent a version if it is missing.
  version: z.union([
    z.string().trim().min(1),
    z.number().finite(),
  ]),

  // Some chunks have no page metadata.
  // Do not assign an artificial page number.
  pageNumber: z
    .number()
    .int()
    .positive()
    .nullable()
    .optional(),

  sectionTitle: z
    .string()
    .nullable()
    .optional(),

  sourceUrl: z
    .string()
    .nullable()
    .optional(),

  similarity: z
    .number()
    .finite()
    .nullable()
    .optional(),

  // Evidence must contain actual text.
  content: z
    .string()
    .trim()
    .min(1),
});

// --------------------------------
// RAG TOOL RESPONSE
// --------------------------------

const RagEvidenceSchema = z.discriminatedUnion(
  "status",
  [
    z.object({
      status: z.literal(
        "KNOWLEDGE_FOUND"
      ),

      question: z
        .string()
        .trim()
        .min(3),

      resultCount: z
        .number()
        .int()
        .positive(),

      sources: z
        .array(RagSourceSchema)
        .min(1),
    }),

    z.object({
      status: z.literal(
        "NO_APPROVED_KNOWLEDGE"
      ),

      question: z
        .string()
        .trim()
        .min(3),

      resultCount: z.literal(0),

      message: z
        .string()
        .trim()
        .min(1),

      sources: z
        .array(RagSourceSchema)
        .length(0),
    }),
  ]
);

export type RagEvidence = z.infer<
  typeof RagEvidenceSchema
>;

// --------------------------------
// VALIDATION RESULT
// --------------------------------

export type RagEvidenceValidation =
  | {
      valid: true;
      evidence: RagEvidence;
    }
  | {
      valid: false;
      reason: string;
    };

// --------------------------------
// DEVELOPMENT VALIDATION LOGGING
// --------------------------------

function logRagValidationFailure(
  reason: string,
  details?: unknown
): void {
  if (
    process.env.NODE_ENV !==
    "development"
  ) {
    return;
  }

  console.warn(
    "[RAG Evidence Debug]",
    {
      reason,
      details,
    }
  );
}

// --------------------------------
// VALIDATE RAG EVIDENCE
// --------------------------------

export function validateRagEvidence(
  result: unknown
): RagEvidenceValidation {
  const parsed =
    RagEvidenceSchema.safeParse(
      result
    );

  // --------------------------------
  // SCHEMA VALIDATION
  // --------------------------------

  if (!parsed.success) {
    // Only log the path, error code and
    // message. Never log entire document
    // contents or customer information.
    const issues =
      parsed.error.issues.map(
        (issue) => ({
          path: issue.path.join("."),
          code: issue.code,
          message: issue.message,
        })
      );

    logRagValidationFailure(
      "INVALID_RAG_EVIDENCE",
      issues
    );

    return {
      valid: false,
      reason:
        "INVALID_RAG_EVIDENCE",
    };
  }

  const evidence = parsed.data;

  // --------------------------------
  // CHECK RESULT COUNT
  // --------------------------------

  if (
    evidence.resultCount !==
    evidence.sources.length
  ) {
    logRagValidationFailure(
      "INCONSISTENT_RAG_EVIDENCE",
      {
        resultCount:
          evidence.resultCount,

        sourceCount:
          evidence.sources.length,
      }
    );

    return {
      valid: false,
      reason:
        "INCONSISTENT_RAG_EVIDENCE",
    };
  }

  // --------------------------------
  // VALIDATE RETRIEVED SOURCES
  // --------------------------------

  if (
    evidence.status ===
    "KNOWLEDGE_FOUND"
  ) {
    const chunkIds =
      evidence.sources.map(
        (source) =>
          source.chunkId
      );

    // Reject duplicate retrieved chunks.
    if (
      new Set(chunkIds).size !==
      chunkIds.length
    ) {
      logRagValidationFailure(
        "DUPLICATE_RAG_SOURCES",
        {
          resultCount:
            evidence.resultCount,
        }
      );

      return {
        valid: false,
        reason:
          "DUPLICATE_RAG_SOURCES",
      };
    }

    // Source IDs must also be unique
    // because they are used to refer
    // to evidence within an agent run.
    const sourceIds =
      evidence.sources.map(
        (source) =>
          source.sourceId
      );

    if (
      new Set(sourceIds).size !==
      sourceIds.length
    ) {
      logRagValidationFailure(
        "DUPLICATE_RAG_SOURCE_IDS"
      );

      return {
        valid: false,
        reason:
          "DUPLICATE_RAG_SOURCE_IDS",
      };
    }
  }

  // --------------------------------
  // VERIFIED STRUCTURE
  // --------------------------------

  return {
    valid: true,
    evidence,
  };
}
