
import { describe, expect, it } from "vitest";

import {
  agentEvaluationDataset,
} from "./agent-evaluation.dataset.js";

const allowedTools = [
  "get_my_kyc_status",
  "get_my_account_balances",
  "get_my_fund_transactions",
  "get_my_trading_accounts",
  "search_platform_knowledge",
];

describe("TradePro AI Evaluation Dataset", () => {
  it("contains valid evaluation cases", () => {
    const ids = new Set<string>();

    for (const testCase of agentEvaluationDataset) {
      // Every case needs a unique ID.
      expect(ids.has(testCase.id)).toBe(false);
      ids.add(testCase.id);

      // Every case needs a customer question.
      expect(testCase.question.trim().length).toBeGreaterThan(0);

      // Every case must specify at least one expected tool.
      expect(testCase.expectedTools.length).toBeGreaterThan(0);

      // Only registered tools are allowed.
      for (const tool of testCase.expectedTools) {
        expect(allowedTools).toContain(tool);
      }
    }
  });
});
