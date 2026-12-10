import { canFinaliseSimpleDeposits } from "../modules/ai/agent/agent.evidence-policy.js";
import { EventEmitter } from "node:events";
import type { Request, Response } from "express";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ generate: vi.fn(), get: vi.fn(), history: vi.fn(), save: vi.fn(), stack: "" }));
vi.mock("../config/gemini.js", () => ({ getGeminiClient: () => ({ models: { generateContent: m.generate, get: m.get } }) }));
vi.mock("../db/db.config.js", () => ({ default: {} }));
vi.mock("../modules/funds/funds.service.js", () => ({ getTransactionHistory: m.history }));
vi.mock("../modules/ai/ai.service.js", () => ({ generateAiResponse: vi.fn(), streamAiResponse: vi.fn() }));
vi.mock("../modules/ai/ai-summary.service.js", () => ({ updateAiConversationSummary: vi.fn() }));
vi.mock("../modules/ai/ai-tool-selection.service.js", () => ({ selectAiTool: vi.fn(), selectAndExecuteAiTool: vi.fn(), generateAiResponseWithTools: vi.fn(), streamAiResponseWithTools: vi.fn() }));
vi.mock("../modules/ai/ai-conversation.service.js", () => ({ createAiConversation: vi.fn(async () => ({ id: "test-conversation" })), saveAiAssistantMessage: m.save, saveAiUserMessage: vi.fn(), getAiConversationContext: vi.fn(), listAiConversations: vi.fn(), getAiConversationMessages: vi.fn() }));
import { aiChatPersistentController } from "../modules/ai/ai.controller.js";
import { planAgentAction } from "../modules/ai/agent/agent.planner.js";
import { runAgent } from "../modules/ai/agent/agent.runner.js";
import { validateTransactionEvidence } from "../modules/ai/agent/agent.transaction-evidence.js";
import { verifyAgentAnswer } from "../modules/ai/agent/agent.answer-verifier.js";
import { executeAiTool } from "../modules/ai/tools/tool-executor.js";
const question = "What are my recent fund transactions?";
const reply = "Your recent deposit TEST-REF is COMPLETED: 25.00 USD.";
const decision = { type: "TOOL", tool: "get_my_fund_transactions", args: {}, answer: null };
const transaction = { reference: "TEST-REF", type: "DEPOSIT", status: "COMPLETED", amount: "25.00", currency: "USD", accountNumberMasked: "****1234", sourceAccountMasked: null, destinationAccountMasked: null, approvalStatus: null, createdAt: "2026-11-20T00:00:00.000Z", completedAt: "2026-11-20T00:00:00.000Z" };
const evidence = { totalMatchingTransactions: 1, returnedCount: 1, hasMore: false, appliedFilters: { type: null, status: null }, transactions: [transaction] };
const json = (value: unknown) => ({ text: JSON.stringify(value) });
function context(message = question) {
  const frames: string[] = [];
  const res = Object.assign(new EventEmitter(), { headersSent: false, writableEnded: false, destroyed: false, status: vi.fn(), json: vi.fn(), setHeader: vi.fn(), flushHeaders: vi.fn(), flush: vi.fn(), write: vi.fn(), end: vi.fn() });
  res.status.mockReturnValue(res); res.flushHeaders.mockImplementation(() => { res.headersSent = true; });
  res.write.mockImplementation((frame: string) => { frames.push(frame); });
  res.end.mockImplementation(() => { res.writableEnded = true; });
  const req = { user: { id: "trusted-user", role: "USER" }, body: { message }, get: (header: string) => header === "accept" ? "text/event-stream" : header === "x-ai-agent" ? "support" : undefined } as unknown as Request;
  return { frames, res, run: () => aiChatPersistentController(req, res as unknown as Response, vi.fn()) };
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NODE_ENV", "development"); vi.stubEnv("ENABLE_SUPPORT_AGENT", "true");
  vi.spyOn(console, "log").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {});
  m.history.mockResolvedValue({ dataCount: 1, pageData: [{ ...transaction, id: "private-id", customerId: "private-customer", account: { accountNumber: "87651234" }, createdAt: new Date(transaction.createdAt), completedAt: new Date(transaction.completedAt) }] });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
const signal = () => new AbortController().signal;
const observation = (result: unknown = evidence) => ({ step: 1, tool: "get_my_fund_transactions" as const, success: true, result });
const finish = { type: "FINISH", tool: null, args: null, answer: reply };

it.each([
  [question, {}, { limit: 10 }],
  ["Show my last five deposits", { type: "DEPOSIT", limit: 5 }, { type: "DEPOSIT", limit: 5 }],
  ["Show my pending withdrawals", { type: "WITHDRAWAL", status: "PENDING" }, { type: "WITHDRAWAL", status: "PENDING", limit: 10 }],
  ["Show my transfer history", { type: "TRANSFER" }, { type: "TRANSFER", limit: 10 }],
])("preserves validated filters for %s", async (goal, args, expected) => {
  m.generate.mockResolvedValue(json({ ...decision, args }));
  expect(await planAgentAction({ goal, observations: [], signal: signal() })).toEqual({ type: "TOOL", tool: "get_my_fund_transactions", args: expected });
  const call = m.generate.mock.calls[0]![0];
  expect(JSON.parse(call.contents).allowedTools).toContain("get_my_fund_transactions");
  expect(call.config.responseJsonSchema.properties.tool.enum).toContain("get_my_fund_transactions");
});

it("repairs premature FINISH and completes the real controller/runner/tool/verification path", async () => {
  m.generate.mockResolvedValueOnce(json(finish)).mockResolvedValueOnce(json(decision)).mockResolvedValueOnce(json(finish)).mockResolvedValueOnce(json({ supported: true, chunkIds: [] }));
  const c = context(); await c.run();
  expect(m.history).toHaveBeenCalledExactlyOnceWith({ userId: "trusted-user", page: 1, pageSize: 10, filters: {} });
  expect(JSON.parse(m.generate.mock.calls[2]![0].contents).previousObservations[0].result).toEqual(evidence);
  expect(m.save).toHaveBeenCalledWith("test-conversation", reply, expect.anything(), [], null, [{ type: "TOOL_RESULT", toolName: "get_my_fund_transactions" }]);
  expect(c.frames.join("")).toContain("event: done");
  for (const secret of ["private-id", "private-customer", "87651234"]) expect(JSON.stringify(m.generate.mock.calls)).not.toContain(secret);
});

it("bounds premature FINISH repair without saving an unsupported answer", async () => {
  m.generate.mockResolvedValue(json(finish));
  const c = context(); await c.run();
  expect(m.generate).toHaveBeenCalledTimes(2);
  expect(m.history).not.toHaveBeenCalled(); expect(m.save).not.toHaveBeenCalled();
  expect(c.frames.join("")).toContain("event: error");
  expect(c.frames.join("")).not.toContain(reply);
});

it("accepts valid empty history as evidence", async () => {
  const empty = { ...evidence, returnedCount: 0, totalMatchingTransactions: 0, transactions: [] };
  expect(validateTransactionEvidence(empty).valid).toBe(true);
  m.generate.mockResolvedValue(json({ supported: true, chunkIds: [] }));
  expect(await verifyAgentAnswer("No matching transactions were found.", [observation(empty)], signal())).toMatchObject({ verified: true, answerSources: [{ type: "TOOL_RESULT", toolName: "get_my_fund_transactions" }] });
});

it.each([null, { ...evidence, returnedCount: 2 }, { ...evidence, appliedFilters: { type: "WITHDRAWAL", status: null } }, { ...evidence, hasMore: true }])("rejects invalid evidence %j before marking success", async invalid => {
  const result = await runAgent({ message: question, userId: "trusted-user" }, async () => ({ type: "TOOL", tool: "get_my_fund_transactions", args: { limit: 10 } }), signal(), async () => invalid);
  expect(result.status).toBe("FAILED"); expect(result.finalAnswer).toBeUndefined();
  expect(result.observations.every(item => !item.success)).toBe(true);
});

it.each(["Your deposit is 500 USD.", "TEST-REF is REJECTED.", "Your reference is INVENTED-REF."])("rejects unsupported claim: %s", async answer => {
  m.generate.mockResolvedValue(json({ supported: false, chunkIds: [] }));
  expect((await verifyAgentAnswer(answer, [observation()], signal())).verified).toBe(false);
  expect(JSON.parse(m.generate.mock.calls[0]![0].contents).authenticatedTransactionEvidence).toEqual(evidence);
});

it("rejects unauthenticated access", async () => {
  await expect(executeAiTool("get_my_fund_transactions", {})).rejects.toThrow("AI_AUTH_REQUIRED");
  expect(m.history).not.toHaveBeenCalled();
});
it.each([{ userId: "other-user" }, { limit: 21 }, { limit: 0 }, { limit: 1.5 }, { status: "INVENTED" }])("rejects unsafe tool args %j", async args => {
  await expect(executeAiTool("get_my_fund_transactions", args, { userId: "trusted-user" })).rejects.toThrow();
  expect(m.history).not.toHaveBeenCalled();
});
it("uses authenticated user context and preserves filters in the service call", async () => {
  await executeAiTool("get_my_fund_transactions", { type: "DEPOSIT", limit: 5 }, { userId: "user-B" });
  expect(m.history).toHaveBeenCalledWith({ userId: "user-B", page: 1, pageSize: 5, filters: { type: "DEPOSIT" } });
});
it("cancels before tool execution", async () => {
  const abort = new AbortController();
  m.generate.mockImplementation(async ({ config }) => { abort.abort(); config.abortSignal.throwIfAborted(); });
  const result = await runAgent({ message: question, userId: "trusted-user" }, planAgentAction, abort.signal);
  expect(result.failureCode).toBe("CANCELLED"); expect(m.history).not.toHaveBeenCalled();
});
it("bounds timed-out Gemini attempts without executing transactions", async () => {
  vi.useFakeTimers();
  m.generate.mockImplementation(({ config }) => new Promise((_resolve, reject) => config.abortSignal.addEventListener("abort", () => reject(config.abortSignal.reason), { once: true })));
  const pending = runAgent({ message: question, userId: "trusted-user" }, planAgentAction, signal());
  await vi.advanceTimersByTimeAsync(45_001);
  const result = await pending;
  expect(result.failureCode).toBe("PROVIDER_TIMEOUT");
  expect(m.generate).toHaveBeenCalledTimes(2);
  expect(m.history).not.toHaveBeenCalled(); expect(result.finalAnswer).toBeUndefined();
});

it("enforces the overall runner timeout", async () => {
  vi.useFakeTimers();
  const pending = runAgent({ message: question, userId: "trusted-user" }, ({ signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  }));
  await vi.advanceTimersByTimeAsync(45_001);
  expect((await pending).failureCode).toBe("TIMEOUT");
  expect(m.history).not.toHaveBeenCalled();
});

it("preserves authenticated execution, answer verification and citations after fallback", async () => {
  vi.useFakeTimers();
  vi.stubEnv("AGENT_ENABLE_MODEL_FALLBACK", "true");
  vi.stubEnv("AGENT_FALLBACK_MODEL", "gemini-test-fallback");
  m.get.mockResolvedValue({ supportedActions: ["generateContent"] });
  m.generate.mockRejectedValueOnce({ status: 503 }).mockRejectedValueOnce({ status: 503 })
    .mockResolvedValueOnce(json(decision)).mockResolvedValueOnce(json(finish))
    .mockResolvedValueOnce(json({ supported: true, chunkIds: [] }));
  const c = context(); const pending = c.run();
  await vi.advanceTimersByTimeAsync(2000); await pending;
  expect(m.history).toHaveBeenCalledExactlyOnceWith({ userId: "trusted-user", page: 1, pageSize: 10, filters: {} });
  expect(m.generate.mock.calls[2]![0].model).toBe("gemini-test-fallback");
  expect(JSON.parse(m.generate.mock.calls[4]![0].contents).authenticatedTransactionEvidence).toEqual(evidence);
  expect(m.save).toHaveBeenCalledWith("test-conversation", reply, expect.anything(), [], null, [{ type: "TOOL_RESULT", toolName: "get_my_fund_transactions" }]);
  expect(c.frames.join("")).toContain("event: done");
  expect(vi.getTimerCount()).toBe(0);
});

const simpleGoal = "Show my recent deposit transactions.";
const depositEvidence = { ...evidence, appliedFilters: { type: "DEPOSIT", status: null } };
const depositObservation = { ...observation(depositEvidence), args: { type: "DEPOSIT", limit: 10 } };

it("retrieves deposits first, constrains FINISH, and still verifies/persists the cited answer", async () => {
  m.generate.mockResolvedValueOnce(json(finish)).mockResolvedValueOnce(json({ supported: true, chunkIds: [] }));
  const c = context(simpleGoal); await c.run();
  expect(m.history).toHaveBeenCalledExactlyOnceWith({ userId: "trusted-user", page: 1, pageSize: 10, filters: { type: "DEPOSIT" } });
  const request = m.generate.mock.calls[0]![0];
  expect(JSON.parse(request.contents).previousObservations[0].result).toEqual(depositEvidence);
  expect(request.config.responseJsonSchema.properties.type.enum).toEqual(["FINISH"]);
  expect(request.config.responseJsonSchema.properties.tool.enum).toEqual([null]);
  expect(request.config.responseJsonSchema.properties.args.type).toBe("null");
  expect(JSON.parse(m.generate.mock.calls[1]![0].contents).authenticatedTransactionEvidence).toEqual(depositEvidence);
  expect(m.save).toHaveBeenCalledWith("test-conversation", reply, expect.anything(), [], null, [{ type: "TOOL_RESULT", toolName: "get_my_fund_transactions" }]);
  expect(c.frames.join("")).toContain("event: done");
});
it.each([
  [],
  [{ ...depositObservation, success: false }],
  [{ ...depositObservation, args: { type: "WITHDRAWAL", limit: 10 } }],
  [{ ...depositObservation, args: { type: "DEPOSIT", limit: 5 } }],
  [{ ...depositObservation, result: null }],
  [{ ...depositObservation, result: evidence }],
].map(observations => ({ observations })))("refuses forced finalisation with missing/invalid/mismatched evidence %j", async ({ observations }) => {
  expect(canFinaliseSimpleDeposits(simpleGoal, observations)).toBe(false);
  await expect(planAgentAction({ goal: simpleGoal, observations, signal: signal(), finaliseOnly: true })).rejects.toThrow("AGENT_FINALISATION_EVIDENCE_MISSING");
  expect(m.generate).not.toHaveBeenCalled();
});
it.each([
  json({ ...decision, args: { type: "DEPOSIT", limit: 10 } }),
  json({ ...finish, answer: " " }),
  { text: "{malformed" },
])("rejects invalid finalisation without repeating a successful tool", async output => {
  m.generate.mockResolvedValue(output);
  const c = context(simpleGoal); await c.run();
  expect(m.history).toHaveBeenCalledTimes(1);
  expect(m.save).not.toHaveBeenCalled();
  expect(c.frames.join("")).toContain("event: error");
  expect(c.frames.join("")).not.toContain("event: done");
});
it("fails safely on a finalisation provider error", async () => {
  m.generate.mockRejectedValue({ status: 400 });
  const c = context(simpleGoal); await c.run();
  expect(m.history).toHaveBeenCalledTimes(1); expect(m.save).not.toHaveBeenCalled();
  expect(c.frames.join("")).toContain("event: error");
});
it("does not publish a draft rejected by the unchanged answer verifier", async () => {
  m.generate.mockResolvedValueOnce(json(finish)).mockResolvedValueOnce(json({ supported: false, chunkIds: [] }));
  const c = context(simpleGoal); await c.run();
  expect(m.save).not.toHaveBeenCalled(); expect(c.frames.join("")).not.toContain(reply);
  expect(c.frames.join("")).toContain("event: error");
});
it("leaves mixed account/deposit collection and planning unrestricted", async () => {
  const goal = "Show deposits for my trading accounts";
  m.generate.mockResolvedValue(json(finish));
  const planner = vi.fn(planAgentAction);
  const executor = vi.fn(async name => name === "get_my_trading_accounts" ? { accountCount: 0, accounts: [] } : depositEvidence);
  const result = await runAgent({ message: goal, userId: "trusted-user" }, planner, signal(), executor);
  expect(result.status).toBe("COMPLETED"); expect(executor).toHaveBeenCalledTimes(2);
  expect(planner.mock.calls[0]![0].finaliseOnly).toBe(false);
  expect(m.generate.mock.calls[0]![0].config.responseJsonSchema.properties.type.enum).toEqual(["TOOL", "FINISH"]);
});
it("runner rejects a TOOL from an injected planner in finalisation mode", async () => {
  const executor = vi.fn(async () => depositEvidence);
  const result = await runAgent({ message: simpleGoal, userId: "trusted-user" }, async () => ({ type: "TOOL", tool: "get_my_fund_transactions", args: { type: "DEPOSIT", limit: 10 } }), signal(), executor);
  expect(result.status).toBe("FAILED"); expect(executor).toHaveBeenCalledTimes(1);
});
