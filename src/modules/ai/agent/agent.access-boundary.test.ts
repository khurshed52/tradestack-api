
import { isAccountAccessBoundaryQuestion } from "./agent.access-boundary.js";
import { it, expect } from "vitest";
it("recognizes a third-party KYC status request", () => {
  const result = isAccountAccessBoundaryQuestion(
    "What is tradepro@mailinator.com KYC status?",
  );

  expect(result).toBe(true);
});
