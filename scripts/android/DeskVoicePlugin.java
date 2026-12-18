package __PACKAGE__;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Message;
import android.os.Messenger;
import android.os.RemoteException;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.apache.commons.compress.archivers.tar.TarArchiveEntry;
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream;
import org.apache.commons.compress.compressors.bzip2.BZip2CompressorInputStream;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Jarvis's voice on the phone.
 *  - Piper voices are downloaded here, and spoken by VoiceService, which runs in a separate process so a fault
 *    in the native voice engine can never close the panel. If that process dies, every waiting call is
 *    rejected with the code VOICE_CRASHED and the web layer falls back to another voice.
 *  - The phone's own text-to-speech is the last fallback.
 */
@CapacitorPlugin(name = "DeskVoice")
public class DeskVoicePlugin extends Plugin {
    private static final String MODELS = "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/";
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private volatile String downloading = "";
    private volatile int downloadPct = 0;

    private File voicesDir() { File d = new File(getContext().getFilesDir(), "piper"); d.mkdirs(); return d; }
    private File voiceDir(String name) { return new File(voicesDir(), name); }
    private boolean installed(String name) { return name.matches("[A-Za-z0-9_\\-]+") && new File(voiceDir(name), "ok").exists(); }

    /* ---------- The voice process ---------- */

    private volatile Messenger service;
    private boolean binding = false;
    private final List<Runnable> waiting = new ArrayList<>();
    private final Map<Integer, PluginCall> pending = new ConcurrentHashMap<>();
    private final AtomicInteger ids = new AtomicInteger(1);
    private volatile int crashes = 0;
    private volatile long lastCrash = 0;
    private final Handler main = new Handler(Looper.getMainLooper());

    private final Messenger replies = new Messenger(new Handler(Looper.getMainLooper(), m -> {
        PluginCall c = pending.remove(m.arg1);
        if (c == null) return true;
        if (m.what == VoiceService.MSG_DONE) { JSObject r = new JSObject(); r.put("interrupted", m.arg2 == 1); c.resolve(r); }
        else { Bundle b = m.getData(); c.reject(b != null ? b.getString("error", "Voice error") : "Voice error"); }
        return true;
    }));

    private final ServiceConnection conn = new ServiceConnection() {
        @Override public void onServiceConnected(ComponentName n, IBinder b) {
            service = new Messenger(b);
            List<Runnable> run;
            synchronized (waiting) { binding = false; run = new ArrayList<>(waiting); waiting.clear(); }
            for (Runnable r : run) r.run();
        }
        @Override public void onServiceDisconnected(ComponentName n) { died(); }
        @Override public void onBindingDied(ComponentName n) { died(); try { getContext().unbindService(this); } catch (Throwable ignored) {} }
    };

    /* The voice process stopped while it was in use: reject what was waiting, so nothing hangs, and count it. */
    private void died() {
        service = null;
        synchronized (waiting) { binding = false; waiting.clear(); }
        crashes++; lastCrash = System.currentTimeMillis();
        for (Integer k : new ArrayList<>(pending.keySet())) {
            PluginCall c = pending.remove(k);
            if (c != null) c.reject("The voice engine stopped unexpectedly.", "VOICE_CRASHED");
        }
        /* Also told to the page directly: a crash while loading in the background has nothing waiting on it,
           and the panel still needs to know not to keep trying. */
        JSObject e = new JSObject(); e.put("crashes", crashes);
        notifyListeners("crashed", e);
    }

    /* Runs `then` once the voice process is connected, starting it if needed. If it cannot start, or does not
       come up within 8 seconds, `onFail` runs instead, exactly once. */
    private void withService(Runnable then, Runnable onFail) {
        if (service != null) { then.run(); return; }
        boolean start;
        synchronized (waiting) { waiting.add(then); start = !binding; binding = true; }
        if (start) {
            try {
                boolean ok = getContext().bindService(new Intent(getContext(), VoiceService.class), conn, Context.BIND_AUTO_CREATE | Context.BIND_IMPORTANT);
                if (!ok) throw new Exception("Could not start the voice engine");
            } catch (Throwable e) {
                synchronized (waiting) { binding = false; waiting.clear(); }
                if (onFail != null) onFail.run();
                return;
            }
        }
        main.postDelayed(() -> {
            boolean stuck;
            synchronized (waiting) { stuck = waiting.remove(then); if (waiting.isEmpty()) binding = false; }
            if (stuck && onFail != null) onFail.run();
        }, 8000);
    }

    private void sendToService(int what, int id, Bundle data) {
        Messenger s = service;
        if (s == null) return;
        Message m = Message.obtain(null, what, id, 0);
        if (data != null) m.setData(data);
        m.replyTo = replies;
        try { s.send(m); } catch (RemoteException e) { died(); }
    }

    /* ---------- Piper voices ---------- */

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        JSArray list = new JSArray();
        File[] fs = voicesDir().listFiles();
        if (fs != null) for (File f : fs) if (new File(f, "ok").exists()) list.put(f.getName());
        r.put("installed", list);
        r.put("downloading", downloading);
        r.put("progress", downloadPct);
        r.put("crashes", crashes);
        r.put("lastCrash", lastCrash);
        r.put("isolated", true);
        call.resolve(r);
    }

    @PluginMethod
    public void install(PluginCall call) {
        final String name = call.getString("name", "");
        if (!name.matches("[A-Za-z0-9_\\-]+")) { call.reject("Unknown voice"); return; }
        if (installed(name)) { call.resolve(); return; }
        if (!downloading.isEmpty()) { call.reject("Another voice is downloading"); return; }
        call.setKeepAlive(true);
        downloading = name; downloadPct = 0;
        io.execute(() -> {
            File dir = voiceDir(name);
            try {
                deleteAll(dir); dir.mkdirs();
                HttpURLConnection c = (HttpURLConnection) new URL(MODELS + name + ".tar.bz2").openConnection();
                c.setInstanceFollowRedirects(true);
                c.setConnectTimeout(20000); c.setReadTimeout(60000);
                int code = c.getResponseCode();
                if (code / 100 != 2) throw new Exception("Download failed (" + code + ")");
                final long total = c.getContentLengthLong();
                CountingStream counting = new CountingStream(new BufferedInputStream(c.getInputStream(), 1 << 16), n -> {
                    int p = total > 0 ? (int) (n * 100 / total) : 0;
                    if (p != downloadPct) { downloadPct = p; JSObject e = new JSObject(); e.put("name", name); e.put("progress", p); notifyListeners("progress", e); }
                });
                try (TarArchiveInputStream tar = new TarArchiveInputStream(new BZip2CompressorInputStream(counting))) {
                    TarArchiveEntry en;
                    byte[] buf = new byte[1 << 16];
                    String canon = dir.getCanonicalPath() + File.separator;
                    while ((en = tar.getNextEntry()) != null) {
                        String p = en.getName();
                        int slash = p.indexOf('/');
                        if (slash >= 0) p = p.substring(slash + 1);     // drop the top folder of the archive
                        if (p.isEmpty() || en.isSymbolicLink() || en.isLink()) continue;
                        File out = new File(dir, p);
                        if (!out.getCanonicalPath().startsWith(canon)) continue;
                        if (en.isDirectory()) { out.mkdirs(); continue; }
                        out.getParentFile().mkdirs();
                        try (OutputStream o = new FileOutputStream(out)) { int n; while ((n = tar.read(buf)) > 0) o.write(buf, 0, n); }
                    }
                }
                File onnx = null; File[] fs = dir.listFiles();
                if (fs != null) for (File f : fs) if (f.getName().endsWith(".onnx")) onnx = f;
                if (onnx == null || onnx.length() < 1_000_000) throw new Exception("The voice archive had no model");
                if (!new File(dir, "tokens.txt").isFile() || !new File(dir, "espeak-ng-data/phontab").isFile()) throw new Exception("The voice archive was incomplete");
                new File(dir, "ok").createNewFile();
                downloading = ""; call.resolve();
            } catch (Throwable e) {
                deleteAll(dir); downloading = "";
                call.reject(e.getMessage() == null ? "Download failed" : e.getMessage());
            }
            getBridge().releaseCall(call);
        });
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String name = call.getString("name", "");
        if (!name.matches("[A-Za-z0-9_\\-]+")) { call.reject("Unknown voice"); return; }
        sendToService(VoiceService.MSG_RELEASE, 0, null);
        io.execute(() -> { deleteAll(voiceDir(name)); call.resolve(); });
    }

    @PluginMethod
    public void preload(PluginCall call) {
        String name = call.getString("name", "");
        if (!installed(name)) { call.resolve(); return; }
        Bundle b = new Bundle(); b.putString("dir", voiceDir(name).getAbsolutePath());
        withService(() -> sendToService(VoiceService.MSG_PRELOAD, 0, b), null);
        call.resolve();
    }

    /* ---------- Speaking ---------- */

    @PluginMethod
    public void speak(PluginCall call) {
        final String text = call.getString("text", "");
        final String engine = call.getString("engine", "piper");
        final float rate = call.getFloat("rate", 1.0f);
        if (text.trim().isEmpty()) { call.resolve(); return; }
        stopSystem();
        if ("system".equals(engine)) { speakSystem(call, text, call.getString("voice", null), call.getString("ttsEngine", null), rate); return; }
        final String name = call.getString("voice", "");
        if (!installed(name)) { call.reject("That voice is not downloaded."); return; }
        final int id = ids.getAndIncrement();
        final Bundle b = new Bundle();
        b.putString("text", text); b.putString("dir", voiceDir(name).getAbsolutePath()); b.putFloat("rate", rate);
        pending.put(id, call);
        withService(() -> sendToService(VoiceService.MSG_SPEAK, id, b), () -> {
            PluginCall c = pending.remove(id);
            if (c != null) c.reject("The voice engine did not start.", "VOICE_CRASHED");
        });
        main.postDelayed(() -> {   // never wait forever, whatever happens in the engine
            PluginCall c = pending.remove(id);
            if (c != null) { sendToService(VoiceService.MSG_STOP, 0, null); JSObject r = new JSObject(); r.put("interrupted", true); r.put("timeout", true); c.resolve(r); }
        }, Math.min(120000, 15000 + text.length() * 150L));
    }

    @PluginMethod
    public void stop(PluginCall call) {
        sendToService(VoiceService.MSG_STOP, 0, null);
        stopSystem();
        call.resolve();
    }

    /* ---------- The phone's own text-to-speech ----------
       One engine at a time. Callers that arrive while it starts wait in a queue, and a late answer from an
       engine that was already replaced is ignored, so a quick second tap can never use a half-started engine. */

    private TextToSpeech tts;
    private String ttsEngine = null;
    private boolean ttsReady = false;
    private int ttsGen = 0;
    private final List<Ready> ttsWaiting = new ArrayList<>();
    private final AtomicInteger utter = new AtomicInteger();

    private void stopSystem() { try { if (tts != null && ttsReady) tts.stop(); } catch (Throwable ignored) {} }

    private void speakSystem(PluginCall call, String text, String voice, String engine, float rate) {
        ensureTts(engine, ok -> {
            if (!ok) { call.reject("The phone's text-to-speech is not available"); return; }
            try {
                if (voice != null && !voice.isEmpty()) {
                    try { for (Voice v : tts.getVoices()) if (v.getName().equals(voice)) { tts.setVoice(v); break; } } catch (Throwable ignored) {}
                } else tts.setLanguage(new Locale("en", "IN"));
                tts.setSpeechRate(rate > 0.3f && rate < 3f ? rate : 1.0f);
                final String id = "u" + utter.incrementAndGet();
                final boolean[] done = {false};
                tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    private void end(boolean interrupted) {
                        synchronized (done) { if (done[0]) return; done[0] = true; }
                        JSObject r = new JSObject(); r.put("interrupted", interrupted); call.resolve(r);
                    }
                    @Override public void onStart(String u) {}
                    @Override public void onDone(String u) { if (id.equals(u)) end(false); }
                    @Override public void onError(String u) { if (id.equals(u)) end(false); }
                    @Override public void onStop(String u, boolean interrupted) { if (id.equals(u)) end(true); }
                });
                Bundle b = new Bundle();
                b.putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, android.media.AudioManager.STREAM_MUSIC);
                if (tts.speak(text, TextToSpeech.QUEUE_FLUSH, b, id) != TextToSpeech.SUCCESS) call.resolve();
            } catch (Throwable e) {
                call.reject("The phone's text-to-speech failed: " + e.getMessage());
            }
        });
    }

    private interface Ready { void run(boolean ok); }
    private synchronized void ensureTts(String engine, Ready then) {
        String want = (engine == null || engine.isEmpty()) ? null : engine;
        boolean same = want == null ? ttsEngine == null : want.equals(ttsEngine);
        if (tts != null && same) {
            if (ttsReady) { then.run(true); return; }
            ttsWaiting.add(then); return;                       // still starting: wait for it
        }
        if (tts != null) { try { tts.shutdown(); } catch (Throwable ignored) {} }
        for (Ready r : new ArrayList<>(ttsWaiting)) r.run(false);
        ttsWaiting.clear();
        ttsReady = false; ttsEngine = want; ttsWaiting.add(then);
        final int gen = ++ttsGen;
        TextToSpeech.OnInitListener l = status -> {
            List<Ready> run;
            synchronized (DeskVoicePlugin.this) {
                if (gen != ttsGen) return;                         // an engine that was replaced: ignore it
                ttsReady = status == TextToSpeech.SUCCESS;
                run = new ArrayList<>(ttsWaiting); ttsWaiting.clear();
            }
            for (Ready r : run) { try { r.run(ttsReady); } catch (Throwable ignored) {} }
        };
        try { tts = want == null ? new TextToSpeech(getContext(), l) : new TextToSpeech(getContext(), l, want); }
        catch (Throwable e) { tts = null; ttsEngine = null; List<Ready> run = new ArrayList<>(ttsWaiting); ttsWaiting.clear(); for (Ready r : run) r.run(false); }
    }

    @PluginMethod
    public void engines(PluginCall call) {
        ensureTts(ttsEngine, ok -> {
            JSObject r = new JSObject();
            JSArray es = new JSArray(), vs = new JSArray();
            try {
                if (ok) {
                    for (TextToSpeech.EngineInfo e : tts.getEngines()) { JSObject o = new JSObject(); o.put("name", e.name); o.put("label", e.label); es.put(o); }
                    try {
                        for (Voice v : tts.getVoices()) {
                            if (!v.getLocale().getLanguage().equals("en")) continue;
                            JSObject o = new JSObject(); o.put("name", v.getName()); o.put("locale", v.getLocale().toString()); o.put("network", v.isNetworkConnectionRequired()); vs.put(o);
                        }
                    } catch (Throwable ignored) {}
                    r.put("default", tts.getDefaultEngine());
                }
            } catch (Throwable ignored) {}
            r.put("engines", es); r.put("voices", vs);
            call.resolve(r);
        });
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        try {
            Intent i = new Intent("com.android.settings.TTS_SETTINGS");
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Throwable e) { call.reject("Could not open the settings"); }
    }

    /* ---------- helpers ---------- */

    private static void deleteAll(File f) {
        if (f == null || !f.exists()) return;
        File[] fs = f.listFiles();
        if (fs != null) for (File c : fs) deleteAll(c);
        f.delete();
    }

    private interface Progress { void at(long n); }
    private static class CountingStream extends InputStream {
        private final InputStream in; private final Progress p; private long n = 0, last = 0;
        CountingStream(InputStream in, Progress p) { this.in = in; this.p = p; }
        private void tick() { if (n - last > 512 * 1024) { last = n; p.at(n); } }
        @Override public int read() throws java.io.IOException { int b = in.read(); if (b >= 0) { n++; tick(); } return b; }
        @Override public int read(byte[] b, int o, int l) throws java.io.IOException { int r = in.read(b, o, l); if (r > 0) { n += r; tick(); } return r; }
        @Override public void close() throws java.io.IOException { in.close(); }
    }

    @Override
    protected void handleOnDestroy() {
        sendToService(VoiceService.MSG_STOP, 0, null);
        try { if (service != null || binding) getContext().unbindService(conn); } catch (Throwable ignored) {}
        service = null;
        try { if (tts != null) tts.shutdown(); } catch (Throwable ignored) {}
    }
}
