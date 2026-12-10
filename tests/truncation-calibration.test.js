/**
 * Truncation-detection calibration (2026-12-10).
 *
 * `isTruncated()` used to scan only the last 256 characters of
 * `response.raw` for `--- TRUNCATED ---`. Real captures disproved that
 * assumption: the gateway truncates a NESTED value (a string field, an array
 * element, a sub-call result), so the marker lands mid-body while sibling
 * fields continue after it.
 *
 * Measured on the 2026-12-03..12-10 window (1171 envelopes):
 *   marker present anywhere : 21
 *   detected by tail-only   : 15
 *   MISSED                  : 6   (one marker sat 19,673 chars from the end)
 *
 * These fixtures are the real missed shapes; each must now be detected.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { isTruncated } from '../scripts/capture-digest.mjs';

const body = (markerAt, tailLen) => {
  const head = 'x'.repeat(markerAt);
  const tail = 'y'.repeat(tailLen);
  return `{"result":{"value":"${head} --- TRUNCATED --- 10,128 chars total (use grepSnippet)","next":${JSON.stringify(tail)}}}`;
};

test('a marker deep inside a nested string is detected', () => {
  // Real shape: marker at char 6,556 of a 17,546-char body (10,990 from the end).
  const raw = body(6500, 10900);
  assert.ok(raw.length > 17000);
  assert.equal(isTruncated({ response: { raw } }), true);
});

test('a marker 19,673 chars from the end is detected', () => {
  // Real shape: marker at char 1,546 of a 21,219-char body.
  const raw = body(1500, 19600);
  assert.equal(isTruncated({ response: { raw } }), true);
});

test('a marker just inside the old 256-char tail still works', () => {
  const raw = body(21000, 200);
  assert.equal(isTruncated({ response: { raw } }), true);
});

test('the ellipsis form is detected mid-body too', () => {
  const raw = `{"a":"${'x'.repeat(500)} …[truncated 12] ${'y'.repeat(500)}"}`;
  assert.equal(isTruncated({ response: { raw } }), true);
});

test('a body that merely MENTIONS truncation is still not counted', () => {
  // The false-positive guard is the marker TEXT, not its position: prose such as
  // "truncated": false or the word "truncated" must never match.
  assert.equal(isTruncated({ response: { raw: '{"truncated":false,"note":"output was not truncated"}' } }), false);
  assert.equal(isTruncated({ response: { raw: '{"message":"this response truncated nothing"}' } }), false);
});

test('the boolean stamp and truncation object still win over body scanning', () => {
  assert.equal(isTruncated({ response: { truncated: true, raw: 'clean body' } }), true);
  assert.equal(isTruncated({ response: { truncation: { fields: { a: 1 } }, raw: 'clean body' } }), true);
  assert.equal(isTruncated({ response: { truncated: false, truncation: null, raw: 'clean body' } }), false);
});

test('a marker only inside response.error is still not re-classified', () => {
  assert.equal(isTruncated({ response: { error: '--- TRUNCATED ---' } }), false);
});
