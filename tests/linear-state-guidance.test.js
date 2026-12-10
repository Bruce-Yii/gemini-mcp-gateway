/**
 * Top 1 from the 2026-12-03..12-10 passive window.
 *
 * Real failures (6/6, all Gemini x Linear):
 *   state:"all" -> enum: ALL does not equal any of: [OPEN CLOSED]
 * The guidance documented the legal `fields` values but never said that
 * `state` only accepts open/closed, so models reasonably guessed "all" when
 * they wanted both. These tests pin the hint (no schema change).
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { LINEAR_TOOL_USAGE } from '../src/execution/codemode.js';

test('Linear list_issues guidance states the legal `state` values', () => {
  const text = String(LINEAR_TOOL_USAGE.list_issues ?? '');
  assert.ok(text.length > 0, 'list_issues guidance must exist');
  assert.match(text, /Legal `state` values are ONLY: open, closed/i);
  assert.match(text, /"all" is NOT accepted/i, 'must warn that "all" is rejected');
  assert.match(text, /omit `state`/i, 'must say how to get both states');
});

test('Linear list_issues guidance keeps the existing `fields` contract', () => {
  const text = String(LINEAR_TOOL_USAGE.list_issues ?? '');
  for (const field of ['id', 'identifier', 'title', 'status', 'team', 'url', 'updatedAt']) {
    assert.ok(text.includes(field), `guidance must still list the legal field ${field}`);
  }
  assert.match(text, /parameter error/i);
});

test('guidance does not invent a third state value', () => {
  const text = String(LINEAR_TOOL_USAGE.list_issues ?? '');
  // Only open/closed are legal upstream; the hint must not imply otherwise.
  assert.doesNotMatch(text, /Legal `state` values[^.]*open,\s*closed,\s*\w+/i);
});
