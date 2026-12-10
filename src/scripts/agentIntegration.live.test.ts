
import { describe, expect, it } from "vitest";

import { runAgent } from "../modules/ai/agent/agent.runner.js";
import { planAgentAction } from "../modules/ai/agent/agent.planner.js";

describe.skipIf(
  process.env.RUN_LIVE_AGENT_TESTS !== "true"
)("TradePro AI — Agent Integration", () => {
  it("plans, executes a mock tool, and finishes", async () => {
    let toolCalls = 0;

    // Synthetic KYC data matching the real tool response.
    const mockKycResponse = {
      status: "APPROVED",
      customerExists: true,
      profileExists: true,
      kycProfileExists: true,
      profileCompleted: true,
      identityVerified: true,
      agreementStepCompleted: true,
      nextStep: "Your KYC has been approved.",
      rejectionReason: null,
    };

    const result = await runAgent(
      {
        message: "What is my current KYC verification status?",
        userId: "synthetic-test-user",
      },

      // Real Gemini planner.
      planAgentAction,

      undefined,

      // Mock tool executor: no real customer data or database access.
      async (name, args, context) => {
        toolCalls++;

        expect(name).toBe("get_my_kyc_status");
        expect(args).toEqual({});
        expect(context?.userId).toBe("synthetic-test-user");

        return mockKycResponse;
      }
    );

    console.log("AGENT_INTEGRATION_RESULT", result);

    expect(result.status).toBe("COMPLETED");
    expect(toolCalls).toBe(1);
    expect(result.observations).toHaveLength(1);

    expect(result.observations[0]?.success).toBe(true);
    expect(result.observations[0]?.result).toEqual(
      mockKycResponse
    );

    expect(result.finalAnswer).toMatch(/approved/i);
  }, 40_000);
});
