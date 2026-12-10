
import type {
  Request,
  Response,
  NextFunction,
} from "express";

import {
  generateAiResponse,
  streamAiResponse,
} from "../ai.service.js";

import {
  createAiConversation,
  saveAiAssistantMessage,
  saveAiUserMessage,
  getAiConversationContext,
  listAiConversations,
  getAiConversationMessages,
} from "../ai-conversation.service.js";

import {
  updateAiConversationSummary,
} from "../ai-summary.service.js";

import {
  selectAiTool,
  selectAndExecuteAiTool,
  generateAiResponseWithTools,
  streamAiResponseWithTools,
} from "../ai-tool-selection.service.js";

import { runAgent } from "../agent/agent.runner.js";
import { planAgentAction } from "../agent/agent.planner.js";
import { verifyAgentAnswer } from "../agent/agent.answer-verifier.js";

import type {
  AgentPlanner,
} from "../agent/agent.runner.js";

import type {
  AgentObservation,
} from "../agent/agent.types.js";

import {
  validateAccountEvidence,
} from "../agent/agent.account-evidence.js";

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
// WITHOUT PERSISTENT MEMORY / RAG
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

async function runTradeProSupportAgent(
  message: string,
  userId: string,
  signal: AbortSignal,
) {
  // --------------------------------
  // EXECUTE AGENT
  // --------------------------------

  const allowedTools = new Set([
    "get_my_kyc_status",
    "search_platform_knowledge",
     "get_my_trading_accounts",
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
    !result.finalAnswer
  ) {
    throw new Error(
      "AI_AGENT_RUN_FAILED",
    );
  }

  // --------------------------------
  // CHECK REQUIRED EVIDENCE
  // --------------------------------


  // --------------------------------
  // CHECK REQUIRED EVIDENCE
  // --------------------------------


const requiresPersonalKyc =
  /\b(my|mine|our)\b/i.test(message) &&
  /\b(kyc|identity verification|verification status|identity documents?)\b/i.test(
    message,
  );


  const requiresWithdrawalPolicy =
    /\b(withdrawal|withdrawals|withdraw)\b/i.test(
      message,
    ) &&
    /\b(policy|policies|rules|requirements|procedures)\b/i.test(
      message,
    );

  const requiresPersonalWithdrawal =
    /\b(my|mine|me)\b/i.test(message) &&
    /\b(withdrawal|withdrawals|withdraw)\b/i.test(
      message,
    );


  const requiresGeneralKnowledge =
    /\b(requirements?|documents?|procedures?|polic(?:y|ies)|guidelines?|instructions?)\b/i.test(
      message,
    );

  // --------------------------------
  // IDENTIFY AVAILABLE EVIDENCE
  // --------------------------------

  const hasKyc = result.observations.some(
    (observation: AgentObservation) =>
      observation.tool === "get_my_kyc_status" &&
      observation.success,
  );

  const hasRag = result.observations.some(
    (observation: AgentObservation) =>
      observation.tool === "search_platform_knowledge" &&
      observation.success,
  );

  const hasTransactions = result.observations.some(
    (observation: AgentObservation) =>
      observation.tool === "get_my_fund_transactions" &&
      observation.success,
  );

  // --------------------------------
  // KYC + DOCUMENTATION REQUIREMENT
  // --------------------------------

  if (
    requiresPersonalKyc &&
    requiresGeneralKnowledge &&
    (!hasKyc || !hasRag)
  ) {
    if (process.env.NODE_ENV === "development") {
      console.warn(
        "[Support Agent Debug] Required KYC/RAG evidence missing",
        { hasKyc, hasRag },
      );
    }

    throw new Error("AGENT_REQUIRED_EVIDENCE_MISSING");
  }

  // --------------------------------
  // PERSONAL WITHDRAWAL REQUIREMENT
  // --------------------------------

  if (
    requiresPersonalWithdrawal &&
    !hasTransactions
  ) {
    if (process.env.NODE_ENV === "development") {
      console.warn(
        "[Support Agent Debug] Transaction evidence missing",
        { hasTransactions },
      );
    }

    throw new Error(
      "AGENT_REQUIRED_TRANSACTION_EVIDENCE_MISSING",
    );
  }

  // --------------------------------
  // WITHDRAWAL POLICY REQUIREMENT
  // --------------------------------

  if (
    requiresWithdrawalPolicy &&
    !hasRag
  ) {
    if (process.env.NODE_ENV === "development") {
      console.warn(
        "[Support Agent Debug] Withdrawal policy evidence missing",
        { hasRag },
      );
    }

    throw new Error("AGENT_REQUIRED_EVIDENCE_MISSING");
  }



if (requiresWithdrawalPolicy) {
  const hasPolicyEvidence =
    result.observations.some(
      (observation: AgentObservation) =>
        observation.tool ===
          "search_platform_knowledge" &&
        observation.success
    );

  if (!hasPolicyEvidence) {
    throw new Error(
      "AGENT_REQUIRED_EVIDENCE_MISSING"
    );
  }
}

  if (
    requiresPersonalKyc &&
    requiresGeneralKnowledge
  ) {
    const hasKyc = result.observations.some(
      (observation: AgentObservation) =>
        observation.tool ===
          "get_my_kyc_status" &&
        observation.success,
    );

    const hasRag = result.observations.some(
      (observation: AgentObservation) =>
        observation.tool ===
          "search_platform_knowledge" &&
        observation.success,
    );

    if (!hasKyc || !hasRag) {
      if (
        process.env.NODE_ENV ===
        "development"
      ) {
        console.warn(
          "[Support Agent Debug] Required evidence missing",
          {
            hasKyc,
            hasRag,
          },
        );
      }

      throw new Error(
        "AGENT_REQUIRED_EVIDENCE_MISSING",
      );
    }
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

  // --------------------------------
  // BLOCK FAILED TOOL EXECUTIONS
  // --------------------------------

  if (
    result.observations.some(
      (observation: AgentObservation) =>
        !observation.success,
    )
  ) {
    throw new Error(
      "AI_AGENT_TOOL_FAILED",
    );
  }

  // --------------------------------
  // RAG-ONLY OR MIXED KYC + RAG
  // --------------------------------

  if (
  result.observations.some(
    (observation) =>
      observation.tool === "get_my_trading_accounts"
  ) &&
  result.observations.length !== 1
) {
  throw new Error("AGENT_MIXED_ACCOUNT_NOT_SUPPORTED");
}

  if (ragObservations.length > 0) {
    const verification =
      await verifyAgentAnswer(
        result.finalAnswer,
        result.observations,
        signal,
      );

    signal.throwIfAborted();

    if (!verification.verified) {
      if (
        process.env.NODE_ENV ===
        "development"
      ) {
        console.warn(
          "[Support Agent Debug] Answer verification failed",
          {
            reason: verification.reason,
          },
        );
      }

      throw new Error(
        "AGENT_ANSWER_VERIFICATION_FAILED",
      );
    }

    if (
      process.env.NODE_ENV ===
      "development"
    ) {
      console.log(
        "[Support Agent Debug] Answer verified",
        {
          kycToolCalls:
            kycObservations.length,
          ragToolCalls:
            ragObservations.length,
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

  // --------------------------------
// VERIFIED TRADING-ACCOUNTS ANSWER
// --------------------------------

const accountObservations = result.observations.filter(
  (observation) =>
    observation.tool === "get_my_trading_accounts" &&
    observation.success
);

// Account-only requests use deterministic
// data from the authenticated backend tool.

if (
  accountObservations.length === 1 &&
  result.observations.length === 1
) {
  const validation = validateAccountEvidence(
    accountObservations[0]!.result
  );

  if (!validation.valid) {
    throw new Error("AGENT_ACCOUNT_EVIDENCE_INVALID");
  }

  const { accountCount, accounts } =
    validation.evidence;

  const reply =
    accountCount === 0
      ? "You currently have no trading accounts."
      : [
          `You currently have ${accountCount} trading account${accountCount === 1 ? "" : "s"}:`,
          "",
          ...accounts.map(
            (account, index) =>
              `${index + 1}. Account ${account.accountNumberMasked} — ` +
              `Platform: ${account.platform}, ` +
              `Currency: ${account.currency}, ` +
              `Status: ${account.status}.`
          ),
        ].join("\n");

  return {
    reply,

    usage: {
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
    },

    sources: [],
    marketQuote: null,

    answerSources: [
      {
        type: "TOOL_RESULT" as const,
        toolName: "get_my_trading_accounts",
      },
    ],
  };
}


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
// --------------------------------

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

  try {
    // --------------------------------
    // AUTHENTICATED USER
    // --------------------------------

    const userId = req.user!.id;

    // --------------------------------
    // DEVELOPMENT AGENT FEATURE FLAG
    // --------------------------------

    const useSupportAgent =
      process.env.NODE_ENV ===
        "development" &&
      process.env.ENABLE_SUPPORT_AGENT ===
        "true" &&
      req.get("x-ai-agent") ===
        "support";

    if (
      process.env.NODE_ENV ===
      "development"
    ) {
      console.log(
        "[AI Execution Mode]",
        {
          requestedAgent:
            req.get("x-ai-agent") ?? null,

          supportAgentEnabled:
            process.env
              .ENABLE_SUPPORT_AGENT ===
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
    // AGENT RESPONSE CHUNK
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
      },
    });

    res.end();
  } catch (error) {
    if (
      abortController.signal.aborted
    ) {
      return;
    }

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

      return next(error);
    }

    // --------------------------------
    // ERRORS AFTER STREAM STARTS
    // --------------------------------

    console.error(
      "PERSISTENT_AI_STREAM_FAILED",
      error,
    );

    sendEvent("error", {
      code: "AI_STREAM_FAILED",
      message:
        "The response could not be completed. Please try again.",
    });

    res.end();
  } finally {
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
