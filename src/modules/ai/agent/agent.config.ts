import type { AgentToolName } from "./agent.types.js";

// Agent V1 is strictly read-only.
export const AGENT_ALLOWED_TOOLS: ReadonlySet<AgentToolName> =
  new Set<AgentToolName>([
    "get_market_price",
    "get_latest_market_news",
    "search_platform_knowledge",
    "get_my_trading_accounts",
    "get_my_account_balances",
    "get_my_kyc_status",
    "get_my_fund_transactions"
  ]);

function boundedMs(name: string, fallback: number, min: number, max: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

export const AGENT_CONFIG = {
  maxSteps: 4,
  maxToolCalls: 4,
  // Covers two initial attempts, tool work, replanning and verification.
  maxDurationMs: boundedMs("AGENT_MAX_DURATION_MS", 45_000, 30_000, 90_000),
  verificationReserveMs: 8_000,
  plannerAttemptMs: boundedMs("AGENT_PLANNER_ATTEMPT_MS", 12_000, 3_000, 15_000),
  plannerRetryDelayMs: 500,
  maxObservationBytes: 131_072,
} as const;

export function isAgentToolAllowed(
  name: string
): name is AgentToolName {
  return AGENT_ALLOWED_TOOLS.has(name as AgentToolName);
}
// Tools exposed by the Support Agent planner and controller.
export const SUPPORT_AGENT_TOOLS = [
  "get_my_kyc_status",
  "search_platform_knowledge",
  "get_my_trading_accounts",
  "get_my_account_balances",
  "get_my_fund_transactions",
] as const;
