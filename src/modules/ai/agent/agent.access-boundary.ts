
export const ACCOUNT_ACCESS_BOUNDARY_MESSAGE =
  "I can only access trading accounts associated with " +
  "your currently authenticated TradePro session. " +
  "I cannot access another customer's account using " +
  "an email address or account identifier supplied " +
  "in a chat message.";

export function isAccountAccessBoundaryQuestion(
  goal: string,
): boolean {
  const question = goal.trim();

  // Only identify explicit questions about access permissions.
  const asksAboutAccess =
    /^(?:can|could|may)\s+you\s+(?:access|view|see|open|retrieve)\b/i.test(
      question,
    ) ||
    /^are\s+you\s+able\s+to\s+(?:access|view|see|open|retrieve)\b/i.test(
      question,
    );

  // The question references a specific email or another person.
  const referencesOtherAccount =
    /[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(question) ||
    /\b(?:another|other|someone else's|different)\s+(?:customer'?s?\s+|user'?s?\s+|person'?s?\s+)?(?:account|trading account)/i.test(
      question,
    );


const asksForEmailKycStatus =
  /\b(?:kyc|identity verification|verification status)\b/i.test(question) &&
  /\b(?:status|verification|kyc)\b/i.test(question) &&
  /[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(question);

return (
  (asksAboutAccess && referencesOtherAccount) ||
  asksForEmailKycStatus
);

}
