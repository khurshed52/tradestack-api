import { AsyncLocalStorage } from "node:async_hooks";

// Process-local only: replicas and external consumers are NOT coordinated.
// Bootstrap is an estimate below the 8,000 TPM ceiling, never confirmed capacity.
const BOOTSTRAP_TOKENS = 7500;
const VERIFIER_FLOOR = 2800;
const REPLAN_FLOOR = 1200;
const MARGIN = 400;
export class GroqQuotaUnavailableError extends Error {
  constructor(readonly reason: string) {
    super("AGENT_PROVIDER_UNAVAILABLE");
    this.name = "GroqQuotaUnavailableError";
  }
}
type Workflow = { deadline: number; signal: AbortSignal; verifier: boolean; acquired: boolean; calls: number; rejected?: GroqQuotaUnavailableError };
const workflow = new AsyncLocalStorage<Workflow>();
const count = (value: unknown): number | null => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
function headerCount(headers: Headers, key: string): number | null {
  const raw = headers.get(key);
  return raw !== null && /^\d+$/.test(raw) ? count(Number(raw)) : null;
}
export function quotaDuration(raw: string | null): number | null {
  if (!raw || raw.length > 64 || !/^(?:\d+(?:\.\d+)?(?:ms|s|m|h|d))+$/.test(raw)) return null;
  const units: Record<string, number> = { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000 };
  const ms = [...raw.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h|d)/g)].reduce((sum, m) => sum + Number(m[1]) * units[m[2]!]!, 0);
  return Number.isFinite(ms) ? ms : null;
}
export class GroqQuotaGuard {
  private owner?: Workflow;
  private tokens = BOOTSTRAP_TOKENS;
  private tokenSource: "ESTIMATED" | "PROVIDER_REPORTED" = "ESTIMATED";
  private tokenReset = Date.now() + 60000;
  private tokenLimit: number | null = null;
  private requests: number | null = null; // RPD, not RPM.
  private requestLimit: number | null = null;
  private requestReset = 0;
  private cooldown = 0;
  private rpm: number[] = [];
  private tpd: { at: number; tokens: number }[] = [];
  private refresh(now: number) {
    if (now >= this.tokenReset) {
      this.tokenSource = "ESTIMATED";
      this.tokens = Math.min(this.tokenLimit ?? BOOTSTRAP_TOKENS, BOOTSTRAP_TOKENS);
      this.tokenReset = now + 60000; // Re-enter conservative estimated/bootstrap state.
    }
    if (this.requests !== null && now >= this.requestReset && this.requestReset > 0) this.requests = null;
    this.rpm = this.rpm.filter(at => now - at < 60000);
    this.tpd = this.tpd.filter(item => now - item.at < 86400000);
  }
  release(w: Workflow) { if (this.owner === w) this.owner = undefined; }
  before(w: Workflow, stage: "PLANNER" | "VERIFICATION", inputBytes: number, output: number, evidenceBytes: number) {
    w.signal.throwIfAborted();
    const now = Date.now();
    if (now >= w.deadline) throw new Error("AGENT_TIMEOUT");
    this.refresh(now);
    const reject = (reason: string): never => { throw (w.rejected = new GroqQuotaUnavailableError(reason)); };
    if (w.rejected) throw w.rejected;
    if (this.owner && this.owner !== w) reject("WORKFLOW_BUSY");
    if (now < this.cooldown) reject("PROVIDER_COOLDOWN");
    // Conservative byte heuristic, not a tokenizer or guarantee of provider accounting.
    const estimated = Math.ceil(inputBytes / 3.5) + output;
    const verifierReserve = stage === "PLANNER" && w.verifier ? Math.max(VERIFIER_FLOOR, Math.ceil(evidenceBytes / 3.5) + 1200 + 1024) : 0;
    const replanReserve = stage === "PLANNER" && evidenceBytes === 0 ? REPLAN_FLOOR : 0;
    const required = estimated + verifierReserve + replanReserve + MARGIN;
    const futureCalls = stage === "PLANNER" ? 1 + (w.verifier ? 1 : 0) + (evidenceBytes === 0 ? 1 : 0) : 1;
    if (required > this.tokens) reject("TOKEN_RESERVE_INSUFFICIENT");
    if ((this.requests !== null && this.requests < futureCalls) || this.rpm.length + futureCalls > 30 || this.tpd.length + futureCalls > 1000) reject("REQUEST_QUOTA_INSUFFICIENT");
    if (this.tpd.reduce((sum, item) => sum + item.tokens, 0) + required > 200000) reject("LOCAL_DAILY_TOKEN_BUDGET");
    if (process.env.NODE_ENV === "development") console.log("[Agent Groq Quota Admission]", {
      stage, tokenSource: this.tokenSource, availableTokens: this.tokens,
      estimatedCallTokens: estimated, verifierReserve, replanReserve, safetyMargin: MARGIN,
    });
    this.owner = w; w.acquired = true; w.calls++;
    this.tokens -= estimated; this.rpm.push(now);
    if (this.requests !== null) this.requests--;
    const debit = { at: now, tokens: estimated }; this.tpd.push(debit);
    let headersAccounted = false;
    return {
      headers: (headers: Headers, status: number) => {
        if (this.owner !== w) return;
        const remaining = headerCount(headers, "x-ratelimit-remaining-tokens");
        const reset = quotaDuration(headers.get("x-ratelimit-reset-tokens"));
        this.tokenLimit = headerCount(headers, "x-ratelimit-limit-tokens") ?? this.tokenLimit;
        this.requestLimit = headerCount(headers, "x-ratelimit-limit-requests") ?? this.requestLimit;
        if (remaining !== null && reset !== null) {
          this.tokenSource = "PROVIDER_REPORTED";
          this.tokens = Math.min(remaining, this.tokenLimit ?? remaining);
          this.tokenReset = Date.now() + Math.max(reset, 1);
          headersAccounted = true;
        }
        const requests = headerCount(headers, "x-ratelimit-remaining-requests");
        const requestReset = quotaDuration(headers.get("x-ratelimit-reset-requests"));
        if (requests !== null && requestReset !== null) {
          this.requests = Math.min(requests, this.requestLimit ?? requests);
          this.requestReset = Date.now() + Math.max(requestReset, 1);
        }
        if (status === 429) {
          w.rejected = new GroqQuotaUnavailableError("PROVIDER_RATE_LIMITED");
          const retry = headers.get("retry-after");
          const wait = retry && /^\d+(\.\d+)?$/.test(retry) ? Number(retry) * 1000 : retry ? Date.parse(retry) - Date.now() : NaN;
          this.cooldown = Math.max(this.cooldown, Date.now() + (Number.isFinite(wait) ? Math.max(wait, 1) : 60000));
        }
      },
      usage: (total: unknown) => {
        if (this.owner !== w) return;
        const actual = count(total);
        if (actual === null) return; // Retain uncertain debit after cancellation/timeout/missing usage.
        if (!headersAccounted) this.tokens = Math.max(0, this.tokens + estimated - actual);
        debit.tokens = actual;
      },
    };
  }
}
const guard = new GroqQuotaGuard();
export async function withGroqQuotaWorkflow<T>(signal: AbortSignal, deadline: number, work: () => Promise<T>): Promise<T> {
  const w: Workflow = { signal, deadline, verifier: process.env.AGENT_VERIFIER_PROVIDER === "groq", acquired: false, calls: 0 };
  return workflow.run(w, async () => {
    try { return await work(); }
    catch (error) { if (signal.aborted) throw error; throw w.rejected ?? error; }
    finally { guard.release(w); }
  });
}
export function admitGroqCall(stage: "PLANNER" | "VERIFICATION", input: string, output: number, evidenceBytes: number) {
  const w = workflow.getStore();
  // Standalone synthetic harnesses are outside Support Agent workflow admission.
  return w ? guard.before(w, stage, Buffer.byteLength(input), output, evidenceBytes) : undefined;
}

export function currentGroqQuotaError() { return workflow.getStore()?.rejected; }
