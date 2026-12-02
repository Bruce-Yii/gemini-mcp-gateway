/**
 * v1 final polish — five real-experience rough edges, all covered by
 * deterministic offline tests:
 *
 *   1. A/B B-group parameter errors: Linear `fields` enum + Notion list pages
 *      carry no standalone id (32-hex id lives at the end of `url`).
 *   2. BC-021: whole-repo grep via ONE recursive Git Tree call, default excludes,
 *      bounded concurrent reads, explicit truncation/budget flags, and a
 *      `search_code incomplete_results -> repoGrep` model-visible hint.
 *   3. BC-013: safe list extraction for the three upstream list shapes.
 *   4. BC-014: `search` accepts an optional `queries[]` (max 4), ChatGPT gets
 *      sub-query thrash guidance + a compact output budget, Gemini descriptions
 *      are sectioned.
 *   5. BC-016: `waitForPrChecks` failure diagnostics (runId + job/step summary)
 *      and trailing container-cleanup noise filtering in job logs.
 *
 * No network, no credentials: every fetch/tool call is a local fake.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createCodeModeTools, runInSandbox } from '../src/codemode.js';
import { CLIENT_ADAPTERS, resolveClientAdapter } from '../src/clients/index.js';
import { CLIENT_PROFILES } from '../src/client-profile.js';
import {
  cleanJobLogText,
  githubActionsGetJobLogs,
  isRepoGrepPathExcluded,
  isRepoGrepPathIncluded,
  repoGrepRemote,
  summarizeFailedChecks,
  waitForPrChecks,
  REPO_GREP_DEFAULT_EXCLUDES,
} from '../src/github-helpers.js';
import { DEFAULT_LIST_KEYS, extractList, unwrapList } from '../src/result-normalize.js';
import { attachSearchCodeFallbackNote, searchCodeFallbackNote } from '../src/tool-format.js';

/* ------------------------------------------------------------------ *
 * Shared fakes
 * ------------------------------------------------------------------ */

const TOKEN_ENV = Object.freeze({ GITHUB_TOKEN: 'test-token-never-printed' });

function jsonResponse(value, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => JSON.stringify(value),
  };
}

function textResponse(value, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => String(value),
  };
}

function toolDesc(tool, { server = 'github', readOnly = true } = {}) {
  return {
    server,
    tool,
    name: `${server}__${tool}`,
    description: tool,
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: { readOnlyHint: readOnly },
  };
}

function textResult(value) {
  return { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }] };
}

/** Run guest code with recorded tool calls (same pattern as the B10 suite). */
async function evalCode(code, handlers = {}, { tools = [], maxCalls, fetch, env } = {}) {
  const calls = [];
  const out = await runInSandbox({
    code: `async () => { ${code} }`,
    tools,
    callTool: async (server, tool, args) => {
      calls.push({ server, tool, args });
      const fn = handlers[`${server}::${tool}`];
      if (!fn) throw new Error(`unexpected tool call: ${server}::${tool}`);
      return fn(args);
    },
    ...(maxCalls !== undefined ? { maxCalls } : {}),
    ...(fetch ? { fetch } : {}),
    ...(env ? { env } : {}),
  });
  return { out, calls };
}

async function evalValue(code, options = {}) {
  const { out } = await evalCode(code, options.handlers ?? {}, options);
  assert.ok(!out.isError, out.result);
  return JSON.parse(out.result);
}

/* ================================================================== *
 * 1. A/B B-group: Linear fields enum + Notion 32-hex id hints
 * ================================================================== */

const PLATFORM_IDS = ['gemini', 'chatgpt', 'claude'];

function fullDescription(platform, tool = 'execute') {
  return CLIENT_ADAPTERS[platform].describeTool(tool, {
    descriptionMode: 'full',
    guidance: {},
    servicesSuffix: '',
  });
}

test('item1: all three physical client prompts carry the Linear fields + Notion 32-hex hints', () => {
  for (const platform of PLATFORM_IDS) {
    const execute = fullDescription(platform);
    const read = fullDescription(platform, 'execute_read');
    for (const description of [execute, read]) {
      assert.match(description, /Linear list_issues/, `${platform}: Linear hint`);
      assert.match(description, /id, title, status, team, url, updatedAt/, `${platform}: fields enum`);
      assert.match(description, /32-hex/, `${platform}: Notion 32-hex id`);
      assert.match(description, /list-recent-pages \/ list-private-pages/, `${platform}: Notion list tools`);
    }
  }
  // The hints are duplicated per platform (physical isolation), never imported.
  const gemini = fullDescription('gemini');
  const chatgpt = fullDescription('chatgpt');
  const claude = fullDescription('claude');
  assert.equal(gemini.includes('Param gotchas'), true);
  assert.equal(chatgpt.includes('Param gotchas'), true);
  assert.equal(claude.includes('Param gotchas'), true);
});

test('item1: search compact signature hints expose the Linear enum + Notion id rule, server-scoped', async () => {
  const entries = [
    { ...toolDesc('list_issues', { server: 'linear' }), description: 'List Linear issues.' },
    {
      ...toolDesc('list-recent-pages', { server: 'notion', readOnly: true }),
      name: 'notion__notion-list-recent-pages',
      tool: 'notion-list-recent-pages',
      description: 'List recently viewed Notion pages.',
    },
    {
      ...toolDesc('list-private-pages', { server: 'notion', readOnly: true }),
      name: 'notion__notion-list-private-pages',
      tool: 'notion-list-private-pages',
      description: 'List private Notion pages.',
    },
    { ...toolDesc('list_issues', { server: 'github' }), description: 'List GitHub issues.' },
  ];
  const tools = createCodeModeTools({ getEntries: () => entries, callTool: async () => ({}) });
  const [search] = tools;

  const linear = await search.handler({ query: 'select:linear__list_issues' });
  assert.match(linear.matches[0].usage, /updatedAt/);
  assert.match(linear.matches[0].usage, /parameter error/);

  const notion = await search.handler({ query: 'select:notion__notion-list-recent-pages' });
  assert.match(notion.matches[0].usage, /32-hex/);
  assert.match(notion.matches[0].usage, /NO standalone id/);

  // The real gateway descriptor spells the bare tool with its `notion-` prefix;
  // that spelling must resolve to the same server-scoped note.
  const notionPrefixed = await search.handler({ query: 'select:notion__notion-list-private-pages' });
  assert.match(notionPrefixed.matches[0].usage, /32-hex/);

  // Server-scoped: the GitHub list_issues never inherits either hint.
  const github = await search.handler({ query: 'select:github__list_issues' });
  assert.equal(github.matches[0].usage, undefined);
});

/* ================================================================== *
 * 2. BC-021: Git Tree whole-repo grep
 * ================================================================== */

const GREP_TREE = {
  sha: 'tree-sha',
  truncated: false,
  tree: [
    { path: 'src/a.js', type: 'blob', size: 20 },
    { path: 'src/b.js', type: 'blob', size: 20 },
    { path: 'docs/readme.md', type: 'blob', size: 20 },
    { path: 'node_modules/pkg/index.js', type: 'blob', size: 20 },
    { path: 'package-lock.json', type: 'blob', size: 20 },
    { path: 'dist/app.min.js', type: 'blob', size: 20 },
    { path: 'src', type: 'tree' },
  ],
};

const GREP_CONTENTS = {
  'src/a.js': 'const a = 1;\n// TODO: alpha\n',
  'src/b.js': 'export const b = 2; // TODO beta\n',
  'docs/readme.md': 'TODO in docs\n',
};

function grepFetch({ tree = GREP_TREE, contents = GREP_CONTENTS, treeStatus = 200, failPaths = {} } = {}) {
  const urls = [];
  const fetch = async (url) => {
    urls.push(url);
    if (url.includes('/git/trees/')) {
      if (treeStatus !== 200) return jsonResponse({ message: 'Not Found' }, treeStatus);
      return jsonResponse(tree);
    }
    const match = /\/contents\/([^?]+)\?ref=/.exec(url);
    if (!match) throw new Error(`unexpected URL: ${url}`);
    const path = decodeURIComponent(match[1]);
    if (failPaths[path]) return textResponse('boom', failPaths[path]);
    return textResponse(contents[path] ?? '');
  };
  return { fetch, urls };
}

test('item2: repoGrepRemote uses ONE tree call + default-excludes lockfiles/build dirs', async () => {
  const { fetch, urls } = grepFetch();
  const out = await repoGrepRemote({ fetch, env: TOKEN_ENV, owner: 'o', repo: 'r', pattern: 'TODO' });
  assert.equal(out.ok, true, out.error);
  // One Git Tree request, one contents request per CANDIDATE file only.
  assert.equal(urls.filter((u) => u.includes('/git/trees/')).length, 1);
  assert.equal(urls.filter((u) => u.includes('/contents/')).length, 3);
  assert.deepEqual(out.matches.map((m) => [m.path, m.line]), [
    ['docs/readme.md', 1],
    ['src/a.js', 2],
    ['src/b.js', 1],
  ]);
  assert.equal(out.totalTreeFiles, 6, 'only blobs count, tree entries are ignored');
  assert.equal(out.filesScanned, 3);
  assert.equal(out.filesSkipped, 3, 'node_modules + lockfile + dist are skipped by default');
  assert.equal(out.truncated, false);
  assert.equal(out.truncatedBy.maxFiles, false);
  assert.equal(out.truncatedBy.limit, false);
  assert.deepEqual(out.errors, []);
  assert.match(out.matches[0].text, /TODO/);
  assert.equal(out.budget.maxFiles, 30);
});

test('item2: repoGrepRemote flags maxFiles truncation explicitly', async () => {
  const { fetch } = grepFetch();
  const out = await repoGrepRemote({ fetch, env: TOKEN_ENV, owner: 'o', repo: 'r', pattern: 'TODO', maxFiles: 2 });
  assert.equal(out.ok, true);
  assert.equal(out.filesScanned, 2);
  assert.equal(out.truncated, true);
  assert.equal(out.truncatedBy.maxFiles, true);
  assert.equal(out.truncatedBy.limit, false);
  assert.equal(out.budget.maxFiles, 2);
  assert.ok(out.warnings.some((w) => /candidate files/.test(w)));
});

test('item2: repoGrepRemote flags match-limit truncation explicitly', async () => {
  const { fetch } = grepFetch();
  const out = await repoGrepRemote({ fetch, env: TOKEN_ENV, owner: 'o', repo: 'r', pattern: 'TODO', limit: 1 });
  assert.equal(out.ok, true);
  assert.equal(out.matches.length, 1);
  assert.equal(out.truncated, true);
  assert.equal(out.truncatedBy.limit, true);
  assert.ok(out.warnings.some((w) => /Match limit/.test(w)));
});

test('item2: repoGrepRemote honours include + extra exclude patterns', async () => {
  const onlySrc = await repoGrepRemote({
    fetch: grepFetch().fetch, env: TOKEN_ENV, owner: 'o', repo: 'r', pattern: 'TODO', include: ['src/**'],
  });
  assert.deepEqual(onlySrc.matches.map((m) => m.path), ['src/a.js', 'src/b.js']);
  assert.equal(onlySrc.filesSkipped, 4);

  const noDocs = await repoGrepRemote({
    fetch: grepFetch().fetch, env: TOKEN_ENV, owner: 'o', repo: 'r', pattern: 'TODO', exclude: ['docs/**'],
  });
  assert.deepEqual(noDocs.matches.map((m) => m.path), ['src/a.js', 'src/b.js']);

  // Explicit escape hatch: the built-in excludes can be dropped on purpose.
  const everything = await repoGrepRemote({
    fetch: grepFetch().fetch, env: TOKEN_ENV, owner: 'o', repo: 'r', pattern: 'TODO', excludeDefaults: false,
  });
  assert.equal(everything.candidateFiles, 6);
  assert.equal(everything.filesSkipped, 0);
});

test('item2: default ref falls back to the repo default branch when HEAD is rejected', async () => {
  const urls = [];
  const fetch = async (url) => {
    urls.push(url);
    if (url.includes('/git/trees/HEAD')) return jsonResponse({ message: 'Not Found' }, 404);
    if (url.includes('/git/trees/main')) return jsonResponse(GREP_TREE);
    if (/\/repos\/o\/r$/.test(url)) return jsonResponse({ default_branch: 'main' });
    const match = /\/contents\/([^?]+)\?ref=/.exec(url);
    if (match) return textResponse(GREP_CONTENTS[decodeURIComponent(match[1])] ?? '');
    throw new Error(`unexpected URL: ${url}`);
  };
  const out = await repoGrepRemote({ fetch, env: TOKEN_ENV, owner: 'o', repo: 'r', pattern: 'TODO' });
  assert.equal(out.ok, true, out.error);
  assert.equal(out.ref, 'main');
  assert.ok(urls.some((u) => u.includes('/git/trees/HEAD')));
  assert.ok(urls.some((u) => /\/repos\/o\/r$/.test(u)));
  assert.deepEqual(out.matches.map((m) => m.path), ['docs/readme.md', 'src/a.js', 'src/b.js']);
});

test('item2: repoGrepRemote caps reads by the remaining call budget', async () => {
  const out = await repoGrepRemote({
    fetch: grepFetch().fetch, env: TOKEN_ENV, owner: 'o', repo: 'r', pattern: 'TODO', fileBudget: 1,
  });
  assert.equal(out.ok, true);
  assert.equal(out.budget.maxFiles, 1);
  assert.equal(out.budget.callsRemaining, 1);
  assert.equal(out.truncatedBy.budget, true);
  assert.equal(out.truncated, true);

  // A fully exhausted budget must still be an EXPLICIT result (no silent empty).
  const exhausted = await repoGrepRemote({
    fetch: grepFetch().fetch, env: TOKEN_ENV, owner: 'o', repo: 'r', pattern: 'TODO', fileBudget: 0,
  });
  assert.equal(exhausted.ok, true);
  assert.equal(exhausted.budget.maxFiles, 0);
  assert.equal(exhausted.matches.length, 0);
  assert.equal(exhausted.truncated, true);
  assert.equal(exhausted.truncatedBy.budget, true);
  assert.ok(exhausted.warnings.some((w) => /call budget reduced maxFiles/.test(w)));
});

test('item2: repoGrepRemote never turns errors into a silent empty result', async () => {
  let calls = 0;
  const noToken = await repoGrepRemote({
    fetch: async () => { calls += 1; return jsonResponse(GREP_TREE); },
    env: {},
    owner: 'o', repo: 'r', pattern: 'TODO',
  });
  assert.equal(noToken.ok, false);
  assert.equal(noToken.code, 'GITHUB_TOKEN_MISSING');
  assert.equal(calls, 0, 'no network without a token');

  const tree404 = await repoGrepRemote({
    fetch: grepFetch({ treeStatus: 404 }).fetch, env: TOKEN_ENV, owner: 'o', repo: 'r', pattern: 'TODO',
  });
  assert.equal(tree404.ok, false);
  assert.equal(tree404.code, 'TREE_FETCH_FAILED');
  assert.match(tree404.error, /Git Tree request failed \(HTTP 404\)/);

  // One unreadable file is recorded, the rest of the repo is still grepped.
  const partial = await repoGrepRemote({
    fetch: grepFetch({ failPaths: { 'src/a.js': 500 } }).fetch,
    env: TOKEN_ENV, owner: 'o', repo: 'r', pattern: 'TODO',
  });
  assert.equal(partial.ok, true);
  assert.equal(partial.filesFailed, 1);
  assert.deepEqual(partial.errors.map((e) => [e.path, e.status]), [['src/a.js', 500]]);
  assert.deepEqual(partial.matches.map((m) => m.path), ['docs/readme.md', 'src/b.js']);
});

test('item2: repoGrep path filters are explicit and deterministic', () => {
  for (const excluded of [
    'node_modules/pkg/index.js', 'dist/app.js', 'build/out.js', 'vendor/x.go',
    'package-lock.json', 'yarn.lock', 'sub/yarn.lock', '.git/config', 'app.min.js', 'server.log.lock',
  ]) {
    assert.equal(isRepoGrepPathExcluded(excluded), true, `${excluded} must be excluded by default`);
  }
  for (const allowed of ['.github/workflows/ci.yml', 'src/index.js', 'docs/README.md', 'package.json']) {
    assert.equal(isRepoGrepPathExcluded(allowed), false, `${allowed} must not be excluded`);
  }
  assert.ok(REPO_GREP_DEFAULT_EXCLUDES.includes('node_modules'));
  assert.equal(isRepoGrepPathIncluded('src/deep/a.ts', ['src/**']), true);
  assert.equal(isRepoGrepPathIncluded('test/a.ts', ['src/**']), false);
  assert.equal(isRepoGrepPathIncluded('a.spec.js', ['*.spec.js']), true);
});

test('item2: codemode.repoGrep uses the Git Tree path when no list tool is injected', async () => {
  const { fetch } = grepFetch();
  const value = await evalValue(
    `return await codemode.repoGrep({ owner: 'o', repo: 'r', pattern: 'TODO' });`,
    { tools: [], fetch, env: TOKEN_ENV },
  );
  assert.equal(value.ok, true);
  assert.equal(value.filesScanned, 3);
  assert.deepEqual(value.matches.map((m) => m.path), ['docs/readme.md', 'src/a.js', 'src/b.js']);
});

test('item2: sandbox repoGrep budget cap mirrors the remaining execute budget', async () => {
  const { fetch } = grepFetch();
  const value = await evalValue(
    `return await codemode.repoGrep({ owner: 'o', repo: 'r', pattern: 'TODO' });`,
    { tools: [], fetch, env: TOKEN_ENV, maxCalls: 2 },
  );
  assert.equal(value.ok, true);
  assert.equal(value.budget.callsRemaining, 1, 'one call consumed by the bridge itself');
  assert.equal(value.budget.maxFiles, 1);
  assert.equal(value.truncatedBy.budget, true);
});

test('item2: sandbox repoGrep surfaces a locatable error (no silent empty result)', async () => {
  const { out } = await evalCode(
    `return await codemode.repoGrep({ owner: 'o', repo: 'r', pattern: 'TODO' });`,
    {},
    { tools: [], env: {} },
  );
  assert.equal(out.isError, true);
  assert.match(out.result, /GITHUB_TOKEN is not configured/);
});

test('item2: search_code incomplete_results:true / total_count:0 gets a repoGrep note in metadata', async () => {
  const incomplete = { incomplete_results: true, total_count: 0, items: [] };
  const value = await evalValue(
    `return await codemode.github__search_code({ query: 'needle' });`,
    {
      handlers: { 'github::search_code': () => textResult(incomplete) },
      tools: [toolDesc('search_code')],
    },
  );
  assert.equal(value.incomplete_results, true);
  assert.equal(value.total_count, 0);
  assert.ok(Array.isArray(value.notes), 'notes metadata must be attached');
  assert.equal(value.notes[0].code, 'search_code_incomplete');
  assert.match(value.notes[0].message, /codemode\.repoGrep/);
  assert.match(value.notes[0].message, /Git Tree/);

  // A complete result is untouched (no notes key at all).
  const complete = await evalValue(
    `return await codemode.github__search_code({ query: 'needle' });`,
    {
      handlers: {
        'github::search_code': () => textResult({ incomplete_results: false, total_count: 2, items: [{ path: 'a.js' }] }),
      },
      tools: [toolDesc('search_code')],
    },
  );
  assert.equal(Object.prototype.hasOwnProperty.call(complete, 'notes'), false);
  assert.deepEqual(complete.items, [{ path: 'a.js' }]);
});

test('item2: search-code note helper copies without mutating and ignores non-object payloads', () => {
  const original = { incomplete_results: true, total_count: 0, items: [] };
  const annotated = attachSearchCodeFallbackNote('github__search_code', original);
  assert.notEqual(annotated, original);
  assert.equal(original.notes, undefined, 'the upstream object must never be mutated');
  assert.equal(annotated.incomplete_results, true);
  assert.equal(annotated.notes.length, 1);
  assert.equal(searchCodeFallbackNote('github__search_code', { incomplete_results: true, total_count: 3 }), null);
  assert.equal(searchCodeFallbackNote('notion__search', original), null);
  assert.equal(attachSearchCodeFallbackNote('github__search_code', ['not-an-object']).length, 1);
});

/* ================================================================== *
 * 3. BC-013: safe list extraction
 * ================================================================== */

test('item3: extractList flattens the three observed list shapes', () => {
  const topLevel = extractList([{ id: 1 }, { id: 2 }]);
  assert.deepEqual(topLevel.items, [{ id: 1 }, { id: 2 }]);
  assert.equal(topLevel.source, 'top-level-array');
  assert.equal(topLevel.found, true);

  const vercel = extractList({ deployments: { deployments: [{ uid: 'd1' }] } });
  assert.deepEqual(vercel.items, [{ uid: 'd1' }]);
  assert.equal(vercel.keyPath, 'deployments.deployments');
  assert.equal(vercel.source, 'nested-key');

  const actions = extractList({ data: { total_count: 1, workflow_runs: [{ id: 5 }] } });
  assert.deepEqual(actions.items, [{ id: 5 }]);
  assert.equal(actions.keyPath, 'data.workflow_runs');

  const items = extractList({ items: [{ id: 9 }] });
  assert.deepEqual(items.items, [{ id: 9 }]);
  assert.equal(items.source, 'known-key');
  assert.equal(items.keyPath, 'items');
});

test('item3: extractList is safe for empty, missing, malformed and cyclic input', () => {
  const empty = extractList({ items: [] });
  assert.deepEqual(empty.items, []);
  assert.equal(empty.found, true);
  assert.equal(empty.count, 0);

  for (const [payload, reason] of [
    [{ nothing: 1 }, 'no-list-field'],
    [{ items: 'not-an-array' }, 'non-array-value:items(string)'],
    [42, 'not-a-list'],
    [null, 'not-a-list'],
  ]) {
    const out = extractList(payload);
    assert.deepEqual(out.items, [], JSON.stringify(payload));
    assert.equal(out.found, false);
    assert.equal(out.reason, reason);
  }

  const badJson = extractList('{not json');
  assert.deepEqual(badJson.items, []);
  assert.equal(badJson.found, false);

  const cyclic = {};
  cyclic.self = cyclic;
  assert.deepEqual(extractList(cyclic).items, []);
  cyclic.items = [{ id: 1 }];
  assert.deepEqual(extractList(cyclic).items, [{ id: 1 }]);

  const hostile = new Proxy({}, { get() { throw new Error('getter boom'); } });
  assert.deepEqual(extractList(hostile).items, []);

  assert.deepEqual(unwrapList({ result: { items: [1, 2] } }), [1, 2]);
  assert.equal(DEFAULT_LIST_KEYS.includes('workflow_runs'), true);
});

test('item3: codemode.extractList / codemode.unwrapList are reachable in the sandbox', async () => {
  const value = await evalValue(`
    const vercel = { deployments: { deployments: [{ uid: 'd1' }, { uid: 'd2' }] } };
    const gh = [{ id: 1 }];
    return {
      vercel: codemode.extractList(vercel),
      gh: codemode.extractList(gh),
      missing: codemode.extractList({ nothing: true }),
      list: codemode.unwrapList({ data: { workflow_runs: [{ id: 7 }] } }),
    };
  `);
  assert.deepEqual(value.vercel.items, [{ uid: 'd1' }, { uid: 'd2' }]);
  assert.equal(value.vercel.keyPath, 'deployments.deployments');
  assert.deepEqual(value.gh.items, [{ id: 1 }]);
  assert.equal(value.gh.source, 'top-level-array');
  assert.deepEqual(value.missing.items, []);
  assert.equal(value.missing.found, false);
  assert.deepEqual(value.list, [{ id: 7 }]);
});

/* ================================================================== *
 * 4. BC-014: search queries[] + ChatGPT/Gemini descriptions/budget
 * ================================================================== */

const SEARCH_ENTRIES = [
  { ...toolDesc('search_code', { server: 'github' }), description: 'Search code in repositories' },
  { ...toolDesc('list_issues', { server: 'github' }), description: 'List GitHub issues' },
  { ...toolDesc('list_issues', { server: 'linear' }), description: 'List Linear issues' },
  { ...toolDesc('search', { server: 'notion' }), description: 'Search Notion pages and databases' },
  { ...toolDesc('list_deployments', { server: 'vercel' }), description: 'List Vercel deployments' },
];

function searchTools() {
  return createCodeModeTools({ getEntries: () => SEARCH_ENTRIES, callTool: async () => ({}) });
}

test('item4: single `query` output is byte-shape compatible (no new keys)', async () => {
  const [search] = searchTools();
  const out = await search.handler({ query: 'github code search', limit: 3 });
  assert.deepEqual(Object.keys(out).sort(), ['hint', 'matches', 'total']);
  assert.ok(out.matches.length > 0);
});

test('item4: query + queries[] merge de-duplicated matches with documented semantics', async () => {
  const [search] = searchTools();
  const out = await search.handler({
    query: 'github code search',
    queries: ['list linear issues', 'github code search', 'notion search pages'],
    limit: 8,
  });
  assert.deepEqual(out.queries, ['github code search', 'list linear issues', 'notion search pages']);
  const names = out.matches.map((m) => m.name);
  assert.equal(new Set(names).size, names.length, 'no duplicate tool across sub-queries');
  assert.ok(names.includes('github__search_code'));
  assert.ok(names.includes('linear__list_issues'));
  assert.ok(names.includes('notion__search'));
  assert.equal(out.total, out.matches.length);
});

test('item4: queries[] is capped at 4 and reports queriesTruncated', async () => {
  const [search] = searchTools();
  const out = await search.handler({
    query: 'github code',
    queries: ['linear issues', 'notion search', 'vercel deployments', 'github issues', 'extra five'],
  });
  assert.equal(out.queries.length, 4);
  assert.equal(out.queriesTruncated, true);
  assert.match(out.hint, /first 4/);
});

test('item4: select:<name> cannot be merged with keyword queries', async () => {
  const [search] = searchTools();
  const out = await search.handler({
    query: 'select:github__search_code',
    queries: ['linear issues'],
  });
  assert.equal(out.matches.length, 1);
  assert.equal(out.matches[0].name, 'github__search_code');
  assert.equal(Object.prototype.hasOwnProperty.call(out, 'queries'), false, 'select mode stays single-query');
  assert.equal(Object.prototype.hasOwnProperty.call(out.matches[0], 'inputSchema'), true, 'select returns full schema');
});

test('item4: sandbox codemode.search accepts an array of phrasings', async () => {
  const value = await evalValue(
    `
    const multi = codemode.search(['github code search', 'notion search pages']);
    const single = codemode.search('github code search');
    return {
      multiCount: multi.matches.length,
      multiTotal: multi.total,
      multiNames: multi.matches.map((m) => m.name),
      singleCount: single.matches.length,
      singleFirst: single.matches[0] ? single.matches[0].name : null,
    };
  `,
    { tools: SEARCH_ENTRIES },
  );
  assert.ok(value.multiCount > 1);
  assert.ok(value.multiNames.includes('github__search_code'));
  assert.ok(value.multiNames.includes('notion__search'));
  assert.equal(new Set(value.multiNames).size, value.multiNames.length, 'merged without duplicates');
  assert.ok(value.multiTotal >= value.multiCount);
  assert.ok(value.singleCount > 0);
  assert.equal(value.singleFirst, 'github__search_code');
});

test('item4: ChatGPT owns a compact output budget; Gemini/Claude keep the historical one', () => {
  assert.equal(CLIENT_ADAPTERS.chatgpt.outputBudgetChars, 14000);
  assert.equal(CLIENT_ADAPTERS.gemini.outputBudgetChars, 20000);
  assert.equal(CLIENT_ADAPTERS.claude.outputBudgetChars, 20000);
  assert.equal(CLIENT_PROFILES.chatgpt.outputBudgetChars, 20000, 'profiles stay historical');
  // The legacy profile's DEFAULT 20000 must not erase the platform budget when
  // a profile is resolved/tuned; a non-default profile budget still wins.
  const resolved = resolveClientAdapter({ profile: CLIENT_PROFILES.chatgpt, env: {} });
  assert.equal(resolved.outputBudgetChars, 14000, 'stock platform budget survives profile tuning');
  const explicit = resolveClientAdapter({
    profile: { ...CLIENT_PROFILES.chatgpt, outputBudgetChars: 8000 }, env: {},
  });
  assert.equal(explicit.outputBudgetChars, 8000, 'an explicit non-default profile budget still wins');
});

test('item4: ChatGPT description teaches one-call multi-query discovery + compact returns', () => {
  const search = fullDescription('chatgpt', 'search');
  assert.match(search, /queries/);
  assert.match(search, /4 alternative/);
  const execute = fullDescription('chatgpt');
  assert.match(execute, /queries/);
  assert.match(execute, /truncates long tool displays/);
});

test('item4: Gemini descriptions are sectioned but keep the core contract text', () => {
  const manager = { getEntries: () => [], callTool: async () => ({}) };
  const gemini = createCodeModeTools(manager, { env: {} });
  const execute = gemini.find((tool) => tool.name === 'execute').description;
  assert.match(execute, /\n## Result shapes & defensive guards\n/);
  assert.match(execute, /\n## Connected services\n/);
  assert.match(execute, /\n## Boundary & refusal\n/);
  // Core contract is preserved verbatim (other suites/evals depend on it).
  assert.match(execute, /Intl is unavailable/);
  assert.match(execute, /writeFiles/);
  assert.match(execute, /waitForPrChecks/);
  // Only Gemini is sectioned; the other two keep their own catalogs.
  const chatgpt = createCodeModeTools(manager, { env: { GATEWAY_CLIENT_CHATGPT: '1' } })
    .find((tool) => tool.name === 'execute').description;
  const claude = createCodeModeTools(manager, { env: { GATEWAY_CLIENT_CLAUDE: '1' } })
    .find((tool) => tool.name === 'execute').description;
  assert.doesNotMatch(chatgpt, /## Result shapes/);
  assert.doesNotMatch(claude, /## Result shapes/);
});

test('item4: chatgpt budget truncates earlier than gemini for the same payload', async () => {
  const manager = { getEntries: () => [], callTool: async () => ({}) };
  const [chatgptTools, geminiTools] = [
    createCodeModeTools(manager, { env: { GATEWAY_CLIENT_CHATGPT: '1' } }),
    createCodeModeTools(manager, { env: {} }),
  ];
  const execute = (tools) => tools.find((t) => t.name === 'execute');
  const outChatgpt = await execute(chatgptTools).handler({ code: `async () => 'x'.repeat(30000)` });
  const outGemini = await execute(geminiTools).handler({ code: `async () => 'x'.repeat(30000)` });
  assert.ok(outChatgpt.result.length <= 14000);
  assert.match(outChatgpt.result, /TRUNCATED/);
  assert.ok(outGemini.result.length > outChatgpt.result.length);
});

/* ================================================================== *
 * 5. BC-016: CI failure diagnostics + job-log cleanup filtering
 * ================================================================== */

test('item5: cleanJobLogText strips ONLY trailing container-cleanup noise', () => {
  const log = [
    'Run tests',
    'FAIL src/a.test.js',
    'AssertionError: expected 1 to be 2',
    '##[group]Post job cleanup.',
    'Cleaning up orphan processes',
    '##[endgroup]',
    './docker-entrypoint.sh',
    '',
  ].join('\n');
  const cleaned = cleanJobLogText(log);
  assert.equal(cleaned.cleaned, true);
  assert.equal(cleaned.removedLines, 4);
  assert.equal(cleaned.text, 'Run tests\nFAIL src/a.test.js\nAssertionError: expected 1 to be 2');

  // A noise-looking line in the MIDDLE is real context and must be preserved.
  const middle = 'Cleaning up orphan processes\nError: boom\n';
  assert.deepEqual(cleanJobLogText(middle), { text: middle, removedLines: 0, cleaned: false, allNoise: false });

  assert.equal(cleanJobLogText('clean log\n').text, 'clean log\n');
  assert.equal(cleanJobLogText(undefined).text, '');
});

test('item5: github_actions_get_job_logs filters the cleanup tail and keeps the error context', async () => {
  const log = [
    'FAIL test/ci.test.js',
    'Error: expected 1 to be 2',
    '##[group]Post job cleanup.',
    'Cleaning up orphan processes',
    './docker-entrypoint.sh',
  ].join('\n');
  const out = await githubActionsGetJobLogs({
    fetch: async () => textResponse(log),
    env: TOKEN_ENV,
    owner: 'o',
    repo: 'r',
    job_id: 42,
  });
  assert.equal(out.ok, true);
  assert.equal(out.filtered, 'trailing-container-cleanup');
  assert.equal(out.filteredLines, 3);
  assert.match(out.text, /Error: expected 1 to be 2/);
  assert.doesNotMatch(out.text, /Cleaning up orphan processes/);
  assert.doesNotMatch(out.text, /docker-entrypoint/);
});

test('item5: summarizeFailedChecks extracts runId + job/step/conclusion from one snapshot', () => {
  const runs = [
    { name: 'build', status: 'completed', conclusion: 'success' },
    {
      name: 'test',
      status: 'completed',
      conclusion: 'failure',
      details_url: 'https://github.com/o/r/actions/runs/123456/job/789',
      steps: [
        { name: 'setup', conclusion: 'success' },
        { name: 'Run unit tests', conclusion: 'failure' },
      ],
    },
    { name: 'lint', status: 'completed', conclusion: 'cancelled' },
  ];
  const out = summarizeFailedChecks(runs);
  assert.equal(out.runId, 123456);
  assert.equal(out.failedChecks.length, 2);
  assert.deepEqual(out.failedChecks[0], {
    job: 'test',
    step: 'Run unit tests',
    conclusion: 'failure',
    runId: 123456,
    detailsUrl: 'https://github.com/o/r/actions/runs/123456/job/789',
  });
  assert.deepEqual(out.failedChecks[1], { job: 'lint', step: null, conclusion: 'cancelled' });
  assert.equal(out.failedStepSummary, 'test / Run unit tests (failure); lint (cancelled)');

  const success = summarizeFailedChecks([{ name: 'ci', status: 'completed', conclusion: 'success' }]);
  assert.deepEqual(success, { failedChecks: [], runId: null, failedStepSummary: null });
});

test('item5: waitForPrChecks adds top-level runId + failedStepSummary when a check failed', async () => {
  const out = await waitForPrChecks({
    owner: 'o',
    repo: 'r',
    pullNumber: 53,
    timeoutMs: 200,
    maxPolls: 2,
    pollIntervalMs: 1,
    check: async () => ({
      total_count: 2,
      check_runs: [
        { name: 'build', status: 'completed', conclusion: 'success' },
        {
          name: 'test',
          status: 'completed',
          conclusion: 'failure',
          details_url: 'https://github.com/o/r/actions/runs/999/job/1',
          output: { title: 'npm test' },
        },
      ],
    }),
  });
  assert.equal(out.ok, true);
  assert.equal(out.conclusion, 'failure');
  assert.equal(out.runId, 999);
  assert.equal(out.failedChecks.length, 1);
  assert.deepEqual(out.failedChecks[0], {
    job: 'test',
    step: 'npm test',
    conclusion: 'failure',
    runId: 999,
    detailsUrl: 'https://github.com/o/r/actions/runs/999/job/1',
  });
  assert.equal(out.failedStepSummary, 'test / npm test (failure)');
});

test('item5: waitForPrChecks success snapshots gain no diagnostics keys', async () => {
  const out = await waitForPrChecks({
    owner: 'o',
    repo: 'r',
    pullNumber: 53,
    timeoutMs: 200,
    maxPolls: 2,
    pollIntervalMs: 1,
    check: async () => ({ check_runs: [{ name: 'ci', status: 'completed', conclusion: 'success' }] }),
  });
  assert.equal(out.ok, true);
  assert.equal(out.conclusion, 'success');
  assert.equal(Object.prototype.hasOwnProperty.call(out, 'runId'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(out, 'failedChecks'), false);
});

test('item5: a timed-out wait still reports a check that already failed', async () => {
  const out = await waitForPrChecks({
    owner: 'o',
    repo: 'r',
    pullNumber: 53,
    timeoutMs: 200,
    maxPolls: 2,
    pollIntervalMs: 1,
    check: async () => ({
      check_runs: [
        {
          name: 'test',
          status: 'completed',
          conclusion: 'failure',
          details_url: 'https://github.com/o/r/actions/runs/777/job/1',
        },
        { name: 'deploy', status: 'in_progress' },
      ],
    }),
  });
  assert.equal(out.ok, false);
  assert.equal(out.timedOut, true);
  assert.equal(out.runId, 777);
  assert.equal(out.failedChecks.length, 1);
  assert.match(out.failedStepSummary, /test \(failure\)/);
});

test('post-v1 live eval: isRepoGrepPathIncluded accepts trailing-slash directory prefixes (src/, docs/eval/)', () => {
  assert.equal(isRepoGrepPathIncluded('src/clients/gemini/prompts.js', ['src/']), true);
  assert.equal(isRepoGrepPathIncluded('docs/eval/BADCASES.md', ['docs/eval/']), true);
  assert.equal(isRepoGrepPathIncluded('tests/foo.test.js', ['src/']), false);
  assert.equal(isRepoGrepPathIncluded('src/clients/gemini/prompts.js', ['src/**']), true);
});
