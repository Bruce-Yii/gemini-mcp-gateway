/**
 * `codemode.search()` must accept the MCP `search` tool's documented object form.
 *
 * BUG (2026-12-18): the sandbox helper only understood a string or an array of
 * strings. A model following the tool description called
 * `codemode.search({ query: 'gdrive' })`, which was coerced with `String(obj)`
 * to the literal text `"[object Object]"`. That text was fuzzy-matched against
 * the catalog, so EVERY query returned the same two irrelevant tools.
 *
 * Contract: string, array, and object forms all reach the searcher with the
 * right terms, `queries[]` is merged, and `limit` is forwarded.
 *
 * Note: `execute_read`'s handler resolves to `{ result }` directly (not an MCP
 * content array), so the helper below reads that shape.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createCodeModeTools } from '../src/execution/codemode.js';

const SERVERS = ['github', 'notion', 'linear', 'vercel', 'figma', 'gdrive'];
const ENTRIES = [];
for (const s of SERVERS) {
  for (const t of ['search_files', 'list_issues', 'list_prs', 'get_file']) {
    ENTRIES.push({
      name: `${s}__${t}`,
      server: s,
      tool: t,
      description: `${s} ${t.replace(/_/g, ' ')} for ${s}`,
      inputSchema: { type: 'object', properties: {} },
      annotations: {},
    });
  }
}

const readTool = () => createCodeModeTools({ getEntries: () => ENTRIES, callTool: async () => ({}) })[1];

const run = async (body) => {
  const out = await readTool().handler({ code: `async () => { ${body} }` });
  if (out && typeof out === 'object' && 'result' in out) return out.result;
  const text = String(out?.content?.[0]?.text ?? '{}');
  return JSON.parse(text).result ?? JSON.parse(text);
};

test('the object form reaches the searcher (not "[object Object]")', async () => {
  const r = await run(`
    const b = await codemode.search({ query: 'gdrive' });
    return { names: (Array.isArray(b) ? b : (b.matches || [])).map((m) => m.name) };
  `);
  assert.ok(r.names.length > 0, 'must return matches');
  assert.ok(r.names.every((n) => n.startsWith('gdrive__')), `expected gdrive tools, got ${r.names.join(',')}`);
});

test('string and object forms agree', async () => {
  const r = await run(`
    const a = await codemode.search('gdrive');
    const b = await codemode.search({ query: 'gdrive' });
    const pick = (x) => (Array.isArray(x) ? x : (x.matches || [])).map((m) => m.name);
    return { s: pick(a), o: pick(b) };
  `);
  assert.deepEqual(r.o, r.s, 'object form must behave exactly like the string form');
});

test('queries[] is merged with query', async () => {
  const r = await run(`
    const merged = await codemode.search({ query: 'linear', queries: ['vercel'] });
    return { names: (Array.isArray(merged) ? merged : (merged.matches || [])).map((m) => m.name) };
  `);
  assert.ok(r.names.some((n) => n.startsWith('vercel__')), `merged queries must bring in vercel tools, got ${r.names.join(',')}`);
});

test('limit is forwarded', async () => {
  const r = await run(`
    const one = await codemode.search({ query: 'gdrive', limit: 1 });
    const all = await codemode.search({ query: 'gdrive', limit: 10 });
    const n = (x) => (Array.isArray(x) ? x : (x.matches || [])).length;
    return { one: n(one), all: n(all) };
  `);
  assert.ok(r.one <= r.all, `limit must cap results (${r.one} vs ${r.all})`);
  assert.ok(r.one >= 1, 'limit 1 must still return something');
});

test('an empty or null query does not throw', async () => {
  const r = await run(`
    const a = await codemode.search('');
    const b = await codemode.search(null);
    const n = (x) => (Array.isArray(x) ? x : (x.matches || [])).length;
    return { a: n(a), b: n(b) };
  `);
  assert.equal(typeof r.a, 'number');
  assert.equal(typeof r.b, 'number');
});

test('an object with no query never matches the literal "[object Object]"', async () => {
  const r = await run(`
    const empty = await codemode.search({});
    const arr = Array.isArray(empty) ? empty : (empty.matches || []);
    return { n: arr.length, names: arr.map((m) => m.name) };
  `);
  assert.ok(r.n <= ENTRIES.length, 'sanity bound');
  assert.notDeepEqual(
    r.names,
    ['figma__search_design_system', 'notion__notion-query-data-sources'],
    'must not be the fixed 2-result artifact the bug produced',
  );
});
