import { afterEach, expect, it, vi } from "vitest";
import { withAgentRequest, withAgentAttempt, agentDiagnosticContext } from "../modules/ai/agent/agent.diagnostics.js";
import { generateGroqDecision, generateGroqVerification } from "../modules/ai/agent/agent.groq.js";
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
it("correlates provider usage, rate limits and attempts without logging inputs", async () => {
  vi.stubEnv("NODE_ENV", "development"); vi.stubEnv("GROQ_API_KEY", "SECRET_KEY");
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const network = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: "SECRET_RESULT" } }], usage: { total_tokens: 10 } }))).mockResolvedValueOnce(new Response(null, { status: 429 }));
  vi.stubGlobal("fetch", network);
  const request = { model: "openai/gpt-oss-20b", contents: "SECRET_CUSTOMER", config: { systemInstruction: "SECRET_DOCUMENT" } };
  await withAgentRequest(async () => {
    const { requestId } = agentDiagnosticContext();
    await withAgentAttempt("REPLAN_OR_FINISH", 2, () => generateGroqDecision(request));
    await expect(generateGroqVerification(request)).rejects.toThrow("AGENT_GROQ_HTTP_ERROR");
    expect(log.mock.calls[0]?.[1]).toMatchObject({ requestId, phase: "REPLAN_OR_FINISH", attempt: 2, stage: "PLANNER" });
    expect(warn.mock.calls[0]?.[1]).toMatchObject({ requestId, stage: "VERIFICATION" });
    expect(warn.mock.calls[0]?.[1]).not.toHaveProperty("attempt");
  });
  expect(JSON.stringify([log.mock.calls, warn.mock.calls])).not.toContain("SECRET_");
  expect(agentDiagnosticContext()).toEqual({});
});
it("isolates concurrent request contexts", async () => {
  const ids = await Promise.all([1, 2].map(() => withAgentRequest(async () => {
    const initial = agentDiagnosticContext().requestId;
    await new Promise(resolve => setTimeout(resolve, 1));
    expect(agentDiagnosticContext().requestId).toBe(initial);
    return initial;
  })));
  expect(new Set(ids).size).toBe(2);
});
