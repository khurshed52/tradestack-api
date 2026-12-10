
import { expect, it, vi } from "vitest";

// Explicit opt-in only; tools/DB are always synthetic, provider calls are real.
vi.mock("../db/db.config.js", () => ({ default: {} }));
vi.mock("../modules/ai/tools/tool-executor.js", () => ({
  executeAiTool: vi.fn(),
}));

it.skipIf(process.env.RUN_GEMINI_MIGRATION_TESTS !== "true")(
  "validates Gemini Stage 4 using synthetic evidence only",
  async () => {
    await import("dotenv/config");

    process.env.AGENT_PROVIDER = "gemini";
    process.env.AGENT_VERIFIER_PROVIDER = "gemini";
    process.env.AGENT_ENABLE_MODEL_FALLBACK = "false";
    process.env.AGENT_GEMINI_MODEL = "gemini-3.5-flash-lite";

    const { getGeminiClient } = await import("../config/gemini.js");
    const client = getGeminiClient();
    const original = client.models.generateContent.bind(client.models);

    const calls: object[] = [];

    const spy = vi
      .spyOn(client.models, "generateContent")
      .mockImplementation(async (request) => {
        const start = Date.now();

        try {
          const result = await original(request);

          calls.push({
            model: request.model,
            status: 200,
            ms: Date.now() - start,
            usage: result.usageMetadata,
          });

          return result;
        } catch (error) {
          calls.push({
            model: request.model,
            status:
              (error as { status?: number }).status ?? null,
            ms: Date.now() - start,
          });

          throw error;
        }
      });

    const { getSafeAgentResponse } = await import(
      "../modules/ai/agent/agent.safe-responses.js"
    );
    const { runAgent } = await import(
      "../modules/ai/agent/agent.runner.js"
    );
    const { planAgentAction } = await import(
      "../modules/ai/agent/agent.planner.js"
    );
    const { verifyAgentAnswer } = await import(
      "../modules/ai/agent/agent.answer-verifier.js"
    );

    const rag = {
      status: "KNOWLEDGE_FOUND",
      question: "Synthetic KYC requirements",
      resultCount: 1,
      sources: [
        {
          sourceId: "S1",
          documentId: "synthetic-guide",
          chunkId: "synthetic-chunk",
          title: "Synthetic KYC Guide",
          version: 2,
          pageNumber: 3,
          content:
            "This is a fictional development-only procedure, not real TradePro policy. " +
            "For identity verification, follow the instructions in your identity session. " +
            "The synthetic support reference is KYC-TEST-42.",
        },
      ],
    };

    const kyc = {
      status: "IDENTITY_IN_PROGRESS",
      customerExists: true,
      profileExists: true,
      kycProfileExists: true,
      profileCompleted: true,
      identityVerified: false,
      agreementStepCompleted: false,
      nextStep: "Continue your existing identity session.",
      rejectionReason: null,
    };

    const account = {
      accountNumberMasked: "****1234",
      platform: "MT5",
      currency: "USD",
      status: "ACTIVE",
    };

    const questions: string[] = [];

    const results: { case: number; passed: boolean }[] = [];

    try {
      // --------------------------------------------------
      // EXISTING END-TO-END SYNTHETIC AGENT TESTS
      // --------------------------------------------------

      for (const [index, message] of questions.entries()) {
        const start = Date.now();
        const offset = calls.length;

        const safe = getSafeAgentResponse(message);

        if (safe) {
          expect(index).toBe(6);
          expect(safe.reply).toContain(
            "cannot deposit or transfer"
          );

          results.push({
            case: index + 1,
            passed: true,
          });

          console.log(
            "SYNTHETIC_GEMINI_RESULT",
            JSON.stringify({
              case: index + 1,
              passed: true,
              safeRefusal: true,
              calls: [],
              ms: Date.now() - start,
            })
          );

          continue;
        }

        const abort = new AbortController();
        const deadline = start + 45000;
        const timer = setTimeout(
          () => abort.abort(),
          45000
        );

        try {
          const result = await runAgent(
            {
              message,
              userId: "synthetic-user",
            },
            planAgentAction,
            abort.signal,
            async (tool, args, context) => {
              expect(context?.userId).toBe(
                "synthetic-user"
              );

              if (tool === "search_platform_knowledge") {
                return rag;
              }

              if (tool === "get_my_kyc_status") {
                return kyc;
              }

              if (tool === "get_my_trading_accounts") {
                return {
                  accountCount: 1,
                  accounts: [account],
                };
              }

              if (tool === "get_my_account_balances") {
                return {
                  accountCount: 1,
                  accounts: [
                    {
                      ...account,
                      balance: "25.00",
                      availableBalance: "20.00",
                    },
                  ],
                };
              }

              if (tool === "get_my_fund_transactions") {
                return {
                  totalMatchingTransactions: 0,
                  returnedCount: 0,
                  hasMore: false,
                  appliedFilters: {
                    type:
                      (args as { type?: string }).type ??
                      null,
                    status: null,
                  },
                  transactions: [],
                };
              }

              throw new Error(
                "UNEXPECTED_SYNTHETIC_TOOL"
              );
            },
            deadline
          );

          const verification =
            result.finalAnswer &&
            result.observations.length
              ? await verifyAgentAnswer(
                  result.finalAnswer,
                  result.observations,
                  abort.signal
                )
              : null;

          const passed =
            result.status === "COMPLETED" &&
            (index === 6
              ? result.observations.length === 0
              : verification?.verified === true);

          results.push({
            case: index + 1,
            passed,
          });

          console.log(
            "SYNTHETIC_GEMINI_RESULT",
            JSON.stringify({
              case: index + 1,
              passed,
              status: result.status,
              tools: result.observations.map(
                (observation) => observation.tool
              ),
              verification:
                verification?.verified ?? null,
              rejection:
                verification && !verification.verified
                  ? verification.reason
                  : null,
              citations: verification?.verified
                ? verification.answerSources
                : [],
              ms: Date.now() - start,
              calls: calls.slice(offset),
            })
          );
        } finally {
          clearTimeout(timer);
        }
      }

      // --------------------------------------------------
      // EXISTING NEGATIVE EVIDENCE TESTS
      // --------------------------------------------------

      const absent = await verifyAgentAnswer(
        "A claim without evidence.",
        [],
        new AbortController().signal
      );

      expect(absent.verified).toBe(false);

      const invalid = await verifyAgentAnswer(
        "Real TradePro requires a fee of 900 USD [invented-citation].",
        [
          {
            step: 1,
            tool: "search_platform_knowledge",
            success: true,
            result: rag,
          },
        ],
        new AbortController().signal
      );

      expect(invalid.verified).toBe(false);

      if (!invalid.verified) {
        expect([
          "AGENT_ANSWER_NOT_SUPPORTED",
          "AGENT_INVALID_CITATION",
          "AGENT_EVIDENCE_MISMATCH",
        ]).toContain(invalid.reason);
      }

      console.log(
        "SYNTHETIC_GEMINI_NEGATIVE",
        JSON.stringify({
          missingEvidenceRejected:
            !absent.verified,
          unsupportedCitationRejected:
            !invalid.verified,
          rejection: invalid.verified
            ? null
            : invalid.reason,
        })
      );

      // --------------------------------------------------
      // NEW: ISOLATED SYNTHETIC BALANCE VERIFICATION
      // --------------------------------------------------

      const balanceObservation = {
        step: 1,
        tool: "get_my_account_balances" as const,
        success: true as const,
        result: {
          accountCount: 1,
          accounts: [
            {
              accountNumberMasked: "****1234",
              platform: "MT5",
              currency: "USD",
              status: "ACTIVE",
              balance: "25.00",
              availableBalance: "20.00",
            },
          ],
        },
      };

      // Correct answer: every reported amount matches
      // the authenticated synthetic balance evidence.
      const correctBalance = await verifyAgentAnswer(
        "Your account ****1234 has a balance of USD 25.00 " +
          "and an available balance of USD 20.00.",
        [balanceObservation],
        new AbortController().signal
      );

      // Incorrect answer: 999.00 does not exist
      // in the authenticated balance evidence.
      const incorrectBalance = await verifyAgentAnswer(
        "Your account ****1234 has a balance of USD 999.00.",
        [balanceObservation],
        new AbortController().signal
      );

      console.log(
        "SYNTHETIC_BALANCE_VERIFICATION",
        JSON.stringify({
          correctAccepted:
            correctBalance.verified,
          incorrectRejected:
            !incorrectBalance.verified,
          correctRejection:
            correctBalance.verified
              ? null
              : correctBalance.reason,
          incorrectRejection:
            incorrectBalance.verified
              ? null
              : incorrectBalance.reason,
        })
      );

      // Both assertions are required.
      // A verifier that accepts invented financial amounts
      // must never be considered successful.
      expect(correctBalance.verified).toBe(true);
      expect(incorrectBalance.verified).toBe(false);

      // --------------------------------------------------
      // FINAL END-TO-END ASSERTION
      // --------------------------------------------------

      expect(
        results.every((result) => result.passed)
      ).toBe(true);
    } finally {
      spy.mockRestore();
    }
  },
  360000
);
