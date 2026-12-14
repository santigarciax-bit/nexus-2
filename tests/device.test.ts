import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dataUrlFile, deviceOs, isMobileOs, vaultName } from '../src/device.ts';

const UA = {
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  android: 'Mozilla/5.0 (Linux; Android 15; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0 Mobile Safari/537.36',
  linux: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)',
};

test('each system is recognised, and a touch screen alone does not make a computer a phone', () => {
  assert.equal(deviceOs(UA.windows, 0), 'windows');
  assert.equal(deviceOs(UA.windows, 10), 'windows');
  assert.equal(deviceOs(UA.mac, 0), 'macos');
  assert.equal(deviceOs(UA.iphone, 5), 'ios');
  assert.equal(deviceOs(UA.android, 5), 'android');
  assert.equal(deviceOs(UA.linux, 0), 'linux');
});

test('an iPad that calls itself a Mac is still an iPad', () => {
  assert.equal(deviceOs(UA.mac, 5), 'ios');
});

test('only iOS and Android are treated as phones and tablets', () => {
  assert.deepEqual((['windows', 'macos', 'linux', 'ios', 'android'] as const).filter(isMobileOs), ['ios', 'android']);
});

test('the place keys are kept is named for the device in hand', () => {
  assert.equal(vaultName('windows'), 'Windows Credential Manager');
  assert.equal(vaultName('macos'), 'the macOS Keychain');
  assert.equal(vaultName('ios'), 'the device Keychain');
  assert.equal(vaultName('android'), 'this app\'s private storage');
  assert.equal(vaultName('linux'), 'your system\'s keyring');
});

test('a picture keeps its type and bytes on the way to the share sheet', async () => {
  const file = dataUrlFile('data:image/png;base64,AAEC', 'nexus-1.png');
  assert.equal(file.name, 'nexus-1.png');
  assert.equal(file.type, 'image/png');
  assert.deepEqual([...new Uint8Array(await file.arrayBuffer())], [0, 1, 2]);
});
