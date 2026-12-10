export class ProviderRateLimitedError extends Error {
  readonly status = 429;
  constructor(cause: unknown) {
    super("AGENT_PROVIDER_RATE_LIMITED", { cause });
    this.name = "ProviderRateLimitedError";
  }
}

export class ProviderUnavailableError extends Error {
  readonly status = 503;
  constructor(cause: unknown) {
    super("AGENT_PROVIDER_UNAVAILABLE", { cause });
    this.name = "ProviderUnavailableError";
  }
}

export function providerStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const candidate = error as { status?: unknown; code?: unknown };
  const value = Number(candidate.status ?? candidate.code);
  return Number.isInteger(value) && value >= 100 && value <= 599 ? value : undefined;
}

export function retryDelayMs(error: unknown, attempt: number): number {
  // Equal jitter, exponential growth, capped at 2 seconds locally.
  const cap = Math.min(2000, 500 * 2 ** (attempt - 1));
  const localDelay = Math.ceil(cap / 2 + Math.random() * cap / 2);
  const candidate = error as { headers?: Headers | Record<string, unknown>; response?: { headers?: Headers | Record<string, unknown> } } | null;
  const headers = candidate?.headers ?? candidate?.response?.headers;
  const value = headers instanceof Headers ? headers.get("retry-after") : headers?.["retry-after"] ?? headers?.["Retry-After"];
  if (typeof value !== "string" && typeof value !== "number") return localDelay;
  const raw = String(value).trim();
  const delay = /^\d+(\.\d+)?$/.test(raw) ? Number(raw) * 1000 : Date.parse(raw) - Date.now();
  // Never shorten provider-requested backoff; budget checks may decline it.
  return Number.isFinite(delay) && delay >= 0 ? Math.max(localDelay, delay) : localDelay;
}

export function fallbackModel(primary: string): string | undefined {
  if (process.env.AGENT_ENABLE_MODEL_FALLBACK !== "true") return undefined;
  const model = process.env.AGENT_FALLBACK_MODEL?.trim();
  if (!model || !/^(models\/)?gemini-[a-zA-Z0-9._-]+$/.test(model)) throw new Error("AGENT_FALLBACK_MODEL_INVALID");
  if (model.replace(/^models\//, "") === primary.replace(/^models\//, "")) throw new Error("AGENT_FALLBACK_MODEL_SAME_AS_PRIMARY");
  return model;
}
