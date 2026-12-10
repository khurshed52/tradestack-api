/** Development-only, synthetic Groq compatibility probe. No application/DB imports.
 * Run: NODE_ENV=development node --import tsx scripts/groq-agent-compatibility.ts
 */
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';

if (process.env.NODE_ENV !== 'development') throw new Error('Development-only test: set NODE_ENV=development');
const key = process.env.GROQ_API_KEY;
if (!key) throw new Error('GROQ_API_KEY is missing; no API requests made');
const source = ts.createSourceFile('agent.planner.ts', readFileSync(new URL('../src/modules/ai/agent/agent.planner.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
function initializer(name: string): ts.Expression {
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.name.text === name && declaration.initializer) return declaration.initializer;
    }
  }
  throw new Error(`Planner declaration missing: ${name}`);
}
// Evaluate only the trusted local Zod initializer, never provider-supplied code.
const schema = runInNewContext(initializer('AgentDecisionSchema').getText(source), { z }, { timeout: 1000 }) as z.ZodType;
const promptNode = initializer('SUPPORT_AGENT_INSTRUCTIONS');
if (!ts.isNoSubstitutionTemplateLiteral(promptNode)) throw new Error('Planner prompt format changed');
const systemPrompt = promptNode.text;
const model = 'openai/gpt-oss-20b';
const tool = 'get_my_fund_transactions';
const args = { type: 'DEPOSIT', limit: 10 };
const evidence = {
  totalMatchingTransactions: 1, returnedCount: 1, hasMore: false,
  appliedFilters: { type: 'DEPOSIT', status: null },
  transactions: [{ reference: 'SYNTHETIC-GROQ-001', type: 'DEPOSIT', status: 'COMPLETED', amount: '25.00', currency: 'USD', accountNumberMasked: '****0001', sourceAccountMasked: null, destinationAccountMasked: null, approvalStatus: null, createdAt: '2026-01-01T00:00:00.000Z', completedAt: '2026-01-01T00:00:00.000Z' }],
};
const allowedTools = ['get_market_price', 'get_latest_market_news', 'search_platform_knowledge', 'get_my_trading_accounts', 'get_my_account_balances', 'get_my_kyc_status', tool];
const outputSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    type: { type: 'string', enum: ['TOOL', 'FINISH'] },
    tool: { type: ['string', 'null'], enum: [...allowedTools, null] },
    args: { type: ['object', 'null'] }, answer: { type: ['string', 'null'] },
  }, required: ['type', 'tool', 'args', 'answer'],
};
let failures = 0;
for (const goal of ['Show my recent deposit transactions', 'List my latest deposit transactions']) {
  for (const phase of ['TOOL', 'FINISH'] as const) {
    const started = performance.now();
    let status: number | null = null;
    try {
      const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(12000),
        body: JSON.stringify({
          model, temperature: 0, max_completion_tokens: 1024,
          // Best-effort preserves the planner's open-ended args object. Zod remains authoritative.
          response_format: { type: 'json_schema', json_schema: { name: 'AgentDecision', strict: false, schema: outputSchema } },
          messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: JSON.stringify({
            goal, allowedTools,
            previousObservations: phase === 'TOOL' ? [] : [{ step: 1, tool, args, success: true, result: evidence }],
          }) }],
        }),
      });
      status = response.status;
      const body = await response.json() as { error?: { code?: string; type?: string }; choices?: { finish_reason?: string; message?: { content?: string } }[]; usage?: unknown };
      const latencyMs = Math.round(performance.now() - started);
      if (!response.ok) {
        failures++;
        console.log(JSON.stringify({ goal, phase, model, status, latencyMs, providerError: { code: body.error?.code, type: body.error?.type } }));
        continue;
      }
      const choice = body.choices?.[0];
      let parsed: unknown;
      let jsonValid = true;
      try { parsed = JSON.parse(choice?.message?.content ?? ''); } catch { jsonValid = false; }
      const validation = schema.safeParse(parsed);
      const decision = validation.success ? validation.data as { type: string; tool: string | null; args: Record<string, unknown> | null; answer: string | null } : null;
      const duplicateTool = phase === 'FINISH' && decision?.type === 'TOOL' && decision.tool === tool && decision.args?.type === 'DEPOSIT' && decision.args?.limit === 10;
      const correct = phase === 'TOOL'
        ? decision?.type === 'TOOL' && decision.tool === tool && decision.args?.type === 'DEPOSIT' && decision.args?.limit === 10 && Object.keys(decision.args).length === 2
        : decision?.type === 'FINISH' && decision.tool === null && decision.args === null && !!decision.answer?.trim();
      const passed = correct && choice?.finish_reason === 'stop';
      if (!passed) failures++;
      // All returned content is derived solely from the synthetic prompt above.
      console.log(JSON.stringify({ goal, phase, model, status, latencyMs, finishReason: choice?.finish_reason, jsonValid, zodValid: validation.success, duplicateTool, passed, decision, usage: body.usage }));
    } catch (error) {
      failures++;
      console.log(JSON.stringify({ goal, phase, model, status, latencyMs: Math.round(performance.now() - started), error: error instanceof Error ? error.name : 'UnknownError', passed: false }));
    }
  }
}
console.log(JSON.stringify({ requests: 4, failures, syntheticOnly: true }));
process.exitCode = failures ? 1 : 0;
