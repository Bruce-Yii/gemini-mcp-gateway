/**
 * Gemini connector DCR carve-out (2026-12-10 "not-found" root cause).
 *
 * Gemini's connector always attempts dynamic client registration on first
 * connect. Production runs LOCKED (ALLOWED_CLIENT_ID set), so before this
 * carve-out every Gemini connect died at POST /oauth/register with
 * 403 "dynamic client registration is disabled" — which the client surfaced to
 * the user as a bare "not-found".
 *
 * Contract:
 *  - ALLOW_DCR_FOR_GEMINI=1 + a Google relay redirect + a Google-ish client
 *    => registration succeeds as a public client on the gemini platform.
 *  - The flag OFF (production default until deployed) => still 403.
 *  - ChatGPT/Claude redirects can never ride the Gemini carve-out (and vice
 *    versa); arbitrary hosts stay rejected.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createOAuthHandlers, isGeminiRedirectUri } from '../src/client/oauth.js';

const GOOGLE_RELAY = 'https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-ce343e5b7c9400c06ec055fb';
const CHATGPT_CB = 'https://chatgpt.com/connector_platform_oauth_redirect';
const CLAUDE_CB = 'https://claude.ai/api/mcp/auth_callback';

/** In-memory store matching the real `store.*` surface oauth.js uses. */
function makeStore() {
  const clients = new Map();
  return {
    clients,
    getClient: async (id) => clients.get(id) ?? null,
    saveClient: async (id, record) => { clients.set(id, record); },
    getRefresh: async () => null,
    saveRefresh: async () => {},
    saveCode: async () => {},
    takeCode: async () => null,
    revokeToken: async () => {},
  };
}

function harness({ allowGemini = false, allowChatgpt = false } = {}) {
  const store = makeStore();
  const handlers = createOAuthHandlers(store, {
    baseUrl: () => 'https://gw.test',
    mcpUrl: () => 'https://gw.test/mcp',
    allowedClientId: 'gmc_locked',
    allowedClientSecret: 'secret',
    allowDcrForGemini: allowGemini,
    allowDcrForChatgpt: allowChatgpt,
    allowDcrForClaude: false,
    approvePassphrase: 'pass',
  });
  // `readRawBody` prefers req.body when it is a plain object; providing `body`
  // (and no stream methods) keeps this harness synchronous and deterministic.
  const call = async (handler, body) => {
    const req = {
      method: 'POST',
      url: '/oauth/register',
      headers: { 'content-type': 'application/json' },
      body,
    };
    let status = 0;
    let payload = null;
    const res = {
      statusCode: 0,
      writeHead: (code) => { status = code; },
      setHeader: () => {},
      end: (text) => { try { payload = JSON.parse(String(text)); } catch { payload = String(text); } },
    };
    await handler(req, res);
    return { status: status || res.statusCode, payload };
  };
  return { handlers, call, store };
}

const registration = (redirect, extra = {}) => ({
  client_name: 'Gemini',
  redirect_uris: [redirect],
  token_endpoint_auth_method: 'none',
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
  ...extra,
});

test('isGeminiRedirectUri accepts Google relays only', () => {
  assert.equal(isGeminiRedirectUri(GOOGLE_RELAY), true);
  assert.equal(isGeminiRedirectUri(CHATGPT_CB), false, 'ChatGPT callback is not a Gemini redirect');
  assert.equal(isGeminiRedirectUri(CLAUDE_CB), false, 'Claude callback is not a Gemini redirect');
  assert.equal(isGeminiRedirectUri('https://evil.example/cb'), false, 'arbitrary host must stay rejected');
});

test('flag OFF keeps the legacy 403 (production default before deploy)', async () => {
  const { handlers, call } = harness({ allowGemini: false });
  const out = await call(handlers.register, registration(GOOGLE_RELAY));
  assert.equal(out.status, 403, JSON.stringify(out.payload));
  assert.match(String(out.payload.error_description), /dynamic client registration is disabled/);
});

test('flag ON registers a Gemini public client on the gemini platform', async () => {
  const { handlers, call, store } = harness({ allowGemini: true });
  const out = await call(handlers.register, registration(GOOGLE_RELAY));
  assert.equal(out.status, 200, JSON.stringify(out.payload));
  assert.match(String(out.payload.client_id), /^gmc_/);
  assert.equal(out.payload.token_endpoint_auth_method, 'none', 'Gemini connector is a public client');

  const record = store.clients.get(out.payload.client_id);
  assert.equal(record.platform, 'gemini');
  assert.equal(record.geminiDcr, true);
  assert.equal(record.chatgptDcr, false);
  assert.deepEqual(record.redirectUris, [GOOGLE_RELAY]);
});

test('flag ON still rejects an arbitrary host', async () => {
  const { handlers, call } = harness({ allowGemini: true });
  const out = await call(handlers.register, registration('https://evil.example/cb'));
  // An unrecognised host never qualifies for any carve-out, so it falls through
  // to the generic LOCKED rejection. 403 (not 400) is deliberate: it does not
  // reveal which redirect allowlists exist.
  assert.equal(out.status, 403, JSON.stringify(out.payload));
  assert.match(String(out.payload.error_description), /dynamic client registration is disabled/);
});

test('flag ON cannot register a ChatGPT callback as Gemini', async () => {
  const { handlers, call } = harness({ allowGemini: true });
  const out = await call(handlers.register, registration(CHATGPT_CB));
  assert.notEqual(out.status, 200, `must not register: ${JSON.stringify(out.payload)}`);
});

test('flag ON cannot register a Claude callback as Gemini', async () => {
  const { handlers, call } = harness({ allowGemini: true });
  const out = await call(handlers.register, registration(CLAUDE_CB));
  assert.notEqual(out.status, 200, `must not register: ${JSON.stringify(out.payload)}`);
});

test('Gemini and ChatGPT carve-outs do not interfere', async () => {
  const { handlers, call, store } = harness({ allowGemini: true, allowChatgpt: true });

  const gemini = await call(handlers.register, registration(GOOGLE_RELAY));
  assert.equal(gemini.status, 200, JSON.stringify(gemini.payload));
  const gRecord = store.clients.get(gemini.payload.client_id);
  assert.equal(gRecord.platform, 'gemini');
  assert.equal(gRecord.geminiDcr, true);
  assert.equal(gRecord.chatgptDcr, false);

  const chatgpt = await call(handlers.register, {
    ...registration(CHATGPT_CB),
    client_name: 'ChatGPT',
  });
  assert.equal(chatgpt.status, 200, JSON.stringify(chatgpt.payload));
  const cRecord = store.clients.get(chatgpt.payload.client_id);
  assert.equal(cRecord.platform, 'chatgpt');
  assert.equal(cRecord.chatgptDcr, true);
  assert.notEqual(cRecord.geminiDcr, true, 'a ChatGPT client must not be marked as Gemini DCR');
});
