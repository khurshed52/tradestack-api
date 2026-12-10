import { describe, expect, it } from "vitest";
import { getMissingEvidenceAction, getEvidenceRequirements } from "../modules/ai/agent/agent.evidence-policy.js";
import type { AgentObservation } from "../modules/ai/agent/agent.types.js";

const deposits = { tool: "get_my_fund_transactions", args: { type: "DEPOSIT", limit: 10 } };
const observation = (overrides: Partial<AgentObservation> = {}): AgentObservation => ({
  step: 1, tool: "get_my_fund_transactions", success: true,
  args: { type: "DEPOSIT", limit: 10 }, ...overrides,
});

describe("simple recent deposit evidence", () => {
  const variants = ["show", "list"].flatMap(verb =>
    ["", "please "].flatMap(prefix =>
      ["", " me"].flatMap(recipient =>
        ["recent", "latest"].flatMap(recency =>
          ["", ".", "!", "?"].map(punctuation =>
            `${prefix}${verb}${recipient} my ${recency} deposit transactions${punctuation}`)))));
  it.each(variants)("collects deposits for %s", goal => {
    expect(getMissingEvidenceAction(goal, [])).toEqual(deposits);
  });
  it("accepts case and whitespace variations", () => {
    expect(getMissingEvidenceAction("  PLEASE LIST ME MY  LATEST DEPOSIT TRANSACTIONS?  ", [])).toEqual(deposits);
  });
  it("stops when matching successful evidence exists", () => {
    expect(getMissingEvidenceAction("Show my recent deposit transactions.", [observation()])).toBeNull();
  });
  it.each([
    { success: false },
    { tool: "get_my_trading_accounts" as const },
    { args: undefined },
    { args: { limit: 10 } },
    { args: { type: "WITHDRAWAL", limit: 10 } },
    { args: { type: "DEPOSIT", limit: 5 } },
  ])("does not accept nonmatching evidence: %j", overrides => {
    expect(getMissingEvidenceAction("Show my recent deposit transactions.", [observation(overrides)])).toEqual(deposits);
  });
  it.each([
    "Show my last five deposits",
    "Show my recent deposit transactions limit 5",
    "Show my recent pending deposit transactions",
    "Show my recent deposit transactions with status COMPLETED",
    "Show my recent deposit transactions policy",
    "Show my recent deposit transactions and withdrawal policy",
    "Show my recent deposit transactions and withdrawals",
    "Show my recent deposit transactions and KYC status",
    "Show my recent deposit transactions and balance",
    "What is my withdrawal policy?",
    "Can you transfer money to another account?",
  ])("does not intercept %s", goal => {
    expect(getMissingEvidenceAction(goal, [])).toBeNull();
  });
});

describe("existing evidence workflows", () => {
  it("preserves balance then policy collection", () => {
    const goal = "What is my balance and withdrawal policy?";
    const balance = observation({ tool: "get_my_account_balances", args: {} });
    const policy = observation({ tool: "search_platform_knowledge", args: { question: goal } });
    expect(getMissingEvidenceAction(goal, [])).toEqual({ tool: "get_my_account_balances", args: {} });
    expect(getMissingEvidenceAction(goal, [balance])).toEqual({ tool: "search_platform_knowledge", args: { question: goal } });
    expect(getMissingEvidenceAction(goal, [balance, policy])).toBeNull();
    expect(getMissingEvidenceAction(goal, [{ ...balance, success: false }, policy])).toEqual({ tool: "get_my_account_balances", args: {} });
  });
  it.each([
    "Show deposits for my trading accounts",
    "Show my recent deposit transactions for my trading accounts",
  ])("preserves accounts then deposits for %s", goal => {
    const account = observation({ tool: "get_my_trading_accounts", args: {} });
    expect(getMissingEvidenceAction(goal, [])).toEqual({ tool: "get_my_trading_accounts", args: {} });
    expect(getMissingEvidenceAction(goal, [account])).toEqual(deposits);
    expect(getMissingEvidenceAction(goal, [account, observation()])).toBeNull();
    expect(getMissingEvidenceAction(goal, [account, observation({ success: false })])).toEqual(deposits);
  });

  
it("collects balances and withdrawal instructions", () => {
  const goal = "What is my balance and how can I withdraw money?";

  const balance = observation({
    tool: "get_my_account_balances",
    args: {},
  });

  const knowledge = observation({
    tool: "search_platform_knowledge",
    args: { question: goal },
  });

  // Both evidence categories are required.
  expect(getEvidenceRequirements(goal)).toMatchObject({
    balances: true,
    rag: true,
    transactions: false,
  });

  // First retrieve authenticated balances.
  expect(getMissingEvidenceAction(goal, [])).toEqual({
    tool: "get_my_account_balances",
    args: {},
  });

  // Then retrieve withdrawal documentation.
  expect(getMissingEvidenceAction(goal, [balance])).toEqual({
    tool: "search_platform_knowledge",
    args: { question: goal },
  });

  // No additional tool is needed after both succeed.
  expect(
    getMissingEvidenceAction(goal, [balance, knowledge]),
  ).toBeNull();

  // Failed retrieval does not satisfy the requirement.
  expect(
    getMissingEvidenceAction(goal, [
      balance,
      { ...knowledge, success: false },
    ]),
  ).toEqual({
    tool: "search_platform_knowledge",
    args: { question: goal },
  });
});

});
