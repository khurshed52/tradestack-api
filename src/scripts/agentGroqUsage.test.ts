import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { generateGroqDecision, generateGroqVerification } from "../modules/ai/agent/agent.groq.js";
const fetchMock = vi.fn();
const log = vi.spyOn(console, "log");
const request = { model: "openai/gpt-oss-20b", contents: "PRIVATE_QUESTION", config: { systemInstruction: "PRIVATE_EVIDENCE", maxOutputTokens: 1024 } };
beforeEach(() => {
  vi.resetAllMocks(); log.mockImplementation(() => {});
  vi.stubEnv("NODE_ENV", "development"); vi.stubEnv("GROQ_API_KEY", "PRIVATE_KEY"); vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
function respond(usage: unknown, finish_reason: unknown = "stop") {
  fetchMock.mockResolvedValue(new Response(JSON.stringify({ usage, choices: [{ finish_reason, message: { content: "PRIVATE_OUTPUT" } }] })));
}
it.each([
  { stage: "PLANNER", run: generateGroqDecision },
  { stage: "VERIFICATION", run: generateGroqVerification },
])("records actual usage for $stage", async ({ stage, run }) => {
  respond({ prompt_tokens: 1200, completion_tokens: 40, total_tokens: 1240 });
  const result = await run(request);
  expect(log).toHaveBeenCalledExactlyOnceWith("[Agent Groq Token Usage]", { provider: "groq", model: request.model, stage, finishReason: "stop", promptTokens: 1200, completionTokens: 40, totalTokens: 1240 });
  expect(result.usageMetadata).toEqual({ promptTokenCount: 1200, candidatesTokenCount: 40, totalTokenCount: 1240 });
  for (const secret of ["PRIVATE_KEY", "PRIVATE_QUESTION", "PRIVATE_EVIDENCE", "PRIVATE_OUTPUT"]) expect(JSON.stringify(log.mock.calls)).not.toContain(secret);
});
it.each([undefined, null, {}, "PRIVATE_USAGE", { prompt_tokens: "10", completion_tokens: -1, total_tokens: 1.5 }, { prompt_tokens: {}, completion_tokens: [], total_tokens: Number.MAX_SAFE_INTEGER + 1 }])("reports missing/malformed usage as null: %j", async usage => {
  respond(usage); await generateGroqVerification(request);
  expect(log.mock.calls[0]?.[1]).toMatchObject({ promptTokens: null, completionTokens: null, totalTokens: null });
});
it("preserves zero and does not infer unavailable totals", async () => {
  respond({ prompt_tokens: 10, completion_tokens: 0 }); await generateGroqDecision(request);
  expect(log.mock.calls[0]?.[1]).toMatchObject({ promptTokens: 10, completionTokens: 0, totalTokens: null });
});
it.each([undefined, "PRIVATE_FINISH"])("sanitizes unavailable/malformed finish metadata", async finish => {
  respond({}, finish === undefined ? null : finish);
  await expect(generateGroqVerification(request)).rejects.toThrow("AGENT_GROQ_INCOMPLETE_RESPONSE");
  expect(log.mock.calls[0]?.[1]).toMatchObject({ finishReason: null });
  expect(JSON.stringify(log.mock.calls)).not.toContain("PRIVATE_FINISH");
});
it("records consumed tokens for incomplete responses without accepting them", async () => {
  respond({ completion_tokens: 1024 }, "length");
  await expect(generateGroqDecision(request)).rejects.toThrow("AGENT_GROQ_INCOMPLETE_RESPONSE");
  expect(log.mock.calls[0]?.[1]).toMatchObject({ finishReason: "length", completionTokens: 1024 });
});
it.each(["production", "test"])("does not log usage in %s", async environment => {
  vi.stubEnv("NODE_ENV", environment); respond({ total_tokens: 100 });
  await generateGroqVerification(request); expect(log).not.toHaveBeenCalled();
});
