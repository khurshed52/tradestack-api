
import type {
  AgentFailureCode,
} from "./agent.types.js";

export type AgentErrorResponse = {
  code: string;
  message: string;
  retryable: boolean;
};

export function getAgentErrorResponse(
  failureCode?: AgentFailureCode
): AgentErrorResponse {
  switch (failureCode) {
    // Keep the existing safe frontend timeout contract; server diagnostics
    // retain the precise provider-vs-overall failure code.
    case "PROVIDER_TIMEOUT":
    case "TIMEOUT":
      return {
        code: "AGENT_TIMEOUT",
        message:
          "This request took too long to complete. Please try again.",
        retryable: true,
      };

    case "PROVIDER_RATE_LIMITED":
    case "PROVIDER_UNAVAILABLE":
      return { code: "AGENT_PROVIDER_UNAVAILABLE", message: "The AI service is temporarily unavailable. Please try again later.", retryable: true };

    case "AUTH_REQUIRED":
      return {
        code: "AUTH_REQUIRED",
        message:
          "Please sign in to access your account information.",
        retryable: false,
      };

    case "MAX_STEPS_REACHED":
      return {
        code: "AGENT_LIMIT_REACHED",
        message:
          "I couldn't complete this request within the available processing limits.",
        retryable: true,
      };

    case "CANCELLED":
      return {
        code: "AGENT_CANCELLED",
        message:
          "The request was cancelled.",
        retryable: false,
      };

    case "NO_VERIFIED_EVIDENCE":
    case "RAG_EVIDENCE_INVALID":
    case "KYC_EVIDENCE_INVALID":
    case "ACCOUNT_EVIDENCE_INVALID":
    case "TRANSACTION_EVIDENCE_INVALID":
    case "FINAL_ANSWER_INVALID":
      return {
        code: "AGENT_VERIFICATION_FAILED",
        message:
          "I couldn't verify enough information to answer safely.",
        retryable: false,
      };

    case "TOOL_NOT_ALLOWED":
      return {
        code: "AGENT_ACTION_NOT_ALLOWED",
        message:
          "I can't perform that action.",
        retryable: false,
      };

    case "PLANNER_FAILED":
    case "TOOL_EXECUTION_FAILED":
    case "UNKNOWN_FAILURE":
    default:
      return {
        code: "AGENT_UNAVAILABLE",
        message:
          "I couldn't complete your request right now. Please try again later.",
        retryable: true,
      };
  }
}
