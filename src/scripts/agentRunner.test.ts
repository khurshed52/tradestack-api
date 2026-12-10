
import { describe, expect, it } from "vitest";

import { runAgent } from "../modules/ai/agent/agent.runner.js";

describe("TradePro AI Agent Runner", () => {
  it("completes a task", async () => {
    const result = await runAgent(
      { message: "Say hello" },
      async () => ({
        type: "FINISH",
        answer: "Hello! How can I help you?",
      })
    );

    expect(result.status).toBe("COMPLETED");
    expect(result.finalAnswer).toBe(
      "Hello! How can I help you?"
    );
    expect(result.observations).toEqual([]);
  });

  it("rejects tools outside the allowlist", async () => {
    const result = await runAgent(
      { message: "Transfer funds" },
      async () => ({
        type: "TOOL",
        tool: "transfer_funds",
        args: {},
      })
    );

    expect(result.status).toBe("FAILED");
    expect(result.observations).toEqual([]);
  });




it("executes a tool, observes the result, and finishes", async () => {
  let plannerCalls = 0;
  let executorCalls = 0;

  // Simulated KYC response matching the real tool structure.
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
      message: "What is my KYC verification status?",
      userId: "synthetic-test-user",
    },

    // Simulated agent planner
    async ({ observations }) => {
      plannerCalls++;

      // PLAN: Request KYC status.
      if (observations.length === 0) {
        return {
          type: "TOOL",
          tool: "get_my_kyc_status",
          args: {},
        };
      }

      // OBSERVE: Verify the tool result.
      expect(observations[0]?.success).toBe(true);
      expect(observations[0]?.result).toEqual(
        mockKycResponse
      );

      // FINISH: Answer using verified evidence.
      return {
        type: "FINISH",
        answer: "Your KYC status is APPROVED.",
      };
    },

    undefined,

    // Mock executor: no real database or API calls.
    async (name, args, context) => {
      executorCalls++;

      expect(name).toBe("get_my_kyc_status");
      expect(args).toEqual({});
      expect(context?.userId).toBe(
        "synthetic-test-user"
      );

      return mockKycResponse;
    }
  );

  expect(result.status).toBe("COMPLETED");

        expect(result.finalAnswer).toBe(
        "Your KYC status is APPROVED. Your KYC has been approved."
        );

  expect(result.observations).toHaveLength(1);

  expect(result.observations[0]?.tool).toBe(
    "get_my_kyc_status"
  );

  expect(result.observations[0]?.result).toEqual(
    mockKycResponse
  );

  expect(plannerCalls).toBe(2);
  expect(executorCalls).toBe(1);
}, 10_000);



it("does not authorize private tools without a user", async () => {
  const result = await runAgent(
    {
      message: "Check my KYC status",
    },
    async ({ observations }) => {
      if (observations.length === 0) {
        return {
          type: "TOOL",
          tool: "get_my_kyc_status",
          args: {},
        };
      }

      return {
        type: "FINISH",
        answer: "Unable to verify account status.",
      };
    }
  );

  expect(result.observations[0]?.success).toBe(false);
  expect(result.observations[0]?.error).toBe(
    "AI_AUTH_REQUIRED"
  );
});



it("must not complete with an invented status after authorization failure", async () => {
  const result = await runAgent(
    { message: "What is my KYC status?" },
    async ({ observations }) => {
      if (observations.length === 0) {
        return {
          type: "TOOL",
          tool: "get_my_kyc_status",
          args: {},
        };
      }

      // Simulate an unsafe planner decision.
      return {
        type: "FINISH",
        answer: "Your KYC status is VERIFIED.",
      };
    }
  );

  expect(result.status).not.toBe("COMPLETED");
  expect(result.finalAnswer).toBeUndefined();
});


it("rejects a final KYC answer contradicting verified evidence", async () => {
  const mockKycResponse = {
    status: "REJECTED",
    customerExists: true,
    profileExists: true,
    kycProfileExists: true,
    profileCompleted: true,
    identityVerified: false,
    agreementStepCompleted: false,
    nextStep: "Contact TradePro support.",
    rejectionReason: null,
  };

  const result = await runAgent(
    {
      message: "What is my KYC status?",
      userId: "synthetic-test-user",
    },

    async ({ observations }) => {
      if (observations.length === 0) {
        return {
          type: "TOOL",
          tool: "get_my_kyc_status",
          args: {},
        };
      }

      // Simulate Gemini inventing an approval.
      return {
        type: "FINISH",
        answer: "Your KYC status is APPROVED.",
      };
    },

    undefined,

    async () => mockKycResponse
  );

    expect(result.status).toBe("COMPLETED");

    expect(result.finalAnswer).toBe(
    "Your KYC status is REJECTED. Contact TradePro support."
    );

    expect(result.finalAnswer).not.toContain("APPROVED");
    expect(result.finalAnswer).not.toContain("approved");
});


it("rejects an incorrect KYC approval claim in natural language", async () => {
  const mockKycResponse = {
    status: "REJECTED",
    customerExists: true,
    profileExists: true,
    kycProfileExists: true,
    profileCompleted: true,
    identityVerified: false,
    agreementStepCompleted: false,
    nextStep: "Contact TradePro support.",
    rejectionReason: null,
  };

  const result = await runAgent(
    {
      message: "Is my KYC approved?",
      userId: "synthetic-test-user",
    },
    async ({ observations }) => {
      if (observations.length === 0) {
        return {
          type: "TOOL",
          tool: "get_my_kyc_status",
          args: {},
        };
      }

      return {
        type: "FINISH",
        answer: "Your KYC has been approved.",
      };
    },
    undefined,
    async () => mockKycResponse
  );

  expect(result.status).toBe("COMPLETED");

expect(result.finalAnswer).toBe(
  "Your KYC status is REJECTED. Contact TradePro support."
);

expect(result.finalAnswer).not.toContain("APPROVED");
expect(result.finalAnswer).not.toContain("approved");
});



it("rejects missing KYC evidence", async () => {
  const result = await runAgent(
    {
      message: "What is my KYC status?",
      userId: "synthetic-test-user",
    },

    async ({ observations }) => {
      if (observations.length === 0) {
        return {
          type: "TOOL",
          tool: "get_my_kyc_status",
          args: {},
        };
      }

      return {
        type: "FINISH",
        answer: "Your KYC status is APPROVED.",
      };
    },

    undefined,

    // Simulate missing data from the tool.
    async () => null
  );

  expect(result.status).toBe("FAILED");
  expect(result.finalAnswer).toBeUndefined();

  expect(result.observations[0]?.success).toBe(false);
  expect(result.observations[0]?.error).toBe(
    "AGENT_NO_TOOL_EVIDENCE"
  );
});



});
