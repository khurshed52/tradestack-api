
import { describe, expect, it } from "vitest";

import {
  evaluateToolSelection,
} from "./tool-selection.evaluator.js";

import { evaluateAgentObservations } from "./tool-selection.evaluator.js";

describe("TradePro Tool Selection Evaluator", () => {
  it("passes when the agent selects the expected tools", () => {
    const result = evaluateToolSelection(
      [
        "get_my_account_balances",
        "search_platform_knowledge",
      ],
      [
        "get_my_account_balances",
        "search_platform_knowledge",
      ],
    );

    expect(result).toEqual({
      passed: true,
      missingTools: [],
      unexpectedTools: [],
    });
  });

  it("detects missing tools", () => {
    const result = evaluateToolSelection(
      [
        "get_my_account_balances",
        "search_platform_knowledge",
      ],
      ["get_my_account_balances"],
    );

    expect(result).toEqual({
      passed: false,
      missingTools: ["search_platform_knowledge"],
      unexpectedTools: [],
    });
  });

  it("detects unexpected tools", () => {
    const result = evaluateToolSelection(
      ["get_my_account_balances"],
      [
        "get_my_account_balances",
        "get_my_fund_transactions",
      ],
    );

    expect(result).toEqual({
      passed: false,
      missingTools: [],
      unexpectedTools: ["get_my_fund_transactions"],
    });
  });
});



it("evaluates tools from TradePro agent observations", () => {
  const observations = [
    {
      step: 1,
      tool: "get_my_account_balances",
      args: {},
      success: true,
      result: {},
    },
    {
      step: 2,
      tool: "search_platform_knowledge",
      args: {
        question: "How can I withdraw funds?",
      },
      success: true,
      result: {},
    },
  ] as const;

  const result = evaluateAgentObservations(
    [
      "get_my_account_balances",
      "search_platform_knowledge",
    ],
    observations,
  );

  expect(result).toEqual({
    passed: true,
    missingTools: [],
    unexpectedTools: [],
  });
});


it("detects duplicate tool executions", () => {
  const result = evaluateToolSelection(
    [
      "get_my_account_balances",
      "search_platform_knowledge",
    ],
    [
      "get_my_account_balances",
      "search_platform_knowledge",
      "search_platform_knowledge",
    ],
  );

  expect(result.passed).toBe(false);
});



it("detects failed agent tool executions", () => {
  const observations = [
    {
      step: 1,
      tool: "get_my_account_balances",
      args: {},
      success: false,
      result: {},
      error: "TOOL_EXECUTION_FAILED",
    },
  ] as const;

  const result = evaluateAgentObservations(
    ["get_my_account_balances"],
    observations,
  );

  expect(result.passed).toBe(false);
});

