import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { PNG_SIZES } from './pwa-sizes.ts';

const manifest = JSON.parse(readFileSync('public-web/manifest.webmanifest', 'utf8'));

test('the web app can be installed: a 192 and a 512 icon exist next to the manifest', () => {
  for (const size of ['192x192', '512x512']) {
    const icon = manifest.icons.find((i: { sizes: string; purpose: string }) => i.sizes === size && i.purpose.includes('any'));
    assert.ok(icon, `no ${size} icon in the manifest`);
    assert.ok(!icon.src.startsWith('..'), 'icons must live inside the app folder that gets published');
    assert.ok(existsSync('public-web/' + icon.src), `${icon.src} is missing`);
    assert.deepEqual(PNG_SIZES('public-web/' + icon.src), size.split('x').map(Number));
  }
});

test('the manifest opens full screen inside its own folder, with a maskable icon for Android', () => {
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.start_url.startsWith(manifest.scope));
  assert.ok(manifest.icons.some((i: { purpose: string }) => i.purpose === 'maskable'));
});

test('tablets can turn the app any way: the manifest does not lock it to portrait', () => {
  assert.equal(manifest.orientation, 'any');
});

test('the small controls get 44 px touch targets on phones and tablets', () => {
  const css = readFileSync('src/style.css', 'utf8');
  for (const rule of ['html.mobile .menu-btn', 'html.mobile .prompt-box button', 'html.mobile .suggestions button'])
    assert.ok(css.includes(rule), `${rule} has no touch-size rule`);
  assert.ok(css.includes('min-height:44px'));
});
