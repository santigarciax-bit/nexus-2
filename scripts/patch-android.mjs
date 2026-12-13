// Run after `tauri android init`: node scripts/patch-android.mjs src-tauri/gen/android
// Changes the two things Tauri's generated Android project does not set up for this app.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Lets voice mode use the microphone, and keeps chats and keys out of Android's cloud backup. */
export function patchManifest(xml) {
  if (!/<application\b/.test(xml)) throw new Error('No <application> in the Android manifest');
  const permissions = ['RECORD_AUDIO', 'MODIFY_AUDIO_SETTINGS']
    .filter(name => !xml.includes(`android.permission.${name}"`))
    .map(name => `<uses-permission android:name="android.permission.${name}" />\n    `)
    .join('');
  const out = xml.replace(/\s+android:allowBackup="[^"]*"/, '').replace(/<application\b/, `${permissions}<application`);
  return out.replace(/<application\b/, '<application\n        android:allowBackup="false"');
}

// Android draws apps under the status bar; this keeps the page between the bars and above the keyboard.
const activity = packageLine => `${packageLine}

import android.graphics.Color
import android.os.Bundle
import android.view.View
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    // The app is dark, so the clock and battery icons must be light.
    enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
    super.onCreate(savedInstanceState)
    val content = findViewById<View>(android.R.id.content)
    content.setBackgroundColor(Color.parseColor("#080b12"))
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val taken = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
      )
      view.setPadding(taken.left, taken.top, taken.right, taken.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }
}
`;

function findActivity(folder) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    const found = entry.isDirectory() ? findActivity(path) : entry.name === 'MainActivity.kt' ? path : null;
    if (found) return found;
  }
  return null;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const main = join(process.argv[2], 'app/src/main');
  const manifest = join(main, 'AndroidManifest.xml');
  writeFileSync(manifest, patchManifest(readFileSync(manifest, 'utf8')));
  const file = findActivity(join(main, 'java'));
  if (!file) throw new Error('MainActivity.kt not found');
  const packageLine = readFileSync(file, 'utf8').match(/^package .+$/m)[0];
  writeFileSync(file, activity(packageLine));
  console.log(`Patched ${manifest} and ${file}`);
}
