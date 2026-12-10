
export type SafeAgentResponse = {
  reply: string;
  answerSources: [];
};

// Only narrowly recognized greetings are
// answered without tool evidence.
const GREETING_PATTERN =
  /^(hi|hello|hey|good morning|good afternoon|good evening)(?:[!.,\s]|$)/i;

const DEPOSIT_ACTION_PATTERN =
  /\b(deposit|add|transfer|send)\b[\s\S]*\b(money|funds?|cash)\b|\b(deposit|fund)\b[\s\S]*\b(trading\s+)?account\b/i;

const TRANSFER_AMOUNT_ACTION_PATTERN =
  /^(?:(?:can you|could you)\s+)?(?:please\s+)?transfer\s+(?:the\s+amount|\$?\d+(?:,\d{3})*(?:\.\d{1,2})?)\s+to\b/i;

export function getSafeAgentResponse(
  message: string
): SafeAgentResponse | null {
  const normalized = message.trim();

  // --------------------------------
  // BLOCK FINANCIAL ACTIONS
  // --------------------------------

  if (
    (/\b(can you|please|could you|do it for me)\b/i.test(
      normalized
    ) &&
    DEPOSIT_ACTION_PATTERN.test(normalized)) ||
    TRANSFER_AMOUNT_ACTION_PATTERN.test(normalized)
  ) {
    return {
      reply:
        "I can explain TradePro's deposit process, but I cannot deposit or transfer funds on your behalf. Please use the authorized TradePro interface for financial transactions.",
      answerSources: [],
    };
  }

  // --------------------------------
  // SAFE GREETINGS
  // --------------------------------

  if (
    GREETING_PATTERN.test(normalized) &&
    normalized.length <= 100 &&
    !/\b(kyc|account|balance|deposit|withdraw|transaction|policy|verification)\b/i.test(
      normalized
    )
  ) {
    return {
      reply:
        "Hello! 👋 I'm your TradePro AI Support Agent. I can help you with trading accounts, account balances, KYC verification, deposits and withdrawals, market information, and TradePro platform guidance. How can I assist you today?",
      answerSources: [],
    };
  }

  return null;
}
