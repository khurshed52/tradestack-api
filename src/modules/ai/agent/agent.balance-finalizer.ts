import { validateBalanceEvidence } from "./agent.balance-evidence.js";
import type { AgentObservation } from "./agent.types.js";

// Intentional narrow scope: no policy, transaction, or multi-tool claims.
const SIMPLE_BALANCE_QUESTION = /^\s*what is my account balance\s*\?\s*$/i;

export function finaliseSimpleBalanceAnswer(
  message: string,
  observations: readonly AgentObservation[],
): string | null {
  if (!SIMPLE_BALANCE_QUESTION.test(message)) return null;

  // Never drop other evidence or a failed tool result from verification.
  if (
    observations.length !== 1 ||
    observations[0]?.tool !== "get_my_account_balances" ||
    observations[0].success !== true
  ) {
    return null;
  }

  const validated = validateBalanceEvidence(observations[0].result);
  if (!validated.valid) return null;

  const { accounts } = validated.evidence;
  if (accounts.length === 0) {
    return "Your authenticated balance records show no trading accounts.";
  }

  return accounts
    .map(
      ({ accountNumberMasked, platform, currency, balance, availableBalance }) =>
        `Your ${platform} account ${accountNumberMasked} has a balance of ` +
        `${currency} ${String(balance)} and an available balance of ` +
        `${currency} ${String(availableBalance)}.`,
    )
    .join("\n");
}
