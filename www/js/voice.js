'use strict';
/* Jarvis's voice. Free and local, in this order:
   1. Kokoro on the PC hub (best quality; the laptop renders, the phone plays).
   2. Piper inside the app (offline, instant; one voice downloaded once).
   3. The phone's own text-to-speech.
   Short replies rendered by Kokoro are kept on the phone, so common phrases play instantly with the
   Kokoro voice even when the laptop is off. */

const PIPER_VOICES = [
  ['vits-piper-en_GB-alan-medium', 'Alan · British male'],
  ['vits-piper-en_GB-northern_english_male-medium', 'Northern English male'],
  ['vits-piper-en_US-ryan-medium', 'Ryan · American male'],
  ['vits-piper-en_US-joe-medium', 'Joe · American male'],
  ['vits-piper-en_GB-alba-medium', 'Alba · Scottish female'],
  ['vits-piper-en_US-lessac-medium', 'Lessac · American female']
];
const KOKORO_VOICES = [
  ['bm_george', 'George · British'], ['bm_lewis', 'Lewis · British'], ['bm_fable', 'Fable · British'], ['bm_daniel', 'Daniel · British'],
  ['am_michael', 'Michael · American'], ['am_onyx', 'Onyx · American'], ['am_adam', 'Adam · American'],
  ['bf_emma', 'Emma · British female'], ['bf_isabella', 'Isabella · British female'], ['af_heart', 'Heart · American female']
];

/* ---------- Clip store (IndexedDB) ---------- */
const Clips = {
  db: null,
  open() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise(res => {
      try {
        const r = indexedDB.open('deskpanel-voice', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('clips');
        r.onsuccess = () => { this.db = r.result; res(this.db); };
        r.onerror = () => res(null);
      } catch (e) { res(null); }
    });
  },
  async get(k) { const db = await this.open(); if (!db) return null; return new Promise(res => { try { const q = db.transaction('clips').objectStore('clips').get(k); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); } catch (e) { res(null); } }); },
  async put(k, v) { const db = await this.open(); if (!db) return; try { db.transaction('clips', 'readwrite').objectStore('clips').put(v, k); } catch (e) {} },
  async count() { const db = await this.open(); if (!db) return 0; return new Promise(res => { try { const q = db.transaction('clips').objectStore('clips').count(); q.onsuccess = () => res(q.result); q.onerror = () => res(0); } catch (e) { res(0); } }); },
  async clear() { const db = await this.open(); if (!db) return; try { db.transaction('clips', 'readwrite').objectStore('clips').clear(); } catch (e) {} }
};
const clipKey = text => cfg.voice.tts.kokoro + '|' + cfg.voice.tts.speed.toFixed(2) + '|' + text;

/* ---------- Speaking ---------- */
const Voice = {
  speaking: false, audio: null, hub: '', hubCheckedAt: 0, hubDownUntil: 0, voices: [], piperLoaded: '', dl: '', dlPct: 0, last: '', clipCount: 0,

  clean(text) {
    return String(text || '')
      .replace(/[*_`#>]+/g, '')
      .replace(/\bjarvis\b[,:]?\s*/gi, '')          // never say the wake word: it would wake itself
      .replace(/\s+/g, ' ').trim();
  },

  async refresh() {
    if (PL.DeskVoice) { try { const s = await PL.DeskVoice.status(); this.voices = s.installed || []; this.piperLoaded = s.loaded || ''; this.dl = s.downloading || ''; this.dlPct = s.progress || 0; } catch (e) {} }
    await this.checkHub(true);
    this.clipCount = await Clips.count();
  },
  async checkHub(force) {
    if (!cfg.hub.url || cfg.demo) { this.hub = ''; return ''; }
    if (!force && Date.now() - this.hubCheckedAt < 60000) return this.hub;
    this.hubCheckedAt = Date.now();
    try { const s = await http(Hub.base() + '/tts/status', { timeout: 3000, retry: 0 }); this.hub = s.state || ''; this.hubErr = s.error || ''; }
    catch (e) { this.hub = 'unreachable'; this.hubErr = ''; }
    return this.hub;
  },
  kokoroOk() { return !!cfg.hub.url && !cfg.demo && Date.now() > this.hubDownUntil && this.hub !== 'missing' && this.hub !== 'error'; },
  piperOk() { return IS_APP && !!PL.DeskVoice && this.voices.includes(cfg.voice.tts.piper); },
  /* Which engine will speak next, for the settings page. */
  current() {
    const e = cfg.voice.tts.engine;
    if ((e === 'auto' || e === 'kokoro') && this.kokoroOk() && this.hub === 'ready') return 'kokoro';
    if ((e === 'auto' || e === 'kokoro' || e === 'piper') && this.piperOk()) return 'piper';
    return 'system';
  },

  async say(raw) {
    const text = this.clean(raw);
    if (!cfg.voice.speak || !text) return { interrupted: false };
    this.stopNow();
    await sleepMs(40);                               // let the native side finish silencing before a new utterance starts
    const my = ++this.turn;
    this.speaking = true; this.last = text;
    const e = cfg.voice.tts.engine;
    const chain = e === 'system' ? ['system'] : e === 'piper' ? ['piper', 'system'] : ['clip', 'kokoro', 'piper', 'system'];
    let r = { interrupted: false };
    for (const step of chain) {
      if (my !== this.turn) { r.interrupted = true; break; }
      try {
        const out = await this[step](text, my);
        if (out) { r = out; break; }
      } catch (err) { /* fall through to the next voice */ }
    }
    if (my === this.turn) this.speaking = false;
    return r;
  },
  turn: 0,

  async clip(text, my) {
    const b64 = await Clips.get(clipKey(text));
    return b64 ? this.play(b64, my) : null;
  },
  async kokoro(text, my) {
    if (!this.kokoroOk()) return null;
    if (!this.hubCheckedAt) await this.checkHub(true);
    if (this.hub !== 'ready') return null;           // checked in the background every minute, so a sleeping laptop never delays a reply
    let j;
    try { j = await http(Hub.base() + '/tts', { method: 'POST', body: { text, voice: cfg.voice.tts.kokoro, speed: cfg.voice.tts.speed }, timeout: text.length > 200 ? 20000 : 9000 }); }
    catch (e) { this.hubDownUntil = Date.now() + 60000; return null; }
    if (!j || !j.audio) return null;
    this.hub = 'ready';
    if (text.length <= 160) Clips.put(clipKey(text), j.audio).then(() => this.clipCount++);
    if (my !== this.turn) return { interrupted: true };
    return this.play(j.audio, my);
  },
  async piper(text, my) {
    if (!this.piperOk()) return null;
    const r = await PL.DeskVoice.speak({ text, engine: 'piper', voice: cfg.voice.tts.piper, rate: cfg.voice.tts.speed });
    return { interrupted: !!(r && r.interrupted) || my !== this.turn };
  },
  async system(text, my) {
    if (PL.DeskVoice) { const r = await PL.DeskVoice.speak({ text, engine: 'system', voice: cfg.voice.tts.system || '', rate: cfg.voice.tts.speed }); return { interrupted: !!(r && r.interrupted) || my !== this.turn }; }
    if (PL.TextToSpeech) { await PL.TextToSpeech.speak({ text, lang: 'en-IN', rate: cfg.voice.tts.speed }); return { interrupted: my !== this.turn }; }
    if (window.speechSynthesis) {
      await new Promise(res => { const u = new SpeechSynthesisUtterance(text); u.lang = 'en-GB'; u.rate = cfg.voice.tts.speed; u.onend = u.onerror = res; speechSynthesis.speak(u); setTimeout(res, 20000); });
      return { interrupted: my !== this.turn };
    }
    return { interrupted: false };
  },
  play(b64, my) {
    return new Promise(res => {
      const a = new Audio('data:audio/wav;base64,' + b64);
      this.audio = a;
      const done = () => { if (this.audio === a) this.audio = null; res({ interrupted: my !== this.turn }); };
      a.onended = done; a.onerror = () => { if (this.audio === a) this.audio = null; res(null); };
      a.onpause = () => { if (my !== this.turn) done(); };
      a.play().catch(() => { if (this.audio === a) this.audio = null; res(null); });
    });
  },

  stopNow() {
    if (this.audio) { try { this.audio.pause(); } catch (e) {} this.audio = null; }
    if (PL.DeskVoice) PL.DeskVoice.stop().catch(() => {});
    else if (PL.TextToSpeech) PL.TextToSpeech.stop().catch(() => {});
    if (window.speechSynthesis) try { speechSynthesis.cancel(); } catch (e) {}
  },
  stop() { this.turn++; this.speaking = false; this.stopNow(); },

  /* Render the phrases Jarvis says most, so they play instantly even when the laptop is off. */
  phrases() {
    const p = ['Done.', 'Okay.', 'Yes?', 'Sorry, I didn’t catch that.', 'Lights off.', 'Lights on.', 'Screen sync on.', 'Screen sync off.', 'Bulb off.', 'Bulb on.', 'Bulb warm white.', 'Bulb daylight.',
      'Strip off.', 'Strip on.', 'Paused.', 'Playing.', 'Next.', 'Timer stopped.', 'Timer paused.', 'Timer running.', 'Focus session started.', 'Turning the projector off.',
      'The projector is already on.', 'Your list is empty.', 'No timer is running.', 'Nothing else on your calendar today.', 'How long should the timer be?', 'What time should the alarm be?',
      'Good morning.', 'Good afternoon.', 'Good evening.', 'Focus session is done.', 'Timer is done.'];
    for (const m of cfg.modes) p.push(`${m.name} mode.`);
    return p;
  },
  async prepare(onStep) {
    if (!cfg.hub.url) throw new Error('Set up the PC hub first.');
    const list = this.phrases(); let n = 0;
    for (const t of list) {
      if (!(await Clips.get(clipKey(t)))) {
        const j = await http(Hub.base() + '/tts', { method: 'POST', body: { text: t, voice: cfg.voice.tts.kokoro, speed: cfg.voice.tts.speed }, timeout: 20000 });
        await Clips.put(clipKey(t), j.audio);
      }
      onStep && onStep(++n, list.length);
    }
    this.clipCount = await Clips.count();
    return list.length;
  },

  async installPiper(name, onProgress) {
    if (!PL.DeskVoice) throw new Error('Piper voices work in the installed app.');
    const h = await PL.DeskVoice.addListener('progress', e => { this.dl = e.name; this.dlPct = e.progress; onProgress && onProgress(e.progress); });
    this.dl = name; this.dlPct = 0;
    try { await PL.DeskVoice.install({ name }); } finally { this.dl = ''; try { h.remove(); } catch (e) {} }
    await this.refresh();
    PL.DeskVoice.preload({ name }).catch(() => {});
  }
};

setInterval(() => { if (cfg.voice.speak && cfg.hub.url) Voice.checkHub(true); }, 60000);
setTimeout(() => Voice.refresh(), 3000);

/* Older code calls speak(); keep it pointing here. */
async function speak(text) { return Voice.say(text); }
