import { afterEach, beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ generate: vi.fn(), getClient: vi.fn() }));
vi.mock("../config/gemini.js", () => ({ getGeminiClient: m.getClient }));
vi.mock("../modules/account/trading-account.service.js", () => ({ listMyTradingAccounts: vi.fn() }));
vi.mock("../modules/funds/funds.service.js", () => ({ getTransactionHistory: vi.fn() }));
import { planAgentAction } from "../modules/ai/agent/agent.planner.js";
const fetchMock = vi.fn();
const decision = (tool = "get_my_fund_transactions", args: unknown = { type: "DEPOSIT", limit: 10 }) => ({ type: "TOOL", tool, args, answer: null });
const response = (value: unknown) => new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: typeof value === "string" ? value : JSON.stringify(value) } }] }), { status: 200 });
const input = () => ({ goal: "Show my recent deposit transactions", observations: [], signal: new AbortController().signal });
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("AGENT_PROVIDER", "groq"); vi.stubEnv("GROQ_API_KEY", "synthetic-key");
  vi.stubGlobal("fetch", fetchMock);
  m.getClient.mockReturnValue({ models: { generateContent: m.generate } });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
it.each([
  ["get_my_fund_transactions", { type: "DEPOSIT", limit: 10 }],
  ["get_my_account_balances", {}], ["get_my_kyc_status", {}],
  ["get_my_trading_accounts", {}], ["search_platform_knowledge", { question: "Synthetic policy?" }],
])("validates Groq tool %s through existing dispatch", async (tool, args) => {
  fetchMock.mockResolvedValue(response(decision(tool as string, args)));
  expect((await planAgentAction(input())).type).toBe("TOOL");
  expect(m.getClient).not.toHaveBeenCalled();
  const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
  expect(body.model).toBe("openai/gpt-oss-20b"); expect(body.max_completion_tokens).toBe(1024);
});
it("preserves constrained FINISH after valid deposit evidence", async () => {
  fetchMock.mockResolvedValue(response({ type: "FINISH", tool: null, args: null, answer: "No matching deposits." }));
  const observations = [{ step: 1, tool: "get_my_fund_transactions" as const, success: true, args: { type: "DEPOSIT", limit: 10 }, result: { totalMatchingTransactions: 0, returnedCount: 0, hasMore: false, appliedFilters: { type: "DEPOSIT", status: null }, transactions: [] } }];
  expect(await planAgentAction({ ...input(), observations, finaliseOnly: true })).toEqual({ type: "FINISH", answer: "No matching deposits." });
  const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
  expect(body.response_format.json_schema.schema.properties.type.enum).toEqual(["FINISH"]);
});
it("rejects malformed JSON without retry", async () => {
  fetchMock.mockResolvedValue(response("not json"));
  await expect(planAgentAction(input())).rejects.toThrow(); expect(fetchMock).toHaveBeenCalledTimes(1);
});
it("rejects unapproved tools", async () => {
  fetchMock.mockResolvedValue(response(decision("execute_transfer", {})));
  await expect(planAgentAction(input())).rejects.toThrow();
});
it.each([429, 503])("retries HTTP %i within existing limits", async status => {
  fetchMock.mockResolvedValueOnce(new Response(null, { status })).mockResolvedValueOnce(response(decision()));
  expect((await planAgentAction(input())).type).toBe("TOOL"); expect(fetchMock).toHaveBeenCalledTimes(2);
});
it("classifies exhausted 503 and does not use Gemini fallback", async () => {
  vi.stubEnv("AGENT_ENABLE_MODEL_FALLBACK", "true"); vi.stubEnv("AGENT_FALLBACK_MODEL", "gemini-2.5-flash");
  fetchMock.mockImplementation(async () => new Response(null, { status: 503 }));
  await expect(planAgentAction(input())).rejects.toThrow("AGENT_PROVIDER_UNAVAILABLE");
  expect(fetchMock).toHaveBeenCalledTimes(2); expect(m.getClient).not.toHaveBeenCalled();
});
it("rejects missing key before network", async () => {
  vi.stubEnv("GROQ_API_KEY", "");
  await expect(planAgentAction(input())).rejects.toThrow("GROQ_NOT_CONFIGURED"); expect(fetchMock).not.toHaveBeenCalled();
});
it("propagates active cancellation without retry", async () => {
  fetchMock.mockImplementation((_url, options) => new Promise((_resolve, reject) => options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true })));
  const controller = new AbortController(); const result = planAgentAction({ ...input(), signal: controller.signal });
  controller.abort(new Error("USER_CANCELLED"));
  await expect(result).rejects.toThrow("USER_CANCELLED"); expect(fetchMock).toHaveBeenCalledTimes(1);
});
it("classifies attempt timeout and cleans up timer", async () => {
  vi.useFakeTimers();
  fetchMock.mockImplementation((_url, options) => new Promise((_resolve, reject) => options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true })));
  const check = expect(planAgentAction({ ...input(), deadlineAt: Date.now() + 15000 })).rejects.toThrow("AGENT_PLANNER_ATTEMPT_TIMEOUT");
  await vi.advanceTimersByTimeAsync(12001); await check;
  expect(fetchMock).toHaveBeenCalledTimes(1); expect(vi.getTimerCount()).toBe(0);
});
it.each(["gemini", undefined])("retains Gemini path for %s", async provider => {
  if (provider === undefined) delete process.env.AGENT_PROVIDER; else vi.stubEnv("AGENT_PROVIDER", provider);
  m.generate.mockResolvedValue({ text: JSON.stringify(decision()) });
  expect((await planAgentAction(input())).type).toBe("TOOL"); expect(fetchMock).not.toHaveBeenCalled();
});
it("allows additional knowledge retrieval for a mixed KYC question", async () => {
  fetchMock.mockResolvedValue(response(decision("search_platform_knowledge", { question: "Synthetic KYC policy?" })));
  const result = await planAgentAction({ ...input(), goal: "My KYC status and verification policy?", observations: [{ step: 1, tool: "get_my_kyc_status", success: true, result: { status: "REGISTERED" } }] });
  expect(result.type).toBe("TOOL");
  const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
  expect(body.response_format.json_schema.schema.properties.type.enum).toEqual(["TOOL", "FINISH"]);
});
it("rejects a duplicate tool decision in constrained finalisation", async () => {
  fetchMock.mockResolvedValue(response(decision()));
  await expect(planAgentAction({ ...input(), finaliseOnly: true, observations: [{ step: 1, tool: "get_my_fund_transactions", success: true, args: { type: "DEPOSIT", limit: 10 }, result: { totalMatchingTransactions: 0, returnedCount: 0, hasMore: false, appliedFilters: { type: "DEPOSIT", status: null }, transactions: [] } }] })).rejects.toThrow("AGENT_INVALID_FINALISATION_DECISION");
});
it("rejects expired overall deadlines without a request", async () => {
  await expect(planAgentAction({ ...input(), deadlineAt: Date.now() - 1 })).rejects.toThrow("AGENT_TIMEOUT");
  expect(fetchMock).not.toHaveBeenCalled();
});
it("rejects extra fields through strict Zod validation", async () => {
  fetchMock.mockResolvedValue(response({ ...decision(), unexpected: true }));
  await expect(planAgentAction(input())).rejects.toThrow(); expect(fetchMock).toHaveBeenCalledTimes(1);
});
