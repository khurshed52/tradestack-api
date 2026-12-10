import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ generate: vi.fn() }));
vi.mock("../modules/ai/tools/tool-executor.js", () => ({ executeAiTool: vi.fn() }));
vi.mock("../config/gemini.js", () => ({
  getGeminiClient: () => ({ models: { generateContent: mocks.generate } }),
}));
import { runAgent } from "../modules/ai/agent/agent.runner.js";
import { verifyAgentAnswer } from "../modules/ai/agent/agent.answer-verifier.js";
import { validateKycFinalAnswer, type KycEvidence } from "../modules/ai/agent/agent.evidence.js";

const question = "What is my current KYC status, and what are TradePro's identity verification requirements according to the KYC Verification Guide?";
const kyc: KycEvidence = {
  status: "IDENTITY_IN_PROGRESS", customerExists: true, profileExists: true,
  kycProfileExists: true, profileCompleted: true, identityVerified: false,
  agreementStepCompleted: false, nextStep: "Continue your existing identity session.", rejectionReason: null,
};
// Synthetic test evidence, not an assertion about actual TradePro policy.
const rag = {
  status: "KNOWLEDGE_FOUND", question, resultCount: 7,
  sources: Array.from({ length: 7 }, (_, i) => ({
    sourceId: `S${i}`, documentId: "test-guide", chunkId: `chunk-${i}`,
    title: "KYC Verification Guide", version: 2,
    content: "The test guide requires following the instructions in the identity session.",
    // Page deliberately absent: citations must not invent one.
  })),
};
async function mixed(answer: string, evidence: unknown = rag) {
  return runAgent({ message: question, userId: "test-user" }, async ({ goal, observations }) => {
    expect(goal).toBe(question);
    if (!observations.length) return { type: "TOOL", tool: "get_my_kyc_status", args: {} };
    if (observations.length === 1) return { type: "TOOL", tool: "search_platform_knowledge", args: { question } };
    return { type: "FINISH", answer };
  }, undefined, async (name, _args, context) => {
    expect(context?.userId).toBe("test-user");
    return name === "get_my_kyc_status" ? kyc : evidence;
  });
}
beforeEach(() => {
  mocks.generate.mockReset();
  mocks.generate.mockResolvedValue({ text: JSON.stringify({ supported: true, chunkIds: ["chunk-0"] }) });
});
describe("mixed authenticated KYC and RAG final answers", () => {
  it.each([
    "Your KYC status is IDENTITY_IN_PROGRESS.",
    "Your KYC status is in progress.",
    "Your KYC status is identity in progress.",
    "Your KYC status is **IDENTITY_IN_PROGRESS**.",
    "",
  ])("supplies authenticated status for omitted/paraphrased/formatted status: %s", async prefix => {
    const result = await mixed(`${prefix} The guide requires following the instructions in the identity session.`);
    expect(result.status).toBe("COMPLETED");
    expect(result.finalAnswer).toMatch(/^Your KYC status is IDENTITY_IN_PROGRESS\./);
    const verified = await verifyAgentAnswer(result.finalAnswer!, result.observations, new AbortController().signal);
    expect(verified.verified).toBe(true);
    expect(verified.answerSources).toEqual([
      { type: "TOOL_RESULT", toolName: "get_my_kyc_status" },
      expect.objectContaining({ type: "KNOWLEDGE_DOCUMENT", chunkId: "chunk-0", version: 2 }),
    ]);
    const source = verified.answerSources.find(s => s.type === "KNOWLEDGE_DOCUMENT");
    expect(source && "pageNumber" in source ? source.pageNumber : undefined).toBeUndefined();
    const input = JSON.parse(mocks.generate.mock.calls[0]![0].contents);
    expect(input.authenticatedKycEvidence.status).toBe("IDENTITY_IN_PROGRESS");
    expect(input.retrievedSources).toHaveLength(7);
  });
  it.each([
    "Your KYC status is APPROVED.",
    "Your KYC status is identity verified.",
    "Your KYC status is IDENTITY_IN_PROGRESS. Your KYC status is REJECTED.",
    "Your KYC status is AUTO_APPROVED.",
  ])("rejects contradictory or invented status: %s", async answer => {
    const result = await mixed(answer);
    expect(result.status).toBe("FAILED");
    expect(result.finalAnswer).toBeUndefined();
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it("does not mask a natural-language contradiction from semantic verification", async () => {
    const result = await mixed("You have already passed identity verification. Follow the guide instructions.");
    mocks.generate.mockResolvedValue({ text: JSON.stringify({ supported: false, chunkIds: [] }) });
    const verified = await verifyAgentAnswer(result.finalAnswer!, result.observations, new AbortController().signal);
    expect(verified.verified).toBe(false);
    expect(JSON.parse(mocks.generate.mock.calls[0]![0].contents).proposedAnswer).toContain("already passed");
  });
  it("rejects insufficient RAG evidence without fabricating document citations", async () => {
    const result = await mixed("Follow the guide.", { status: "NO_APPROVED_KNOWLEDGE", question, resultCount: 0, message: "No approved knowledge.", sources: [] });
    const verified = await verifyAgentAnswer(result.finalAnswer!, result.observations, new AbortController().signal);
    expect(verified).toEqual({ verified: false, reason: "AGENT_NO_RAG_EVIDENCE", answerSources: [] });
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it("does not reject general document discussion of other workflow states", async () => {
    const result = await mixed("The guide explains the APPROVED stage. Follow the identity session instructions.");
    const verified = await verifyAgentAnswer(result.finalAnswer!, result.observations, new AbortController().signal);
    expect(verified.verified).toBe(true); // semantic decision is explicitly mocked
    expect(mocks.generate).toHaveBeenCalledOnce();
  });
  it("preserves deterministic KYC-only behavior despite a contradictory draft", async () => {
    const result = await runAgent({ message: "My status?", userId: "test-user" }, async ({ observations }) => observations.length
      ? { type: "FINISH", answer: "Your KYC status is APPROVED." }
      : { type: "TOOL", tool: "get_my_kyc_status", args: {} }, undefined, async () => kyc);
    expect(result.finalAnswer).toBe(`Your KYC status is ${kyc.status}. ${kyc.nextStep}`);
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it("preserves RAG-only verification without adding a personal status or KYC citation", async () => {
    const result = await runAgent({ message: "What does the guide require?", userId: "test-user" }, async ({ observations }) => observations.length
      ? { type: "FINISH", answer: "Follow the instructions in the identity session." }
      : { type: "TOOL", tool: "search_platform_knowledge", args: { question } }, undefined, async () => rag);
    expect(result.finalAnswer).not.toContain("Your KYC status");
    const verified = await verifyAgentAnswer(result.finalAnswer!, result.observations, new AbortController().signal);
    expect(verified.verified).toBe(true);
    expect(verified.answerSources).toHaveLength(1);
    expect(verified.answerSources[0]?.type).toBe("KNOWLEDGE_DOCUMENT");
  });
  it("accepts a paraphrase at the syntax layer without treating it as authoritative evidence", () => {
    expect(validateKycFinalAnswer("Your KYC status is in progress.", kyc)).toBe(true);
    expect(validateKycFinalAnswer("Your KYC status is APPROVED.", kyc)).toBe(false);
  });
});
