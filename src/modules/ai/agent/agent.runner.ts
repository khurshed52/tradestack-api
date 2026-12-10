import {
  ACCOUNT_ACCESS_BOUNDARY_MESSAGE,
  isAccountAccessBoundaryQuestion,
} from "./agent.access-boundary.js";

import { agentDiagnosticContext } from "./agent.diagnostics.js";
import { ProviderRateLimitedError, ProviderUnavailableError } from "./agent.provider.js";
import { abortable, agentTiming, PlannerAttemptTimeoutError } from "./agent.timing.js";

import { executeAiTool } from "../tools/tool-executor.js";

import {
  AGENT_CONFIG,
  isAgentToolAllowed,
} from "./agent.config.js";

import type {
  AgentGoal,
  AgentObservation,
  AgentRunResult,
  AgentFailureCode,
} from "./agent.types.js";

import {
  validateKycEvidence,
  validateKycFinalAnswer,
} from "./agent.evidence.js";

import {
  validateRagEvidence,
} from "./agent.rag-evidence.js";

import {
  validateAccountEvidence,
} from "./agent.account-evidence.js";

import {
  validateTransactionEvidence,
} from "./agent.transaction-evidence.js";

import {
  getMissingEvidenceAction,
  canFinaliseSimpleDeposits,
} from "./agent.evidence-policy.js";


import {
  validateBalanceEvidence,
} from "./agent.balance-evidence.js";

// --------------------------------
// AGENT DECISION TYPES
// --------------------------------

export type AgentDecision =
  | {
      type: "TOOL";
      tool: string;
      args: unknown;
    }
  | {
      type: "FINISH";
      answer: string;
    };

// --------------------------------
// AGENT PLANNER
// --------------------------------


export type AgentPlanner = (input: {
  goal: string;
  observations: readonly AgentObservation[];
  signal: AbortSignal;
  deadlineAt?: number;
  correction?: string;
  finaliseOnly?: boolean;
}) => Promise<AgentDecision>;


// --------------------------------
// AGENT TOOL EXECUTOR
// --------------------------------

// Tests can inject a mock executor.
// Production uses executeAiTool.
export type AgentToolExecutor =
  typeof executeAiTool;

// Stable identity for an already successful tool call.
// Keep its argument normalization consistent for lookup and storage.
function makeToolCallKey(
  decision: Extract<AgentDecision, { type: "TOOL" }>,
): string {
  return JSON.stringify([
    decision.tool,
    decision.args && typeof decision.args === "object"
      ? Object.entries(decision.args).sort(([a], [b]) =>
          a.localeCompare(b),
        )
      : decision.args,
  ]);
}

// --------------------------------
// DEVELOPMENT DIAGNOSTICS
// --------------------------------

function logAgentFailure(
  stage: string,
  reason: string,
  observations: readonly AgentObservation[],
  details?: Record<string, unknown>
): void {
  if (process.env.NODE_ENV !== "development") {
    return;
  }

  // Avoid logging customer messages,
  // KYC payloads, or document contents.
  console.error("[Agent Runner Failure]", {
    ...agentDiagnosticContext(),
    stage,
    reason,
    observationCount: observations.length,

    tools: observations.map((observation) => ({
      step: observation.step,
      tool: observation.tool,
      success: observation.success,
      error: observation.error,
    })),

    ...details,
  });
}

// --------------------------------
// AGENT EXECUTION LOOP
// --------------------------------

export async function runAgent(
  goal: AgentGoal,
  planner: AgentPlanner,
  parentSignal?: AbortSignal,
  toolExecutor: AgentToolExecutor = executeAiTool,
  deadlineAt = Date.now() + AGENT_CONFIG.maxDurationMs,
): Promise<AgentRunResult> {
  const startedAt = Date.now();
  const controller = new AbortController();

  // --------------------------------
  // PARENT CANCELLATION
  // --------------------------------

  const onAbort = () => {
    controller.abort(parentSignal?.reason);
  };

  parentSignal?.addEventListener(
    "abort",
    onAbort,
    { once: true }
  );

  // --------------------------------
  // AGENT EXECUTION TIMEOUT
  // --------------------------------

  const timeout = setTimeout(() => {
    controller.abort(
      new Error("AGENT_TIMEOUT")
    );
  }, Math.max(0, deadlineAt - Date.now()));

  // --------------------------------
  // AGENT STATE
  // --------------------------------

  const observations: AgentObservation[] = [];

  const successfulCalls = new Set<string>();
  let toolCalls = 0;
  let currentStage = "INITIALIZATION";

  try {
    // Propagate cancellation even if the
    // parent was aborted before registration.
    if (parentSignal?.aborted) {
      controller.abort(parentSignal.reason);
    }

    controller.signal.throwIfAborted();

    // Explain account access boundaries without retrieving private data.
    if (isAccountAccessBoundaryQuestion(goal.message)) {
      return {
        status: "COMPLETED",
        goal: goal.message,
        observations: [],
        finalAnswer: ACCOUNT_ACCESS_BOUNDARY_MESSAGE,
      };
    }

    // --------------------------------
    // PLAN -> ACT -> OBSERVE -> REPLAN
    // --------------------------------

    for (
      let step = 1;
      step <= AGENT_CONFIG.maxSteps;
      step++
    ) {
      controller.signal.throwIfAborted();

      // --------------------------------
      // PLAN / REPLAN
      // --------------------------------

    
currentStage = "PLANNER";

// Check whether the agent still needs
// evidence for the customer's question.
const missingEvidence = getMissingEvidenceAction(
  goal.message,
  observations,
);

const finaliseOnly = canFinaliseSimpleDeposits(goal.message, observations);
let decision: AgentDecision;

if (missingEvidence) {
  // Collect required evidence before
  // asking Gemini to finish.
  decision = {
    type: "TOOL",
    tool: missingEvidence.tool,
    args: missingEvidence.args,
  };
} else {
  // Otherwise use the existing Gemini planner.
  const planningStarted = Date.now();

  decision = await abortable(
    planner({
      goal: goal.message,
      observations: [...observations],
      signal: controller.signal,
      deadlineAt,
      finaliseOnly,
    }),
    controller.signal,
  ).finally(() => {
    agentTiming(
      "PLAN",
      planningStarted,
      deadlineAt,
      {
        step,
        observationCount: observations.length,
      },
    );
  });
}

controller.signal.throwIfAborted();
if (finaliseOnly && (decision.type !== "FINISH" || !decision.answer.trim())) {
  throw new Error("AGENT_INVALID_FINALISATION_DECISION");
}

      // --------------------------------
      // DUPLICATE SUCCESSFUL TOOL CALL
      // --------------------------------
      // Never re-execute an identical successful tool call or spend another
      // model request attempting to repair a repeated decision.
      // No unsupported final answer may be constructed here.
      if (decision.type === "TOOL") {
        const requestedTool = decision.tool;
        const requestedCallKey = makeToolCallKey(decision);

        if (successfulCalls.has(requestedCallKey)) {
          logAgentFailure(
            "DUPLICATE_TOOL",
            "AGENT_REPEATED_SUCCESSFUL_TOOL_CALL",
            observations,
            {
              step,
              tool: requestedTool,
              failureCode: "MAX_STEPS_REACHED",
            },
          );

          return {
            status: "MAX_STEPS_REACHED",
            failureCode: "MAX_STEPS_REACHED",
            goal: goal.message,
            observations,
          };
        }
      }

      // --------------------------------
      // FINISH
      // --------------------------------

      if (decision.type === "FINISH") {
        currentStage =
          "FINAL_ANSWER_VALIDATION";

        if (!decision.answer.trim()) {
          logAgentFailure(
            currentStage,
            "AGENT_EMPTY_FINAL_ANSWER",
            observations,
            {
              step,
              failureCode:
                "FINAL_ANSWER_INVALID",
            }
          );

          return {
            status: "FAILED",
            failureCode:
              "FINAL_ANSWER_INVALID",
            goal: goal.message,
            observations,
          };
        }

        let finalAnswer =
          decision.answer.trim();

        const kycObservation =
          observations.findLast(
            (observation) =>
              observation.tool ===
                "get_my_kyc_status" &&
              observation.success
          );

        // --------------------------------
        // SINGLE-TOOL KYC RESPONSE
        // --------------------------------

        if (
          kycObservation &&
          observations.length === 1
        ) {
          const validation =
            validateKycEvidence(
              kycObservation.result
            );

          if (!validation.valid) {
            logAgentFailure(
              "KYC_EVIDENCE",
              validation.reason,
              observations,
              {
                step,
                failureCode:
                  "KYC_EVIDENCE_INVALID",
              }
            );

            return {
              status: "FAILED",
              failureCode:
                "KYC_EVIDENCE_INVALID",
              goal: goal.message,
              observations,
            };
          }

          const { status, nextStep } =
            validation.evidence;

          return {
            status: "COMPLETED",
            goal: goal.message,
            observations,
            finalAnswer:
              `Your KYC status is ${status}. ${nextStep}`,
          };
        }

        // --------------------------------
        // MULTI-TOOL KYC VALIDATION
        // --------------------------------

        if (kycObservation) {
          const validation =
            validateKycEvidence(
              kycObservation.result
            );

          if (!validation.valid) {
            logAgentFailure(
              "MIXED_KYC_EVIDENCE",
              validation.reason,
              observations,
              {
                step,
                failureCode:
                  "KYC_EVIDENCE_INVALID",
              }
            );

            return {
              status: "FAILED",
              failureCode:
                "KYC_EVIDENCE_INVALID",
              goal: goal.message,
              observations,
            };
          }

          const answerValid =
            validateKycFinalAnswer(
              decision.answer,
              validation.evidence
            );

          if (!answerValid) {
            logAgentFailure(
              "MIXED_KYC_FINAL_ANSWER",
              "AGENT_KYC_FINAL_ANSWER_INVALID",
              observations,
              {
                step,
                failureCode:
                  "FINAL_ANSWER_INVALID",
              }
            );

            return {
              status: "FAILED",
              failureCode:
                "FINAL_ANSWER_INVALID",
              goal: goal.message,
              observations,
            };
          }

          // The authenticated status comes
          // from validated backend evidence,
          // never from Gemini's wording.
          //
          // Preserve the planner's explanation.
          // The separate answer verifier must
          // still validate document-based claims.
          finalAnswer =
            `Your KYC status is ${validation.evidence.status}.\n\n` +
            finalAnswer;
        }

        // --------------------------------
        // GENERAL AGENT RESPONSE
        // --------------------------------

        currentStage = "COMPLETED";

        return {
          status: "COMPLETED",
          goal: goal.message,
          observations,
          finalAnswer,
        };
      }

      // --------------------------------
      // TOOL ALLOWLIST
      // --------------------------------

      currentStage =
        "TOOL_AUTHORIZATION";

      if (!isAgentToolAllowed(decision.tool)) {
        logAgentFailure(
          currentStage,
          "AGENT_TOOL_NOT_ALLOWED",
          observations,
          {
            step,
            tool: decision.tool,
            failureCode:
              "TOOL_NOT_ALLOWED",
          }
        );

        return {
          status: "FAILED",
          failureCode:
            "TOOL_NOT_ALLOWED",
          goal: goal.message,
          observations,
        };
      }

      // --------------------------------
      // TOOL EXECUTION BUDGET
      // --------------------------------

      if (
        toolCalls >=
        AGENT_CONFIG.maxToolCalls
      ) {
        logAgentFailure(
          "TOOL_BUDGET",
          "AGENT_MAX_TOOL_CALLS",
          observations,
          {
            step,
            toolCalls,
            maxToolCalls:
              AGENT_CONFIG.maxToolCalls,
            failureCode:
              "MAX_STEPS_REACHED",
          }
        );

        return {
          status: "MAX_STEPS_REACHED",
          failureCode:
            "MAX_STEPS_REACHED",
          goal: goal.message,
          observations,
        };
      }

      const callKey = makeToolCallKey(decision);

      toolCalls++;

      // --------------------------------
      // ACT
      // --------------------------------

      currentStage = "TOOL_EXECUTION";

      try {
        const toolStarted = Date.now();
        const result = await abortable(toolExecutor(
          decision.tool,
          decision.args,
          {
            userId: goal.userId,
            signal: controller.signal,
          }
        ), controller.signal).finally(() => agentTiming("TOOL", toolStarted, deadlineAt, { tool: decision.tool }));

        controller.signal.throwIfAborted();

        // --------------------------------
        // MISSING TOOL EVIDENCE
        // --------------------------------

        if (
          result === null ||
          result === undefined
        ) {
          observations.push({
            step,
            tool: decision.tool,
            success: false,
            error:
              "AGENT_NO_TOOL_EVIDENCE",
          });

          logAgentFailure(
            "TOOL_EVIDENCE",
            "AGENT_NO_TOOL_EVIDENCE",
            observations,
            {
              step,
              failureCode:
                "TOOL_EXECUTION_FAILED",
            }
          );

          return {
            status: "FAILED",
            failureCode:
              "TOOL_EXECUTION_FAILED",
            goal: goal.message,
            observations,
          };
        }

        // --------------------------------
        // KYC EVIDENCE VALIDATION
        // --------------------------------

        if (
          decision.tool ===
          "get_my_kyc_status"
        ) {
          currentStage =
            "KYC_EVIDENCE_VALIDATION";

          const validation =
            validateKycEvidence(result);

          if (!validation.valid) {
            observations.push({
              step,
              tool: decision.tool,
              success: false,
              error: validation.reason,
            });

            logAgentFailure(
              currentStage,
              validation.reason,
              observations,
              {
                step,
                failureCode:
                  "KYC_EVIDENCE_INVALID",
              }
            );

            return {
              status: "FAILED",
              failureCode:
                "KYC_EVIDENCE_INVALID",
              goal: goal.message,
              observations,
            };
          }
        }

        // --------------------------------
        // RAG EVIDENCE VALIDATION
        // --------------------------------

        // --------------------------------
// TRADING ACCOUNT EVIDENCE VALIDATION
// --------------------------------


if (
  decision.tool === "get_my_fund_transactions"
) {
  currentStage =
    "TRANSACTION_EVIDENCE_VALIDATION";

  const validation =
    validateTransactionEvidence(result);

  if (!validation.valid) {
    observations.push({
      step,
      tool: decision.tool,
      success: false,
      error: validation.reason,
    });

    logAgentFailure(
      currentStage,
      validation.reason,
      observations,
      { step }
    );

    return {
      status: "FAILED",
      // Use the corresponding value after
      // adding it to AgentFailureCode.
      failureCode: "TRANSACTION_EVIDENCE_INVALID",
      goal: goal.message,
      observations,
    };
  }
}


if (decision.tool === "get_my_trading_accounts") {
  currentStage = "ACCOUNT_EVIDENCE_VALIDATION";

  const validation = validateAccountEvidence(result);

  if (!validation.valid) {
    observations.push({
      step,
      tool: decision.tool,
      success: false,
      error: validation.reason,
    });

    logAgentFailure(
      currentStage,
      validation.reason,
      observations,
      { step }
    );

    return {
      status: "FAILED",
      failureCode: "ACCOUNT_EVIDENCE_INVALID",
      goal: goal.message,
      observations,
    };
  }
}


if (decision.tool === "get_my_account_balances") {
  currentStage = "BALANCE_EVIDENCE_VALIDATION";

  const validation = validateBalanceEvidence(result);

  if (!validation.valid) {
    observations.push({
      step,
      tool: decision.tool,
      success: false,
      error: validation.reason,
    });

    logAgentFailure(
      currentStage,
      validation.reason,
      observations,
      { step }
    );

    return {
      status: "FAILED",
      failureCode: "BALANCE_EVIDENCE_INVALID",
      goal: goal.message,
      observations,
    };
  }
}


        if (
          decision.tool ===
          "search_platform_knowledge"
        ) {
          currentStage =
            "RAG_EVIDENCE_VALIDATION";

          const validation =
            validateRagEvidence(result);

          if (!validation.valid) {
            observations.push({
              step,
              tool: decision.tool,
              success: false,
              error: validation.reason,
            });

            logAgentFailure(
              currentStage,
              validation.reason,
              observations,
              {
                step,
                failureCode:
                  "RAG_EVIDENCE_INVALID",
              }
            );

            return {
              status: "FAILED",
              failureCode:
                "RAG_EVIDENCE_INVALID",
              goal: goal.message,
              observations,
            };
          }
        }

        // --------------------------------
        // OBSERVE SUCCESS
        // --------------------------------

     
        observations.push({
        step,
        tool: decision.tool,
        success: true,
        args:
            decision.args &&
            typeof decision.args === "object" &&
            !Array.isArray(decision.args)
            ? { ...decision.args }
            : {},
        result,
        });


        successfulCalls.add(callKey);
        currentStage = "TOOL_COMPLETED";
      } catch (error) {
        if (controller.signal.aborted) {
          throw error;
        }

        const errorMessage =
          error instanceof Error
            ? error.message
            : "TOOL_EXECUTION_FAILED";

        // --------------------------------
        // AUTHORIZATION FAILURE
        // --------------------------------

        if (
          errorMessage ===
          "AI_AUTH_REQUIRED"
        ) {
          observations.push({
            step,
            tool: decision.tool,
            success: false,
            error: "AI_AUTH_REQUIRED",
          });

          logAgentFailure(
            "TOOL_AUTHORIZATION",
            "AI_AUTH_REQUIRED",
            observations,
            {
              step,
              failureCode:
                "AUTH_REQUIRED",
            }
          );

          return {
            status: "FAILED",
            failureCode:
              "AUTH_REQUIRED",
            goal: goal.message,
            observations,
          };
        }

        // --------------------------------
        // RECOVERABLE TOOL FAILURE
        // --------------------------------

        observations.push({
          step,
          tool: decision.tool,
          success: false,
          error: errorMessage,
        });

        if (
          process.env.NODE_ENV ===
          "development"
        ) {
          console.warn(
            "[Agent Runner Tool Error]",
            {
    ...agentDiagnosticContext(),
              step,
              tool: decision.tool,
              error: errorMessage,
            }
          );
        }

        // Keep the existing behavior:
        // the planner may replan after a
        // recoverable tool execution error.
      }
    }

    // --------------------------------
    // EXECUTION STEP BUDGET
    // --------------------------------

    const hadToolFailure =
      observations.some(
        (observation) =>
          !observation.success
      );

    const failureCode: AgentFailureCode =
      hadToolFailure
        ? "TOOL_EXECUTION_FAILED"
        : "MAX_STEPS_REACHED";

    logAgentFailure(
      "STEP_BUDGET",
      "AGENT_MAX_STEPS_REACHED",
      observations,
      {
        toolCalls,
        maxSteps:
          AGENT_CONFIG.maxSteps,
        failureCode,
      }
    );

    return {
      status: "MAX_STEPS_REACHED",
      failureCode,
      goal: goal.message,
      observations,
    };
  } catch (error) {
    // --------------------------------
    // CANCELLED / FAILED
    // --------------------------------

    const parentCancelled =
      parentSignal?.aborted === true;

    const aborted =
      controller.signal.aborted;

    const timedOut =
      !parentCancelled && (aborted || (error instanceof Error && error.message === "AGENT_TIMEOUT"));

    const failureCode: AgentFailureCode =
      parentCancelled
        ? "CANCELLED"
        : timedOut
          ? "TIMEOUT"
          : currentStage === "PLANNER" && error instanceof ProviderRateLimitedError
            ? "PROVIDER_RATE_LIMITED"
          : currentStage === "PLANNER" && error instanceof ProviderUnavailableError
            ? "PROVIDER_UNAVAILABLE"
          : currentStage === "PLANNER" && error instanceof PlannerAttemptTimeoutError
            ? "PROVIDER_TIMEOUT"
          : currentStage === "PLANNER"
            ? "PLANNER_FAILED"
            : "UNKNOWN_FAILURE";

    const errorMessage =
      error instanceof Error
        ? error.message
        : String(error);

    const abortReason =
      controller.signal.reason;

    const reason =
      aborted &&
      abortReason instanceof Error
        ? abortReason.message
        : errorMessage;

    logAgentFailure(
      currentStage,
      reason,
      observations,
      {
        failureCode,
        aborted,
        toolCalls,
        maxSteps:
          AGENT_CONFIG.maxSteps,
        maxDurationMs:
          AGENT_CONFIG.maxDurationMs,
      }
    );

    return {
      status:
        parentCancelled || timedOut
          ? "CANCELLED"
          : "FAILED",

      failureCode,
      goal: goal.message,
      observations,
    };
  } finally {
    // --------------------------------
    // CLEANUP
    // --------------------------------

    clearTimeout(timeout);
    agentTiming("RUNNER", startedAt, deadlineAt, { toolCalls, observationCount: observations.length });

    parentSignal?.removeEventListener(
      "abort",
      onAbort
    );
  }
}
