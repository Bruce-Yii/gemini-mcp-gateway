/**
 * 2026-12-10 real-capture regression: `codemode.unwrap()` on a GitHub file read
 * used to prepend the download notice to the body.
 *
 * Upstream returns TWO blocks for a file read:
 *   [{type:'text', text:'successfully downloaded text file (SHA: …)'},
 *    {type:'resource', resource:{text:'<real body>'}}]
 * The host passes that through as {text:'<notice>\n<body>', resources:[…]}.
 * The model-facing `unwrap()` used to hand that joined string straight back, so
 * any model calling `unwrap(x)` instead of `fileResult(x).content` got an 82-char
 * notice prefix glued to the body — breaking line numbers, char counts, sha.
 *
 * Contract: sandbox `unwrap()` returns the PURE body, byte-identical to
 * `fileResult(x).content`. The notice stays metadata-only (AGENTS.md §4), and
 * `fileResult()` must still resolve sha from it.
 *
 * NOTE: these assertions run inside the real sandbox (runInSandbox), because the
 * host-level `unwrapResult()` deliberately keeps the notice (pinned by
 * tests/p0-fixes.test.js and tests/tool-format-dedupe.test.js).
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { runInSandbox } from '../src/execution/codemode.js';

const BODY = '# Copyright 2026 Google LLC\n#\n# Licensed under the Apache License\n\nexport function demo() {\n  return 42;\n}\n';
const SHA = '8b78cebcf64acd5be01480b95952ea383b3e6091';

const payload = {
  content: [
    { type: 'text', text: `successfully downloaded text file (SHA: ${SHA})` },
    {
      type: 'resource',
      resource: {
        uri: 'repo://owner/repo/sha/main/contents/src/demo.py',
        mimeType: 'text/plain; charset=utf-8',
        text: BODY,
      },
    },
  ],
};

const TOOL = {
  name: 'github__get_file_contents',
  server: 'github',
  tool: 'get_file_contents',
  description: 'get file',
  inputSchema: { type: 'object', properties: {}, required: [] },
};

async function probe(expression) {
  const out = await runInSandbox({
    code: `async () => {
      const r = await codemode.github__get_file_contents({owner:"o",repo:"r",path:"src/demo.py",ref:"main"});
      return { ${expression} };
    }`,
    tools: [TOOL],
    callTool: async () => payload,
    totalTimeout: 15000,
  });
  assert.equal(out.isError, undefined, `sandbox error: ${out.result}`);
  return JSON.parse(out.result);
}

test('sandbox unwrap() returns the pure body without the download notice', async () => {
  const r = await probe('kind: typeof codemode.unwrap(r), body: codemode.unwrap(r)');
  assert.equal(r.kind, 'string', 'a file read must unwrap to a string body');
  assert.ok(!r.body.includes('successfully downloaded text file'), 'notice must never leak into the body');
  assert.equal(r.body, BODY, 'body must be byte-identical to the resource text');
});

test('sandbox unwrap() and fileResult() agree on file bodies', async () => {
  const r = await probe('u: codemode.unwrap(r), f: codemode.fileResult(r).content');
  assert.equal(r.u, r.f, 'both helpers must expose the same pure body');
  assert.equal(r.f, BODY);
});

test('fileResult still resolves sha from the notice', async () => {
  const r = await probe('sha: codemode.fileResult(r).sha, path: codemode.fileResult(r).path, truncated: codemode.fileResult(r).truncated');
  assert.equal(r.sha, SHA, 'sha must still come from the notice');
  assert.equal(r.path, 'src/demo.py');
  assert.equal(r.truncated, false);
});

test('notice-only body falls back to the raw text instead of returning empty', async () => {
  const out = await runInSandbox({
    code: `async () => {
      const r = await codemode.github__get_file_contents({owner:"o",repo:"r",path:"x",ref:"main"});
      return { body: codemode.unwrap(r) };
    }`,
    tools: [TOOL],
    callTool: async () => ({
      content: [
        { type: 'text', text: `successfully downloaded text file (SHA: ${SHA})` },
        { type: 'resource', resource: { uri: 'repo://o/r/contents/x', text: '' } },
      ],
    }),
    totalTimeout: 15000,
  });
  const r = JSON.parse(out.result);
  // Empty resource body: never silently return "" and hide the fact a file was read.
  assert.ok(typeof r.body === 'string');
  assert.ok(r.body.length > 0, 'must not degrade to an empty body');
});
