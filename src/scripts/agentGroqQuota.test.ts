import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GroqQuotaGuard, withGroqQuotaWorkflow, admitGroqCall, quotaDuration, GroqQuotaUnavailableError } from "../modules/ai/agent/agent.groq-quota.js";
const w = (verifier = true) => ({ signal: new AbortController().signal, deadline: Date.now() + 45000, verifier, acquired: false, calls: 0 });
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-01-01")); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
it("serializes workflows atomically and releases owner only", () => {
 const g = new GroqQuotaGuard(), a = w(), b = w();
 g.before(a, "PLANNER", 100, 1024, 0);
 expect(() => g.before(b, "PLANNER", 100, 1024, 0)).toThrow(GroqQuotaUnavailableError);
 g.release(b); expect(() => g.before(w(), "PLANNER", 100, 1024, 0)).toThrow();
 g.release(a); expect(() => g.before(w(false), "VERIFICATION", 100, 1024, 0)).not.toThrow();
});
it("protects verification from retries and oversized RAG", () => {
 const g = new GroqQuotaGuard(), a = w();
 g.before(a, "PLANNER", 7000, 1024, 0);
 expect(() => g.before(a, "PLANNER", 14000, 1024, 8000)).toThrow("AGENT_PROVIDER_UNAVAILABLE");
});
it("verification spends its reserve once", () => {
 const g = new GroqQuotaGuard(), a = w();
 const ticket = g.before(a, "PLANNER", 100, 1024, 0);
 ticket.headers(new Headers({ "x-ratelimit-remaining-tokens": "3000", "x-ratelimit-reset-tokens": "1m" }), 200);
 expect(() => g.before(a, "VERIFICATION", 5000, 1024, 0)).not.toThrow();
});
it("reconciles successful headers without subtracting usage twice", () => {
 const g = new GroqQuotaGuard(), a = w();
 const ticket = g.before(a, "PLANNER", 100, 1024, 0);
 ticket.headers(new Headers({ "x-ratelimit-remaining-tokens": "4000", "x-ratelimit-reset-tokens": "1m", "x-ratelimit-limit-tokens": "8000", "x-ratelimit-remaining-requests": "991", "x-ratelimit-reset-requests": "1d", "x-ratelimit-limit-requests": "1000" }), 200);
 ticket.usage(3000);
 expect(() => g.before(a, "VERIFICATION", 7000, 1024, 0)).not.toThrow();
});
it("reconciles actual usage when headers are missing", () => {
 const g = new GroqQuotaGuard(), a = w();
 const ticket = g.before(a, "PLANNER", 100, 1024, 0); ticket.usage(6500);
 expect(() => g.before(a, "VERIFICATION", 100, 1024, 0)).toThrow();
});
it("missing or malformed metadata never creates unlimited capacity", () => {
 const g = new GroqQuotaGuard(), a = w();
 const ticket = g.before(a, "PLANNER", 100, 1024, 0);
 ticket.headers(new Headers({ "x-ratelimit-remaining-tokens": "NaN", "x-ratelimit-reset-tokens": "invalid" }), 200);
 ticket.usage(undefined);
 expect(() => g.before(a, "VERIFICATION", 30000, 1024, 0)).toThrow();
});
it("honors 429 cooldown then recovers conservatively after reset", () => {
 const g = new GroqQuotaGuard(), a = w();
 g.before(a, "PLANNER", 100, 1024, 0).headers(new Headers({ "retry-after": "20", "x-ratelimit-remaining-tokens": "393", "x-ratelimit-reset-tokens": "20s" }), 429);
 g.release(a);
 expect(() => g.before(w(), "PLANNER", 100, 1024, 0)).toThrow();
 vi.advanceTimersByTime(20001);
 expect(() => g.before(w(), "PLANNER", 100, 1024, 0)).not.toThrow();
});
it("RPD exhaustion is not cleared by TPM reset", () => {
 const g = new GroqQuotaGuard(), a = w();
 g.before(a, "PLANNER", 100, 1024, 0).headers(new Headers({ "x-ratelimit-remaining-requests": "0", "x-ratelimit-reset-requests": "1d", "x-ratelimit-remaining-tokens": "0", "x-ratelimit-reset-tokens": "1s" }), 429);
 g.release(a); vi.advanceTimersByTime(61000);
 expect(() => g.before(w(), "PLANNER", 100, 1024, 0)).toThrow();
 vi.advanceTimersByTime(86400000);
 expect(() => g.before(w(), "PLANNER", 100, 1024, 0)).not.toThrow();
});
it("does not refund uncertain cancelled usage", () => {
 const g = new GroqQuotaGuard(), a = w(false);
 g.before(a, "VERIFICATION", 17000, 1024, 0); g.release(a);
 expect(() => g.before(w(), "PLANNER", 100, 1024, 0)).toThrow();
});
it("ignores late responses after slot release", () => {
 const g = new GroqQuotaGuard(), a = w(false);
 const ticket = g.before(a, "VERIFICATION", 17000, 1024, 0); g.release(a);
 ticket.headers(new Headers({ "x-ratelimit-remaining-tokens": "8000", "x-ratelimit-reset-tokens": "1m" }), 200); ticket.usage(0);
 expect(() => g.before(w(), "PLANNER", 100, 1024, 0)).toThrow();
});
it("rejects cancellation and expired deadline before admission", () => {
 const g = new GroqQuotaGuard(), a = w(); const c = new AbortController(); c.abort(new Error("CANCELLED")); a.signal = c.signal;
 expect(() => g.before(a, "PLANNER", 100, 1024, 0)).toThrow("CANCELLED");
 expect(() => g.before({ ...w(), deadline: Date.now() }, "PLANNER", 100, 1024, 0)).toThrow("AGENT_TIMEOUT");
});
it("workflow finally releases slot after failure", async () => {
 vi.stubEnv("AGENT_VERIFIER_PROVIDER", "groq");
 await expect(withGroqQuotaWorkflow(new AbortController().signal, Date.now() + 45000, async () => { admitGroqCall("PLANNER", "test", 1024, 0); throw new Error("TEST"); })).rejects.toThrow("TEST");
 await expect(withGroqQuotaWorkflow(new AbortController().signal, Date.now() + 45000, async () => { admitGroqCall("VERIFICATION", "test", 1024, 0); return true; })).resolves.toBe(true);
});
it("parses reset durations without confusing quota windows", () => {
 expect(quotaDuration("2m3.5s")).toBe(123500); expect(quotaDuration("1d")).toBe(86400000); expect(quotaDuration("bad")).toBeNull();
});
