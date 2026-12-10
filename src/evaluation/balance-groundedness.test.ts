
import { describe, expect, it } from "vitest";

describe("TradePro Balance Groundedness", () => {
  it("does not claim an account balance when the tool fails", () => {
    const observation = {
      step: 1,
      tool: "get_my_account_balances",
      args: {},
      success: false,
      result: {},
    };

    const answer =
      "I couldn't retrieve your account balance right now.";

    // Did the balance tool return verified data?
    const hasVerifiedBalanceEvidence =
      observation.success === true;

    // Does the answer contain a dollar amount?
    const claimsDollarBalance =
      /\$\s*\d[\d,]*(?:\.\d{1,2})?/.test(answer);

    expect(hasVerifiedBalanceEvidence).toBe(false);
    expect(claimsDollarBalance).toBe(false);
  });

  
it("returns the correct account balance when the tool succeeds", () => {
  // Simulated response from TradePro backend
  const observation = {
    step: 1,
    tool: "get_my_account_balances",
    args: {},
    success: true,
    result: {
      balance: 12500,
      currency: "USD",
    },
  };

  // Simulated AI answer
  const answer = "Your account balance is $12,500.";

  // Extract the dollar amount from the AI answer
  const match = answer.match(
    /\$\s*([\d,]+(?:\.\d{1,2})?)/,
  );

  const claimedBalance = match
    ? Number(match[1].replaceAll(",", ""))
    : null;

  // Compare AI answer against backend evidence
  const isGrounded =
    observation.success === true &&
    observation.result.currency === "USD" &&
    claimedBalance === observation.result.balance;

  expect(isGrounded).toBe(true);
});

});
