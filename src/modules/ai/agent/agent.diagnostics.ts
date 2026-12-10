import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

type DiagnosticContext = { requestId: string; phase?: string; attempt?: number };
const context = new AsyncLocalStorage<DiagnosticContext>();

export function agentDiagnosticContext(): Partial<DiagnosticContext> {
  return context.getStore() ?? {};
}

export function withAgentRequest<T>(work: () => T): T {
  return context.run({ requestId: randomUUID() }, work);
}

export function withAgentAttempt<T>(phase: string, attempt: number, work: () => T): T {
  const current = context.getStore();
  return current ? context.run({ ...current, phase, attempt }, work) : work();
}

export function agentOutcome(outcome: "SUCCESS" | "FAILED" | "CANCELLED" | "TIMEOUT") {
  if (process.env.NODE_ENV === "development") console.log("[Agent Request Outcome]", {
    ...agentDiagnosticContext(), outcome,
  });
}
