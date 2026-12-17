/**
 * Static API key for non-OAuth MCP clients (2026-12-18).
 *
 * DSH is a local agent host that just wants a header. Rather than driving the
 * whole OAuth browser flow for it, `GATEWAY_API_KEY` adds a second explicit way
 * into /mcp:
 *
 *   Authorization: Bearer <GATEWAY_API_KEY>
 *
 * Contract pinned here:
 *  - OFF unless GATEWAY_API_KEY is set (a missing env var must never open /mcp);
 *  - a real OAuth token always wins (the key is only checked on a store miss);
 *  - constant-time compare, and no token record is created for the key;
 *  - a wrong key is still 401 with the normal challenge.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync('src/runtime/vercel-app.js', 'utf8');

test('the static key path is gated on GATEWAY_API_KEY being set', () => {
  assert.match(src, /GATEWAY_API_KEY/, 'must read GATEWAY_API_KEY');
  assert.match(src, /if \(staticKey && timingSafeEqualStr\(token, staticKey\)\)/, 'empty key must not authenticate');
});

test('the static key is only checked after the token-store miss', () => {
  // Compare the CODE read of the env var against the record-miss guard, not the
  // first textual mention (a comment above the block mentions it earlier).
  const recordMiss = src.indexOf('if (!record) {');
  const keyRead = src.indexOf("(options.env ?? process.env).GATEWAY_API_KEY");
  assert.ok(recordMiss > 0, 'record-miss guard must exist');
  assert.ok(keyRead > 0, 'the env read must exist in code');
  assert.ok(keyRead > recordMiss, 'a real OAuth token must win over the static key');
});

test('the compare is constant-time and length-safe', () => {
  assert.match(src, /function timingSafeEqualStr\(a, b\)/, 'helper must exist');
  assert.match(src, /diff \|= x\[i\] \^ y\[i\]/, 'must OR every byte, no early exit');
  assert.match(src, /if \(x\.length !== y\.length\) return false/, 'length mismatch must fail');
});

test('a wrong static key still produces the standard 401 challenge', () => {
  const keyIdx = src.indexOf("(options.env ?? process.env).GATEWAY_API_KEY");
  const block = src.slice(keyIdx, keyIdx + 700);
  assert.match(block, /return unauthorized\(res, metadataUrl, 'invalid_token'\)/);
});

test('the static key never fabricates an OAuth clientId', () => {
  const idx = src.indexOf('__gatewayStaticKey');
  const block = src.slice(Math.max(0, idx - 200), idx + 400);
  assert.equal(/req\.__gatewayOAuthClientId\s*=/.test(block), false, 'must not set an OAuth clientId');
});
