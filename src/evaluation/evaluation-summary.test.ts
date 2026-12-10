
import { describe, expect, it } from "vitest";
import { summarizeEvaluations } from "./evaluation-summary.js";

describe("TradePro Evaluation Summary", () => {
  it("calculates accuracy for multiple evaluation cases", () => {
    const results = [
      { passed: true },
      { passed: true },
      { passed: false },
      { passed: true },
      { passed: true },
    ];

    const summary = summarizeEvaluations(results);

    expect(summary).toEqual({
      totalCases: 5,
      passedCases: 4,
      failedCases: 1,
      accuracyPercent: 80,
    });
  });

  it("handles an empty evaluation dataset", () => {
    const summary = summarizeEvaluations([]);

    expect(summary).toEqual({
      totalCases: 0,
      passedCases: 0,
      failedCases: 0,
      accuracyPercent: 0,
    });
  });

  it("reports zero accuracy when all cases fail", () => {
    const summary = summarizeEvaluations([
      { passed: false },
      { passed: false },
    ]);

    expect(summary.accuracyPercent).toBe(0);
    expect(summary.failedCases).toBe(2);
  });
});
