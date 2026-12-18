package __PACKAGE__;

import android.app.Service;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Message;
import android.os.Messenger;
import android.os.RemoteException;

import com.k2fsa.sherpa.onnx.OfflineTts;
import com.k2fsa.sherpa.onnx.OfflineTtsConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsVitsModelConfig;

import java.io.File;
import java.io.FileOutputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

import kotlin.jvm.functions.Function1;

/**
 * Piper speech, in a process of its own (":voice" in the manifest).
 *
 * The voice engine is native code. If it ever faults (a bad model file, an engine bug, the system running
 * low on memory), the operating system kills the process it lives in. Keeping it here means that only this
 * process goes: the panel itself keeps running, hears that the voice engine disconnected, and speaks with the
 * phone's own voice instead.
 *
 * Before each step that touches native code, a one-line note is written to voice-breadcrumb.txt, so after a
 * crash the panel can say what the engine was doing when it stopped.
 */
public class VoiceService extends Service {
    static final int MSG_SPEAK = 1, MSG_STOP = 2, MSG_PRELOAD = 3, MSG_RELEASE = 4;
    static final int MSG_DONE = 101, MSG_ERROR = 102;

    private final ExecutorService synth = Executors.newSingleThreadExecutor();
    private final AtomicInteger generation = new AtomicInteger();
    /* The synth thread creates the AudioTrack and is the only thread that releases it. Releasing it from
       another thread while write() runs crashes in native code, so stopping only pauses and flushes. */
    private final Object audioLock = new Object();
    private volatile AudioTrack track;
    private OfflineTts piper;
    private String piperDir = "";
    private HandlerThread ipc;
    private Messenger messenger;

    @Override
    public void onCreate() {
        super.onCreate();
        final Thread.UncaughtExceptionHandler prev = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((t, e) -> {
            writeFile("crash-voice-java.txt", "time=" + System.currentTimeMillis() + "\nthread=" + t.getName() + "\n" + stack(e));
            if (prev != null) prev.uncaughtException(t, e);
        });
        ipc = new HandlerThread("voice-ipc");
        ipc.start();
        messenger = new Messenger(new Handler(ipc.getLooper(), this::handle));
    }

    @Override
    public IBinder onBind(Intent intent) { return messenger.getBinder(); }

    private boolean handle(Message m) {
        final Bundle b = m.getData();
        switch (m.what) {
            case MSG_SPEAK: {
                final int id = m.arg1;
                final Messenger reply = m.replyTo;
                final int my = generation.incrementAndGet();
                stopAudio();
                final String text = b.getString("text", "");
                final String dir = b.getString("dir", "");
                final float rate = b.getFloat("rate", 1.0f);
                synth.execute(() -> speak(id, my, text, dir, rate, reply));
                return true;
            }
            case MSG_STOP:
                generation.incrementAndGet();
                stopAudio();
                return true;
            case MSG_PRELOAD: {
                final String dir = b.getString("dir", "");
                synth.execute(() -> { try { load(dir); } catch (Throwable ignored) {} });
                return true;
            }
            case MSG_RELEASE:
                synth.execute(() -> { try { if (piper != null) { breadcrumb("releasing"); piper.release(); } } catch (Throwable ignored) {} piper = null; piperDir = ""; breadcrumb("idle"); });
                return true;
        }
        return false;
    }

    private OfflineTts load(String dir) throws Exception {
        if (piper != null && dir.equals(piperDir)) return piper;
        File d = new File(dir);
        File onnx = findOnnx(d), tokens = new File(d, "tokens.txt"), data = new File(d, "espeak-ng-data");
        /* The engine can stop the whole process on a bad configuration instead of reporting an error, so
           check every file it needs before calling it. A clear message here beats a crash there. */
        if (onnx == null || onnx.length() < 1_000_000) throw new Exception("The voice model is missing or incomplete. Remove the voice and download it again.");
        if (!tokens.isFile() || tokens.length() == 0) throw new Exception("The voice is missing tokens.txt. Remove the voice and download it again.");
        if (!new File(data, "phontab").isFile() || !new File(data, "phondata").isFile() || !new File(data, "en_dict").isFile())
            throw new Exception("The voice's pronunciation data is incomplete. Remove the voice and download it again.");
        if (piper != null) { breadcrumb("releasing previous voice"); try { piper.release(); } catch (Throwable ignored) {} piper = null; piperDir = ""; }
        OfflineTtsVitsModelConfig vits = new OfflineTtsVitsModelConfig();
        vits.setModel(onnx.getAbsolutePath());
        vits.setTokens(tokens.getAbsolutePath());
        vits.setDataDir(data.getAbsolutePath());
        vits.setNoiseScale(0.667f); vits.setNoiseScaleW(0.8f); vits.setLengthScale(1.0f);
        OfflineTtsModelConfig model = new OfflineTtsModelConfig();
        model.setVits(vits);
        model.setNumThreads(2);
        model.setProvider("cpu");
        OfflineTtsConfig conf = new OfflineTtsConfig();
        conf.setModel(model);
        conf.setMaxNumSentences(1);
        breadcrumb("loading voice " + d.getName() + " (model " + (onnx.length() / 1048576) + " MB, tokens " + tokens.length() + " B, " + countFiles(data) + " pronunciation files)");
        piper = new OfflineTts(null, conf);
        piperDir = dir;
        breadcrumb("loaded voice " + d.getName());
        return piper;
    }

    private void speak(int id, int my, String text, String dir, float rate, Messenger reply) {
        AudioTrack at = null;
        try {
            if (text.trim().isEmpty() || my != generation.get()) { send(reply, MSG_DONE, id, 1, null); return; }
            OfflineTts t = load(dir);
            if (my != generation.get()) { send(reply, MSG_DONE, id, 1, null); return; }
            final int sr = t.sampleRate();
            at = newTrack(sr);
            final AudioTrack self = at;
            synchronized (audioLock) { track = self; }
            self.play();
            final long[] written = {0};
            final float speed = rate > 0.3f && rate < 3f ? rate : 1.0f;
            breadcrumb("speaking " + text.length() + " chars: " + text.substring(0, Math.min(60, text.length())));
            t.generateWithCallback(text, 0, speed, new Function1<float[], Integer>() {
                @Override public Integer invoke(float[] s) {
                    /* Runs inside the engine. An exception thrown here cannot be caught by the engine and
                       would end the process, so nothing in this block may throw. */
                    try {
                        if (my != generation.get()) return 0;
                        int off = 0;
                        while (off < s.length && my == generation.get()) {
                            int n = self.write(s, off, s.length - off, AudioTrack.WRITE_NON_BLOCKING);
                            if (n < 0) return 0;
                            if (n == 0) Thread.sleep(8);
                            off += n;
                        }
                        written[0] += off;
                        return my == generation.get() ? 1 : 0;
                    } catch (Throwable e) {
                        return 0;
                    }
                }
            });
            long deadline = System.currentTimeMillis() + Math.max(3000, written[0] * 1000L / Math.max(1, sr) + 2500);
            while (my == generation.get() && System.currentTimeMillis() < deadline) {   // let the buffer drain
                int pos;
                try { pos = self.getPlaybackHeadPosition(); } catch (Throwable e) { break; }
                if (pos >= written[0]) break;
                Thread.sleep(30);
            }
            breadcrumb("idle");
            send(reply, MSG_DONE, id, my != generation.get() ? 1 : 0, null);
        } catch (Throwable e) {
            breadcrumb("idle (last error: " + e.getMessage() + ")");
            send(reply, MSG_ERROR, id, 0, String.valueOf(e.getMessage()));
        } finally {
            if (at != null) {
                synchronized (audioLock) { if (track == at) track = null; }
                try { at.pause(); } catch (Throwable ignored) {}
                try { at.flush(); } catch (Throwable ignored) {}
                try { at.stop(); } catch (Throwable ignored) {}
                try { at.release(); } catch (Throwable ignored) {}
            }
        }
    }

    private int countFiles(File dir) {
        File[] fs = dir.listFiles(); if (fs == null) return 0;
        int n = 0;
        for (File f : fs) n += f.isDirectory() ? countFiles(f) : 1;
        return n;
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

    private void stopAudio() {
        synchronized (audioLock) {
            AudioTrack at = track;
            if (at == null) return;
            try { at.pause(); } catch (Throwable ignored) {}
            try { at.flush(); } catch (Throwable ignored) {}
        }
    }

    private static void send(Messenger to, int what, int id, int arg2, String err) {
        if (to == null) return;
        Message m = Message.obtain(null, what, id, arg2);
        if (err != null) { Bundle b = new Bundle(); b.putString("error", err); m.setData(b); }
        try { to.send(m); } catch (RemoteException ignored) {}
    }

    private static File findOnnx(File dir) {
        File[] fs = dir.listFiles();
        if (fs == null) return null;
        for (File f : fs) if (f.getName().endsWith(".onnx")) return f;
        return null;
    }

    private void breadcrumb(String what) { writeFile("voice-breadcrumb.txt", System.currentTimeMillis() + " " + what); }

    private void writeFile(String name, String text) {
        try (FileOutputStream o = new FileOutputStream(new File(getFilesDir(), name))) { o.write(text.getBytes(StandardCharsets.UTF_8)); } catch (Throwable ignored) {}
    }

    private static String stack(Throwable e) { StringWriter w = new StringWriter(); e.printStackTrace(new PrintWriter(w)); return w.toString(); }

    @Override
    public void onDestroy() {
        generation.incrementAndGet();
        stopAudio();
        synth.execute(() -> { try { if (piper != null) piper.release(); } catch (Throwable ignored) {} piper = null; });
        synth.shutdown();
        if (ipc != null) ipc.quitSafely();
        super.onDestroy();
    }
}
