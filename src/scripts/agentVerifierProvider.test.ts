import { afterEach, beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ generate: vi.fn(), client: vi.fn() }));
vi.mock("../config/gemini.js", () => ({ getGeminiClient: m.client }));
import { verifyAgentAnswer } from "../modules/ai/agent/agent.answer-verifier.js";
import type { AgentObservation } from "../modules/ai/agent/agent.types.js";
const network = vi.fn();
const balance: AgentObservation = { step: 1, tool: "get_my_account_balances", success: true, result: { accountCount: 1, accounts: [{ accountNumberMasked: "****0001", platform: "TEST", currency: "USD", status: "ACTIVE", balance: "25.00", availableBalance: "20.00" }] } };
const rag: AgentObservation = { step: 1, tool: "search_platform_knowledge", success: true, result: { status: "KNOWLEDGE_FOUND", question: "Test procedure?", resultCount: 1, sources: [{ sourceId: "S1", documentId: "test-doc", chunkId: "test-chunk", title: "Test guide", version: 2, content: "Follow the test instructions." }] } };
const reply = "Your balance is 25.00 USD and available balance is 20.00 USD.";
const success = { supported: true, chunkIds: [] };
const response = (value: unknown, finish = "stop") => new Response(JSON.stringify({ choices: [{ finish_reason: finish, message: { content: typeof value === "string" ? value : JSON.stringify(value) } }] }));
const verify = (observations: AgentObservation[] = [balance], answer = reply, signal = new AbortController().signal) => verifyAgentAnswer(answer, observations, signal);
beforeEach(() => {
  vi.resetAllMocks(); vi.stubEnv("AGENT_VERIFIER_PROVIDER", "groq"); vi.stubEnv("GROQ_API_KEY", "synthetic-key");
  vi.stubGlobal("fetch", network); m.client.mockReturnValue({ models: { generateContent: m.generate } });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
it("verifies supported financial evidence with original limits and schema", async () => {
  network.mockResolvedValue(response(success));
  expect(await verify()).toMatchObject({ verified: true, answerSources: [{ type: "TOOL_RESULT", toolName: "get_my_account_balances" }] });
  const request = JSON.parse(network.mock.calls[0]![1].body);
  expect(request.model).toBe("openai/gpt-oss-20b"); expect(request.max_completion_tokens).toBe(1024);
  expect(request.response_format.json_schema.name).toBe("AgentVerification");
  expect(JSON.parse(request.messages[1].content).authenticatedBalanceEvidence).toEqual(balance.result);
  expect(m.client).not.toHaveBeenCalled();
});
it("rejects a provider-rejected financial claim", async () => {
  network.mockResolvedValue(response({ supported: false, chunkIds: [] }));
  expect(await verify([balance], "Your balance is 999 USD.")).toMatchObject({ verified: false, reason: "AGENT_ANSWER_NOT_SUPPORTED" });
});
it("uses trusted RAG metadata without inventing missing page numbers", async () => {
  network.mockResolvedValue(response({ supported: true, chunkIds: ["test-chunk"] }));
  expect(await verify([rag], "Follow the test instructions.")).toMatchObject({ verified: true, answerSources: [{ type: "KNOWLEDGE_DOCUMENT", documentId: "test-doc", chunkId: "test-chunk", title: "Test guide", version: 2, pageNumber: undefined }] });
});
it.each([{ chunkIds: [] }, { chunkIds: ["fabricated"] }])("rejects missing/fabricated citations %j", async ({ chunkIds }) => {
  network.mockResolvedValue(response({ supported: true, chunkIds }));
  expect((await verify([rag], "Follow the test instructions.")).verified).toBe(false);
});
it("rejects fabricated citations in financial-only answers", async () => {
  network.mockResolvedValue(response({ supported: true, chunkIds: ["fabricated"] }));
  expect((await verify()).verified).toBe(false);
});
it.each([{ observations: [] }, { observations: [{ ...balance, success: false }] }, { observations: [{ ...balance, result: {} }] }])("rejects missing or invalid evidence before provider call", async ({ observations }) => {
  expect((await verify(observations)).verified).toBe(false); expect(network).not.toHaveBeenCalled();
});
it.each(["not json", "", '{"supported":true', { supported: "true", chunkIds: [] }, { supported: true }, { ...success, extra: true }])("rejects malformed verification %j", async output => {
  network.mockResolvedValue(response(output)); expect((await verify()).verified).toBe(false);
});
it("rejects incomplete provider output even when JSON is valid", async () => {
  network.mockResolvedValue(response(success, "length")); expect((await verify()).verified).toBe(false);
});
it.each([429, 503])("fails closed on HTTP %i without retry", async status => {
  network.mockResolvedValue(new Response(null, { status }));
  expect(await verify()).toMatchObject({ verified: false, reason: status === 429 ? "AGENT_VERIFICATION_RATE_LIMITED" : "AGENT_VERIFICATION_UNAVAILABLE", answerSources: [] });
  expect(network).toHaveBeenCalledTimes(1);
});
it("fails closed without a key", async () => {
  vi.stubEnv("GROQ_API_KEY", ""); expect((await verify()).verified).toBe(false); expect(network).not.toHaveBeenCalled();
});
it.each(["USER_CANCELLED", "AGENT_TIMEOUT"])("propagates caller cancellation/deadline: %s", async reason => {
  network.mockImplementation((_url, options) => new Promise((_resolve, reject) => options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true })));
  const controller = new AbortController(); const result = verify([balance], reply, controller.signal);
  controller.abort(new Error(reason)); await expect(result).rejects.toThrow(reason); expect(network).toHaveBeenCalledTimes(1);
});
it("fails closed on transport timeout", async () => {
  network.mockRejectedValue(new DOMException("Timed out", "TimeoutError"));
  expect(await verify()).toMatchObject({ verified: false, reason: "AGENT_VERIFICATION_UNAVAILABLE" });
});
it.each(["gemini", undefined])("preserves Gemini verification for %s independently of planner", async provider => {
  if (provider === undefined) delete process.env.AGENT_VERIFIER_PROVIDER; else vi.stubEnv("AGENT_VERIFIER_PROVIDER", provider);
  vi.stubEnv("AGENT_PROVIDER", "groq"); m.generate.mockResolvedValue({ text: JSON.stringify(success) });
  expect((await verify()).verified).toBe(true); expect(network).not.toHaveBeenCalled(); expect(m.generate).toHaveBeenCalledTimes(1);
});
it("fails closed for unsupported provider configuration", async () => {
  vi.stubEnv("AGENT_VERIFIER_PROVIDER", "unknown"); expect((await verify()).verified).toBe(false); expect(network).not.toHaveBeenCalled();
});
it("logs only safe development 429 metadata and still fails closed", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    network.mockResolvedValue(new Response(JSON.stringify({ error: { message: "PRIVATE_PROVIDER_BODY" } }), { status: 429, headers: {
      "retry-after": "2.5", "x-ratelimit-remaining-requests": "28", "x-ratelimit-remaining-tokens": "0",
      "x-ratelimit-reset-requests": "2m3s", "x-ratelimit-reset-tokens": "1.5s",
    } }));
    expect((await verify()).verified).toBe(false);
    expect(warn).toHaveBeenCalledExactlyOnceWith("[Agent Groq Rate Limit]", {
      status: 429, category: "HTTP_RATE_LIMIT", model: "openai/gpt-oss-20b", stage: "VERIFICATION",
      retryAfterMs: 2500, remainingRequests: "28", remainingTokens: "0", resetRequests: "2m3s", resetTokens: "1.5s",
    });
    const logs = JSON.stringify([warn.mock.calls, error.mock.calls]);
    for (const privateValue of ["synthetic-key", reply, "PRIVATE_PROVIDER_BODY", "****0001"]) expect(logs).not.toContain(privateValue);
    expect(network).toHaveBeenCalledTimes(1);
  } finally { warn.mockRestore(); error.mockRestore(); }
});
it("omits unavailable or malformed quota metadata", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    network.mockResolvedValue(new Response(null, { status: 429, headers: { "retry-after": "private-text", "x-ratelimit-remaining-tokens": "private-text", "x-ratelimit-reset-tokens": "private-text" } }));
    await verify();
    expect(warn.mock.calls[0]?.[1]).toMatchObject({ retryAfterMs: null, remainingRequests: null, remainingTokens: null, resetRequests: null, resetTokens: null });
  } finally { warn.mockRestore(); error.mockRestore(); }
});
it.each(["production", "test"])("does not log rate-limit diagnostics in %s", async environment => {
  vi.stubEnv("NODE_ENV", environment);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    network.mockResolvedValue(new Response(null, { status: 429 }));
    expect((await verify()).verified).toBe(false); expect(warn).not.toHaveBeenCalled();
  } finally { warn.mockRestore(); }
});
