import { EventEmitter } from "node:events";
import type { Request, Response } from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentFailureCode, AgentObservation } from "../modules/ai/agent/agent.types.js";

const mocks = vi.hoisted(() => ({
  create: vi.fn(), context: vi.fn(), saveUser: vi.fn(), save: vi.fn(),
  runner: vi.fn(), planner: vi.fn(), verify: vi.fn(),
  generate: vi.fn(), stream: vi.fn(),
}));
vi.mock("../modules/ai/ai.service.js", () => ({ generateAiResponse: vi.fn(), streamAiResponse: vi.fn() }));
vi.mock("../modules/ai/ai-summary.service.js", () => ({ updateAiConversationSummary: vi.fn() }));
vi.mock("../modules/ai/ai-conversation.service.js", () => ({
  createAiConversation: mocks.create, getAiConversationContext: mocks.context,
  saveAiUserMessage: mocks.saveUser, saveAiAssistantMessage: mocks.save,
  listAiConversations: vi.fn(), getAiConversationMessages: vi.fn(),
}));
vi.mock("../modules/ai/ai-tool-selection.service.js", () => ({
  generateAiResponseWithTools: mocks.generate, streamAiResponseWithTools: mocks.stream,
  selectAiTool: vi.fn(), selectAndExecuteAiTool: vi.fn(),
}));
vi.mock("../modules/ai/agent/agent.runner.js", () => ({ runAgent: mocks.runner }));
vi.mock("../modules/ai/agent/agent.planner.js", () => ({ planAgentAction: mocks.planner }));
vi.mock("../modules/ai/agent/agent.answer-verifier.js", () => ({ verifyAgentAnswer: mocks.verify }));
import { aiChatPersistentController } from "../modules/ai/ai.controller.js";

const question = "What is my current KYC status, and what are TradePro's identity verification requirements?";
const observations: AgentObservation[] = [
  { step: 1, tool: "get_my_kyc_status", success: true, result: { status: "IDENTITY_IN_PROGRESS" } },
  { step: 2, tool: "search_platform_knowledge", success: true, result: { status: "KNOWLEDGE_FOUND" } },
]; // Runner/evidence services are mocked; their actual validation has separate tests.
const answerSources = [
  { type: "TOOL_RESULT", toolName: "get_my_kyc_status" },
  { type: "KNOWLEDGE_DOCUMENT", documentId: "test-doc", chunkId: "test-chunk", title: "Test guide", version: 2 },
];
const agentReply = "Your KYC status is IDENTITY_IN_PROGRESS. Verified test guidance.";
const agentData = { reply: agentReply, usage: { inputTokens: null, outputTokens: null, totalTokens: null }, sources: [], marketQuote: null, answerSources };
const standardData = { ...agentData, reply: "Standard answer", usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 } };

type Frame = { event: string; data: Record<string, unknown> };
function context(options: { sse?: boolean; agent?: boolean; conversationId?: string; message?: string } = {}) {
  const { sse = true, agent = true, conversationId, message = question } = options;
  const frames: Frame[] = [];
  const response = Object.assign(new EventEmitter(), {
    headersSent: false, writableEnded: false, destroyed: false,
    status: vi.fn(), json: vi.fn(), setHeader: vi.fn(), flush: vi.fn(),
    flushHeaders: vi.fn(), write: vi.fn(), end: vi.fn(),
  });
  response.status.mockReturnValue(response);
  response.json.mockImplementation(() => { response.headersSent = true; response.writableEnded = true; return response; });
  response.flushHeaders.mockImplementation(() => { response.headersSent = true; });
  response.end.mockImplementation(() => { response.writableEnded = true; });
  response.write.mockImplementation((frame: string) => {
    const [event, data] = frame.trim().split("\n");
    frames.push({ event: event!.slice(7), data: JSON.parse(data!.slice(6)) });
    return true;
  });
  const req = {
    user: { id: "trusted-user", role: "USER" },
    body: { message, conversationId },
    get: (name: string) => name.toLowerCase() === "accept" ? (sse ? "text/event-stream" : "application/json")
      : name.toLowerCase() === "x-ai-agent" && agent ? "support" : undefined,
  } as unknown as Request;
  const next = vi.fn();
  return { req, res: response, frames, next, run: () => aiChatPersistentController(req, response as unknown as Response, next) };
}
const genericError = { code: "AI_STREAM_FAILED", message: "The response could not be completed. Please try again." };
function expectNoAnswer(c: ReturnType<typeof context>) {
  expect(mocks.save).not.toHaveBeenCalled();
  expect(c.frames.some(frame => ["chunk", "done"].includes(frame.event))).toBe(false);
  expect(c.res.listenerCount("close")).toBe(0);
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("ENABLE_SUPPORT_AGENT", "true");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected live HTTP call"); }));
  mocks.create.mockResolvedValue({ id: "conversation" });
  mocks.context.mockResolvedValue({ history: [], summary: null });
  mocks.runner.mockResolvedValue({ status: "COMPLETED", finalAnswer: "Unverified draft", observations });
  mocks.verify.mockResolvedValue({ verified: true, reply: agentReply, answerSources });
  mocks.generate.mockResolvedValue(standardData);
  mocks.stream.mockImplementation(async (_message, _history, _summary, _user, delta) => {
    await delta("Standard "); await delta("answer"); return standardData;
  });
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks();
});

describe("persistent Support Agent response contracts", () => {
  it("sends only the verified SSE answer, persists citations, then sends done", async () => {
    const c = context();
    mocks.verify.mockImplementation(async () => {
      expect(c.frames.map(frame => frame.event)).toEqual(["conversation", "status"]);
      expect(mocks.save).not.toHaveBeenCalled();
      return { verified: true, reply: agentReply, answerSources };
    });
    mocks.save.mockImplementation(async () => { expect(c.frames.map(frame => frame.event)).toEqual(["conversation", "status", "chunk"]); });
    await c.run();
    expect(mocks.runner).toHaveBeenCalledWith({ message: question, userId: "trusted-user" }, expect.any(Function), expect.any(AbortSignal), undefined, expect.any(Number));
    expect(mocks.verify).toHaveBeenCalledWith("Unverified draft", observations, expect.any(AbortSignal));
    expect(mocks.create).toHaveBeenCalledWith("trusted-user", question);
    expect(mocks.save).toHaveBeenCalledWith("conversation", agentReply, agentData.usage, [], null, answerSources);
    expect(c.frames).toEqual([
      { event: "conversation", data: { conversationId: "conversation" } },
      { event: "status", data: { stage: "generating" } },
      { event: "chunk", data: { text: agentReply } },
      { event: "done", data: { finished: true, data: { conversationId: "conversation", ...agentData, executionMode: "SUPPORT_AGENT" } } },
    ]);
    expect(c.res.setHeader).toHaveBeenCalledWith("Content-Type", "text/event-stream; charset=utf-8");
    expect(c.res.end).toHaveBeenCalledOnce(); expect(c.res.listenerCount("close")).toBe(0);
    expect(c.next).not.toHaveBeenCalled(); expect(mocks.stream).not.toHaveBeenCalled();
  });
  it("preserves successful Support Agent JSON response and existing-conversation ownership", async () => {
    const c = context({ sse: false, conversationId: "owned" }); await c.run();
    expect(mocks.context).toHaveBeenCalledWith("trusted-user", "owned");
    expect(mocks.saveUser).toHaveBeenCalledWith("owned", question);
    expect(mocks.context.mock.invocationCallOrder[0]).toBeLessThan(mocks.saveUser.mock.invocationCallOrder[0]!);
    expect(c.res.json).toHaveBeenCalledWith({ statusCode: 200, message: "AI response generated and saved", data: { conversationId: "owned", ...agentData, executionMode: "SUPPORT_AGENT" } });
    expect(c.res.write).not.toHaveBeenCalled(); expect(mocks.create).not.toHaveBeenCalled();
  });

  const failures: Array<[AgentFailureCode, string, boolean, string]> = [
    ["TIMEOUT", "AGENT_TIMEOUT", true, "This request took too long to complete. Please try again."],
    ["AUTH_REQUIRED", "AUTH_REQUIRED", false, "Please sign in to access your account information."],
    ["MAX_STEPS_REACHED", "AGENT_LIMIT_REACHED", true, "I couldn't complete this request within the available processing limits."],
    ["CANCELLED", "AGENT_CANCELLED", false, "The request was cancelled."],
    ...(["NO_VERIFIED_EVIDENCE", "RAG_EVIDENCE_INVALID", "KYC_EVIDENCE_INVALID", "FINAL_ANSWER_INVALID"] as const).map(code => [code, "AGENT_VERIFICATION_FAILED", false, "I couldn't verify enough information to answer safely."] as [AgentFailureCode, string, boolean, string]),
    ["TOOL_NOT_ALLOWED", "AGENT_ACTION_NOT_ALLOWED", false, "I can't perform that action."],
    ...(["PLANNER_FAILED", "TOOL_EXECUTION_FAILED", "UNKNOWN_FAILURE"] as const).map(code => [code, "AGENT_UNAVAILABLE", true, "I couldn't complete your request right now. Please try again later."] as [AgentFailureCode, string, boolean, string]),
  ];
  for (const sse of [true, false]) {
    it.each(failures)(`${sse ? "SSE" : "JSON"} maps %s to a safe structured error`, async (failureCode, code, retryable, message) => {
      mocks.runner.mockResolvedValue({ status: "FAILED", failureCode, observations: [{ step: 1, tool: "get_my_kyc_status", success: false, error: "PRIVATE_TOOL_SECRET" }] });
      const c = context({ sse }); await c.run();
      if (sse) {
        expect(c.frames.at(-1)).toEqual({ event: "error", data: { code, message, retryable, executionMode: "SUPPORT_AGENT" } });
        expect(c.res.end).toHaveBeenCalledOnce(); expect(c.res.json).not.toHaveBeenCalled();
      } else {
        expect(c.res.status).toHaveBeenCalledWith(503);
        expect(c.res.json).toHaveBeenCalledWith({ statusCode: 503, message, error: { code, retryable, executionMode: "SUPPORT_AGENT" } });
        expect(c.res.write).not.toHaveBeenCalled();
      }
      expect(JSON.stringify([c.frames, c.res.json.mock.calls])).not.toContain("PRIVATE_TOOL_SECRET");
      expectNoAnswer(c); expect(c.next).not.toHaveBeenCalled(); expect(mocks.verify).not.toHaveBeenCalled();
    });
  }
  it.each(["FAILED", "MAX_STEPS_REACHED"])("handles legacy %s without a failureCode", async status => {
    mocks.runner.mockResolvedValue({ status, observations: [] });
    const c = context(); await c.run();
    expect(c.frames.at(-1)?.data.code).toBe(status === "FAILED" ? "AGENT_UNAVAILABLE" : "AGENT_LIMIT_REACHED");
    expectNoAnswer(c);
  });
  it.each(["kyc", "rag", "failed", "unverified"])("does not publish a completed draft with %s evidence missing/invalid", async problem => {
    if (problem === "unverified") mocks.verify.mockResolvedValue({ verified: false, reason: "PRIVATE_EVIDENCE_DETAIL", answerSources: [] });
    else mocks.runner.mockResolvedValue({ status: "COMPLETED", finalAnswer: "UNVERIFIED", observations: problem === "failed"
      ? [...observations, { step: 3, tool: "search_platform_knowledge", success: false }]
      : observations.filter(item => item.tool !== (problem === "kyc" ? "get_my_kyc_status" : "search_platform_knowledge")) });
    const c = context(); await c.run();
    expect(c.frames.at(-1)).toEqual({ event: "error", data: genericError }); expectNoAnswer(c);
  });
  it("enforces the controller's Support Agent planner allowlist", async () => {
    mocks.planner.mockResolvedValue({ type: "TOOL", tool: "transfer_funds", args: {} });
    mocks.runner.mockImplementation(async (_goal, planner, signal) => planner({ goal: question, observations: [], signal }));
    const c = context(); await c.run();
    expect(c.frames.at(-1)).toEqual({ event: "error", data: genericError }); expectNoAnswer(c);
  });
});

describe("Standard Chat and persistent error compatibility", () => {
  it("keeps Standard Chat chunk streaming and done metadata", async () => {
    const c = context({ agent: false }); await c.run();
    expect(c.frames.filter(frame => frame.event === "chunk").map(frame => frame.data.text)).toEqual(["Standard ", "answer"]);
    expect(c.frames.at(-1)?.data).toEqual({ finished: true, data: { conversationId: "conversation", ...standardData, executionMode: "STANDARD_CHAT" } });
    expect(mocks.runner).not.toHaveBeenCalled(); expect(mocks.verify).not.toHaveBeenCalled();
  });
  it.each(["flag-off", "production", "no-header"])("does not activate Support Agent when %s", async reason => {
    if (reason === "flag-off") vi.stubEnv("ENABLE_SUPPORT_AGENT", "false");
    if (reason === "production") vi.stubEnv("NODE_ENV", "production");
    const c = context({ sse: false, agent: reason !== "no-header" }); await c.run();
    expect(mocks.generate).toHaveBeenCalledWith(question, [], null, "trusted-user");
    expect(mocks.runner).not.toHaveBeenCalled();
    expect(c.res.json).toHaveBeenCalledWith({ statusCode: 200, message: "AI response generated and saved", data: { conversationId: "conversation", ...standardData, executionMode: "STANDARD_CHAT" } });
  });
  it.each([true, false])("unclassified errors remain generic in SSE, agent=%s", async agent => {
    const error = Object.assign(new Error("PRIVATE_PROVIDER_SECRET"), agent ? {} : { agentErrorCode: "FAKE_AGENT_CODE", retryable: true });
    (agent ? mocks.runner : mocks.stream).mockRejectedValue(error);
    const c = context({ agent }); await c.run();
    expect(c.frames.at(-1)).toEqual({ event: "error", data: genericError }); expectNoAnswer(c);
  });
  it.each([true, false])("unclassified JSON errors reach existing error middleware, agent=%s", async agent => {
    const error = new Error("PRIVATE_PROVIDER_SECRET");
    (agent ? mocks.runner : mocks.generate).mockRejectedValue(error);
    const c = context({ agent, sse: false }); await c.run();
    expect(c.next).toHaveBeenCalledWith(error); expect(c.res.json).not.toHaveBeenCalled(); expectNoAnswer(c);
  });
  it.each([true, false])("ownership failure returns 404 before execution, SSE=%s", async sse => {
    mocks.context.mockRejectedValue(new Error("AI_CONVERSATION_NOT_FOUND"));
    const c = context({ sse, conversationId: "another-users-conversation" }); await c.run();
    expect(c.res.status).toHaveBeenCalledWith(404);
    expect(c.res.json).toHaveBeenCalledWith({ statusCode: 404, message: "Conversation not found" });
    expect(mocks.runner).not.toHaveBeenCalled(); expect(mocks.saveUser).not.toHaveBeenCalled(); expectNoAnswer(c);
  });
  it("does not send done when persistence fails after a verified chunk", async () => {
    mocks.save.mockRejectedValue(new Error("PRIVATE_DATABASE_DETAIL"));
    const c = context(); await c.run();
    expect(c.frames.map(frame => frame.event)).toEqual(["conversation", "status", "chunk", "error"]);
    expect(c.frames.at(-1)?.data).toEqual(genericError); expect(c.res.listenerCount("close")).toBe(0);
  });
});

describe("client cancellation", () => {
  it.each(["runner", "verification"])("disconnect during %s aborts without error/done or assistant persistence", async stage => {
    const c = context();
    const operation = stage === "runner" ? mocks.runner : mocks.verify;
    operation.mockImplementation(async (_first, _second, signal: AbortSignal) => {
      c.res.emit("close"); expect(signal.aborted).toBe(true); signal.throwIfAborted();
    });
    await c.run(); expectNoAnswer(c);
    expect(c.frames.some(frame => frame.event === "error")).toBe(false);
    expect(c.res.end).not.toHaveBeenCalled(); expect(c.next).not.toHaveBeenCalled();
  });
  it("does not begin agent execution if disconnected while loading conversation", async () => {
    const c = context({ conversationId: "owned" });
    mocks.context.mockImplementation(async () => { c.res.emit("close"); return { history: [], summary: null }; });
    await c.run(); expect(mocks.runner).not.toHaveBeenCalled(); expect(mocks.saveUser).not.toHaveBeenCalled(); expectNoAnswer(c);
  });
  it("suppresses done on disconnect during an already-started save", async () => {
    const c = context(); mocks.save.mockImplementation(async () => { c.res.emit("close"); });
    await c.run(); expect(mocks.save).toHaveBeenCalledOnce();
    expect(c.frames.map(frame => frame.event)).toEqual(["conversation", "status", "chunk"]);
    expect(c.res.end).not.toHaveBeenCalled(); expect(c.res.listenerCount("close")).toBe(0);
  });
});

it("times out final verification without emitting or persisting an unverified answer", async () => {
  vi.useFakeTimers();
  try {
    mocks.verify.mockImplementation(() => new Promise(() => {}));
    const c = context(); const pending = c.run();
    await vi.advanceTimersByTimeAsync(45_001); await pending;
    expectNoAnswer(c);
    expect(c.frames.at(-1)?.data).toMatchObject({ code: "AGENT_TIMEOUT", retryable: true });
    expect(vi.getTimerCount()).toBe(0);
  } finally { vi.useRealTimers(); }
});
