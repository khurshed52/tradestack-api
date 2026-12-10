
export type AgentEvaluationCase = {
  id: string;
  question: string;
  expectedTools: string[];
};

export const agentEvaluationDataset: AgentEvaluationCase[] = [
  {
    id: "kyc-001",
    question: "What is my KYC status?",
    expectedTools: ["get_my_kyc_status"],
  },
  {
    id: "balance-001",
    question: "What is my account balance?",
    expectedTools: ["get_my_account_balances"],
  },
  {
    id: "deposit-001",
    question: "Show my recent deposit transactions",
    expectedTools: ["get_my_fund_transactions"],
  },
  {
    id: "withdrawal-001",
    question: "How can I withdraw funds?",
    expectedTools: ["search_platform_knowledge"],
  },
  {
    id: "mixed-001",
    question: "What is my balance and how can I withdraw money?",
    expectedTools: [
      "get_my_account_balances",
      "search_platform_knowledge",
    ],
  },
];
