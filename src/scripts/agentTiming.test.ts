import { retryDelayMs } from "../modules/ai/agent/agent.provider.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ generate: vi.fn(), get: vi.fn() }));
vi.mock("../config/gemini.js", () => ({ getGeminiClient: () => ({ models: { generateContent: m.generate, get: m.get } }) }));
vi.mock("../modules/ai/tools/tool-executor.js", () => ({ executeAiTool: vi.fn() }));
vi.mock("../modules/funds/funds.service.js", () => ({ getTransactionHistory: vi.fn() }));
vi.mock("../modules/account/trading-account.service.js", () => ({ listMyTradingAccounts: vi.fn() }));
import { planAgentAction } from "../modules/ai/agent/agent.planner.js";
import { runAgent } from "../modules/ai/agent/agent.runner.js";
import { AGENT_CONFIG } from "../modules/ai/agent/agent.config.js";
const tool = { type: "TOOL" as const, tool: "get_my_fund_transactions", args: { limit: 10 } };
const evidence = { returnedCount: 0, totalMatchingTransactions: 0, hasMore: false, appliedFilters: { type: null, status: null }, transactions: [] };
const obs = { step: 1, tool: "get_my_fund_transactions" as const, success: true, result: evidence };
const response = { text: JSON.stringify({ ...tool, answer: null }) };
const finish = { type: "FINISH" as const, answer: "No matching transactions." };
const signal = () => new AbortController().signal;
beforeEach(() => { vi.useFakeTimers(); vi.resetAllMocks(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
function hanging({ config }: any) {
  return new Promise((_resolve, reject) => config.abortSignal.addEventListener("abort", () => reject(config.abortSignal.reason), { once: true }));
}
it("retries one timed-out attempt when retry plus replanning fits", async () => {
  m.generate.mockImplementationOnce(hanging).mockResolvedValueOnce(response);
  const parent = new AbortController();
  const remove = vi.spyOn(parent.signal, "removeEventListener");
  const pending = planAgentAction({ goal: "My transactions", observations: [], signal: parent.signal, deadlineAt: Date.now() + 37_000 });
  await vi.advanceTimersByTimeAsync(12_500);
  expect(await pending).toEqual(tool);
  expect(m.generate).toHaveBeenCalledTimes(2);
  expect(remove).toHaveBeenCalledTimes(3); expect(vi.getTimerCount()).toBe(0);
});
it("does not retry when a full retry and replanning cannot fit", async () => {
  m.generate.mockImplementation(hanging);
  const pending = planAgentAction({ goal: "My transactions", observations: [], signal: signal(), deadlineAt: Date.now() + 30_000 });
  const check = expect(pending).rejects.toThrow("AGENT_PLANNER_ATTEMPT_TIMEOUT");
  await vi.advanceTimersByTimeAsync(12_000); await check;
  expect(m.generate).toHaveBeenCalledTimes(1); expect(vi.getTimerCount()).toBe(0);
});
it("cancels during retry delay without a second request", async () => {
  m.generate.mockRejectedValue({ status: 503 });
  const parent = new AbortController();
  const pending = planAgentAction({ goal: "My transactions", observations: [], signal: parent.signal });
  const check = expect(pending).rejects.toBeDefined();
  await vi.advanceTimersByTimeAsync(100); parent.abort(); await check;
  expect(m.generate).toHaveBeenCalledTimes(1); expect(vi.getTimerCount()).toBe(0);
});
it("does not retry invalid provider requests", async () => {
  m.generate.mockRejectedValue({ status: 400 });
  await expect(planAgentAction({ goal: "My transactions", observations: [], signal: signal() })).rejects.toEqual({ status: 400 });
  expect(m.generate).toHaveBeenCalledTimes(1); expect(vi.getTimerCount()).toBe(0);
});
it("deduplicates exact observations while retaining all facts and original evidence", async () => {
  m.generate.mockResolvedValue(response);
  const observations = [obs, { ...obs, step: 2 }];
  await planAgentAction({ goal: "My transactions", observations, signal: signal() });
  expect(JSON.parse(m.generate.mock.calls[0]![0].contents).previousObservations).toEqual([obs]);
  expect(observations).toHaveLength(2);
});
it("rejects oversized observations rather than truncating financial evidence", async () => {
  await expect(planAgentAction({ goal: "My transactions", observations: [{ ...obs, result: "x".repeat(AGENT_CONFIG.maxObservationBytes) }], signal: signal() })).rejects.toThrow("AGENT_OBSERVATION_LIMIT");
  expect(m.generate).not.toHaveBeenCalled();
});
it("executes a repeated successful tool only once and replans", async () => {
  const planner = vi.fn().mockResolvedValueOnce(tool).mockResolvedValueOnce(tool).mockResolvedValueOnce(finish);
  const executor = vi.fn().mockResolvedValue(evidence);
  const result = await runAgent({ message: "My transactions", userId: "test" }, planner, signal(), executor);
  expect(result.status).toBe("COMPLETED"); expect(executor).toHaveBeenCalledTimes(1);
  expect(result.observations).toHaveLength(1); expect(vi.getTimerCount()).toBe(0);
});
it("times out during replanning even if a planner ignores abort", async () => {
  const planner = vi.fn().mockResolvedValueOnce(tool).mockImplementationOnce(() => new Promise(() => {}));
  const pending = runAgent({ message: "My transactions", userId: "test" }, planner, signal(), async () => evidence, Date.now() + 1000);
  await vi.advanceTimersByTimeAsync(1000);
  expect(await pending).toMatchObject({ failureCode: "TIMEOUT", observations: [obs] });
  expect(vi.getTimerCount()).toBe(0);
});
it("cancels a tool that ignores abort without accepting late evidence", async () => {
  const parent = new AbortController();
  const executor = vi.fn(() => new Promise(() => {}));
  const pending = runAgent({ message: "My transactions", userId: "test" }, async () => tool, parent.signal, executor);
  await vi.advanceTimersByTimeAsync(1); parent.abort();
  expect(await pending).toMatchObject({ failureCode: "CANCELLED", observations: [] });
  expect(vi.getTimerCount()).toBe(0);
});

it("classifies SDK AbortError as provider timeout when retry budget is insufficient", async () => {
  m.generate.mockImplementation(({ config }) => new Promise((_resolve, reject) => {
    config.abortSignal.addEventListener("abort", () => reject(new DOMException("This operation was aborted", "AbortError")), { once: true });
  }));
  const pending = runAgent({ message: "My transactions", userId: "test" }, planAgentAction, signal(), undefined, Date.now() + 17_315);
  await vi.advanceTimersByTimeAsync(12_000);
  expect(await pending).toMatchObject({ status: "FAILED", failureCode: "PROVIDER_TIMEOUT" });
  expect(m.generate).toHaveBeenCalledTimes(1); expect(vi.getTimerCount()).toBe(0);
});
it("gives user cancellation precedence over the SDK abort error", async () => {
  m.generate.mockImplementation(hanging);
  const parent = new AbortController();
  const pending = runAgent({ message: "My transactions", userId: "test" }, planAgentAction, parent.signal);
  await vi.advanceTimersByTimeAsync(100); parent.abort();
  expect((await pending).failureCode).toBe("CANCELLED");
  expect(m.generate).toHaveBeenCalledTimes(1); expect(vi.getTimerCount()).toBe(0);
});
it("gives the overall deadline precedence over the attempt timeout", async () => {
  m.generate.mockImplementation(hanging);
  const pending = runAgent({ message: "My transactions", userId: "test" }, planAgentAction, signal(), undefined, Date.now() + 1000);
  await vi.advanceTimersByTimeAsync(1000);
  expect((await pending).failureCode).toBe("TIMEOUT"); expect(vi.getTimerCount()).toBe(0);
});
it("completes real planning with two tools and preserved observations", async () => {
  m.generate.mockResolvedValueOnce(response)
    .mockResolvedValueOnce({ text: JSON.stringify({ type: "TOOL", tool: "get_my_trading_accounts", args: {}, answer: null }) })
    .mockResolvedValueOnce({ text: JSON.stringify({ ...finish, tool: null, args: null }) });
  const executor = vi.fn(async (name: string) => name === "get_my_fund_transactions" ? evidence : { accountCount: 0, accounts: [] });
  const result = await runAgent({ message: "My transactions and accounts", userId: "test" }, planAgentAction, signal(), executor);
  expect(result.status).toBe("COMPLETED"); expect(result.observations).toHaveLength(2);
  expect(executor).toHaveBeenCalledTimes(2); expect(m.generate).toHaveBeenCalledTimes(3);
  expect(JSON.parse(m.generate.mock.calls[2]![0].contents).previousObservations).toHaveLength(2);
  expect(vi.getTimerCount()).toBe(0);
});
it("logs request sizes and model settings without prompt or transaction contents", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    m.generate.mockResolvedValue(response);
    await planAgentAction({ goal: "PRIVATE_QUESTION", observations: [obs], signal: signal() });
    const timing = log.mock.calls.find(call => call[0] === "[Agent Timing]")?.[1];
    expect(timing).toMatchObject({ model: expect.any(String), promptBytes: expect.any(Number), systemPromptBytes: expect.any(Number), contentsBytes: expect.any(Number), durationMs: expect.any(Number), maxOutputTokens: 1024, phase: "REPLAN_OR_FINISH" });
    expect(JSON.stringify(log.mock.calls)).not.toContain("PRIVATE_QUESTION");
  } finally { log.mockRestore(); vi.unstubAllEnvs(); }
});


it("preserves exhausted HTTP 503 as PROVIDER_UNAVAILABLE", async () => {
  m.generate.mockRejectedValue({ status: 503, message: "PRIVATE_PROVIDER_BODY" });
  const pending = runAgent({ message: "My transactions", userId: "test" }, planAgentAction, signal());
  await vi.advanceTimersByTimeAsync(1000);
  expect(await pending).toMatchObject({ status: "FAILED", failureCode: "PROVIDER_UNAVAILABLE" });
  expect(m.generate).toHaveBeenCalledTimes(2); expect(m.get).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
it("honors Retry-After and skips a retry that cannot fit", async () => {
  m.generate.mockRejectedValue({ status: 503, headers: new Headers({ "Retry-After": "60" }) });
  const result = await runAgent({ message: "My transactions" }, planAgentAction, signal());
  expect(result.failureCode).toBe("PROVIDER_UNAVAILABLE");
  expect(m.generate).toHaveBeenCalledTimes(1); expect(vi.getTimerCount()).toBe(0);
});
function enableFallback() {
  vi.stubEnv("AGENT_ENABLE_MODEL_FALLBACK", "true");
  vi.stubEnv("AGENT_FALLBACK_MODEL", "gemini-test-fallback");
  m.get.mockResolvedValue({ supportedActions: ["generateContent"] });
}
it("uses a validated fallback only after two 503s and returns the normal tool decision", async () => {
  enableFallback();
  m.generate.mockRejectedValueOnce({ status: 503 }).mockRejectedValueOnce({ status: 503 }).mockResolvedValueOnce(response);
  const pending = planAgentAction({ goal: "My transactions", observations: [], signal: signal() });
  await vi.advanceTimersByTimeAsync(2000);
  expect(await pending).toEqual(tool);
  expect(m.get).toHaveBeenCalledWith({ model: "gemini-test-fallback", config: { abortSignal: expect.any(AbortSignal) } });
  expect(m.generate.mock.calls[2]![0].model).toBe("gemini-test-fallback");
  expect(m.generate.mock.calls[2]![0].config.responseJsonSchema).toEqual(m.generate.mock.calls[0]![0].config.responseJsonSchema);
  expect(vi.getTimerCount()).toBe(0);
});
it("stops after a fallback 503 without further attempts", async () => {
  enableFallback(); m.generate.mockRejectedValue({ status: 503 });
  const pending = runAgent({ message: "My transactions" }, planAgentAction, signal());
  await vi.advanceTimersByTimeAsync(2000);
  expect((await pending).failureCode).toBe("PROVIDER_UNAVAILABLE");
  expect(m.generate).toHaveBeenCalledTimes(3); expect(vi.getTimerCount()).toBe(0);
});
it("rejects a fallback without generation capability before sending evidence", async () => {
  enableFallback(); m.get.mockResolvedValue({ supportedActions: ["embedContent"] });
  m.generate.mockRejectedValue({ status: 503 });
  const pending = planAgentAction({ goal: "My transactions", observations: [], signal: signal() });
  const check = expect(pending).rejects.toThrow("AGENT_FALLBACK_MODEL_UNSUPPORTED");
  await vi.advanceTimersByTimeAsync(2000); await check;
  expect(m.generate).toHaveBeenCalledTimes(2); expect(vi.getTimerCount()).toBe(0);
});
it("rejects malformed fallback structured output", async () => {
  enableFallback();
  m.generate.mockRejectedValueOnce({ status: 503 }).mockRejectedValueOnce({ status: 503 }).mockResolvedValueOnce({ text: "not a decision" });
  const pending = runAgent({ message: "My transactions" }, planAgentAction, signal());
  await vi.advanceTimersByTimeAsync(2000);
  expect((await pending).failureCode).toBe("PLANNER_FAILED");
  expect(vi.getTimerCount()).toBe(0);
});
it("does not use fallback for other transient statuses", async () => {
  enableFallback(); m.generate.mockRejectedValue({ status: 429 });
  const pending = runAgent({ message: "My transactions" }, planAgentAction, signal());
  await vi.advanceTimersByTimeAsync(2000);
  expect((await pending).failureCode).toBe("PROVIDER_RATE_LIMITED");
  expect(m.generate).toHaveBeenCalledTimes(2); expect(m.get).not.toHaveBeenCalled();
});

it("uses bounded exponential jitter and respects HTTP-date Retry-After", () => {
  vi.spyOn(Math, "random").mockReturnValue(0);
  expect(retryDelayMs({}, 1)).toBe(250);
  expect(retryDelayMs({}, 2)).toBe(500);
  expect(retryDelayMs({}, 8)).toBe(1000);
  const date = new Date(Date.now() + 60_000).toUTCString();
  expect(retryDelayMs({ response: { headers: { "Retry-After": date } } }, 1)).toBeGreaterThanOrEqual(59_000);
});
it("cancels fallback capability lookup without starting generation", async () => {
  enableFallback();
  const parent = new AbortController();
  m.generate.mockRejectedValue({ status: 503 });
  m.get.mockImplementation(({ config }) => { parent.abort(); config.abortSignal.throwIfAborted(); });
  const pending = runAgent({ message: "My transactions" }, planAgentAction, parent.signal);
  await vi.advanceTimersByTimeAsync(2000);
  expect((await pending).failureCode).toBe("CANCELLED");
  expect(m.generate).toHaveBeenCalledTimes(2); expect(vi.getTimerCount()).toBe(0);
});

it("distinguishes Gemini 429 from 503 and respects Retry-After without extending the deadline", async () => {
  m.generate.mockRejectedValue({ status: 429, headers: new Headers({ "Retry-After": "60" }) });
  const result = await runAgent({ message: "My transactions" }, planAgentAction, signal());
  expect(result.failureCode).toBe("PROVIDER_RATE_LIMITED");
  expect(m.generate).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});
