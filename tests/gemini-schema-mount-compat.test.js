/**
 * PRODUCTION BREAKAGE regression — 2026-12-01 23:54 .. 2026-12-13.
 *
 * `search.inputSchema.properties.queries` is an OPTIONAL array but declared
 * `minItems: 1`. Gemini's connector validates the tool face at registration
 * time and rejects the ENTIRE face when an optional property carries a
 * `minItems` bound. Users saw all three tools unmounted:
 *
 *   [{"name":"...:search","status":"not-found"},
 *    {"name":"...:execute_read","status":"not-found"},
 *    {"name":"...:execute","status":"not-found"}]
 *
 * Server-side evidence: 26 Gemini sessions on 12-11/12-12 reached `tools/list`
 * and not one of them ever issued a `tools/call`.
 *
 * The multi-phrasing behaviour is enforced at RUNTIME by
 * `normalizeSearchQueries()` (note: it returns an object, not a bare array), so
 * the schema must not carry the bound.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createCodeModeTools, normalizeSearchQueries, MAX_SEARCH_QUERIES } from '../src/execution/codemode.js';

const tools = () => createCodeModeTools({ getEntries: () => [], callTool: async () => ({}) });
const q = (...args) => normalizeSearchQueries(...args).queries;

test('no OPTIONAL property declares minItems (Gemini rejects the whole face)', () => {
  for (const tool of tools()) {
    const schema = tool.inputSchema ?? {};
    const required = new Set(schema.required ?? []);
    for (const [name, prop] of Object.entries(schema.properties ?? {})) {
      if (required.has(name)) continue; // a required array may legitimately have minItems
      assert.equal(
        Object.hasOwn(prop ?? {}, 'minItems'),
        false,
        `${tool.name}.${name} is optional but declares minItems — this breaks Gemini tool mounting`,
      );
    }
  }
});

test('search.queries keeps its documented maxItems cap and stays optional', () => {
  const search = tools().find((t) => t.name === 'search');
  const prop = search.inputSchema.properties.queries;
  assert.equal(prop.type, 'array');
  assert.equal(prop.maxItems, MAX_SEARCH_QUERIES);
  assert.equal(Object.hasOwn(prop, 'minItems'), false);
  assert.deepEqual(search.inputSchema.required, ['query'], 'only `query` may be required');
});

test('the runtime still caps and normalises queries (schema change is behaviour-neutral)', () => {
  // An empty array must be accepted at runtime — precisely why the schema must
  // not force a minimum.
  assert.deepEqual(q('alpha', []), ['alpha']);
  assert.deepEqual(q('alpha', ['beta', 'gamma']), ['alpha', 'beta', 'gamma']);
  assert.equal(q('alpha', ['beta', 'gamma', 'delta', 'epsilon', 'zeta']).length, MAX_SEARCH_QUERIES, 'caps at MAX_SEARCH_QUERIES');
  assert.deepEqual(q('  alpha  ', ['  alpha  ', '  ']), ['alpha'], 'trims and de-dupes');
});

test('an empty queries array is explicitly accepted (the exact case the schema broke)', () => {
  const out = normalizeSearchQueries('vercel deployments', []);
  assert.equal(out.isSelect, false);
  assert.deepEqual(out.queries, ['vercel deployments']);
  assert.equal(out.rejected, 0);
});

test('the rest of the tool face carries no minItems either', () => {
  for (const tool of tools()) {
    const json = JSON.stringify(tool.inputSchema);
    assert.equal(json.includes('minItems'), false, `${tool.name} schema still mentions minItems`);
  }
});
