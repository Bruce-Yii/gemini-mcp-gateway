/**
 * Cross-client deterministic regression for the public-layer badcases that used
 * to sit at `未验证（需要第二客户端）`.
 *
 * These assertions do NOT replace a real online cross-client window (still
 * required for "已验证"). They prove the public layer behaves identically for
 * every client profile on the fixed contracts, which is the half that can be
 * settled offline and stops the badcase from rotting.
 *
 *   BC-013  list extraction across nested/arrays
 *   BC-014  search sub-queries + sectioned/compact descriptions per profile
 *   BC-016  CI failure diagnostics + trailing log-noise trimming
 *   BC-021  search_code fallback note pointing at repoGrep
 *   BC-022  Linear fields / Notion 32-hex guidance on every profile
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { extractList, DEFAULT_LIST_KEYS } from '../src/execution/result-normalize.js';
import { normalizeSearchQueries, MAX_SEARCH_QUERIES } from '../src/execution/codemode.js';
import { attachSearchCodeFallbackNote } from '../src/execution/tool-format.js';
import { summarizeFailedChecks, cleanJobLogText } from '../src/execution/github-helpers.js';
import { resolveClientAdapter } from '../src/clients/index.js';

import geminiPrompts from '../src/clients/gemini/prompts.js';
import chatgptPrompts from '../src/clients/chatgpt/prompts.js';
import claudePrompts from '../src/clients/claude/prompts.js';

const PROFILES = [
  ['gemini', geminiPrompts],
  ['chatgpt', chatgptPrompts],
  ['claude', claudePrompts],
];

// Descriptions are context-fed functions; call them with a minimal context so the
// static client-owned wording (param gotchas, section headings) is materialised.
const describe = (prompts, tool, context = { guidance: {} }) => {
  const fn = prompts.fullDescriptions?.[tool];
  return typeof fn === 'function' ? String(fn(context)) : String(fn ?? '');
};

test('BC-013: extractList flattens every upstream list shape', () => {
  const shapes = [
    { deployments: { deployments: [{ id: 'dpl_1' }] } },
    { data: { workflow_runs: [{ id: 1 }] } },
    [{ id: 'top-level' }],
  ];
  for (const payload of shapes) {
    const result = extractList(payload);
    assert.equal(result.found, true, `shape not detected: ${JSON.stringify(payload)}`);
    assert.ok(Array.isArray(result.items), 'items must always be an array');
    assert.equal(result.items.length, 1);
  }

  assert.deepEqual(extractList({ deployments: { deployments: [] } }).items, []);
  const missing = extractList({ nothing: 'here' });
  assert.deepEqual(missing.items, []);
  assert.equal(missing.found, false);
  assert.ok(DEFAULT_LIST_KEYS.includes('deployments'), 'known deployments key must stay supported');
});

test('BC-014: search accepts up to four sub-queries, single query stays identical', () => {
  const single = normalizeSearchQueries('linear issues', undefined);
  assert.deepEqual(single.queries, ['linear issues']);
  assert.equal(single.truncated, false);

  const many = normalizeSearchQueries('a', ['b', 'c', 'd', 'e']);
  assert.equal(many.queries.length, MAX_SEARCH_QUERIES);
  assert.deepEqual(many.queries, ['a', 'b', 'c', 'd']);
  assert.equal(many.truncated, true);

  assert.deepEqual(normalizeSearchQueries('x', ['x', ' X ', 'y']).queries, ['x', 'y']);
});

test('BC-014: Gemini descriptions are sectioned and every profile resolves', () => {
  const geminiExecute = describe(geminiPrompts, 'execute');
  assert.match(geminiExecute, /## /, 'Gemini execute description must use section headings');

  const chatgptSearch = describe(chatgptPrompts, 'search');
  assert.match(chatgptSearch, /queries/, 'ChatGPT must advertise the sub-query list');

  for (const [platform] of PROFILES) {
    const adapter = resolveClientAdapter({ platform });
    assert.ok(adapter && typeof adapter === 'object', `${platform} must resolve an adapter`);
  }
});

test('BC-016: failed checks expose a step summary and runId when available', () => {
  const summary = summarizeFailedChecks([
    { name: 'test', conclusion: 'failure', details_url: 'https://x/runs/123/job/9', output: { title: 'npm test' } },
    { name: 'lint', conclusion: 'success' },
  ]);
  assert.ok(summary, 'summary must be produced for failed checks');
  assert.equal(summary.failedChecks.length, 1);
  assert.equal(summary.failedChecks[0].job, 'test');
  assert.match(summary.failedStepSummary, /test/);

  const withRun = summarizeFailedChecks([
    { name: 'test', conclusion: 'failure', run_id: 123, output: { title: 'npm test' } },
  ]);
  assert.equal(withRun.runId, 123);
});

test('BC-016: trailing container-cleanup noise is trimmed but real errors stay', () => {
  const log = [
    'npm test failed: 2 failing tests',
    '##[error]Process completed with exit code 1.',
    'Cleaning up orphan processes',
    'Post job cleanup.',
  ].join('\n');
  const cleaned = cleanJobLogText(log);
  assert.equal(typeof cleaned, 'object');
  assert.match(cleaned.text, /npm test failed/);
  assert.match(cleaned.text, /Process completed with exit code 1/);
  assert.doesNotMatch(cleaned.text, /Cleaning up orphan processes/);
  assert.doesNotMatch(cleaned.text, /Post job cleanup/);
  assert.ok(cleaned.removedLines >= 2);
});

test('BC-021: search_code incomplete note points at repoGrep without mutating the payload', () => {
  const payload = { incomplete_results: true, total_count: 0, items: [] };
  const annotated = attachSearchCodeFallbackNote('github__search_code', payload);
  assert.ok(Array.isArray(annotated.notes) && annotated.notes.length === 1);
  assert.equal(annotated.notes[0].code, 'search_code_incomplete');
  assert.match(annotated.notes[0].message, /repoGrep/);
  assert.deepEqual(annotated.items, []);
  assert.equal(payload.notes, undefined, 'input object must not be mutated');

  const untouched = attachSearchCodeFallbackNote('github__search_code', { incomplete_results: false, total_count: 3 });
  assert.equal(untouched.notes, undefined, 'complete searches must not carry the note');
});

test('BC-022: Linear fields and Notion 32-hex guidance exist on every profile', () => {
  for (const [platform, prompts] of PROFILES) {
    const text = `${describe(prompts, 'execute')}\n${describe(prompts, 'execute_read')}\n${describe(prompts, 'search')}`;
    assert.match(text, /id, title, status, team, url, updatedAt/, `${platform} must list the legal Linear fields`);
    assert.match(text, /32[- ]?(hex|字符|位)/i, `${platform} must explain the Notion 32-hex id`);
  }
});

