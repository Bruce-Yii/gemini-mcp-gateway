/**
 * Inbound body cap (2026-12-13, owner decision: 1 MiB -> 5 MiB).
 *
 * A legitimate `execute` call can carry large file contents or a multi-file
 * patch. At 1 MiB those were rejected outright with "request body too large".
 * The owner asked for 5 MiB.
 *
 * This is the INBOUND guard only. What keeps the model's context small is the
 * OUTPUT budget (DEFAULT_OUTPUT_BUDGET_CHARS / client profile), which is a
 * separate mechanism and must not be confused with this limit.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const MB = 1024 * 1024;

const readLimitConst = (file, name = 'MAX_BODY_BYTES') => {
  const src = readFileSync(file, 'utf8');
  const m = src.match(new RegExp(`const ${name} = ([^;]+);`));
  assert.ok(m, `${name} not found in ${file}`);
  // Only simple arithmetic literals are used here.
  // eslint-disable-next-line no-new-func
  return { expr: m[1].trim(), value: Function(`"use strict"; return (${m[1]});`)() };
};

test('server JSON-RPC body cap is 5 MiB', () => {
  const { expr, value } = readLimitConst('src/runtime/server.js');
  assert.equal(value, 5 * MB, `expected 5 MiB, got ${expr} = ${value}`);
});

test('OAuth body cap matches the gateway cap', () => {
  const gateway = readLimitConst('src/runtime/server.js').value;
  const oauth = readLimitConst('src/client/oauth.js').value;
  assert.equal(oauth, gateway, 'the two inbound caps must agree');
});

test('the cap is strictly larger than the old 1 MiB (regression guard)', () => {
  const { value } = readLimitConst('src/runtime/server.js');
  assert.ok(value > 1024 * 1024, 'must not regress to the old 1 MiB cap');
  assert.ok(value <= 16 * MB, 'sanity: do not allow an unbounded body');
});

test('raising the inbound cap does not touch the output budget', async () => {
  // The two limits are independent: output budget stays at its documented value.
  const { DEFAULT_OUTPUT_BUDGET_CHARS } = await import('../src/client/client-profile.js');
  assert.equal(DEFAULT_OUTPUT_BUDGET_CHARS, 20000, 'output budget must not change with the inbound cap');
});
