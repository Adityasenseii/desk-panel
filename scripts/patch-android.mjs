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
for (const perm of ['android.permission.RECORD_AUDIO', 'android.permission.MODIFY_AUDIO_SETTINGS', 'android.permission.INTERNET', 'android.permission.ACCESS_NETWORK_STATE', 'android.permission.ACCESS_WIFI_STATE', 'android.permission.CHANGE_WIFI_MULTICAST_STATE', 'android.permission.READ_CALENDAR', 'android.permission.WRITE_CALENDAR', 'com.android.alarm.permission.SET_ALARM']) {
  if (!m.includes(perm)) m = m.replace('</manifest>', `    <uses-permission android:name="${perm}" />\n</manifest>`);
}
if (!m.includes('android.speech.RecognitionService')) {
  m = m.replace('</manifest>', '    <queries>\n        <intent>\n            <action android:name="android.speech.RecognitionService" />\n        </intent>\n    </queries>\n</manifest>');
}
// Piper speaks from a process of its own, so a fault in the native voice engine can never close the app.
if (!m.includes('.VoiceService')) {
  m = m.replace('</application>', '        <service android:name=".VoiceService" android:process=":voice" android:exported="false" />\n    </application>');
}
fs.writeFileSync(manifestPath, m);

// 2. MainActivity: immersive full screen and keep the screen on.
const pkgDir = path.join(main, 'java', ...appId.split('.'));
fs.mkdirSync(pkgDir, { recursive: true });
fs.writeFileSync(path.join(pkgDir, 'MainActivity.java'), `package ${appId};

import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import java.io.File;
import java.io.FileOutputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;

public class MainActivity extends BridgeActivity {
    private static boolean crashNotesOn = false;
    private static final long[] reloads = new long[3];

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(WizUdpPlugin.class);
        registerPlugin(DeskSystemPlugin.class);
        registerPlugin(DeskVoicePlugin.class);
        super.onCreate(savedInstanceState);
        // A crash in Java code: keep its stack trace, so Settings › About can show what happened.
        if (!crashNotesOn) {
            crashNotesOn = true;
            final Thread.UncaughtExceptionHandler prev = Thread.getDefaultUncaughtExceptionHandler();
            Thread.setDefaultUncaughtExceptionHandler((t, e) -> {
                StringWriter w = new StringWriter(); e.printStackTrace(new PrintWriter(w));
                note("crash-java.txt", "time=" + System.currentTimeMillis() + "\\nthread=" + t.getName() + "\\n" + w);
                if (prev != null) prev.uncaughtException(t, e);
            });
        }
        // If the WebView's page process dies, Android closes the whole app unless someone handles it.
        // Reload instead; the page puts you back on the screen you were on. Stop after 3 tries in a minute.
        getBridge().addWebViewListener(new WebViewListener() {
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                note("crash-webview.txt", "time=" + System.currentTimeMillis() + "\\n" + (detail != null && detail.didCrash() ? "The page process crashed." : "Android stopped the page process to free memory."));
                long now = System.currentTimeMillis();
                int recent = 0;
                for (long t : reloads) if (now - t < 60000) recent++;
                if (recent >= reloads.length) { finish(); return true; }
                System.arraycopy(reloads, 1, reloads, 0, reloads.length - 1);
                reloads[reloads.length - 1] = now;
                runOnUiThread(() -> recreate());
                return true;
            }
        });
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setBackgroundDrawable(new ColorDrawable(Color.BLACK));
        getWindow().setStatusBarColor(Color.BLACK);
        getWindow().setNavigationBarColor(Color.BLACK);
        // Draw under the camera cut-out on every side, so no strip is left uncovered in landscape.
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            getWindow().getAttributes().layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
        } else if (android.os.Build.VERSION.SDK_INT >= 28) {
            getWindow().getAttributes().layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }
        hideSystemBars();
    }

    @Override
    public void onResume() {
        super.onResume();
        hideSystemBars();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemBars();
    }

    private void note(String name, String text) {
        try (FileOutputStream o = new FileOutputStream(new File(getFilesDir(), name))) { o.write(text.getBytes(StandardCharsets.UTF_8)); } catch (Throwable ignored) {}
    }

    private void hideSystemBars() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().getDecorView().setPadding(0, 0, 0, 0);
        WindowInsetsControllerCompat c = new WindowInsetsControllerCompat(getWindow(), getWindow().getDecorView());
        c.hide(WindowInsetsCompat.Type.systemBars());
        c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
    }
}
`);

// 2b. Local plugins: WiZ bulbs (UDP on the home network); phone calendar, alarms and timers.
for (const f of ['WizUdpPlugin.java', 'DeskSystemPlugin.java', 'DeskVoicePlugin.java', 'VoiceService.java']) {
  fs.writeFileSync(path.join(pkgDir, f), fs.readFileSync(path.join(root, 'scripts/android', f), 'utf8').replace('__PACKAGE__', appId));
}

// 3. Black splash/window background so there is no white flash on launch.
const stylesPath = path.join(main, 'res/values/styles.xml');
if (fs.existsSync(stylesPath)) {
  let s = fs.readFileSync(stylesPath, 'utf8');
  // every theme, not only the launch screen: any uncovered edge then stays black
  s = s.replace(/(<style name="(AppTheme|AppTheme.NoActionBar|AppTheme.NoActionBarLaunch)"[^>]*>)(?![\s\S]{0,80}windowBackground">#000000)/g, '$1\n        <item name="android:windowBackground">#000000</item>');
  fs.writeFileSync(stylesPath, s);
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

// 5. Jarvis's on-phone voice: sherpa-onnx (Piper voices) as a local library, plus the archive
//    reader used to unpack a downloaded voice. Only the 64-bit ARM build is kept (the Mi 10 and
//    every recent phone), which keeps the APK small.
g = fs.readFileSync(gradlePath, 'utf8');
const aar = path.join(root, 'android/app/libs/sherpa-onnx.aar');
if (!fs.existsSync(aar)) {
  fs.mkdirSync(path.dirname(aar), { recursive: true });
  const r = await fetch('https://github.com/k2-fsa/sherpa-onnx/releases/download/v1.13.2/sherpa-onnx-1.13.2.aar');
  if (!r.ok) throw new Error('Could not download sherpa-onnx: ' + r.status);
  fs.writeFileSync(aar, Buffer.from(await r.arrayBuffer()));
}
if (!g.includes('sherpa-onnx.aar')) {
  g += `
android {
    defaultConfig { ndk { abiFilters 'arm64-v8a' } }
    packagingOptions { jniLibs { useLegacyPackaging = true } }
}
dependencies {
    implementation files('libs/sherpa-onnx.aar')
    implementation 'org.apache.commons:commons-compress:1.27.1'
    implementation 'org.jetbrains.kotlin:kotlin-stdlib:2.1.0'
}
`;
  fs.writeFileSync(gradlePath, g);
}

/* The speech engine is native code that reads its settings out of the Java objects we hand it, looking each
   one up by name. A release build renames every name it believes is unused, so by the time the engine asked
   for "noiseScale" or "dataDir" there was nothing by that name left and it stopped the process the moment a
   voice loaded. (Debug builds rename nothing, which is why this only ever happened in the installed app.)
   These rules keep the engine's own names exactly as they are. */
const keepRules = `
# Keep the speech engine's names: its native code looks them up as text (JNI GetFieldID / GetMethodID).
-keep class com.k2fsa.sherpa.onnx.** { *; }
-keepclassmembers class com.k2fsa.sherpa.onnx.** { *; }
-keepnames class com.k2fsa.sherpa.onnx.** { *; }
# The audio callback is handed to the engine as a Kotlin function object and called by the name "invoke".
-keep class kotlin.jvm.functions.** { *; }
-keepclassmembers class * implements kotlin.jvm.functions.Function1 { public *** invoke(***); }
`;
const rulesPath = path.join(root, 'android/app/proguard-rules.pro');
const existingRules = fs.existsSync(rulesPath) ? fs.readFileSync(rulesPath, 'utf8') : '';
if (!existingRules.includes('com.k2fsa.sherpa.onnx')) fs.writeFileSync(rulesPath, existingRules + keepRules);
g = fs.readFileSync(gradlePath, 'utf8');
if (!g.includes('proguard-rules.pro')) {                 // only if the release build does not read them already
  g += `
// deskpanel-proguard
android {
    buildTypes {
        release {
            proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'
        }
    }
}
`;
  fs.writeFileSync(gradlePath, g);
}
console.log('Voice library added.');
