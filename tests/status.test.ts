import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addressNote, systemStatus } from '../src/status.ts';

test('Basic mode does not ask for keys', () => {
  assert.deepEqual(systemStatus('basic', true, 0), { ready: true, pill: 'Basic mode · signed in', core: 'Online' });
  assert.deepEqual(systemStatus('basic', false, 0), { ready: false, pill: 'Basic mode · sign in needed', core: 'Sign in needed' });
  assert.deepEqual(systemStatus('basic', null, 0), { ready: false, pill: 'Basic mode', core: 'Checking…' });
});

test('Advanced mode counts providers and is not ready with none', () => {
  assert.deepEqual(systemStatus('advanced', null, 0), { ready: false, pill: 'No providers connected', core: 'Needs a key' });
  assert.deepEqual(systemStatus('advanced', null, 1), { ready: true, pill: '1 provider connected', core: 'Online' });
  assert.deepEqual(systemStatus('advanced', null, 2), { ready: true, pill: '2 providers connected', core: 'Online' });
});

test('saving an address says when its old key was removed', () => {
  assert.equal(addressNote('Cloud 3 URL', false), 'Cloud 3 URL saved.');
  assert.equal(addressNote('Cloud 3 URL', true), 'Cloud 3 URL saved. It points to another site, so its old key was removed: paste the key for the new one.');
});
