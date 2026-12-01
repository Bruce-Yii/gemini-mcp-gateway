/**
 * BC-023 / BC-024 closing fixes.
 *
 * BC-024: `select:` must resolve the same tool whether the model copies the
 * display name (hyphens) or the callName (underscores) — both must return the
 * full inputSchema instead of 0 matches.
 *
 * BC-023: a sandbox run must never reach Vercel's 60s hard kill. It has a 50s
 * soft budget and fails with a structured EXECUTION_TIMEOUT (code + partial
 * sub-call summary) so the model can retry narrowly.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { searchEntries } from '../src/shared/catalog.js';
import { runInSandbox, SOFT_EXEC_TIMEOUT_MS } from '../src/execution/codemode.js';

const NOTION = {
  name: 'notion__notion-get-self',
  server: 'notion',
  // production catalog: the internal tool name keeps hyphens, so ONLY the
  // canonical fallback can resolve the underscore callName (regression case).
  tool: 'notion-get-self',
  description: 'get self',
  inputSchema: { type: 'object', properties: {}, required: [] },
};

const LINEAR = {
  name: 'linear__list_issues',
  server: 'linear',
  tool: 'linear__list_issues',
  description: 'list issues',
  inputSchema: { type: 'object', properties: { limit: { type: 'number' } }, required: [] },
};

test('BC-024: select accepts the hyphen display name', () => {
  const result = searchEntries([NOTION, LINEAR], 'select:notion__notion-get-self', { limit: 5 });
  assert.equal(result.matches.length, 1);
  assert.equal(result.matches[0].name, 'notion__notion-get-self');
  assert.ok(result.matches[0].inputSchema, 'full inputSchema must be returned');
});

test('BC-024: select accepts the underscore callName', () => {
  const result = searchEntries([NOTION, LINEAR], 'select:notion__notion_get_self', { limit: 5 });
  assert.equal(result.matches.length, 1);
  assert.equal(result.matches[0].name, 'notion__notion-get-self');
  assert.ok(result.matches[0].inputSchema, 'full inputSchema must be returned');
});

test('BC-024: unknown names still return zero matches (no fuzzy guessing)', () => {
  const result = searchEntries([NOTION, LINEAR], 'select:notion__does_not_exist', { limit: 5 });
  assert.equal(result.matches.length, 0);
});

test('BC-023: soft budget stays below the platform hard limit', () => {
  assert.ok(SOFT_EXEC_TIMEOUT_MS > 0);
  assert.ok(SOFT_EXEC_TIMEOUT_MS < 60000, `soft budget ${SOFT_EXEC_TIMEOUT_MS}ms must stay under 60s`);
});

test('BC-023: a hung sub-call returns structured EXECUTION_TIMEOUT, not a bare body', async () => {
  const output = await runInSandbox({
    code: 'async () => { await codemode.linear__list_issues({ limit: 1 }); return { ok: true }; }',
    tools: [LINEAR],
    callTool: () => new Promise(() => {}), // never resolves: the run must time out
    totalTimeout: 1000,
  });

  assert.equal(output.isError, true);
  const error = output.error;
  assert.equal(error.code, 'EXECUTION_TIMEOUT');
  assert.match(error.message, /EXECUTION_TIMEOUT/);
  assert.match(error.message, /soft budget/);
  assert.equal(error.details.budgetMs, 1000);
  assert.equal(error.details.hardLimitMs, 60000);
  assert.ok(error.details.recordedCalls >= 1, 'the started sub-call must be recorded');
  assert.equal(error.details.lastStartedTool, 'linear__list_issues');
  // audit trail stays intact for humans
  assert.ok(Array.isArray(output.toolCalls) && output.toolCalls.length >= 1);
});

test('BC-023: a successful run is unaffected by the timeout wrapper', async () => {
  const output = await runInSandbox({
    code: 'async () => (await codemode.linear__list_issues({ limit: 1 })).total',
    tools: [LINEAR],
    callTool: async () => ({ content: [{ type: 'text', text: '{"total":1}' }] }),
    totalTimeout: 5000,
  });
  assert.equal(output.isError, undefined);
  assert.match(String(output.result), /1/);
});




