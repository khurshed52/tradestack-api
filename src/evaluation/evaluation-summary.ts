
export type EvaluationSummary = {
  totalCases: number;
  passedCases: number;
  failedCases: number;
  accuracyPercent: number;
};

export function summarizeEvaluations(
  results: readonly { passed: boolean }[],
): EvaluationSummary {
  const totalCases = results.length;

  const passedCases = results.filter(
    (result) => result.passed,
  ).length;

  const failedCases = totalCases - passedCases;

  const accuracyPercent =
    totalCases === 0
      ? 0
      : Number(
          ((passedCases / totalCases) * 100).toFixed(2),
        );

  return {
    totalCases,
    passedCases,
    failedCases,
    accuracyPercent,
  };
}
