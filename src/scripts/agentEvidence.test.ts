
import { describe, expect, it } from "vitest";

import {
  getEvidenceRequirements,
  getMissingEvidenceAction,
} from "../modules/ai/agent/agent.evidence-policy.js";

describe("Mixed balance and withdrawal evidence", () => {
  const question =
    "What is my balance and how can I withdraw money?";

  it("requires both balance and documentation evidence", () => {
    const requirements = getEvidenceRequirements(question);

    expect(requirements.balances).toBe(true);
    expect(requirements.rag).toBe(true);
    expect(requirements.transactions).toBe(false);

    const first = getMissingEvidenceAction(question, []);

    expect(first).toEqual({
      tool: "get_my_account_balances",
      args: {},
    });

    const second = getMissingEvidenceAction(question, [
      {
        step: 1,
        tool: "get_my_account_balances",
        success: true,
        result: {},
      },
    ]);

    expect(second).toEqual({
      tool: "search_platform_knowledge",
      args: { question },
    });
  });
});
