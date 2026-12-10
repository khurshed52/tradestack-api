
import { describe, expect, it } from "vitest";
import { evaluateAgentRuns } from "./agent-evaluation.runner.js";

describe("TradePro Agent Evaluation Runner", () => {
  it("evaluates multiple agent runs and summarizes results", () => {
    const report = evaluateAgentRuns([
      {
        id: "kyc-001",
        expectedTools: ["get_my_kyc_status"],
        observations: [
          {
            step: 1,
            tool: "get_my_kyc_status",
            args: {},
            success: true,
            result: {},
          },
        ],
      },
      {
        id: "balance-001",
        expectedTools: ["get_my_account_balances"],
        observations: [
          {
            step: 1,
            tool: "get_my_account_balances",
            args: {},
            success: false,
            result: {},
          },
        ],
      },
    ]);

    expect(report.results).toEqual([
      {
        id: "kyc-001",
        passed: true,
        missingTools: [],
        unexpectedTools: [],
      },
      {
        id: "balance-001",
        passed: false,
        missingTools: [],
        unexpectedTools: [],
      },
    ]);

    expect(report.summary).toEqual({
      totalCases: 2,
      passedCases: 1,
      failedCases: 1,
      accuracyPercent: 50,
    });
  });
});
