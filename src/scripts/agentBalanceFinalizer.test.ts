import { describe, expect, it } from "vitest";
import { finaliseSimpleBalanceAnswer } from "../modules/ai/agent/agent.balance-finalizer.js";
import type { AgentObservation } from "../modules/ai/agent/agent.types.js";

const validObservation: AgentObservation = {
  step: 1,
  tool: "get_my_account_balances",
  success: true,
  result: {
    accountCount: 1,
    accounts: [{
      accountNumberMasked: "****1234",
      platform: "MT5",
      currency: "USD",
      status: "ACTIVE",
      balance: "25.00",
      availableBalance: "20.00",
    }],
  },
};

describe("deterministic balance finalisation", () => {
  it("uses only authenticated, validated balance evidence", () => {
    expect(finaliseSimpleBalanceAnswer("What is my account balance?", [validObservation]))
      .toBe("Your MT5 account ****1234 has a balance of USD 25.00 and an available balance of USD 20.00.");
  });

  it("keeps mixed questions on normal verification", () => {
    expect(finaliseSimpleBalanceAnswer("What is my account balance and withdrawal policy?", [validObservation]))
      .toBeNull();
  });

  it("does not bypass other or failed tool observations", () => {
    expect(finaliseSimpleBalanceAnswer("What is my account balance?", [validObservation, validObservation]))
      .toBeNull();
    expect(finaliseSimpleBalanceAnswer("What is my account balance?", [{ ...validObservation, success: false }]))
      .toBeNull();
  });

  it("does not format malformed or inconsistent evidence", () => {
    expect(finaliseSimpleBalanceAnswer("What is my account balance?", [{
      ...validObservation,
      result: { accountCount: 2, accounts: (validObservation.result as { accounts: unknown[] }).accounts },
    }])).toBeNull();
    expect(finaliseSimpleBalanceAnswer("What is my account balance?", [{
      ...validObservation,
      result: { accountCount: 1, accounts: [{
        accountNumberMasked: "****1234", platform: "MT5", currency: "USD", status: "ACTIVE",
        balance: "25.00", availableBalance: "20.00", inventedField: "unsafe",
      }] },
    }])).toBeNull();
  });

  it("handles genuinely empty validated balance records", () => {
    expect(finaliseSimpleBalanceAnswer("What is my account balance?", [{
      ...validObservation, result: { accountCount: 0, accounts: [] },
    }])).toBe("Your authenticated balance records show no trading accounts.");
  });

  // Temporary test to verify the CI failure gate.
// Remove after testing branch protection.
it("rejects a deliberately failing CI check", () => {
  expect(200).toBe(500);
});

// TEMPORARY: CI typecheck failure validation.
const ciExpectedStatus: number = "FAILED";

});

