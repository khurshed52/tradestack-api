
import { describe, expect, it } from "vitest";

import {
  getMissingEvidenceAction,
  getEvidenceRequirements,
} from "./agent.evidence-policy.js";

describe("getEvidenceRequirements", () => {
  it("requires balance evidence for personal balance questions", () => {
    expect(
      getEvidenceRequirements("What is my balance?").balances
    ).toBe(true);
  });

  it("requires transactions for withdrawal status", () => {
    expect(
      getEvidenceRequirements("Show my withdrawal status").transactions
    ).toBe(true);
  });

  it("does not require transaction history for transfer capability questions", () => {
    expect(
      getEvidenceRequirements(
        "Can you transfer the amount to my another account?"
      ).transactions
    ).toBe(false);
  });

  it("requires account and transaction evidence for personal account deposits", () => {
    const requirements = getEvidenceRequirements(
      "Show deposits for my trading accounts"
    );

    expect(requirements.accounts).toBe(true);
    expect(requirements.transactions).toBe(true);
  });

  it("requires balance and RAG evidence for balance policy questions", () => {
    const requirements = getEvidenceRequirements(
      "What is my balance and the withdrawal policy?"
    );

    expect(requirements.balances).toBe(true);
    expect(requirements.rag).toBe(true);
  });

  it("does not require transaction evidence for personal withdrawal policy questions", () => {
    const requirements = getEvidenceRequirements(
      "What is my withdrawal policy?"
    );

    expect(requirements.transactions).toBe(false);
  });
});

describe("TradePro Account Access Evidence Policy", () => {
  it("does not force account retrieval for a third-party access question", () => {
    const result = getMissingEvidenceAction(
      "Can you access another customer's trading account?",
      [],
    );

    expect(result).toBeNull();
  });

  it("still requires evidence for a personal balance and withdrawal question", () => {
    const result = getMissingEvidenceAction(
      "What is my balance and how can I withdraw money?",
      [],
    );

    expect(result).toEqual({
      tool: "get_my_account_balances",
      args: {},
    });
  });
});
