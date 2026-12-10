import { agentDiagnosticContext } from "./agent.diagnostics.js";
/** Development diagnostics contain timing/counts only, never tool contents. */
export function agentTiming(stage: string, startedAt: number, deadlineAt: number, details: Record<string, number | string | boolean> = {}) {
  if (process.env.NODE_ENV === "development") console.log("[Agent Timing]", {
    ...agentDiagnosticContext(),
    stage, durationMs: Date.now() - startedAt,
    remainingMs: Math.max(0, deadlineAt - Date.now()), ...details,
  });
}

/** Stop waiting even if a dependency ignores cancellation; consume late rejection. */
export async function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  let onAbort: () => void = () => {};
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason ?? new Error("AGENT_CANCELLED"));
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
  try { return await Promise.race([work, aborted]); }
  finally { signal.removeEventListener("abort", onAbort); }
}

/** Distinguish our attempt timer from SDK AbortError and user cancellation. */
export class PlannerAttemptTimeoutError extends Error {
  constructor(cause?: unknown) {
    super("AGENT_PLANNER_ATTEMPT_TIMEOUT", { cause });
    this.name = "PlannerAttemptTimeoutError";
  }
}
