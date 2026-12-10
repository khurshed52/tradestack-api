
import type { AgentObservation } from "../modules/ai/agent/agent.types.js";

export type ToolSelectionResult = {
  passed: boolean;
  missingTools: string[];
  unexpectedTools: string[];
};


export function evaluateToolSelection(
  expectedTools: readonly string[],
  actualTools: readonly string[],
): ToolSelectionResult {
  const expected = new Set(expectedTools);
  const actual = new Set(actualTools);

  const missingTools = [...expected].filter(
    (tool) => !actual.has(tool),
  );

  const unexpectedTools = [...actual].filter(
    (tool) => !expected.has(tool),
  );

  // Detect duplicate tool executions.
  const hasDuplicateTools =
    actualTools.length !== actual.size;

  return {
    passed:
      missingTools.length === 0 &&
      unexpectedTools.length === 0 &&
      !hasDuplicateTools,
    missingTools,
    unexpectedTools,
  };
}


export function evaluateAgentObservations(
  expectedTools: readonly string[],
  observations: readonly AgentObservation[],
): ToolSelectionResult {
  const actualTools = observations.map(
    (observation) => observation.tool,
  );

  const selectionResult = evaluateToolSelection(
    expectedTools,
    actualTools,
  );

  // A selected tool is not necessarily a successful tool.
  const hasFailedExecution = observations.some(
    (observation) => !observation.success,
  );

  return {
    ...selectionResult,
    passed:
      selectionResult.passed &&
      !hasFailedExecution,
  };
}
