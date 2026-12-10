import { EventEmitter } from "node:events";
import type { Request, Response } from "express";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ generate: vi.fn(), list: vi.fn(), save: vi.fn(), search: vi.fn(), stack: "" }));
vi.mock("../config/gemini.js", () => ({ getGeminiClient: () => ({ models: { generateContent: m.generate } }) }));
vi.mock("../db/db.config.js", () => ({ default: {} }));
vi.mock("../modules/account/trading-account.service.js", () => ({ listMyTradingAccounts: m.list }));
vi.mock("../modules/ai/ai.service.js", () => ({ generateAiResponse: vi.fn(), streamAiResponse: vi.fn() }));
vi.mock("../modules/ai/ai-summary.service.js", () => ({ updateAiConversationSummary: vi.fn() }));
vi.mock("../modules/ai/ai-tool-selection.service.js", () => ({ selectAiTool: vi.fn(), selectAndExecuteAiTool: vi.fn(), generateAiResponseWithTools: vi.fn(), streamAiResponseWithTools: vi.fn() }));
vi.mock("../modules/ai/ai-conversation.service.js", () => ({ createAiConversation: vi.fn(async () => ({ id: "test-conversation" })), saveAiAssistantMessage: m.save, saveAiUserMessage: vi.fn(), getAiConversationContext: vi.fn(), listAiConversations: vi.fn(), getAiConversationMessages: vi.fn() }));
vi.mock("../modules/ai/agent/agent.runner.js", async importOriginal => {
  const actual = await importOriginal<typeof import("../modules/ai/agent/agent.runner.js")>();
  return { ...actual, runAgent: (...args: Parameters<typeof actual.runAgent>) => {
    const [goal, planner, signal, executor, deadlineAt] = args;
    return actual.runAgent(goal, async input => {
      try { return await planner(input); } catch (error) {
        m.stack = error instanceof Error ? error.stack ?? "" : String(error);
        throw error;
      }
    }, signal, executor, deadlineAt);
  } };
});
vi.mock("../modules/ai/rag/retrieval.service.js", () => ({ searchKnowledge: m.search }));
import { aiChatPersistentController } from "../modules/ai/ai.controller.js";
import { planAgentAction } from "../modules/ai/agent/agent.planner.js";
import { runAgent } from "../modules/ai/agent/agent.runner.js";
import { validateAccountEvidence } from "../modules/ai/agent/agent.account-evidence.js";
import { verifyAgentAnswer } from "../modules/ai/agent/agent.answer-verifier.js";
import { executeAiTool } from "../modules/ai/tools/tool-executor.js";
const question = "What trading accounts do I currently have?";
const reply = "You have one active MT5 trading account, ****1234, in USD.";
const decision = { type: "TOOL", tool: "get_my_trading_accounts", args: {}, answer: null };
const evidence = { accountCount: 1, accounts: [{ accountNumberMasked: "****1234", platform: "MT5", currency: "USD", status: "ACTIVE" }] };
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
  vi.resetAllMocks(); m.stack = "";
  vi.stubEnv("NODE_ENV", "development"); vi.stubEnv("ENABLE_SUPPORT_AGENT", "true");
  vi.spyOn(console, "log").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {});
  m.list.mockResolvedValue([{ accountNumber: "87651234", platform: "MT5", currency: "USD", status: "ACTIVE" }]);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
it("hands the account decision through the controller and real runner/executor to verified SSE", async () => {
  m.generate.mockResolvedValueOnce(json(decision)).mockResolvedValueOnce(json({ type: "FINISH", tool: null, args: null, answer: reply })).mockResolvedValueOnce(json({ supported: true, chunkIds: [] }));
  const c = context(); await c.run();
  expect(m.stack).toBe("");
  const timing = vi.mocked(console.log).mock.calls.filter(call => call[0] === "[Agent Timing]").map(call => call[1] as { requestId: string; stage: string });
  expect(new Set(timing.map(item => item.requestId)).size).toBe(1);
  expect(timing[0]?.requestId).toMatch(/^[0-9a-f-]{36}$/);
  expect(timing.map(item => item.stage)).toEqual(expect.arrayContaining(["PLANNER_ATTEMPT", "TOOL", "VERIFY", "SUPPORT_REQUEST"]));
  expect(console.log).toHaveBeenCalledWith("[Agent Request Outcome]", { requestId: timing[0]!.requestId, outcome: "SUCCESS" });

  expect(m.list).toHaveBeenCalledWith("trusted-user");
  expect(c.frames.join("")).toContain('event: done');
  expect(c.frames.join("")).toContain(reply);
  expect(m.save).toHaveBeenCalledWith("test-conversation", reply, expect.anything(), [], null, [{ type: "TOOL_RESULT", toolName: "get_my_trading_accounts" }]);
  const plannerInput = JSON.parse(m.generate.mock.calls[1]![0].contents);
  expect(plannerInput.previousObservations[0].result).toEqual(evidence);
  expect(JSON.stringify(m.generate.mock.calls)).not.toContain("87651234");
});

const signal = () => new AbortController().signal;
const accountObservation = (result: unknown = evidence) => ({ step: 1, tool: "get_my_trading_accounts" as const, success: true, result });

it("returns a valid account decision without forwarding model-supplied identity", async () => {
  m.generate.mockResolvedValue(json({ ...decision, args: { userId: "other-user" } }));
  expect(await planAgentAction({ goal: question, observations: [], signal: signal() })).toEqual({ type: "TOOL", tool: "get_my_trading_accounts", args: {} });
});

it("rejects unauthenticated account execution", async () => {
  await expect(executeAiTool("get_my_trading_accounts", {})).rejects.toThrow("AI_AUTH_REQUIRED");
  expect(m.list).not.toHaveBeenCalled();
});

it("rejects account arguments attempting to select another user", async () => {
  await expect(executeAiTool("get_my_trading_accounts", { userId: "other-user" }, { userId: "trusted-user" })).rejects.toThrow();
  expect(m.list).not.toHaveBeenCalled();
});

it.each([
  null,
  { ...evidence, accountCount: 2 },
  { ...evidence, accounts: [{ ...evidence.accounts[0], accountNumberMasked: "87651234" }] },
])("rejects invalid account evidence: %j", async value => {
  expect(validateAccountEvidence(value).valid).toBe(false);
  expect((await verifyAgentAnswer(reply, [accountObservation(value)], signal())).verified).toBe(false);
  expect(m.generate).not.toHaveBeenCalled();
});

it("stops the runner before FINISH when account evidence is invalid", async () => {
  const planner = vi.fn(async () => ({ type: "TOOL" as const, tool: "get_my_trading_accounts" as const, args: {} }));
  const result = await runAgent({ message: question, userId: "trusted-user" }, planner, signal(), async () => ({ ...evidence, accountCount: 2 }));
  expect(result.failureCode).toBe("ACCOUNT_EVIDENCE_INVALID");
  expect(result.finalAnswer).toBeUndefined();
  expect(planner).toHaveBeenCalledTimes(1);
});

it("verifies an empty authenticated account list without fabricated document citations", async () => {
  m.generate.mockResolvedValue(json({ supported: true, chunkIds: [] }));
  const result = await verifyAgentAnswer("You have no trading accounts.", [accountObservation({ accountCount: 0, accounts: [] })], signal());
  expect(result).toMatchObject({ verified: true, answerSources: [{ type: "TOOL_RESULT", toolName: "get_my_trading_accounts" }] });
  expect(JSON.parse(m.generate.mock.calls[0]![0].contents).authenticatedAccountEvidence).toEqual({ accountCount: 0, accounts: [] });
});

it("rejects unsupported personal claims and invented document citations", async () => {
  m.generate.mockResolvedValueOnce(json({ supported: false, chunkIds: [] })).mockResolvedValueOnce(json({ supported: true, chunkIds: ["invented"] }));
  expect((await verifyAgentAnswer("Your balance is $500.", [accountObservation()], signal())).verified).toBe(false);
  expect((await verifyAgentAnswer(reply, [accountObservation()], signal())).verified).toBe(false);
});

it("rejects conflicting account evidence before verification", async () => {
  const result = await verifyAgentAnswer(reply, [accountObservation(), accountObservation({ accountCount: 0, accounts: [] })], signal());
  expect(result).toMatchObject({ verified: false, reason: "AGENT_CONFLICTING_ACCOUNT_EVIDENCE" });
  expect(m.generate).not.toHaveBeenCalled();
});

it("does not emit or persist an evidence-free FINISH account claim", async () => {
  m.generate.mockResolvedValue(json({ type: "FINISH", tool: null, args: null, answer: reply }));
  const c = context(); await c.run();
  expect(c.frames.join("")).toContain("event: error");
  expect(c.frames.join("")).not.toContain(reply);
  expect(m.save).not.toHaveBeenCalled();
  expect(m.list).not.toHaveBeenCalled();
});

it("rejects unauthorized planner tools without execution", async () => {
  m.generate.mockResolvedValue(json({ ...decision, tool: "transfer_funds" }));
  const result = await runAgent({ message: question, userId: "trusted-user" }, planAgentAction, signal());
  expect(result.status).toBe("FAILED");
  expect(result.finalAnswer).toBeUndefined();
  expect(m.list).not.toHaveBeenCalled();
});

it("classifies malformed planner output without executing an account tool", async () => {
  m.generate.mockResolvedValue({ text: "{broken" });
  const result = await runAgent({ message: question, userId: "trusted-user" }, planAgentAction, signal());
  expect(result.failureCode).toBe("PLANNER_FAILED");
  expect(m.list).not.toHaveBeenCalled();
});

it("cancels a pending planner request without executing accounts", async () => {
  const abort = new AbortController();
  m.generate.mockImplementation(async ({ config }) => {
    abort.abort();
    config.abortSignal.throwIfAborted();
  });
  const result = await runAgent({ message: question, userId: "trusted-user" }, planAgentAction, abort.signal);
  expect(result.failureCode).toBe("CANCELLED");
  expect(m.list).not.toHaveBeenCalled();
});

it("does not persist or emit an account answer after client cancellation during verification", async () => {
  const c = context();
  m.generate.mockResolvedValueOnce(json(decision)).mockResolvedValueOnce(json({ type: "FINISH", tool: null, args: null, answer: reply })).mockImplementationOnce(async ({ config }) => {
    c.res.emit("close");
    config.abortSignal.throwIfAborted();
  });
  await c.run();
  expect(m.save).not.toHaveBeenCalled();
  expect(c.frames.join("")).not.toContain(reply);
  expect(c.frames.join("")).not.toContain("event: done");
});
it("fails closed on Groq verifier HTTP 429 without saving an answer", async () => {
  vi.stubEnv("AGENT_PROVIDER", "gemini"); vi.stubEnv("AGENT_VERIFIER_PROVIDER", "groq"); vi.stubEnv("GROQ_API_KEY", "synthetic-key");
  const network = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 429, headers: { "retry-after": "20", "x-ratelimit-remaining-tokens": "393", "x-ratelimit-reset-tokens": "20s" } }));
  m.generate.mockResolvedValueOnce(json(decision)).mockResolvedValueOnce(json({ type: "FINISH", tool: null, args: null, answer: reply }));
  const c = context(); await c.run();
  expect(network).toHaveBeenCalledTimes(1);
  expect(c.frames.join("")).toContain("event: error");
  expect(c.frames.join("")).not.toContain("event: done");
  expect(c.frames.join("")).not.toContain(reply);
  expect(m.save).not.toHaveBeenCalled();
});

it("completes Groq planning, seven-chunk RAG retrieval, replanning and strict verification through persistent SSE", async () => {
  vi.stubEnv("AGENT_PROVIDER", "groq"); vi.stubEnv("AGENT_VERIFIER_PROVIDER", "groq"); vi.stubEnv("GROQ_API_KEY", "synthetic-key");
  const goal = "What are the identity verification requirements in the KYC guide?";
  const answer = "The synthetic guide requires following the instructions in the identity session.";
  m.search.mockResolvedValue(Array.from({ length: 7 }, (_, i) => ({
    documentId: "synthetic-guide", chunkId: `chunk-${i}`, title: "Synthetic KYC Guide",
    version: 2, pageNumber: i + 1, similarity: 0.9,
    content: "The synthetic guide requires following the instructions in the identity session. ".repeat(20),
  })));
  const response = (value: unknown) => new Response(JSON.stringify({
    choices: [{ finish_reason: "stop", message: { content: JSON.stringify(value) } }],
    usage: { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100 },
  }), { headers: { "x-ratelimit-remaining-tokens": "8000", "x-ratelimit-reset-tokens": "1m" } });
  const network = vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(response({ type: "TOOL", tool: "search_platform_knowledge", args: { question: goal }, answer: null }))
    .mockResolvedValueOnce(response({ type: "FINISH", tool: null, args: null, answer }))
    .mockResolvedValueOnce(response({ supported: true, chunkIds: ["chunk-0"] }));
  const c = context(goal); await c.run();
  expect(m.search).toHaveBeenCalledTimes(1);
  expect(m.stack).toBe("");
  expect(network).toHaveBeenCalledTimes(3);
  expect(c.frames.join("")).toContain("event: done");
  expect(c.frames.join("")).toContain(answer);
  expect(c.frames.join("")).toContain("Synthetic KYC Guide");
  expect(m.save).toHaveBeenCalledWith("test-conversation", answer, expect.anything(), expect.anything(), null,
    expect.arrayContaining([expect.objectContaining({ type: "KNOWLEDGE_DOCUMENT", chunkId: "chunk-0", version: 2, pageNumber: 1 })]));
});



it("stops duplicate tool decisions without another Gemini recovery call", async () => {
  // Synthetic evidence only.
  const planner = vi.fn(async () => ({
    type: "TOOL" as const,
    tool: "get_my_trading_accounts",
    args: {},
  }));

  const executor = vi.fn(async () => evidence);

  const result = await runAgent(
    {
      message: "Show the account details",
      userId: "trusted-user",
    },
    planner,
    signal(),
    executor,
  );

  // First planner call requests the account tool.
  // Second planner call requests the same tool again.
  // No third call should occur for duplicate recovery.
  expect(planner).toHaveBeenCalledTimes(2);

  // The authenticated tool must execute only once.
  expect(executor).toHaveBeenCalledTimes(1);

  // The agent must stop safely without inventing an answer.
  expect(result.status).toBe("MAX_STEPS_REACHED");
  expect(result.failureCode).toBe("MAX_STEPS_REACHED");
  expect(result.finalAnswer).toBeUndefined();

  // The original validated observation is preserved.
  expect(result.observations).toHaveLength(1);
  expect(result.observations[0]).toMatchObject({
    tool: "get_my_trading_accounts",
    success: true,
  });

  // This test must not call the real Gemini provider.
  expect(m.generate).not.toHaveBeenCalled();
});

