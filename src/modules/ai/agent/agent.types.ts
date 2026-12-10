
export type AgentToolName =
  | "get_market_price"
  | "get_latest_market_news"
  | "search_platform_knowledge"
  | "get_my_trading_accounts"
  | "get_my_account_balances"
  | "get_my_kyc_status"
  | "get_my_fund_transactions";

// --------------------------------
// AGENT GOAL
// --------------------------------

export type AgentGoal = {
  message: string;
  userId?: string;
};

// --------------------------------
// TOOL OBSERVATION
// --------------------------------


export type AgentObservation = {
  step: number;
  tool: AgentToolName;
  success: boolean;
  args?: Record<string, unknown>;
  result?: unknown;
  error?: string;
};


// --------------------------------
// AGENT RUN STATUS
// --------------------------------

export type AgentRunStatus =
  | "RUNNING"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED"
  | "MAX_STEPS_REACHED";

// --------------------------------
// STRUCTURED FAILURE CODES
// --------------------------------


export type AgentFailureCode =
  | "PLANNER_FAILED"
  | "PROVIDER_TIMEOUT"
  | "PROVIDER_UNAVAILABLE"
  | "PROVIDER_RATE_LIMITED"
  | "TOOL_NOT_ALLOWED"
  | "TOOL_EXECUTION_FAILED"
  | "AUTH_REQUIRED"
  | "KYC_EVIDENCE_INVALID"
  | "RAG_EVIDENCE_INVALID"
  | "ACCOUNT_EVIDENCE_INVALID"
  | "FINAL_ANSWER_INVALID"
  | "NO_VERIFIED_EVIDENCE"
  | "TIMEOUT"
  | "CANCELLED"
  | "MAX_STEPS_REACHED"
  | "UNKNOWN_FAILURE"
  | "TRANSACTION_EVIDENCE_INVALID"
  | "BALANCE_EVIDENCE_INVALID"


// --------------------------------
// AGENT RUN RESULT
// --------------------------------

export type AgentRunResult = {
  status: AgentRunStatus;

  goal: string;

  observations: AgentObservation[];

  finalAnswer?: string;

  // Populated when the agent fails,
  // is cancelled, or reaches a limit.
  //
  // Do not expose raw tool errors or
  // sensitive evidence to the frontend.
  failureCode?: AgentFailureCode;
};
