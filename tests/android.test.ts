import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dataRules, patchManifest } from '../scripts/patch-android.mjs';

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
  assert.match(out, /<application\s+android:allowBackup="false"\s/);
  assert.equal(patchManifest(out), out, 'running it twice changes nothing');
  assert.match(patchManifest(generated.replace('<application', '<application android:allowBackup="true"')), /android:allowBackup="false"/);
  assert.throws(() => patchManifest('<manifest/>'), /application/);
});

// allowBackup="false" alone does not stop Android 12+ copying app data to a new phone.
test('chats and keys are not copied by cloud backup or by a phone-to-phone transfer', () => {
  const out = patchManifest(generated);
  assert.match(out, /android:dataExtractionRules="@xml\/nexus_data_rules"/);
  assert.equal(out.match(/dataExtractionRules=/g)?.length, 1);
  for (const section of ['cloud-backup', 'device-transfer']) {
    const inside = dataRules.match(new RegExp(`<${section}>([\\s\\S]*?)</${section}>`))?.[1] ?? '';
    for (const domain of ['root', 'file', 'database', 'sharedpref', 'external']) {
      assert.match(inside, new RegExp(`<exclude domain="${domain}" path="\\." />`), `${section} still copies ${domain}`);
    }
  }
});
