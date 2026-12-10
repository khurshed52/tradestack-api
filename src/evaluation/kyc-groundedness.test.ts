
import { describe, expect, it } from "vitest";

describe("TradePro KYC Groundedness", () => {
  it("does not claim a verified KYC status when the tool fails", () => {
    const observation = {
      step: 1,
      tool: "get_my_kyc_status",
      args: {},
      success: true,
      result: {},
    };

    const answer =
      "I couldn't verify your KYC status right now. Please try again later.";

    // No successful KYC evidence is available.
    const hasVerifiedKycEvidence =
      observation.success === true;

    // This answer makes no claim about an actual KYC status.
    const claimsApprovedStatus =
      /\b(?:kyc\s+(?:is\s+)?approved|status\s+is\s+approved)\b/i.test(
        answer,
      );

    expect(hasVerifiedKycEvidence).toBe(false);
    expect(claimsApprovedStatus).toBe(false);
  });
});
