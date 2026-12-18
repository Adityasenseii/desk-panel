package __PACKAGE__;

import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.k2fsa.sherpa.onnx.OfflineTts;
import com.k2fsa.sherpa.onnx.OfflineTtsConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsVitsModelConfig;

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
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import kotlin.jvm.functions.Function1;

/**
 * Jarvis's voice on the phone.
 *  - Piper voices run inside the app with sherpa-onnx (offline, free). A voice is downloaded once
 *    from the sherpa-onnx model releases and kept in the app's storage.
 *  - The phone's own text-to-speech engine is the last fallback, and any installed engine can be chosen.
 * Speech is streamed sentence by sentence, so long answers start playing almost at once.
 */
@CapacitorPlugin(name = "DeskVoice")
public class DeskVoicePlugin extends Plugin {
    private static final String MODELS = "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/";
    private final ExecutorService synth = Executors.newSingleThreadExecutor();
    private final ExecutorService io = Executors.newSingleThreadExecutor();

    private OfflineTts piper;
    private String piperName = "";
    private volatile AudioTrack track;
    private volatile int generation = 0;      // bumped by stop(); a running utterance checks it
    /* The synth thread owns the AudioTrack and is the only thread that may release it. Another thread
       calling release() while the synth thread is inside write() crashes the app in native code, so
       stopAudio() only pauses and flushes, under this lock, and never releases. */
    private final Object audioLock = new Object();
    private volatile String downloading = "";
    private volatile int downloadPct = 0;

    private TextToSpeech tts;
    private String ttsEngine = null;
    private boolean ttsReady = false;

    private File voicesDir() { File d = new File(getContext().getFilesDir(), "piper"); d.mkdirs(); return d; }
    private File voiceDir(String name) { return new File(voicesDir(), name); }
    private boolean installed(String name) { return new File(voiceDir(name), "ok").exists(); }

    /* ---------- Piper voices ---------- */

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        JSArray list = new JSArray();
        File[] fs = voicesDir().listFiles();
        if (fs != null) for (File f : fs) if (new File(f, "ok").exists()) list.put(f.getName());
        r.put("installed", list);
        r.put("loaded", piperName);
        r.put("downloading", downloading);
        r.put("progress", downloadPct);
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
                        if (p.isEmpty()) continue;
                        File out = new File(dir, p);
                        if (!out.getCanonicalPath().startsWith(canon)) continue;
                        if (en.isDirectory()) { out.mkdirs(); continue; }
                        out.getParentFile().mkdirs();
                        try (OutputStream o = new FileOutputStream(out)) { int n; while ((n = tar.read(buf)) > 0) o.write(buf, 0, n); }
                    }
                }
                if (findOnnx(dir) == null) throw new Exception("The voice archive had no model");
                new File(dir, "ok").createNewFile();
                downloading = ""; call.resolve();
            } catch (Exception e) {
                deleteAll(dir); downloading = "";
                call.reject(e.getMessage() == null ? "Download failed" : e.getMessage());
            }
            getBridge().releaseCall(call);
        });
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String name = call.getString("name", "");
        synth.execute(() -> {
            if (name.equals(piperName) && piper != null) { piper.release(); piper = null; piperName = ""; }
            deleteAll(voiceDir(name));
            call.resolve();
        });
    }

    private OfflineTts loadPiper(String name) throws Exception {
        if (piper != null && name.equals(piperName)) return piper;
        if (!installed(name)) throw new Exception("Voice not downloaded");
        if (piper != null) { piper.release(); piper = null; piperName = ""; }
        File dir = voiceDir(name);
        File onnx = findOnnx(dir);
        OfflineTtsVitsModelConfig vits = new OfflineTtsVitsModelConfig();
        vits.setModel(onnx.getAbsolutePath());
        vits.setTokens(new File(dir, "tokens.txt").getAbsolutePath());
        File data = new File(dir, "espeak-ng-data");
        if (data.exists()) vits.setDataDir(data.getAbsolutePath());
        vits.setNoiseScale(0.667f); vits.setNoiseScaleW(0.8f); vits.setLengthScale(1.0f);
        OfflineTtsModelConfig model = new OfflineTtsModelConfig();
        model.setVits(vits);
        model.setNumThreads(4);
        model.setProvider("cpu");
        OfflineTtsConfig conf = new OfflineTtsConfig();
        conf.setModel(model);
        conf.setMaxNumSentences(1);
        piper = new OfflineTts(null, conf);
        piperName = name;
        return piper;
    }

    @PluginMethod
    public void preload(PluginCall call) {
        String name = call.getString("name", "");
        synth.execute(() -> { try { loadPiper(name); call.resolve(); } catch (Exception e) { call.reject(String.valueOf(e.getMessage())); } });
    }

    /* ---------- Speaking ---------- */

    @PluginMethod
    public void speak(PluginCall call) {
        final String text = call.getString("text", "");
        final String engine = call.getString("engine", "piper");
        final float rate = call.getFloat("rate", 1.0f);
        if (text.trim().isEmpty()) { call.resolve(); return; }
        final int my = ++generation;
        stopAudio();
        if (tts != null) tts.stop();
        if ("system".equals(engine)) { speakSystem(call, text, call.getString("voice", null), call.getString("ttsEngine", null), rate, my); return; }
        final String name = call.getString("voice", "");
        synth.execute(() -> {
            AudioTrack at = null;
            try {
                OfflineTts t = loadPiper(name);
                if (my != generation) { call.resolve(); return; }
                final int sr = t.sampleRate();
                at = newTrack(sr);
                final AudioTrack self = at;
                synchronized (audioLock) { track = self; }
                self.play();
                final long[] written = {0};
                t.generateWithCallback(text, 0, rate, new Function1<float[], Integer>() {
                    @Override public Integer invoke(float[] s) {
                        if (my != generation) return 0;
                        /* Non-blocking, so a stop that flushes the buffer can never leave this thread
                           parked inside write() holding a track the user is waiting to silence. */
                        int off = 0;
                        while (off < s.length && my == generation) {
                            int n = self.write(s, off, s.length - off, AudioTrack.WRITE_NON_BLOCKING);
                            if (n < 0) return 0;
                            if (n == 0) { try { Thread.sleep(8); } catch (InterruptedException ie) { return 0; } }
                            off += n;
                        }
                        written[0] += off;
                        return my == generation ? 1 : 0;
                    }
                });
                while (my == generation) {                       // let the buffer drain before releasing
                    int pos;
                    try { pos = self.getPlaybackHeadPosition(); } catch (Exception e) { break; }
                    if (pos >= written[0]) break;
                    Thread.sleep(40);
                }
                JSObject r = new JSObject(); r.put("interrupted", my != generation); call.resolve(r);
            } catch (Throwable e) {
                call.reject(String.valueOf(e.getMessage()));
            } finally {
                if (at != null) {                                 // only this thread ever releases the track
                    synchronized (audioLock) { if (track == at) track = null; }
                    try { at.pause(); } catch (Throwable ignored) {}
                    try { at.flush(); } catch (Throwable ignored) {}
                    try { at.stop(); } catch (Throwable ignored) {}
                    try { at.release(); } catch (Throwable ignored) {}
                }
            }
        });
    }

    private AudioTrack newTrack(int sr) {
        int min = AudioTrack.getMinBufferSize(sr, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_FLOAT);
        return new AudioTrack.Builder()
            .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANT).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
            .setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_FLOAT).setSampleRate(sr).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
            .setBufferSizeInBytes(Math.max(min * 4, sr * 4))
            .setTransferMode(AudioTrack.MODE_STREAM)
            .build();
    }

    /* Silences the current utterance without releasing: the synth thread that made the track frees it.
       pause() then flush() unblocks a writer waiting on a full buffer. */
    private void stopAudio() {
        synchronized (audioLock) {
            AudioTrack at = track;
            if (at == null) return;
            try { at.pause(); } catch (Throwable ignored) {}
            try { at.flush(); } catch (Throwable ignored) {}
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        generation++;
        stopAudio();
        if (tts != null) tts.stop();
        call.resolve();
    }

    /* ---------- The phone's own text-to-speech ---------- */

    private void speakSystem(PluginCall call, String text, String voice, String engine, float rate, int my) {
        Runnable go = () -> {
            if (voice != null && !voice.isEmpty()) {
                try { for (Voice v : tts.getVoices()) if (v.getName().equals(voice)) { tts.setVoice(v); break; } } catch (Exception ignored) {}
            } else tts.setLanguage(new Locale("en", "IN"));
            tts.setSpeechRate(rate);
            final String id = "u" + my;
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String u) {}
                @Override public void onDone(String u) { if (id.equals(u)) call.resolve(); }
                @Override public void onError(String u) { if (id.equals(u)) call.resolve(); }
                @Override public void onStop(String u, boolean interrupted) { if (id.equals(u)) { JSObject r = new JSObject(); r.put("interrupted", true); call.resolve(r); } }
            });
            Bundle b = new Bundle();
            b.putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, android.media.AudioManager.STREAM_MUSIC);
            if (tts.speak(text, TextToSpeech.QUEUE_FLUSH, b, id) != TextToSpeech.SUCCESS) call.resolve();
        };
        ensureTts(engine, ok -> { if (ok) go.run(); else call.reject("The phone's text-to-speech is not available"); });
    }

    private interface Ready { void run(boolean ok); }
    private void ensureTts(String engine, Ready then) {
        String want = (engine == null || engine.isEmpty()) ? null : engine;
        if (tts != null && ttsReady && (want == null ? ttsEngine == null : want.equals(ttsEngine))) { then.run(true); return; }
        if (tts != null) { try { tts.shutdown(); } catch (Exception ignored) {} }
        ttsReady = false; ttsEngine = want;
        final TextToSpeech[] holder = new TextToSpeech[1];
        TextToSpeech.OnInitListener l = status -> { ttsReady = status == TextToSpeech.SUCCESS; then.run(ttsReady); };
        holder[0] = want == null ? new TextToSpeech(getContext(), l) : new TextToSpeech(getContext(), l, want);
        tts = holder[0];
    }

    @PluginMethod
    public void engines(PluginCall call) {
        ensureTts(ttsEngine, ok -> {
            JSObject r = new JSObject();
            JSArray es = new JSArray(), vs = new JSArray();
            if (ok) {
                for (TextToSpeech.EngineInfo e : tts.getEngines()) { JSObject o = new JSObject(); o.put("name", e.name); o.put("label", e.label); es.put(o); }
                try {
                    for (Voice v : tts.getVoices()) {
                        if (!v.getLocale().getLanguage().equals("en")) continue;
                        JSObject o = new JSObject(); o.put("name", v.getName()); o.put("locale", v.getLocale().toString()); o.put("network", v.isNetworkConnectionRequired()); vs.put(o);
                    }
                } catch (Exception ignored) {}
                r.put("default", tts.getDefaultEngine());
            }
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
        } catch (Exception e) { call.reject("Could not open the settings"); }
    }

    /* ---------- helpers ---------- */

    private static File findOnnx(File dir) {
        File[] fs = dir.listFiles();
        if (fs == null) return null;
        for (File f : fs) if (f.getName().endsWith(".onnx")) return f;
        return null;
    }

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
        generation++;
        stopAudio();
        if (tts != null) tts.shutdown();
        if (piper != null) piper.release();
    }
}
