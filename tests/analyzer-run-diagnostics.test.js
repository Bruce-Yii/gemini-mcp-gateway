/**
 * Diagnosis visibility for a failed free-model analyzer run (2026-12-11).
 *
 * `capture-daily` failed 4 consecutive times with nothing but
 * `analyzerRun.skippedReason: "http_error"` in the artifact. The actual cause
 * (an HTTP status plus response body, e.g. "analyzer HTTP 400: model X isn't
 * included") went to stderr and vanished with the job log.
 *
 * Contract:
 *  - a FAILED run records `errorMessage` so the artifact alone explains itself;
 *  - a SUCCESSFUL run keeps the historical four-field shape (no errorMessage),
 *    so existing strict comparators and gates are unaffected;
 *  - `llmExecuted` is never flipped by adding a message.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { buildAnalyzerRun, ANALYZER_SKIP_REASONS, AnalyzerCallError } from '../scripts/analyze-captures.mjs';

test('a failed run carries the error message into the artifact', () => {
  const run = buildAnalyzerRun({
    skippedReason: 'http_error',
    executedAt: '2026-12-11T03:18:27.290Z',
    errorMessage: 'analyzer HTTP 400: model hy4-flash-free is not included in the plan',
  });
  assert.equal(run.llmExecuted, false);
  assert.equal(run.skippedReason, 'http_error');
  assert.match(run.errorMessage, /HTTP 400/);
  assert.match(run.errorMessage, /not included/);
});

test('a successful run keeps the historical four-field shape', () => {
  const run = buildAnalyzerRun({ llmExecuted: true, model: 'free-model', executedAt: '2026-12-11T03:18:27.290Z' });
  assert.deepEqual(Object.keys(run).sort(), ['executedAt', 'llmExecuted', 'model', 'skippedReason']);
  assert.equal(run.llmExecuted, true);
  assert.equal(run.skippedReason, null);
  assert.equal(Object.hasOwn(run, 'errorMessage'), false);
});

test('adding a message never makes a failed run look successful', () => {
  const run = buildAnalyzerRun({ skippedReason: 'call_failed', errorMessage: 'boom' });
  assert.equal(run.llmExecuted, false);
  assert.equal(run.model, null);
});

test('the message is bounded and trimmed', () => {
  const run = buildAnalyzerRun({ skippedReason: 'http_error', errorMessage: `   ${'x'.repeat(900)}   ` });
  assert.equal(run.errorMessage.length, 500);
  assert.equal(run.errorMessage.startsWith('x'), true);
});

test('a blank or non-string message is omitted, not stored as empty', () => {
  for (const value of ['', '   ', null, undefined, 42]) {
    const run = buildAnalyzerRun({ skippedReason: 'http_error', errorMessage: value });
    assert.equal(Object.hasOwn(run, 'errorMessage'), false, `must omit for ${JSON.stringify(value)}`);
  }
});

test('every skip reason still produces a valid marker', () => {
  for (const reason of ANALYZER_SKIP_REASONS) {
    const run = buildAnalyzerRun({ skippedReason: reason, errorMessage: 'detail' });
    assert.equal(run.llmExecuted, false);
    assert.equal(run.skippedReason, reason);
    assert.equal(run.errorMessage, 'detail');
  }
});

test('AnalyzerCallError keeps a stable reason code', () => {
  const err = new AnalyzerCallError('http_error', 'analyzer HTTP 503: unavailable');
  assert.equal(err.reason, 'http_error');
  assert.match(err.message, /HTTP 503/);
  // An unknown reason degrades to call_failed, never to a success-looking value.
  assert.equal(new AnalyzerCallError('nonsense', 'x').reason, 'call_failed');
});
