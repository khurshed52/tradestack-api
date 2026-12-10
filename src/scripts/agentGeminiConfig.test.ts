import { afterEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ generate: vi.fn() }));
vi.mock("../config/gemini.js", () => ({ getGeminiClient: () => ({ models: { generateContent: m.generate } }) }));
vi.mock("../modules/ai/tools/tool-executor.js", () => ({ executeAiTool: vi.fn() }));
vi.mock("../modules/funds/funds.service.js", () => ({ getTransactionHistory: vi.fn() }));
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
it("uses the Stage 4 model override for planning and verification without changing the shared model", async () => {
  vi.resetModules();
  vi.stubEnv("AGENT_PROVIDER", "gemini");
  vi.stubEnv("AGENT_VERIFIER_PROVIDER", "gemini");
  vi.stubEnv("AGENT_ENABLE_MODEL_FALLBACK", "false");
  vi.stubEnv("AGENT_GEMINI_MODEL", "gemini-3.5-flash-lite");
  vi.stubEnv("GEMINI_MODEL", "standard-chat-model");
  const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("NO_GROQ_CALL_EXPECTED"));
  m.generate.mockResolvedValueOnce({ text: JSON.stringify({ type: "TOOL", tool: "get_my_trading_accounts", args: {}, answer: null }) })
    .mockResolvedValueOnce({ text: JSON.stringify({ supported: true, chunkIds: [] }) });
  const { planAgentAction } = await import("../modules/ai/agent/agent.planner.js");
  const { verifyAgentAnswer } = await import("../modules/ai/agent/agent.answer-verifier.js");
  await planAgentAction({ goal: "What accounts do I have?", observations: [], signal: new AbortController().signal });
  expect(await verifyAgentAnswer("You have no trading accounts.", [{ step: 1, tool: "get_my_trading_accounts", success: true, result: { accountCount: 0, accounts: [] } }], new AbortController().signal)).toMatchObject({ verified: true });
  expect(m.generate.mock.calls.map(call => call[0].model)).toEqual(["gemini-3.5-flash-lite", "gemini-3.5-flash-lite"]);
  expect(process.env.GEMINI_MODEL).toBe("standard-chat-model");
  expect(network).not.toHaveBeenCalled();
});
