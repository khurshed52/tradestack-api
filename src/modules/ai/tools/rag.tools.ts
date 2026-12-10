
import type {
  FunctionDeclaration,
} from "@google/genai";

import { z } from "zod";

import {
  searchKnowledge,
} from "../rag/retrieval.service.js";

// --------------------------------
// ARGUMENT VALIDATION
// --------------------------------

export const platformKnowledgeArgsSchema =
  z.object({
    question: z
      .string()
      .trim()
      .min(3)
      .max(1000),
  }).strict();

// --------------------------------
// GEMINI TOOL DECLARATION
// --------------------------------

export const ragTools:
  FunctionDeclaration[] = [
    {
      name:
        "search_platform_knowledge",

      description:
        "Search approved TradePro platform documentation " +
        "for KYC procedures, identity verification guidance, " +
        "deposits, withdrawals, transfers, account management, " +
        "and support policies. " +
        "Use this tool for questions about TradePro procedures " +
        "or documented policies. " +
        "Do not use it to retrieve live customer balances, " +
        "transaction statuses, or current market prices. " +
        "Only approved, published, public knowledge is searched.",

      parametersJsonSchema: {
        type: "object",

        properties: {
          question: {
            type: "string",

            description:
              "A focused question about TradePro documentation. " +
              "Preserve the customer's original intent.",
          },
        },

        required: [
          "question",
        ],

        additionalProperties:
          false,
      },
    },
  ];

// --------------------------------
// TOOL EXECUTION
// --------------------------------

export async function executePlatformKnowledge(
  args: z.output<
    typeof platformKnowledgeArgsSchema
  >,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();

  // --------------------------------
  // SEARCH APPROVED KNOWLEDGE
  // --------------------------------

  const results = await searchKnowledge(
    {
      question: args.question,
      limit: 10,
    },
    signal,
  );

  signal?.throwIfAborted();

  // --------------------------------
  // NO APPROVED KNOWLEDGE
  // --------------------------------

 
if (results.length === 0) {
  return {
    status: "NO_APPROVED_KNOWLEDGE" as const,
    question: args.question,
    resultCount: 0,
    message:
      "No approved TradePro documentation was retrieved. " +
      "Do not invent an answer or infer policies from " +
      "unrelated information.",
    sources: [],
  };
}


  // --------------------------------
  // BUILD EVIDENCE SOURCES
  // --------------------------------

  const sources = results.map(
    (result, index) => {
      // Optional metadata may not exist
      // for every retrieved chunk.
      //
      // Keep missing page numbers as null
      // rather than fabricating page 1.
      const pageNumber =
        typeof result.pageNumber ===
          "number" &&
        Number.isInteger(
          result.pageNumber
        ) &&
        result.pageNumber > 0
          ? result.pageNumber
          : null;

      // Invalid similarity metrics are
      // treated as missing metadata.
      const similarity =
        typeof result.similarity ===
          "number" &&
        Number.isFinite(
          result.similarity
        )
          ? result.similarity
          : null;

      return {
        sourceId:
          `S${index + 1}`,

        documentId:
          result.documentId,

        chunkId:
          result.chunkId,

        title:
          result.title,

        category:
          result.category ?? null,

        version:
          result.version,

        pageNumber,

        sectionTitle:
          result.sectionTitle ??
          null,

        sourceUrl:
          result.sourceUrl ??
          null,

        similarity,

        content:
          result.content,
      };
    }
  );

  // --------------------------------
  // DEVELOPMENT DIAGNOSTICS
  // --------------------------------

  if (
    process.env.NODE_ENV ===
    "development"
  ) {
    console.log(
      "[RAG Tool Debug]",
      {
        status:
          "KNOWLEDGE_FOUND",

        resultCount:
          sources.length,

        // Log only metadata availability,
        // never full document text.
        missingPageNumbers:
          sources.filter(
            (source) =>
              source.pageNumber ===
              null
          ).length,

        missingCategories:
          sources.filter(
            (source) =>
              source.category ===
              null
          ).length,

        missingVersions:
          sources.filter(
            (source) =>
              source.version ==
              null
          ).length,

        emptyContentCount:
          sources.filter(
            (source) =>
              typeof source.content !==
                "string" ||
              !source.content.trim()
          ).length,
      }
    );
  }

  // --------------------------------
  // RETURN RAG EVIDENCE
  // --------------------------------

  return {
  status: "KNOWLEDGE_FOUND" as const,
  question: args.question,
  resultCount: sources.length,
  sources,
};
}
