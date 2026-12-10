import { validateTransactionEvidence } from "./agent.transaction-evidence.js";

import type {
  AgentObservation,
} from "./agent.types.js";


export type EvidenceAction = {
  tool:
    | "get_my_trading_accounts"
    | "get_my_fund_transactions"
    | "get_my_account_balances"
    | "search_platform_knowledge";
  args: Record<string, unknown>;
};


export type EvidenceRequirements = {
  balances: boolean;
  accounts: boolean;
  transactions: boolean;
  rag: boolean;
};


function isSimpleRecentDeposits(goal: string): boolean {
  return /^(?:please\s+)?(?:show|list)(?:\s+me)?\s+my\s+(?:recent|latest)\s+deposit\s+transactions[.!?]?$/i.test(goal.trim());
}

/** Only a validated, unfiltered-by-status deposit page can satisfy this intent. */
export function canFinaliseSimpleDeposits(
  goal: string,
  observations: readonly AgentObservation[],
): boolean {
  if (!isSimpleRecentDeposits(goal) || observations.some(item => !item.success)) return false;
  return observations.some(item => {
    if (item.tool !== "get_my_fund_transactions" || item.args?.type !== "DEPOSIT" ||
        item.args?.limit !== 10 || item.args?.status !== undefined) return false;
    const validation = validateTransactionEvidence(item.result);
    return validation.valid && validation.evidence.appliedFilters.type === "DEPOSIT" &&
      validation.evidence.appliedFilters.status === null && validation.evidence.returnedCount <= 10;
  });
}



function asksForWithdrawalInstructions(goal: string): boolean {
  return (
    /\bhow\s+(?:can|do)\s+i\s+withdraw\b/i.test(goal) ||
    /\bhow\s+to\s+withdraw\b/i.test(goal) ||
    /\bwithdrawal\s+(?:instructions?|steps?|process|procedure)\b/i.test(goal)
  );
}


export function getMissingEvidenceAction(
  goal: string,
  observations: readonly AgentObservation[],
): EvidenceAction | null {
  const simpleRecentDeposits = isSimpleRecentDeposits(goal);

  if (simpleRecentDeposits) {
    const hasMatchingEvidence = observations.some(
      (observation) =>
        observation.success &&
        observation.tool === "get_my_fund_transactions" &&
        observation.args?.type === "DEPOSIT" &&
        observation.args?.limit === 10,
    );

    return hasMatchingEvidence
      ? null
      : {
          tool: "get_my_fund_transactions",
          args: { type: "DEPOSIT", limit: 10 },
        };
  }

  // --------------------------------
  // 1. BALANCE + POLICY WORKFLOW
  // --------------------------------

  const asksAboutOwnData =
    /\b(my|mine|our)\b/i.test(goal);

  const asksAboutBalances =
    asksAboutOwnData &&
    /\b(balances?|available funds)\b/i.test(goal);

const asksAboutPolicy =
  /\b(polic(?:y|ies)|procedures?|guidelines?)\b/i.test(goal) ||
  asksForWithdrawalInstructions(goal);

  if (asksAboutBalances && asksAboutPolicy) {
    const hasBalances = observations.some(
      (observation) =>
        observation.success &&
        observation.tool === "get_my_account_balances"
    );

    const hasPolicy = observations.some(
      (observation) =>
        observation.success &&
        observation.tool === "search_platform_knowledge"
    );

    // Retrieve authenticated balance evidence first.
    if (!hasBalances) {
      return {
        tool: "get_my_account_balances",
        args: {},
      };
    }

    // Retrieve platform policy evidence second.
    if (!hasPolicy) {
      return {
        tool: "search_platform_knowledge",
        args: {
          question: goal,
        },
      };
    }

    // Both evidence categories are available.
    return null;
  }

  // --------------------------------
  // 2. TRADING ACCOUNTS + DEPOSITS
  // --------------------------------

  const asksAboutAccounts =
    /\b(trading accounts?|mt4|mt5)\b/i.test(goal);

  const asksAboutDeposits =
    /\b(deposits?|deposited)\b/i.test(goal);

  // This workflow applies only to
  // personal trading-account deposit questions.
  if (
    !asksAboutOwnData ||
    !asksAboutAccounts ||
    !asksAboutDeposits
  ) {
    return null;
  }

  // Check whether account evidence exists.
  const hasAccounts = observations.some(
    (observation) =>
      observation.success &&
      observation.tool === "get_my_trading_accounts"
  );

  // Check whether deposit evidence exists.
  const hasDeposits = observations.some(
    (observation) =>
      observation.success &&
      observation.tool === "get_my_fund_transactions" &&
      observation.args?.type === "DEPOSIT"
  );

  // Retrieve accounts if missing.
  if (!hasAccounts) {
    return {
      tool: "get_my_trading_accounts",
      args: {},
    };
  }

  // Retrieve deposits if missing.
  if (!hasDeposits) {
    return {
      tool: "get_my_fund_transactions",
      args: {
        type: "DEPOSIT",
        limit: 10,
      },
    };
  }

  // All required evidence collected.
  return null;
}

export function getEvidenceRequirements(
  goal: string,
): EvidenceRequirements {
  const asksAboutOwnData =
    /\b(my|mine|our)\b/i.test(goal);

  const asksAboutBalances =
    asksAboutOwnData &&
    /\b(balances?|available funds)\b/i.test(goal);

  const asksAboutAccounts =
    asksAboutOwnData &&
    /\b(trading accounts?|mt4|mt5)\b/i.test(goal);

 const asksGeneralFundPolicy =
  /\b(deposit|withdrawal|transfer|payout)\s+(?:polic(?:y|ies)|procedures?|guidelines?|requirements?|instructions?)\b/i.test(
    goal,
  );

  const requestsNewFinancialAction =
  /\b(?:transfer|withdraw|deposit|send|move|pay)\s+(?:\$?\d[\d,.]*\s*)?(?:dollars?|usd|funds?|money)?\s*(?:from|to|into)\b/i.test(goal) ||
  /\b(?:transfer|withdraw|deposit|send|move)\s+\$?\d[\d,.]*/i.test(goal);


const asksAboutTransactions =
  asksAboutOwnData &&
  /\b(transactions?|deposits?|deposited|withdrawals?|withdrawn|withdrawal status|payment history)\b/i.test(
    goal,
  ) &&
  !asksGeneralFundPolicy &&
  !requestsNewFinancialAction;

const asksAboutPolicy =
  /\b(polic(?:y|ies)|procedures?|guidelines?)\b/i.test(goal) ||
  asksForWithdrawalInstructions(goal);

  return {
    balances: asksAboutBalances,
    accounts: asksAboutAccounts,
    transactions: asksAboutTransactions,
    rag: asksAboutPolicy && asksAboutBalances,
  };
}
