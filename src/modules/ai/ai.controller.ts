import { withAgentRequest, agentOutcome, agentDiagnosticContext } from "./agent/agent.diagnostics.js";
import { AGENT_CONFIG } from "./agent/agent.config.js";
import { abortable, agentTiming } from "./agent/agent.timing.js";

import type {
  Request,
  Response,
  NextFunction,
} from "express";

import {
  generateAiResponse,
  streamAiResponse,
} from "./ai.service.js";

import {
  createAiConversation,
  saveAiAssistantMessage,
  saveAiUserMessage,
  getAiConversationContext,
  listAiConversations,
  getAiConversationMessages,
} from "./ai-conversation.service.js";

import {
  updateAiConversationSummary,
} from "./ai-summary.service.js";

import {
  selectAiTool,
  selectAndExecuteAiTool,
  generateAiResponseWithTools,
  streamAiResponseWithTools,
} from "./ai-tool-selection.service.js";

import { runAgent } from "./agent/agent.runner.js";
import { planAgentAction } from "./agent/agent.planner.js";
import { verifyAgentAnswer } from "./agent/agent.answer-verifier.js";
import { getSafeAgentResponse } from "./agent/agent.safe-responses.js";
import { finaliseSimpleBalanceAnswer } from "./agent/agent.balance-finalizer.js";

import type { AgentPlanner } from "./agent/agent.runner.js";
import type { AgentObservation } from "./agent/agent.types.js";
import { getAgentErrorResponse } from "./agent/agent.error-responses.js";
import { getEvidenceRequirements } from "./agent/agent.evidence-policy.js";
import {
  ACCOUNT_ACCESS_BOUNDARY_MESSAGE,
  isAccountAccessBoundaryQuestion,
} from "./agent/agent.access-boundary.js";
// --------------------------------
// NORMAL AI CHAT
// --------------------------------

export const aiChatController = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const result = await generateAiResponse(
      req.body.message,
    );

    return res.status(200).json({
      statusCode: 200,
      message: "AI response generated successfully",
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

// --------------------------------
// BASIC AI STREAMING
// --------------------------------

export const aiChatStreamController = async (
  req: Request,
  res: Response,
) => {
  const controller = new AbortController();

  const onClose = () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  };

  res.on("close", onClose);

  res.setHeader(
    "Content-Type",
    "text/event-stream; charset=utf-8",
  );

  res.setHeader(
    "Cache-Control",
    "no-cache, no-transform",
  );

  res.setHeader(
    "Connection",
    "keep-alive",
  );

  res.setHeader(
    "X-Accel-Buffering",
    "no",
  );

  res.flushHeaders();

  const sendEvent = (
    event: string,
    data: unknown,
  ) => {
    if (res.destroyed || res.writableEnded) {
      return;
    }

    res.write(
      `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
    );

    (
      res as Response & {
        flush?: () => void;
      }
    ).flush?.();
  };

  try {
    for await (const text of streamAiResponse(
      req.body.message,
      controller.signal,
    )) {
      if (controller.signal.aborted) {
        break;
      }

      sendEvent("chunk", { text });
    }

    if (!controller.signal.aborted) {
      sendEvent("done", {
        finished: true,
      });

      res.end();
    }
  } catch (error) {
    if (!controller.signal.aborted) {
      console.error(
        "BASIC_AI_STREAM_FAILED",
        error,
      );

      sendEvent("error", {
        message: "AI streaming failed",
      });

      res.end();
    }
  } finally {
    res.off("close", onClose);
  }
};

// --------------------------------
// CREATE AI CONVERSATION
// --------------------------------

export const createAiConversationController = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const conversation = await createAiConversation(
      req.user!.id,
      req.body.message,
    );

    return res.status(201).json({
      statusCode: 201,
      message: "AI conversation created",
      data: conversation,
    });
  } catch (error) {
    next(error);
  }
};

// --------------------------------
// TRADEPRO SUPPORT AGENT
// --------------------------------


async function runTradeProSupportAgent(message: string, userId: string, parentSignal: AbortSignal) {
  return withAgentRequest(() => runCorrelatedSupportAgent(message, userId, parentSignal));
}

async function runCorrelatedSupportAgent(message: string, userId: string, parentSignal: AbortSignal) {
  const startedAt = Date.now();
  const deadlineAt = startedAt + AGENT_CONFIG.maxDurationMs;
  const controller = new AbortController();
  const onAbort = () => controller.abort(parentSignal.reason);
  parentSignal.addEventListener("abort", onAbort, { once: true });
  if (parentSignal.aborted) onAbort();
  const timer = setTimeout(() => controller.abort(new Error("AGENT_TIMEOUT")), AGENT_CONFIG.maxDurationMs);
  try {
    const result = await abortable(runSupportAgentWithinDeadline(message, userId, controller.signal, deadlineAt), controller.signal);
    agentOutcome("SUCCESS");
    return result;
  } catch (error) {
    agentOutcome(parentSignal.aborted ? "CANCELLED" : controller.signal.aborted ? "TIMEOUT" : "FAILED");
    if (controller.signal.aborted && !parentSignal.aborted) {
      const failure = getAgentErrorResponse("TIMEOUT");
      throw Object.assign(new Error(failure.message), { agentErrorCode: failure.code, retryable: failure.retryable });
    }
    throw error;
  } finally {
    clearTimeout(timer);
    parentSignal.removeEventListener("abort", onAbort);
    agentTiming("SUPPORT_REQUEST", startedAt, deadlineAt);
  }
}

async function runSupportAgentWithinDeadline(
  message: string,
  userId: string,
  signal: AbortSignal,
  deadlineAt: number,
) {
  signal.throwIfAborted();

  // --------------------------------
  // SAFE RESPONSES
  // --------------------------------

  const safeResponse = getSafeAgentResponse(message);

  if (safeResponse) {
    return {
      reply: safeResponse.reply,

      usage: {
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
      },

      sources: [],
      marketQuote: null,
      answerSources: safeResponse.answerSources,
    };
  }

  // --------------------------------
  // EXECUTE AGENT
  // --------------------------------

  // Support-agent subset of the backend's
  // read-only tool registry.

 
const allowedTools = new Set([
  "get_my_trading_accounts",
  "get_my_account_balances",
  "get_my_fund_transactions",
  "get_my_kyc_status",
  "search_platform_knowledge",
]);


  const result = await runAgent(
    { message, userId },

    async (
      input: Parameters<AgentPlanner>[0],
    ) => {
      const decision = await planAgentAction(input);

      if (
        decision.type === "TOOL" &&
        !allowedTools.has(decision.tool)
      ) {
        throw new Error(
          "AGENT_TOOL_NOT_ALLOWED",
        );
      }

      return decision;
    },

    signal,
    undefined,
    deadlineAt - AGENT_CONFIG.verificationReserveMs,
  );

  // --------------------------------
  // DEVELOPMENT DEBUG LOGGING
  // --------------------------------

  if (process.env.NODE_ENV === "development") {
    console.log("[Support Agent Debug]", {
      status: result.status,

      tools: result.observations.map(
        (observation: AgentObservation) => ({
          step: observation.step,
          tool: observation.tool,
          success: observation.success,
          error: observation.error,
        }),
      ),

      hasFinalAnswer: Boolean(
        result.finalAnswer,
      ),
    });
  }

  signal.throwIfAborted();

  // --------------------------------
  // VALIDATE AGENT COMPLETION
  // --------------------------------

  if (
    result.status !== "COMPLETED" ||
    !result.finalAnswer?.trim()
  ) {
    const failure = getAgentErrorResponse(
      result.failureCode ??
        (result.status === "MAX_STEPS_REACHED"
          ? "MAX_STEPS_REACHED"
          : "UNKNOWN_FAILURE"),
    );

    const error = new Error(failure.message);

    Object.assign(error, {
      agentErrorCode: failure.code,
      retryable: failure.retryable,
    });

    throw error;
  }

  // --------------------------------
  // APPROVED ACCOUNT ACCESS BOUNDARY
  // --------------------------------

  // This path is safe only for the exact backend-approved explanation
  // with zero tool executions. Financial answers still require evidence.
  if (
    isAccountAccessBoundaryQuestion(message) &&
    result.status === "COMPLETED" &&
    result.observations.length === 0 &&
    result.finalAnswer === ACCOUNT_ACCESS_BOUNDARY_MESSAGE
  ) {
    signal.throwIfAborted();

    return {
      reply: ACCOUNT_ACCESS_BOUNDARY_MESSAGE,
      usage: {
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
      },
      sources: [],
      marketQuote: null,
      answerSources: [],
    };
  }

  // --------------------------------
  // BLOCK FAILED TOOL EXECUTIONS
  // --------------------------------

  if (
    result.observations.some(
      (observation: AgentObservation) =>
        !observation.success,
    )
  ) {
    throw new Error("AI_AGENT_TOOL_FAILED");
  }

  // --------------------------------
  // IDENTIFY SUCCESSFUL EVIDENCE
  // --------------------------------

  const kycObservations =
    result.observations.filter(
      (observation: AgentObservation) =>
        observation.tool ===
          "get_my_kyc_status" &&
        observation.success,
    );

  const ragObservations =
    result.observations.filter(
      (observation: AgentObservation) =>
        observation.tool ===
          "search_platform_knowledge" &&
        observation.success,
    );

  const accountObservations =
    result.observations.filter(
      (observation: AgentObservation) =>
        observation.tool ===
          "get_my_trading_accounts" &&
        observation.success,
    );


const balanceObservations =
  result.observations.filter(
    (observation: AgentObservation) =>
      observation.tool === "get_my_account_balances" &&
      observation.success,
  );


  const transactionObservations =
    result.observations.filter(
      (observation: AgentObservation) =>
        observation.tool ===
          "get_my_fund_transactions" &&
        observation.success,
    );

  const hasKyc =
    kycObservations.length > 0;

  const hasRag =
    ragObservations.length > 0;

  const hasAccounts =
    accountObservations.length > 0;

  const hasBalances =
  balanceObservations.length > 0;

  const hasTransactions =
    transactionObservations.length > 0;

const evidenceRequirements =
  getEvidenceRequirements(message);

const requiresPersonalBalances =
  evidenceRequirements.balances;

if (requiresPersonalBalances && !hasBalances) {
  if (process.env.NODE_ENV === "development") {
    console.warn(
      "[Support Agent Debug] Balance evidence missing",
      {
        hasBalances,
        observationCount: result.observations.length,
      }
    );
  }

  throw new Error(
    "AGENT_REQUIRED_BALANCE_EVIDENCE_MISSING"
  );
}


  // --------------------------------
  // REQUIRED KYC + RAG EVIDENCE
  // --------------------------------


const requiresPersonalKyc =
  /\b(my|mine|our)\b/i.test(message) &&
  /\b(kyc|identity verification|verification status|identity documents?)\b/i.test(
    message,
  );


  const requiresGeneralKnowledge =
    /\b(requirements?|documents?|procedures?|polic(?:y|ies)|guidelines?|instructions?)\b/i.test(
      message,
    );

  if (
    requiresPersonalKyc &&
    requiresGeneralKnowledge &&
    (!hasKyc || !hasRag)
  ) {
    if (
      process.env.NODE_ENV === "development"
    ) {
      console.warn(
        "[Support Agent Debug] Required KYC/RAG evidence missing",
        { hasKyc, hasRag },
      );
    }

    throw new Error(
      "AGENT_REQUIRED_EVIDENCE_MISSING",
    );
  }

  // --------------------------------
  // REQUIRED TRANSACTION EVIDENCE
  // --------------------------------

  // Defense-in-depth for direct personal
  // fund-transaction questions.
  //
  // The verifier must independently check
  // all claims against authenticated evidence.


const asksAboutOwnFunds =
  /\b(my|mine|me|our)\b/i.test(message);

const mentionsFundTransactions =
  /\b(transactions?|deposits?|withdrawals?|transfers?|payouts?)\b/i.test(
    message,
  );

const asksGeneralFundPolicy =
  /\b(deposit|withdrawal|transfer|payout)\s+(?:polic(?:y|ies)|procedures?|guidelines?|requirements?|instructions?)\b/i.test(
    message,
  );


const requestsNewFinancialAction =
  /\b(?:transfer|withdraw|deposit|send|move|pay)\s+(?:\$?\d[\d,.]*\s*)?(?:dollars?|usd|funds?|money)?\s*(?:from|to|into)\b/i.test(
    message,
  ) ||
  /\b(?:transfer|withdraw|deposit|send|move)\s+\$?\d[\d,.]*/i.test(
    message,
  );

const requiresFundTransactions =
  evidenceRequirements.transactions;

  if (
    requiresFundTransactions &&
    !hasTransactions
  ) {
    if (
      process.env.NODE_ENV === "development"
    ) {
      console.warn(
        "[Support Agent Debug] Transaction evidence missing",
        {
          hasTransactions,
          observationCount:
            result.observations.length,
        },
      );
    }

    throw new Error(
      "AGENT_REQUIRED_TRANSACTION_EVIDENCE_MISSING",
    );
  }

  // --------------------------------
  // REQUIRED TRADING ACCOUNT EVIDENCE
  // --------------------------------

  
const asksAboutTradingAccounts =
  /\b(my|mine|our)\b/i.test(message) &&
  /\b(trading accounts?|mt4 accounts?|mt5 accounts?)\b/i.test(
    message,
  );

const asksAboutBalances =
  /\b(balances?|available funds)\b/i.test(message);


const requiresTradingAccounts =
  asksAboutTradingAccounts &&
  !asksAboutBalances &&
  !requestsNewFinancialAction;



  if (
    requiresTradingAccounts &&
    !hasAccounts
  ) {
    if (
      process.env.NODE_ENV === "development"
    ) {
      console.warn(
        "[Support Agent Debug] Trading account evidence missing",
      );
    }

    throw new Error(
      "AGENT_REQUIRED_ACCOUNT_EVIDENCE_MISSING",
    );
  }

  // Deterministic finalisation for one narrowly defined balance-only question.
  // The balance tool has already been authenticated and validated by the runner.
  // Validate again here, then use only the tool evidence, never the LLM answer.
  const simpleBalanceReply = finaliseSimpleBalanceAnswer(
    message,
    result.observations,
  );

  if (simpleBalanceReply !== null) {
    signal.throwIfAborted();
    return {
      reply: simpleBalanceReply,
      usage: {
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
      },
      sources: [],
      marketQuote: null,
      answerSources: [{
        type: "TOOL_RESULT" as const,
        toolName: "get_my_account_balances" as const,
      }],
    };
  }

  // --------------------------------
  // VERIFIED AGENT ANSWERS
  // --------------------------------

  // RAG, account and transaction answers
  // must pass the shared evidence verifier.
  //
  // The verifier must validate transaction
  // evidence and include its tool citation.

  if (
    hasRag ||
    hasAccounts ||
    hasTransactions ||
    hasBalances
  ) {
    const verificationStarted = Date.now();
    const verification =
      await abortable(verifyAgentAnswer(
        result.finalAnswer,
        result.observations,
        signal,
      ), signal).finally(() => agentTiming("VERIFY", verificationStarted, deadlineAt));

    signal.throwIfAborted();

    if (!verification.verified) {
      if (
        process.env.NODE_ENV === "development"
      ) {
        console.warn(
          "[Support Agent Debug] Answer verification failed",
          {
            ...agentDiagnosticContext(),
            reason: verification.reason,
          },
        );
      }

      throw new Error(
        "AGENT_ANSWER_VERIFICATION_FAILED",
      );
    }

    // --------------------------------
    // DEVELOPMENT VERIFICATION LOGS
    // --------------------------------

    if (
      process.env.NODE_ENV === "development"
    ) {
      console.log(
        "[Support Agent Debug] Answer verified",
        {
          kycToolCalls:
            kycObservations.length,

          ragToolCalls:
            ragObservations.length,

          accountToolCalls:
            accountObservations.length,

          transactionToolCalls:
            transactionObservations.length,

          citationCount:
            verification.answerSources.length,
        },
      );
    }

    return {
      reply: verification.reply,

      usage: {
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
      },

      sources: [],
      marketQuote: null,

      answerSources:
        verification.answerSources,
    };
  }

  // --------------------------------
  // VERIFIED KYC-ONLY ANSWER
  // --------------------------------

  // Preserve existing deterministic
  // KYC-only response behavior.

  if (
    kycObservations.length === 1 &&
    result.observations.length === 1
  ) {
    return {
      reply: result.finalAnswer,

      usage: {
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
      },

      sources: [],
      marketQuote: null,

      answerSources: [
        {
          type: "TOOL_RESULT",
          toolName: "get_my_kyc_status",
        },
      ],
    };
  }

  // --------------------------------
  // NO VERIFIED ANSWER PATH
  // --------------------------------

  throw new Error(
    "AI_AGENT_NO_VERIFIED_EVIDENCE",
  );
}


// --------------------------------
// PERSISTENT AI CHAT
// POST /api/ai/chat/persistent
// --------------------------------


type SupportIntent =
  | "DEPOSIT"
  | "WITHDRAWAL"
  | "KYC"
  | "BALANCE"
  | "ACCOUNT_ACCESS"
  | "OTHER";

function classifySupportIntent(message: string): SupportIntent {
  const text = message.toLowerCase();

  if (/\b(withdraw|withdrawal|cash out|payout)\b/.test(text)) {
    return "WITHDRAWAL";
  }

  if (/\b(deposit|add funds|funding)\b/.test(text)) {
    return "DEPOSIT";
  }

  if (/\b(kyc|verification|verify identity)\b/.test(text)) {
    return "KYC";
  }

  if (/\b(balance|available funds)\b/.test(text)) {
    return "BALANCE";
  }

  if (/\b(login|log in|sign in|password|locked)\b/.test(text)) {
    return "ACCOUNT_ACCESS";
  }

  return "OTHER";
}

export const aiChatPersistentController = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  // --------------------------------
  // RESPONSE MODE
  // --------------------------------

  const wantsStreaming = (
    req.get("accept") ?? ""
  )
    .split(",")
    .some((entry) => {
      const mediaType = entry
        .trim()
        .split(";")[0]
        ?.trim()
        .toLowerCase();

      return (
        mediaType === "text/event-stream"
      );
    });

  const abortController =
    new AbortController();

  // --------------------------------
  // CLIENT DISCONNECTION
  // --------------------------------

  const onClose = () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  };

  if (wantsStreaming) {
    res.on("close", onClose);
  }

  // --------------------------------
  // SSE EVENT WRITER
  // --------------------------------

  const sendEvent = (
    event: string,
    data: unknown,
  ) => {
    if (
      abortController.signal.aborted ||
      res.destroyed ||
      res.writableEnded
    ) {
      return;
    }

    res.write(
      `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
    );

    (
      res as Response & {
        flush?: () => void;
      }
    ).flush?.();
  };

  // --------------------------------
  // SUPPORT AGENT ROLLOUT ACCESS
  // --------------------------------

  // Keep this in outer scope for the existing catch block.
  let useSupportAgent = false;

  try {
    // --------------------------------
    // AUTHENTICATED USER
    // --------------------------------

    if (!req.user?.id) {
      return res.status(401).json({
        statusCode: 401,
        code: "AUTH_REQUIRED",
        message: "Please log in to use TradePro AI.",
        data: null,
      });
    }

    const userId = req.user.id;
    const requestedSupportAgent = req.get("x-ai-agent") === "support";

    useSupportAgent =
      process.env.ENABLE_SUPPORT_AGENT === "true" &&
      requestedSupportAgent &&
      (
        process.env.NODE_ENV === "development" ||
        (
          process.env.NODE_ENV === "production" &&
          process.env.ENABLE_SUPPORT_AGENT_INTERNAL === "true"
        )
      );

    // Deny before creating conversations or saving messages.
    if (requestedSupportAgent && !useSupportAgent) {
      return res.status(403).json({
        statusCode: 403,
        code: "SUPPORT_AGENT_UNAVAILABLE",
        message: "The AI Support Agent is currently unavailable.",
        data: null,
      });
    }

    // --------------------------------
    // DEVELOPMENT DEBUG LOGGING
    // --------------------------------

    if (
      process.env.NODE_ENV === "development"
    ) {
      console.log(
        "[AI Execution Mode]",
        {
          requestedAgent:
            req.get("x-ai-agent") ?? null,

          supportAgentEnabled:
            process.env.ENABLE_SUPPORT_AGENT ===
            "true",

          useSupportAgent,
        },
      );
    }

    // --------------------------------
    // REQUEST BODY
    // --------------------------------

    const {
      message,
      conversationId,
    } = req.body as {
      message: string;
      conversationId?: string;
    };

    let activeConversationId: string;

    let history: Awaited<
      ReturnType<
        typeof getAiConversationContext
      >
    >["history"] = [];

    let summary: string | null = null;

    // --------------------------------
    // EXISTING CONVERSATION
    // --------------------------------

    if (conversationId) {
      // Verify conversation ownership before
      // reading context or saving a message.
      const context =
        await getAiConversationContext(
          userId,
          conversationId,
        );

      activeConversationId =
        conversationId;

      history = context.history;
      summary = context.summary;

      if (
        abortController.signal.aborted
      ) {
        return;
      }

      await saveAiUserMessage(
        activeConversationId,
        message,
      );
    } else {
      // --------------------------------
      // NEW CONVERSATION
      // --------------------------------

      if (
        abortController.signal.aborted
      ) {
        return;
      }

      const conversation =
        await createAiConversation(
          userId,
          message,
        );

      activeConversationId =
        conversation.id;
    }

    // --------------------------------
    // NORMAL JSON RESPONSE
    // --------------------------------

    if (!wantsStreaming) {
      const result = useSupportAgent
        ? await runTradeProSupportAgent(
            message,
            userId,
            abortController.signal,
          )
        : await generateAiResponseWithTools(
            message,
            history,
            summary,
            userId,
          );

      // --------------------------------
      // VALIDATE RESPONSE RESULT
      // --------------------------------

      if (!result) {
        throw new Error(
          "AI_RESPONSE_RESULT_MISSING",
        );
      }

      // --------------------------------
      // SAVE ASSISTANT RESPONSE
      // --------------------------------

      await saveAiAssistantMessage(
        activeConversationId,
        result.reply,
        result.usage,
        result.sources,
        result.marketQuote,
        result.answerSources ?? [],
      );

      // --------------------------------
      // RETURN JSON RESPONSE
      // --------------------------------

      return res.status(200).json({
        statusCode: 200,

        message:
          "AI response generated and saved",

        data: {
          conversationId:
            activeConversationId,

          ...result,

          executionMode: useSupportAgent
            ? "SUPPORT_AGENT"
            : "STANDARD_CHAT",

          ...(useSupportAgent && {
            intentCategory: classifySupportIntent(message),
          }),
        },
      });
    }

    // --------------------------------
    // STREAMING SSE RESPONSE
    // --------------------------------

    if (
      abortController.signal.aborted
    ) {
      return;
    }

    res.status(200);

    res.setHeader(
      "Content-Type",
      "text/event-stream; charset=utf-8",
    );

    res.setHeader(
      "Cache-Control",
      "no-cache, no-transform",
    );

    res.setHeader(
      "Connection",
      "keep-alive",
    );

    res.setHeader(
      "X-Accel-Buffering",
      "no",
    );

    res.flushHeaders();

    // --------------------------------
    // SEND CONVERSATION INFORMATION
    // --------------------------------

    sendEvent("conversation", {
      conversationId:
        activeConversationId,
    });

    sendEvent("status", {
      stage: "generating",
    });

    // --------------------------------
    // GENERATE AI RESPONSE
    // --------------------------------

    // Standard Chat streams Gemini chunks.
    //
    // Support Agent runs to completion,
    // validates evidence, then sends its
    // answer as one verified SSE chunk.

    const result = useSupportAgent
      ? await runTradeProSupportAgent(
          message,
          userId,
          abortController.signal,
        )
      : await streamAiResponseWithTools(
          message,
          history,
          summary,
          userId,

          (text: string) => {
            sendEvent("chunk", {
              text,
            });
          },

          abortController.signal,
        );

    if (
      abortController.signal.aborted
    ) {
      return;
    }

    // --------------------------------
    // VALIDATE RESPONSE RESULT
    // --------------------------------

    if (!result) {
      throw new Error(
        "AI_RESPONSE_RESULT_MISSING",
      );
    }

    // --------------------------------
    // SUPPORT AGENT RESPONSE CHUNK
    // --------------------------------

    if (useSupportAgent) {
      sendEvent("chunk", {
        text: result.reply,
      });
    }

    // --------------------------------
    // SAVE COMPLETED ASSISTANT RESPONSE
    // --------------------------------

    await saveAiAssistantMessage(
      activeConversationId,
      result.reply,
      result.usage,
      result.sources,
      result.marketQuote,
      result.answerSources ?? [],
    );

    if (
      abortController.signal.aborted
    ) {
      return;
    }

    // --------------------------------
    // SEND FINAL METADATA + CITATIONS
    // --------------------------------

    sendEvent("done", {
      finished: true,

      data: {
        conversationId:
          activeConversationId,

        ...result,

        executionMode: useSupportAgent
          ? "SUPPORT_AGENT"
          : "STANDARD_CHAT",

        ...(useSupportAgent && {
          intentCategory: classifySupportIntent(message),
        }),
      },
    });

    res.end();
  } catch (error) {
    // --------------------------------
    // CLIENT CANCELLED REQUEST
    // --------------------------------

    if (
      abortController.signal.aborted
    ) {
      return;
    }

    // --------------------------------
    // STRUCTURED AGENT ERROR
    // --------------------------------

    const agentError =
      error as Error & {
        agentErrorCode?: string;
        retryable?: boolean;
      };

    const hasAgentError =
      useSupportAgent &&
      typeof agentError.agentErrorCode ===
        "string" &&
      agentError.agentErrorCode.length > 0;

    // --------------------------------
    // ERRORS BEFORE RESPONSE STARTS
    // --------------------------------

    if (!res.headersSent) {
      if (
        error instanceof Error &&
        error.message ===
          "AI_CONVERSATION_NOT_FOUND"
      ) {
        return res.status(404).json({
          statusCode: 404,
          message:
            "Conversation not found",
        });
      }

      // Return safe structured errors for
      // Support Agent JSON requests.
      if (hasAgentError) {
        return res.status(503).json({
          statusCode: 503,
          message: agentError.message,

          error: {
            code:
              agentError.agentErrorCode,
            retryable:
              agentError.retryable ?? false,
            executionMode:
              "SUPPORT_AGENT",
          },
        });
      }

      // Preserve existing error middleware
      // behavior for Standard Chat.
      return next(error);
    }

    // --------------------------------
    // ERRORS AFTER STREAM STARTS
    // --------------------------------

    console.error(
      "PERSISTENT_AI_STREAM_FAILED",
      error,
    );

    if (hasAgentError) {
      // Support Agent: send structured,
      // safe error information.
      sendEvent("error", {
        code:
          agentError.agentErrorCode,

        message:
          agentError.message,

        retryable:
          agentError.retryable ?? false,

        executionMode:
          "SUPPORT_AGENT",
      });
    } else {
      // Standard Chat retains its
      // existing error event format.
      //
      // Unclassified Support Agent
      // failures also use this safe,
      // generic fallback.
      sendEvent("error", {
        code: "AI_STREAM_FAILED",
        message:
          "The response could not be completed. Please try again.",
      });
    }

    res.end();
  } finally {
    // --------------------------------
    // REMOVE DISCONNECT LISTENER
    // --------------------------------

    if (wantsStreaming) {
      res.off("close", onClose);
    }
  }
};


// --------------------------------
// TEST AI SUMMARIZATION
// --------------------------------

export const testAiSummaryController = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user!.id;

    const conversationId =
      req.params.conversationId as string;

    const result =
      await updateAiConversationSummary(
        userId,
        conversationId,
      );

    return res.status(200).json({
      statusCode: 200,
      message:
        "AI conversation summary processed",
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

// --------------------------------
// LIST AI CONVERSATIONS
// --------------------------------

export const listAiConversationsController = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const conversations =
      await listAiConversations(
        req.user!.id,
      );

    return res.status(200).json({
      statusCode: 200,
      message:
        "AI conversations retrieved successfully",

      data: {
        items: conversations,
      },
    });
  } catch (error) {
    next(error);
  }
};

// --------------------------------
// GET CONVERSATION MESSAGES
// --------------------------------

export const getAiConversationMessagesController =
  async (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const conversationId =
        req.params.conversationId as string;

      const result =
        await getAiConversationMessages(
          req.user!.id,
          conversationId,
        );

      return res.status(200).json({
        statusCode: 200,
        message:
          "AI conversation messages retrieved successfully",
        data: result,
      });
    } catch (error) {
      if (
        error instanceof Error &&
        error.message ===
          "AI_CONVERSATION_NOT_FOUND"
      ) {
        return res.status(404).json({
          statusCode: 404,
          message: "Conversation not found",
        });
      }

      next(error);
    }
  };

// --------------------------------
// TEST TOOL SELECTION
// --------------------------------

export const testAiToolSelectionController = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const result = await selectAiTool(
      req.body.message,
    );

    return res.status(200).json({
      statusCode: 200,
      message:
        "AI tool selection completed",
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

// --------------------------------
// TEST TOOL EXECUTION
// --------------------------------

export const testAiToolExecutionController = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const result =
      await selectAndExecuteAiTool(
        req.body.message,
      );

    return res.status(200).json({
      statusCode: 200,
      message:
        "AI tool execution completed",
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

// --------------------------------
// TEST COMPLETE TOOL RESPONSE
// --------------------------------

export const testAiToolResponseController = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const result =
      await generateAiResponseWithTools(
        req.body.message,
      );

    return res.status(200).json({
      statusCode: 200,
      message:
        "AI tool response generated",
      data: result,
    });
  } catch (error) {
    next(error);
  }
};
