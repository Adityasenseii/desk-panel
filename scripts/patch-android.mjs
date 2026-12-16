// Run after `npx cap add android` or `npx cap sync android`.
// Makes the app behave like a desk panel: full screen, screen kept on, black window,
// plain-HTTP access to devices on the home network, and microphone permission for voice.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const cfg = JSON.parse(fs.readFileSync(path.join(root, 'capacitor.config.json'), 'utf8'));
const appId = cfg.appId;
const main = path.join(root, 'android/app/src/main');

// 1. Manifest: cleartext LAN traffic, mic permission, keep black while launching.
const manifestPath = path.join(main, 'AndroidManifest.xml');
let m = fs.readFileSync(manifestPath, 'utf8');
if (!m.includes('usesCleartextTraffic')) m = m.replace('<application', '<application\n        android:usesCleartextTraffic="true"');
for (const perm of ['android.permission.RECORD_AUDIO', 'android.permission.MODIFY_AUDIO_SETTINGS', 'android.permission.INTERNET', 'android.permission.ACCESS_NETWORK_STATE', 'android.permission.ACCESS_WIFI_STATE', 'android.permission.CHANGE_WIFI_MULTICAST_STATE']) {
  if (!m.includes(perm)) m = m.replace('</manifest>', `    <uses-permission android:name="${perm}" />\n</manifest>`);
}
if (!m.includes('android.speech.RecognitionService')) {
  m = m.replace('</manifest>', '    <queries>\n        <intent>\n            <action android:name="android.speech.RecognitionService" />\n        </intent>\n    </queries>\n</manifest>');
}
fs.writeFileSync(manifestPath, m);

// 2. MainActivity: immersive full screen and keep the screen on.
const pkgDir = path.join(main, 'java', ...appId.split('.'));
fs.mkdirSync(pkgDir, { recursive: true });
fs.writeFileSync(path.join(pkgDir, 'MainActivity.java'), `package ${appId};

import android.os.Bundle;
import android.view.WindowManager;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(WizUdpPlugin.class);
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (android.os.Build.VERSION.SDK_INT >= 28) {
            getWindow().getAttributes().layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }
        hideSystemBars();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemBars();
    }

    private void hideSystemBars() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowInsetsControllerCompat c = new WindowInsetsControllerCompat(getWindow(), getWindow().getDecorView());
        c.hide(WindowInsetsCompat.Type.systemBars());
        c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
    }
}
`);

// 2b. Local plugin for WiZ bulbs (UDP on the home network).
fs.writeFileSync(path.join(pkgDir, 'WizUdpPlugin.java'),
  fs.readFileSync(path.join(root, 'scripts/android/WizUdpPlugin.java'), 'utf8').replace('__PACKAGE__', appId));

// 3. Black splash/window background so there is no white flash on launch.
const stylesPath = path.join(main, 'res/values/styles.xml');
if (fs.existsSync(stylesPath)) {
  let s = fs.readFileSync(stylesPath, 'utf8');
  if (!s.includes('android:windowBackground">#000000')) {
    s = s.replace(/(<style name="AppTheme.NoActionBarLaunch"[^>]*>)/, '$1\n        <item name="android:windowBackground">#000000</item>');
    fs.writeFileSync(stylesPath, s);
  }
}

console.log('Android project patched for desk panel use.');

// 4. Sign every build with the same key in keystore/, so a new APK installs over the old one
//    and your settings are kept.
const gradlePath = path.join(root, 'android/app/build.gradle');
let g = fs.readFileSync(gradlePath, 'utf8');
if (!g.includes('deskpanel.keystore')) {
  g += `
android {
    signingConfigs {
        deskpanel {
            storeFile rootProject.file('../keystore/deskpanel.keystore')
            storePassword 'deskpanel'
            keyAlias 'deskpanel'
            keyPassword 'deskpanel'
        }
    }
    buildTypes {
        debug { signingConfig signingConfigs.deskpanel }
        release { signingConfig signingConfigs.deskpanel }
    }
}
`;
  fs.writeFileSync(gradlePath, g);
}
