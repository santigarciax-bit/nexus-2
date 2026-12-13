import { test } from 'node:test';
import assert from 'node:assert/strict';
import { patchManifest } from '../scripts/patch-android.mjs';

// The shape of the manifest Tauri generates.
const generated = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <uses-permission android:name="android.permission.INTERNET" />

    <application
        android:icon="@mipmap/ic_launcher"
        android:label="@string/app_name">
        <activity android:name=".MainActivity" android:exported="true" />
    </application>
</manifest>
`;

test('the Android app may ask for the microphone and keeps its data out of cloud backups', () => {
  const out = patchManifest(generated);
  assert.match(out, /android\.permission\.RECORD_AUDIO/);
  assert.match(out, /android\.permission\.MODIFY_AUDIO_SETTINGS/);
  assert.match(out, /<application\s+android:allowBackup="false"\s+android:icon/);
  assert.equal(patchManifest(out), out, 'running it twice changes nothing');
  assert.match(patchManifest(generated.replace('<application', '<application android:allowBackup="true"')), /android:allowBackup="false"/);
  assert.throws(() => patchManifest('<manifest/>'), /application/);
});
