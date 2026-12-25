import test from 'node:test';
import assert from 'node:assert/strict';
import { compareVersions, latestRelease } from '../extension/updates.js';

test('compareVersions orders versions numerically', () => {
  assert.equal(compareVersions('1.0.0', '1.0.0'), 0);
  assert.equal(compareVersions('v1.0.1', '1.0.0'), 1);
  assert.equal(compareVersions('1.0.0', '1.10.0'), -1);
  assert.equal(compareVersions('2.0', '1.9.9'), 1);
  assert.equal(compareVersions('1.2', '1.2.0'), 0);
});

test('latestRelease reads the tag, and returns null when GitHub refuses', async () => {
  const ok = async () => ({ ok: true, json: async () => ({ tag_name: 'v1.1.0' }) });
  assert.deepEqual(await latestRelease(ok), { version: '1.1.0' });
  assert.equal(await latestRelease(async () => ({ ok: false })), null);
});
