/**
 * Meta-eval calibration (BC-026 "ruler blindness"): a scorecard that only counts
 * outer HTTP errors reports 0.0% while real sandbox sub-calls failed. These tests
 * pin the DIRTY fixtures taken from the real 2026-11-25 Gemini A/B window
 * (requestId 418b9022-e05e-4675-889b-1a473a665f2d): 1 Linear fields validation
 * error + 6 Notion "requires fields: page_id" errors, none of which produced a
 * failed upstream event.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { aggregateEnvelopes, subCallStatsOf } from '../scripts/capture-digest.mjs';

const clientErrorEnvelope = () => ({
  ts: '2026-11-25T19:04:46.264Z',
  requestId: '418b9022-e05e-4675-889b-1a473a665f2d',
  clientPlatform: 'gemini',
  request: { method: 'POST', raw: '{"method":"tools/call","params":{"name":"execute_read"}}' },
  response: { status: 200, raw: '{"result":{"ok":true}}', durationMs: 1800 },
  events: [
    { type: 'upstream', payload: { server: 'linear', tool: 'list_issues', result: { content: [{ type: 'text', text: 'Input validation error: Invalid arguments for tool list_issues: fields.1' }] } } },
    {
      type: 'sandbox',
      payload: {
        tool: 'execute_read',
        code: 'async () => …',
        output: {
          result: {
            errors: [
              { task: 'linear_main', err: 'Error: Input validation error: Invalid arguments for tool list_issues' },
              { task: 'notion_backlinks', err: 'tool notion__notion-list-page-backlinks requires fields: page_id' },
              { task: 'notion_comments', err: 'tool notion__notion-get-comments requires fields: page_id' },
              { task: 'notion_backlinks', err: 'tool notion__notion-list-page-backlinks requires fields: page_id' },
              { task: 'notion_comments', err: 'tool notion__notion-get-comments requires fields: page_id' },
              { task: 'notion_backlinks', err: 'tool notion__notion-list-page-backlinks requires fields: page_id' },
              { task: 'notion_comments', err: 'tool notion__notion-get-comments requires fields: page_id' },
            ],
          },
          logs: [],
          toolCalls: Array.from({ length: 13 }, (_, index) => ({ name: `tool_${index}`, args: {} })),
        },
      },
    },
  ],
});

test('meta-eval: client-observed sandbox errors are counted (7 known A/B errors)', () => {
  const stats = subCallStatsOf(clientErrorEnvelope());
  assert.equal(stats.clientErrors, 7);
  // max(eventFailures=1, clientErrors=7) rather than 1+7 (no double counting)
  assert.equal(stats.failures, 7);
  assert.equal(stats.calls, 13);
});

test('meta-eval: 11-25 known window yields >= 7 sub-call errors in the daily aggregate', () => {
  const metrics = aggregateEnvelopes([clientErrorEnvelope()], { date: '2026-11-25' });
  assert.equal(metrics.outerErrors, 0, 'the outer HTTP layer stayed 200');
  assert.ok(metrics.subCallErrors >= 7, `expected >= 7, got ${metrics.subCallErrors}`);
  assert.equal(metrics.subCallErrorRate, 0.5385, 'rate = round(7/13, 4)');
  assert.equal(metrics.byDaySubCallErrors['2026-11-25'], 7);
});

test('meta-eval: two envelopes never double count the same call set', () => {
  const envelope = clientErrorEnvelope();
  const second = clientErrorEnvelope();
  second.requestId = 'second';
  second.ts = '2026-11-25T19:05:00.000Z';
  const metrics = aggregateEnvelopes([envelope, second], { date: '2026-11-25' });
  assert.equal(metrics.subCalls, 26);
  assert.equal(metrics.subCallErrors, 14);
});

test('meta-eval: a clean envelope contributes zero sub-call errors', () => {
  const clean = clientErrorEnvelope();
  clean.requestId = 'clean';
  clean.events = [
    { type: 'upstream', payload: { server: 'github', tool: 'list_commits', result: { content: [{ type: 'text', text: '{"ok":true}' }] } } },
  ];
  const stats = subCallStatsOf(clean);
  assert.equal(stats.failures, 0);
  assert.equal(stats.calls, 1);
});


