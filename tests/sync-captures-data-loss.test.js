/**
 * Silent data loss in sync-captures (found 2026-12-10).
 *
 * Two independent bugs made envelopes disappear while the manifest still
 * claimed them as fetched:
 *
 *  1. BOUNDARY MISMATCH — `dayPrefixes()` lists WHOLE UTC days overlapping the
 *     retain window, but the store pruned by an exact `now - retainMinutes`
 *     cutoff. A key from 08:00 on day D-1 was still listed when `now` was
 *     D 20:00 (retain 1440), yet its envelope had already been dropped. The key
 *     stayed in the manifest, so `planSync` never re-fetched it: the data was
 *     lost forever. Real symptom: manifest 195 keys vs store 83 rows.
 *
 *  2. ARRAY ENVELOPES — `readEnvelope(key)` may resolve to an ARRAY of
 *     envelopes. `fetched.push(...rows)` stored the array itself as one row,
 *     collapsing N envelopes into 1.
 *
 * These tests pin both: every listed key must keep its envelope, and array
 * payloads must be flattened.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { syncCaptures, dayPrefixes, decodeStore } from '../scripts/sync-captures.mjs';

const envelope = (requestId, ts) => ({ requestId, ts, request: { method: 'POST' }, response: { status: 200 } });

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'sync-loss-'));
}

test('an envelope inside a listed day survives even when it is older than the rolling cutoff', async () => {
  const dir = tempDir();
  try {
    // now = day D at 20:00 UTC, retain = 1440 min (24h) => dayPrefixes lists
    // D-1 and D. The rolling cutoff would be D-1 20:00, so an envelope from
    // D-1 08:00 is OUTSIDE the rolling window but INSIDE the listed days.
    const now = new Date('2026-12-10T20:00:00.000Z');
    const listed = dayPrefixes(1440, now);
    assert.deepEqual(listed, ['2026-12-09', '2026-12-10']);

    const early = envelope('early-0800', '2026-12-09T08:00:00.000Z');
    const late = envelope('late-1900', '2026-12-09T19:00:00.000Z');
    const today = envelope('today', '2026-12-10T19:00:00.000Z');

    const keys = [
      'capture/2026-12-09/early-0800.json.gz',
      'capture/2026-12-09/late-1900.json.gz',
      'capture/2026-12-10/today.json.gz',
    ];
    const byKey = {
      'capture/2026-12-09/early-0800.json.gz': early,
      'capture/2026-12-09/late-1900.json.gz': late,
      'capture/2026-12-10/today.json.gz': today,
    };

    const result = await syncCaptures({
      dir,
      retainMinutes: 1440,
      now,
      listKeys: async (prefix) => keys.filter((key) => key.startsWith(prefix)),
      readEnvelope: async (key) => byKey[key],
    });

    assert.equal(result.fetchedEnvelopes, 3);
    assert.equal(result.storedEnvelopes, 3, 'all three envelopes must be kept');

    const stored = decodeStore(readFileSync(join(dir, 'envelopes.ndjson'), 'utf8'));
    const ids = stored.map((row) => row.requestId).sort();
    assert.deepEqual(ids, ['early-0800', 'late-1900', 'today']);

    // The critical invariant: every key the manifest claims is still in the store.
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    for (const key of manifest.keys) {
      const id = key.split('/').pop().replace('.json.gz', '');
      assert.ok(ids.includes(id), `manifest key ${key} has no envelope in the store`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a second run does not lose envelopes that are still listed', async () => {
  const dir = tempDir();
  try {
    const now = new Date('2026-12-10T20:00:00.000Z');
    const keys = ['capture/2026-12-09/a.json.gz', 'capture/2026-12-10/b.json.gz'];
    const byKey = {
      'capture/2026-12-09/a.json.gz': envelope('a', '2026-12-09T08:00:00.000Z'),
      'capture/2026-12-10/b.json.gz': envelope('b', '2026-12-10T19:00:00.000Z'),
    };
    const opts = {
      dir,
      retainMinutes: 1440,
      now,
      listKeys: async (prefix) => keys.filter((key) => key.startsWith(prefix)),
      readEnvelope: async (key) => byKey[key],
    };

    await syncCaptures(opts);
    const second = await syncCaptures(opts);
    assert.equal(second.newKeys, 0, 'nothing new to fetch');
    assert.equal(second.storedEnvelopes, 2, 'existing envelopes must survive a no-op run');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a key holding an ARRAY of envelopes is flattened, not collapsed', async () => {
  const dir = tempDir();
  try {
    const now = new Date('2026-12-10T20:00:00.000Z');
    const key = 'capture/2026-12-10/multi.json.gz';
    const rows = [
      envelope('m1', '2026-12-10T10:00:00.000Z'),
      envelope('m2', '2026-12-10T11:00:00.000Z'),
      envelope('m3', '2026-12-10T12:00:00.000Z'),
    ];

    const result = await syncCaptures({
      dir,
      retainMinutes: 1440,
      now,
      listKeys: async (prefix) => (key.startsWith(prefix) ? [key] : []),
      readEnvelope: async () => rows, // one key -> three envelopes
    });

    assert.equal(result.storedEnvelopes, 3, 'all three envelopes from the array must be stored');
    const stored = decodeStore(readFileSync(join(dir, 'envelopes.ndjson'), 'utf8'));
    assert.deepEqual(stored.map((row) => row.requestId).sort(), ['m1', 'm2', 'm3']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('envelopes older than the earliest listed day are still pruned', async () => {
  const dir = tempDir();
  try {
    const now = new Date('2026-12-10T20:00:00.000Z');
    const keys = ['capture/2026-12-05/old.json.gz', 'capture/2026-12-10/new.json.gz'];
    const byKey = {
      'capture/2026-12-05/old.json.gz': envelope('old', '2026-12-05T10:00:00.000Z'),
      'capture/2026-12-10/new.json.gz': envelope('new', '2026-12-10T10:00:00.000Z'),
    };
    // Only day D is listed (retain 0), so the D-5 envelope must not be stored.
    const result = await syncCaptures({
      dir,
      retainMinutes: 0,
      now,
      listKeys: async (prefix) => keys.filter((key) => key.startsWith(prefix)),
      readEnvelope: async (key) => byKey[key],
    });

    const stored = decodeStore(readFileSync(join(dir, 'envelopes.ndjson'), 'utf8'));
    assert.deepEqual(stored.map((row) => row.requestId), ['new']);
    assert.equal(result.storedEnvelopes, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
