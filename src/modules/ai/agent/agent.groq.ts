import { agentDiagnosticContext } from "./agent.diagnostics.js";
import type { GenerateContentParameters } from "@google/genai";

/** Planner transport only. Retries, deadlines and decision validation stay in the planner. */
export async function generateGroqDecision(request: GenerateContentParameters) {
  return generateGroqJson(request, "AgentDecision");
}

export async function generateGroqVerification(request: GenerateContentParameters) {
  return generateGroqJson(request, "AgentVerification");
}

async function generateGroqJson(request: GenerateContentParameters, schemaName: string) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error("GROQ_NOT_CONFIGURED");
  const config = request.config;
  if (typeof request.contents !== "string" || typeof config?.systemInstruction !== "string") {
    throw new Error("AGENT_GROQ_REQUEST_INVALID");
  }
  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    signal: config.abortSignal,
    body: JSON.stringify({
      model: request.model,
      messages: [
        { role: "system", content: config.systemInstruction },
        { role: "user", content: request.contents },
      ],
      temperature: config.temperature,
      max_completion_tokens: config.maxOutputTokens,
      response_format: {
        type: "json_schema",
        json_schema: { name: schemaName, strict: false, schema: config.responseJsonSchema },
      },
    }),
  });
  if (!response.ok) {
    if (response.status === 429 && process.env.NODE_ENV === "development") {
      // Headers only: error messages can echo private prompts/evidence.
      const quota = (name: string) => {
        const value = response.headers.get(name);
        return value !== null && /^\d{1,16}$/.test(value) ? value : null;
      };
      const reset = (name: string) => {
        const value = response.headers.get(name);
        return value !== null && value.length <= 64 && /^(?:\d+(?:\.\d+)?(?:ms|s|m|h|d))+$/.test(value) ? value : null;
      };
      const retryAfter = response.headers.get("retry-after");
      const retryAfterMs = retryAfter !== null && /^\d{1,10}(?:\.\d{1,3})?$/.test(retryAfter)
        ? Number(retryAfter) * 1000
        : retryAfter !== null && /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(retryAfter)
          ? Math.max(0, Date.parse(retryAfter) - Date.now()) : null;
      console.warn("[Agent Groq Rate Limit]", {
    ...agentDiagnosticContext(),
        status: response.status,
        category: "HTTP_RATE_LIMIT", // Derived from status, not a parsed provider body.
        model: request.model,
        stage: schemaName === "AgentVerification" ? "VERIFICATION" : "PLANNING",
        retryAfterMs: retryAfterMs !== null && Number.isFinite(retryAfterMs) ? retryAfterMs : null,
        remainingRequests: quota("x-ratelimit-remaining-requests"),
        remainingTokens: quota("x-ratelimit-remaining-tokens"),
        resetRequests: reset("x-ratelimit-reset-requests"),
        resetTokens: reset("x-ratelimit-reset-tokens"),
      });
    }
    // Never propagate provider bodies: they may echo prompts or private evidence.
    await response.body?.cancel();
    throw Object.assign(new Error("AGENT_GROQ_HTTP_ERROR"), {
      status: response.status,
      headers: new Headers({ "retry-after": response.headers.get("retry-after") ?? "0" }),
    });
  }
  const body = await response.json() as {
    choices?: { finish_reason?: string; message?: { content?: string } }[];
    usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; total_tokens?: unknown };
  };
  const choice = body.choices?.[0];
  const tokenCount = (value: unknown): number | null =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
  const promptTokens = tokenCount(body.usage?.prompt_tokens);
  const completionTokens = tokenCount(body.usage?.completion_tokens);
  const totalTokens = tokenCount(body.usage?.total_tokens);
  if (process.env.NODE_ENV === "development") {
    console.log("[Agent Groq Token Usage]", {
    ...agentDiagnosticContext(),
      provider: "groq",
      model: request.model,
      stage: schemaName === "AgentVerification" ? "VERIFICATION" : "PLANNER",
      // Allowlist metadata so malformed provider fields cannot echo private text.
      finishReason: ["stop", "length", "tool_calls", "function_call", "content_filter"].includes(choice?.finish_reason ?? "")
        ? choice!.finish_reason : null,
      promptTokens,
      completionTokens,
      totalTokens,
    });
  }
  if (choice?.finish_reason !== "stop" || typeof choice.message?.content !== "string") {
    throw new Error("AGENT_GROQ_INCOMPLETE_RESPONSE");
  }
  return {
    text: choice.message.content,
    candidates: [{ finishReason: choice.finish_reason }],
    usageMetadata: {
      promptTokenCount: promptTokens,
      candidatesTokenCount: completionTokens,
      totalTokenCount: totalTokens,
    },
  };
}
