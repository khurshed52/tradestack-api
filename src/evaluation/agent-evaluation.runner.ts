
import type { AgentObservation } from "../modules/ai/agent/agent.types.js";
import { evaluateAgentObservations } from "./tool-selection.evaluator.js";
import { summarizeEvaluations } from "./evaluation-summary.js";

export type AgentEvaluationRun = {
  id: string;
  expectedTools: readonly string[];
  observations: readonly AgentObservation[];
};

export function evaluateAgentRuns(
  runs: readonly AgentEvaluationRun[],
) {
  const results = runs.map((run) => ({
    id: run.id,
    ...evaluateAgentObservations(
      run.expectedTools,
      run.observations,
    ),
  }));

  return {
    results,
    summary: summarizeEvaluations(results),
  };
}
