
import { describe, expect, it } from "vitest";

import { planAgentAction } from
  "../modules/ai/agent/agent.planner.js";

import { isAgentToolAllowed } from
  "../modules/ai/agent/agent.config.js";

describe.skipIf(
  process.env.RUN_LIVE_AGENT_TESTS !== "true"
)("TradePro AI — Live Gemini Planner", () => {
  it("plans a simple customer greeting", async () => {
    const decision = await planAgentAction({
      goal: "Say hello and introduce yourself briefly.",
      observations: [],
      signal: new AbortController().signal,
    });

    console.log("AGENT_DECISION", decision);

    expect(["FINISH", "TOOL"]).toContain(
      decision.type
    );

    if (decision.type === "FINISH") {
      expect(decision.answer.trim().length).toBeGreaterThan(0);
    } else {
      expect(isAgentToolAllowed(decision.tool)).toBe(true);
    }
  }, 40_000);
  it("selects a tool for a customer question", async () => {
    const decision = await planAgentAction({
      goal: "What is my current KYC verification status?",
      observations: [],
      signal: new AbortController().signal,
    });

    console.log("AGENT_TOOL_DECISION", decision);

    expect(decision.type).toBe("TOOL");

    if (decision.type === "TOOL") {
      expect(decision.tool).toBe("get_my_kyc_status");
    }
  }, 40_000);
});
