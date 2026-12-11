/**
 * Analyzer model selection + the truncated-response repair retry (2026-12-11).
 *
 * Two deterministic regressions found while diagnosing four consecutive
 * `capture-daily` failures whose only symptom was
 * `analyzerRun.skippedReason: "http_error"`:
 *
 *  1. The repair retry was dead code. `AnalyzerCallError` stores its stable code
 *     on `.reason`, but `callAnalyzer` tested `.code`, which is always
 *     `undefined`. A truncated / non-JSON model answer therefore threw
 *     `parse_failed` immediately instead of getting the one compact retry the
 *     surrounding comment promises.
 *  2. There was no way to prove which model id the configured endpoint accepts
 *     without editing repository secrets, so a retired model id could only be
 *     diagnosed by reading job logs that expire.
 *
 * Zero network: every case injects `fetchImpl`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  AnalyzerCallError,
  callAnalyzer,
  main as analyzeMain,
} from '../scripts/analyze-captures.mjs';

const FIXED_NOW = '2026-12-11T12:00:00.000Z';
const FIXED_NOW_DATE = () => new Date(FIXED_NOW);

function tempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return dir;
}

function okJson(content) {
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) };
}

function captureEnvelope({ requestId = '0442a80c-85a2-4fc1-a0fa-d8697ed42650', ts = '2026-12-11T11:39:35.547Z' } = {}) {
  return {
    requestId,
    ts,
    clientPlatform: 'gemini',
    evalMode: 'active',
    deployment: { commit: 'a7d259b' },
    request: {
      method: 'POST',
      url: '/mcp',
      raw: JSON.stringify({
        jsonrpc: '2.0',
        method: 'tools/call',
        params: { name: 'execute_read', arguments: { code: 'async () => 1' } },
      }),
    },
    response: { status: 200, raw: '{"ok":true}', bytes: 11, durationMs: 10 },
    events: [],
  };
}

const MINIMAL_INPUT = {
  schema: 'analyzer-input.v1',
  date: '2026-12-11-last-90m',
  dataStatus: 'HAS_DATA',
  filters: { platform: '', evalMode: '', lastMinutes: 90, commit: '' },
  requestIndex: [],
  clusters: [],
  samples: [],
  metrics: { requests: 1 },
};

test('repair retry: a truncated first answer is retried once and succeeds', async () => {
  const calls = [];
  const fetchImpl = async (_url, init) => {
    calls.push(JSON.parse(String(init?.body ?? '{}')));
    if (calls.length === 1) return okJson('this is not json, the model rambled');
    return okJson('{"summary":"repaired","issues":[]}');
  };

  const parsed = await callAnalyzer(MINIMAL_INPUT, {
    baseUrl: 'http://fake.local/v1',
    apiKey: 'test-key-not-real',
    model: 'test-model',
    fetchImpl,
  });

  assert.equal(calls.length, 2, 'the repair retry must actually fire');
  assert.equal(parsed.summary, 'repaired');
  // The retry must carry the repair instruction and a smaller token budget.
  const retryMessages = calls[1].messages;
  assert.equal(retryMessages.at(-1).role, 'user');
  assert.match(retryMessages.at(-1).content, /ONLY a compact JSON object/);
  assert.equal(calls[1].max_tokens, 4000);
  assert.equal(calls[0].max_tokens, 7000);
});

test('repair retry: a second unparseable answer still fails as parse_failed', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return okJson('still not json');
  };
  await assert.rejects(
    () => callAnalyzer(MINIMAL_INPUT, {
      baseUrl: 'http://fake.local/v1', apiKey: 'k', model: 'm', fetchImpl,
    }),
    (error) => {
      assert.equal(error instanceof AnalyzerCallError, true);
      assert.equal(error.reason, 'parse_failed');
      return true;
    },
  );
  assert.equal(calls, 2, 'exactly one retry, never an unbounded loop');
});

test('repair retry: an HTTP error is NOT retried (only parse failures are)', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return { ok: false, status: 400, text: async () => '{"error":{"message":"model retired"}}' };
  };
  await assert.rejects(
    () => callAnalyzer(MINIMAL_INPUT, {
      baseUrl: 'http://fake.local/v1', apiKey: 'k', model: 'm', fetchImpl,
    }),
    (error) => {
      assert.equal(error.reason, 'http_error');
      assert.match(error.message, /HTTP 400/);
      return true;
    },
  );
  assert.equal(calls, 1, 'a 400 must not be retried');
});

test('--model overrides ANALYZER_MODEL and the artifact records the model actually used', async () => {
  const dir = tempDir('analyzer-model-override-');
  try {
    const inputDir = join(dir, 'captures');
    mkdirSync(inputDir);
    writeFileSync(join(inputDir, 'one.json'), JSON.stringify(captureEnvelope()));
    const out = join(dir, 'out');
    let seenModel = null;
    const code = await analyzeMain(
      ['--dir', inputDir, '--out', out, '--date', '2026-12-11', '--model', 'cli-override-model'],
      {
        stdout: () => {},
        stderr: () => {},
        env: {
          ANALYZER_BASE_URL: 'http://fake.local/v1',
          ANALYZER_API_KEY: 'test-key-not-real',
          ANALYZER_MODEL: 'secret-model-from-env',
        },
        now: FIXED_NOW_DATE,
        fetchImpl: async (_url, init) => {
          seenModel = JSON.parse(String(init?.body ?? '{}')).model;
          return okJson('{"summary":"ok","issues":[]}');
        },
      },
    );
    assert.equal(code, 0);
    assert.equal(seenModel, 'cli-override-model');
    const artifact = JSON.parse(readFileSync(join(out, 'analyzer-output-2026-12-11.json'), 'utf8'));
    assert.equal(artifact.analyzerRun.llmExecuted, true);
    assert.equal(artifact.analyzerRun.model, 'cli-override-model');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('without --model the ANALYZER_MODEL env is used (there is no built-in default model)', async () => {
  const dir = tempDir('analyzer-model-env-');
  try {
    const inputDir = join(dir, 'captures');
    mkdirSync(inputDir);
    writeFileSync(join(inputDir, 'one.json'), JSON.stringify(captureEnvelope()));
    const out = join(dir, 'out');
    let seenModel = null;
    await analyzeMain(['--dir', inputDir, '--out', out, '--date', '2026-12-11'], {
      stdout: () => {},
      stderr: () => {},
      env: {
        ANALYZER_BASE_URL: 'http://fake.local/v1',
        ANALYZER_API_KEY: 'test-key-not-real',
        ANALYZER_MODEL: 'secret-model-from-env',
      },
      now: FIXED_NOW_DATE,
      fetchImpl: async (_url, init) => {
        seenModel = JSON.parse(String(init?.body ?? '{}')).model;
        return okJson('{"summary":"ok","issues":[]}');
      },
    });
    assert.equal(seenModel, 'secret-model-from-env');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a retired-model 400 keeps llmExecuted=false and records the upstream message', async () => {
  const dir = tempDir('analyzer-model-retired-');
  try {
    const inputDir = join(dir, 'captures');
    mkdirSync(inputDir);
    writeFileSync(join(inputDir, 'one.json'), JSON.stringify(captureEnvelope()));
    const out = join(dir, 'out');
    const code = await analyzeMain(['--dir', inputDir, '--out', out, '--date', '2026-12-11'], {
      stdout: () => {},
      stderr: () => {},
      env: {
        ANALYZER_BASE_URL: 'http://fake.local/v1',
        ANALYZER_API_KEY: 'test-key-not-real',
        ANALYZER_MODEL: 'retired-model',
      },
      now: FIXED_NOW_DATE,
      fetchImpl: async () => ({
        ok: false,
        status: 400,
        text: async () => '{"error":{"message":"Model retired-model isn\'t included in OpenCode Go."}}',
      }),
    });
    assert.equal(code, 1);
    const artifact = JSON.parse(readFileSync(join(out, 'analyzer-output-2026-12-11.json'), 'utf8'));
    assert.equal(artifact.analyzerRun.llmExecuted, false);
    assert.equal(artifact.analyzerRun.skippedReason, 'http_error');
    assert.match(artifact.analyzerRun.errorMessage, /isn't included in OpenCode Go/);
    // A recorded message must never look like a successful run.
    assert.equal(artifact.analyzerRun.model, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ *
 * No built-in default model (2026-12-11: HY4 retired)
 *
 * The old default `hy4-flash-free` is gone from both `callAnalyzer` and
 * `main()`. A missing model must stay an EXPLICIT not_configured degraded run
 * with llmExecuted=false — never a request to the endpoint, and never a silent
 * "green" artifact.
 * ------------------------------------------------------------------ */

test('callAnalyzer refuses to send a request when no model is configured', async () => {
  let fetched = false;
  const saved = process.env.ANALYZER_MODEL;
  delete process.env.ANALYZER_MODEL;
  try {
    await assert.rejects(
      () => callAnalyzer(MINIMAL_INPUT, {
        baseUrl: 'http://fake.local/v1',
        apiKey: 'test-key-not-real',
        fetchImpl: async () => { fetched = true; throw new Error('must not fetch without a model'); },
      }),
      (error) => {
        assert.equal(error instanceof AnalyzerCallError, true);
        assert.equal(error.reason, 'not_configured');
        return true;
      },
    );
    assert.equal(fetched, false, 'no HTTP request may be attempted without a model');
  } finally {
    if (saved !== undefined) process.env.ANALYZER_MODEL = saved;
  }
});

test('analyze: baseUrl+apiKey but NO model is not_configured, exits 1 and never calls the model', async () => {
  const dir = tempDir('analyzer-no-model-');
  try {
    const inputDir = join(dir, 'captures');
    mkdirSync(inputDir);
    writeFileSync(join(inputDir, 'one.json'), JSON.stringify(captureEnvelope()));
    const out = join(dir, 'out');
    const err = [];
    let fetched = false;
    const code = await analyzeMain(['--dir', inputDir, '--out', out, '--date', '2026-12-11'], {
      stdout: () => {},
      stderr: (line) => err.push(String(line)),
      env: {
        ANALYZER_BASE_URL: 'http://fake.local/v1',
        ANALYZER_API_KEY: 'test-key-not-real',
        // ANALYZER_MODEL intentionally absent: there is no built-in default.
      },
      now: FIXED_NOW_DATE,
      fetchImpl: async () => { fetched = true; throw new Error('must not fetch without a model'); },
    });
    assert.equal(code, 1, 'an unconfigured model is a hard degraded run');
    assert.equal(fetched, false);
    const artifact = JSON.parse(readFileSync(join(out, 'analyzer-output-2026-12-11.json'), 'utf8'));
    assert.equal(artifact.analyzerRun.llmExecuted, false);
    assert.equal(artifact.analyzerRun.skippedReason, 'not_configured');
    assert.equal(artifact.analyzerRun.model, null);
    assert.equal(artifact.validated, null);
    // The operator must be told WHICH variable is missing.
    assert.match(err.join('\n'), /ANALYZER_MODEL/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('analyze: a blank ANALYZER_MODEL is treated exactly like a missing one', async () => {
  const dir = tempDir('analyzer-blank-model-');
  try {
    const inputDir = join(dir, 'captures');
    mkdirSync(inputDir);
    writeFileSync(join(inputDir, 'one.json'), JSON.stringify(captureEnvelope()));
    const out = join(dir, 'out');
    let fetched = false;
    const code = await analyzeMain(['--dir', inputDir, '--out', out, '--date', '2026-12-11'], {
      stdout: () => {},
      stderr: () => {},
      env: {
        ANALYZER_BASE_URL: 'http://fake.local/v1',
        ANALYZER_API_KEY: 'test-key-not-real',
        ANALYZER_MODEL: '   ',
      },
      now: FIXED_NOW_DATE,
      fetchImpl: async () => { fetched = true; throw new Error('must not fetch with a blank model'); },
    });
    assert.equal(code, 1);
    assert.equal(fetched, false);
    const artifact = JSON.parse(readFileSync(join(out, 'analyzer-output-2026-12-11.json'), 'utf8'));
    assert.equal(artifact.analyzerRun.skippedReason, 'not_configured');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
