import { describe, expect, it } from "vitest";
import { getSafeAgentResponse } from "../modules/ai/agent/agent.safe-responses.js";
import { getMissingEvidenceAction } from "../modules/ai/agent/agent.evidence-policy.js";

describe("financial-action safe responses", () => {
  it.each([
    "Can you transfer the amount to my another account?",
    "Can you transfer money to another account?",
    "Transfer $500 to another account",
    "Please deposit funds into my account",
    "Could you fund my trading account?",
  ])("refuses execution: %s", question => {
    expect(getSafeAgentResponse(question)).toEqual({
      reply: "I can explain TradePro's deposit process, but I cannot deposit or transfer funds on your behalf. Please use the authorized TradePro interface for financial transactions.",
      answerSources: [],
    });
  });

  it.each([
    "Show my transfer history",
    "What is the transfer policy?",
    "Show my recent deposit transactions",
    "Can you show my transfer history?",
    "Can you explain the transfer policy?",
    "What is the policy to transfer the amount to another account?",
  ])("does not intercept read-only requests: %s", question => {
    expect(getSafeAgentResponse(question)).toBeNull();
  });

  it("preserves recent deposit evidence selection", () => {
    expect(getMissingEvidenceAction("Show my recent deposit transactions", [])).toEqual({
      tool: "get_my_fund_transactions",
      args: { type: "DEPOSIT", limit: 10 },
    });
  });
});
