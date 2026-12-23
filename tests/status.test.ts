import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addressNote, STATUS } from '../src/status.ts';

test('the dashboard says Atom is ready: there is no key or mode to set up', () => {
  assert.deepEqual(STATUS, { ready: true, pill: 'Atom 1 · Ready', core: 'Online' });
});

test('saving an address says when its old key was removed', () => {
  assert.equal(addressNote('Cloud 3 URL', false), 'Cloud 3 URL saved.');
  assert.equal(addressNote('Cloud 3 URL', true), 'Cloud 3 URL saved. It points to another site, so its old key was removed: paste the key for the new one.');
});
