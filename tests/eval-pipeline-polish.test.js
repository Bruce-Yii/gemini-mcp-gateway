/**
 * Polishing 2A: automation-pipeline defects that used to hide real data.
 *  1. sync-captures.dayPrefixes must enumerate EVERY UTC day in the retention
 *     window (it used to return only the first and the last day).
 *  2. capture-digest must count sandbox sub-call failures (HTTP 200 envelopes
 *     with failed upstream calls), not just outer HTTP errors.
 *  3. analyze-captures.responsePreview must unwrap the standard MCP
 *     `result.content[0].text` JSON envelope instead of flagging parseError.
 *  4. The CI workflow must treat EMPTY_WINDOW as a clean outcome.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { dayPrefixes } from '../scripts/sync-captures.mjs';
import { aggregateEnvelopes, renderScorecard, subCallStatsOf } from '../scripts/capture-digest.mjs';
import { buildAnalyzerInput } from '../scripts/analyze-captures.mjs';


test('dayPrefixes enumerates every day of a 3-day window', () => {
  const now = new Date('2026-11-30T12:00:00Z');
  assert.deepEqual(dayPrefixes(3 * 1440, now), ['2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30']);
  assert.deepEqual(dayPrefixes(1440 * 2, now), ['2026-11-28', '2026-11-29', '2026-11-30']);
});

test('dayPrefixes enumerates all 7 days and keeps the boundary day', () => {
  const now = new Date('2026-11-30T00:30:00Z');
  const days = dayPrefixes(7 * 1440, now);
  assert.equal(days.length, 8, `expected 8 boundary days, got ${JSON.stringify(days)}`);
  assert.equal(days[0], '2026-11-23');
  assert.equal(days[days.length - 1], '2026-11-30');
  assert.deepEqual([...days], [...days].sort());
});

test('dayPrefixes handles a zero window and an absurd window without exploding', () => {
  const now = new Date('2026-11-30T10:00:00Z');
  assert.deepEqual(dayPrefixes(0, now), ['2026-11-30']);
  const absurd = dayPrefixes(5000 * 1440, now);
  assert.ok(absurd.length <= 366, 'absurd retain windows must be capped');
});

const envelope = ({ events = [], raw = '', status = 200 } = {}) => ({
  ts: '2026-11-25T19:04:46.264Z',
  requestId: 'req-1',
  clientPlatform: 'gemini',
  request: { method: 'POST', raw: '{"method":"tools/call","params":{"name":"execute_read"}}' },
  response: { status, raw, durationMs: 100 },
  events,
});

test('subCallStatsOf counts sandbox failures hidden inside HTTP 200', () => {
  const stats = subCallStatsOf(envelope({
    events: [
      { type: 'upstream', payload: { server: 'linear', tool: 'list_issues', result: { content: [{ type: 'text', text: 'Input validation error: Invalid arguments' }] } } },
      { type: 'upstream', payload: { server: 'notion', tool: 'notion_get_page', result: { isError: true, content: [] } } },
      { type: 'upstream', payload: { server: 'github', tool: 'get_file_contents', result: { content: [{ type: 'text', text: 'ok' }] } } },
      { type: 'upstream_http', payload: { status: 405, phase: 'response' } },
      { type: 'gateway_catalog', payload: { tools: [] } },
    ],
  }));
  assert.equal(stats.calls, 3);
  assert.equal(stats.failures, 2);
});

test('aggregateEnvelopes exposes outer vs sub-call error split', () => {
  const rows = [
    envelope({
      events: [
        { type: 'upstream', payload: { result: { isError: true } } },
        { type: 'upstream', payload: { result: { content: [{ type: 'text', text: 'ok' }] } } },
      ],
    }),
    envelope({ status: 500, raw: '{"error":"boom"}', events: [] }),
  ];
  const metrics = aggregateEnvelopes(rows, { date: '2026-11-25' });
  assert.equal(metrics.requests, 2);
  assert.equal(metrics.outerErrors, 1);
  assert.equal(metrics.subCalls, 2);
  assert.equal(metrics.subCallErrors, 1);
  assert.equal(metrics.subCallErrorRate, 0.5);
  assert.equal(metrics.byDaySubCallErrors['2026-11-25'], 1);
  const markdown = renderScorecard('2026-11-25', metrics);
  assert.match(markdown, /SubCallErrors/);
  assert.match(markdown, /SubCallErrorRate/);
  assert.match(markdown, /\| Day \| Requests \| SubCallErrors \|/);
});

test('responsePreview unwraps result.content[0].text JSON without a false parseError', () => {
  const body = JSON.stringify({ result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, number: 42, url: 'https://x.test/1' }) }] } });
  const input = buildAnalyzerInput([envelope({ raw: body })], { date: '2026-11-25' });
  const sample = input.samples[0];
  assert.ok(sample.responsePreview, 'sample must carry a responsePreview');
  assert.equal(sample.responsePreview.parseError, undefined, 'a complete double-wrapped body must not be a parse error');
  assert.equal(sample.responsePreview.unwrappedVia, 'result.content[0].text');
  assert.ok(Array.isArray(sample.responsePreview.topLevelKeys), 'outline of the unwrapped payload must be present');
  assert.ok(sample.responsePreview.topLevelKeys.includes('ok'));
});

test('responsePreview keeps parseError for genuinely unparseable bodies', () => {
  const input = buildAnalyzerInput([envelope({ raw: 'not json at all' })], { date: '2026-11-25' });
  assert.equal(input.samples[0].responsePreview.parseError, true);
});

test('CI workflow treats EMPTY_WINDOW as a clean outcome and exposes closure inputs', () => {
  const workflow = readFileSync('.github/workflows/capture-daily.yml', 'utf8');
  assert.match(workflow, /sync_retain_minutes:/);
  assert.match(workflow, /closure_records:/);
  assert.match(workflow, /Report window status \(EMPTY_WINDOW is not a red light\)/);
  assert.match(workflow, /EMPTY_WINDOW: 0 requests in this window; skipping analysis \(not a failure\)/);
  assert.match(workflow, /Run active closures with the real free model/);
  assert.doesNotMatch(workflow, /Reject EMPTY_WINDOW \(manual runs fail, scheduled runs warn\)/);
});

test('capture-daily has NO scheduled trigger (manual dispatch only) and keeps the cron documented for restore', () => {
  const workflow = readFileSync('.github/workflows/capture-daily.yml', 'utf8');
  // No live `schedule:` key may survive: a bare "schedule:" line would still
  // register a (broken/empty) scheduled trigger on GitHub.
  const liveSchedule = workflow.split('\n').filter((line) => /^\s{0,2}schedule:\s*$/.test(line));
  assert.deepEqual(liveSchedule, [], 'a live schedule: key must not remain in the workflow');
  // Commented-out crons are kept so re-enabling needs no archaeology.
  for (const cron of ['7 * * * *', '0 2 * * *', '0 3 * * 1']) {
    assert.match(workflow, new RegExp(`^\\s*#\\s*- cron: '${cron.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'`, 'm'));
  }
  // Manual dispatch keeps every input the operators rely on.
  assert.match(workflow, /workflow_dispatch:/);
  for (const input of ['last_minutes:', 'platform:', 'commit:', 'closure_records:', 'analyzer_model:']) {
    assert.ok(workflow.includes(input), `manual dispatch input missing: ${input}`);
  }
  // The disable reason must be recorded in-file (quota + false-green), not just in docs.
  assert.match(workflow, /定时触发已停用/);
  assert.match(workflow, /429/);
  assert.match(workflow, /假绿/);
  assert.match(workflow, /恢复方法/);
});

