'use strict';
/* Jarvis's voice. Free and local, in this order:
   1. Kokoro on the PC hub (best quality; the laptop renders, the phone plays).
   2. Piper inside the app (offline; spoken by a separate process, so a fault there cannot close the app).
   3. The phone's own text-to-speech.
   Short replies rendered by Kokoro are kept on the phone, so common phrases play instantly with the
   Kokoro voice even when the laptop is off. Every utterance has a time limit, so speaking can never hang. */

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

/* ---------- Text for speaking ----------
   What reaches a voice engine is plain speakable text: no markdown, no emoji or other symbols outside the
   basic plane (the native engine receives Java's modified UTF-8, which encodes those as broken pairs), no
   control characters, and currency written the way it is said. */
function speakable(raw) {
  let t = String(raw || '');
  t = t.replace(/```[\s\S]*?```/g, ' ').replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]+)\]\((?:https?:)?[^)]*\)/g, '$1')            // [label](link) -> label
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^\s*[-*•]\s+/gm, '').replace(/^\s*#+\s*/gm, '')
    .replace(/[*_~>#|]+/g, '');
  t = t.replace(/₹\s?([\d,]+(?:\.\d+)?)(?:\s?(lakh|crore|cr|k|l)\b)?/gi, (m, n, u) => `${n}${u ? ' ' + ({ k: 'thousand', cr: 'crore', l: 'lakh' }[u.toLowerCase()] || u.toLowerCase()) : ''} rupees`)
    .replace(/\$\s?([\d,]+(?:\.\d+)?)/g, '$1 dollars').replace(/€\s?([\d,]+(?:\.\d+)?)/g, '$1 euros').replace(/£\s?([\d,]+(?:\.\d+)?)/g, '$1 pounds')
    .replace(/\(\s*([+\-−]?[\d.,]+\s?%)\s*\)/g, ', $1,')                   // "(−0.26%)" reads as an aside
    .replace(/(^|[\s(,])([+\-−])(\d[\d.,]*)\s?%/g, (m, p, sg, n) => `${p}${sg === '+' ? 'plus' : 'minus'} ${n} percent`)
    .replace(/(\d)\s?%/g, '$1 percent')
    .replace(/₹/g, 'rupees ').replace(/&/g, ' and ').replace(/\s*→\s*/g, ' to ').replace(/\s*°\s*[CF]\b/g, ' degrees').replace(/\s*°/g, ' degrees')
    .replace(/[\u{10000}-\u{10FFFF}]/gu, '')                          // emoji and other non-BMP symbols
    .replace(/[\u2600-\u27BF\uFE0F\u200D\u2190-\u21FF\u2B00-\u2BFF]/g, '')
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, ' ')
    .replace(/\bjarvis\b[,:]?\s*/gi, '')                              // never say the wake word: it would wake itself
    .replace(/\s+([,.!?;:])/g, '$1').replace(/,([.!?;:])/g, '$1').replace(/\s+/g, ' ').trim();
  return t;
}
/* Sentences, so the next one can be prepared while the current one plays. Very long sentences are split at a
   comma so no single piece is too long for an engine. */
function sentences(t) {
  const out = [];
  for (const s of String(t).match(/[^.!?]+(?:[.!?]+|$)/g) || []) {
    let x = s.trim(); if (!x) continue;
    while (x.length > 260) { const cut = Math.max(x.lastIndexOf(', ', 240), x.lastIndexOf('; ', 240), 120); out.push(x.slice(0, cut + 1).trim()); x = x.slice(cut + 1).trim(); }
    if (x) out.push(x);
  }
  /* The first piece is what you wait for, so keep it short: a long opening sentence is cut at its first comma. */
  if (out.length && out[0].length > 90) { const c = out[0].indexOf(', ', 35); if (c > 0 && c < 80) out.splice(0, 1, out[0].slice(0, c + 1), out[0].slice(c + 2)); }
  return out.length ? out : [t];
}

/* ---------- Speaking ---------- */
const Voice = {
  speaking: false, audio: null, hub: '', hubErr: '', hubCheckedAt: 0, hubDownUntil: 0, voices: [], dl: '', dlPct: 0, last: '', clipCount: 0,
  piperCrashes: [], piperOff: false, crashEvents: false, turn: 0, startedAt: 0, trace: [],
  note(o) { this.trace.push({ at: Date.now(), ...o }); if (this.trace.length > 12) this.trace.shift(); },

  statusAt: 0,
  /* Which Piper voices are installed. Read on demand too, so a reply in the first seconds after start uses Piper. */
  async loadStatus() {
    if (!PL.DeskVoice) return;
    try { const s = await PL.DeskVoice.status(); this.voices = s.installed || []; this.dl = s.downloading || ''; this.dlPct = s.progress || 0; this.statusAt = Date.now(); } catch (e) {}
  },
  async refresh() {
    await this.loadStatus();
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
  piperOk() { return IS_APP && !!PL.DeskVoice && !this.piperOff && this.voices.includes(cfg.voice.tts.piper); },
  /* Which engine will speak next, for the settings page. */
  current() {
    const e = cfg.voice.tts.engine;
    if ((e === 'auto' || e === 'kokoro') && this.kokoroOk() && this.hub === 'ready') return 'kokoro';
    if ((e === 'auto' || e === 'kokoro' || e === 'piper') && this.piperOk()) return 'piper';
    return 'system';
  },

  /* The voice process stopped. Twice in ten minutes and Piper is set aside until the app restarts, so one bad
     voice file cannot make every reply fail. The reason is in Settings › About › Diagnostics. */
  /* One stop is reported twice: the reply that was waiting fails, and the process itself reports it. The
     process is the reliable one (it also reports a stop with nothing waiting), so the failed reply only
     counts when those reports are not coming. */
  piperCrashed(fromProcess) {
    if (!fromProcess && this.crashEvents) return;
    const now = Date.now();
    this.piperCrashes = [...this.piperCrashes.filter(t => now - t < 10 * 60e3), now];
    if (this.piperCrashes.length >= 2 && !this.piperOff) { this.piperOff = true; toast('The Piper voice stopped twice, so Jarvis is using another voice. Details in Settings › About.', 6000); }
  },

  async say(raw) {
    let text = speakable(raw);
    if (!cfg.voice.speak || !text) return { interrupted: false };
    this.stopNow();
    await sleepMs(40);                               // let the native side finish silencing before a new utterance starts
    const my = ++this.turn;
    this.speaking = true; this.last = text; this.startedAt = Date.now();
    if (!this.statusAt) await this.loadStatus();
    const e = cfg.voice.tts.engine;
    const chain = e === 'system' ? ['system'] : e === 'piper' ? ['piper', 'system'] : ['clip', 'kokoro', 'piper', 'system'];
    const t0 = Date.now(), tr = { chars: text.length, engine: '', startMs: null, dropped: false, tried: [] };
    this.firstAudio = 0;
    let r = { interrupted: false };
    try {
      for (const step of chain) {
        if (my !== this.turn) { r.interrupted = true; break; }
        let out = null;
        try { out = await this.limit(this[step](text, my), text, step); }
        catch (err) { tr.tried.push(step + ': ' + (err && err.message || err)); if (err && err.code === 'VOICE_CRASHED') this.piperCrashed(); }
        if (out) {
          tr.engine = step; r = out;
          /* An engine that spoke only the start of the reply hands back what is left; the next one finishes it,
             so words are never silently dropped. */
          if (out.rest && !out.interrupted) { tr.tried.push(step + ' stopped partway'); tr.dropped = true; text = out.rest; continue; }
          break;
        }
        tr.tried.push(step + ': nothing');
      }
    } finally { if (my === this.turn) this.speaking = false; }
    tr.startMs = this.firstAudio ? this.firstAudio - t0 : null; tr.totalMs = Date.now() - t0; tr.interrupted = !!r.interrupted;
    this.note(tr);
    return r;
  },
  /* No engine may hold Jarvis forever: past a generous limit for the length of the text, stop and move on. */
  limit(p, text, step) {
    const ms = Math.min(120000, 12000 + text.length * 110);
    return Promise.race([p, sleepMs(ms).then(() => { this.stopNow(); return step === 'system' ? { interrupted: true } : null; })]);
  },

  async clip(text, my) {
    const b64 = await Clips.get(clipKey(text));
    return b64 ? this.play(b64, my) : null;
  },
  async render(text) {
    const j = await http(Hub.base() + '/tts', { method: 'POST', body: { text, voice: cfg.voice.tts.kokoro, speed: cfg.voice.tts.speed }, timeout: text.length > 200 ? 20000 : 9000 });
    if (!j || !j.audio) throw new Error('No audio');
    if (text.length <= 160) Clips.put(clipKey(text), j.audio).then(() => this.clipCount++);
    return j.audio;
  },
  /* Sentence by sentence: the next sentence renders on the laptop while the current one plays, so a long answer
     starts at once and has no gaps. */
  async kokoro(text, my) {
    if (!this.kokoroOk()) return null;
    if (!this.hubCheckedAt) await this.checkHub(true);
    if (this.hub !== 'ready') return null;           // checked in the background every minute, so a sleeping laptop never delays a reply
    const parts = sentences(text);
    const get = t => Clips.get(clipKey(t)).then(c => c || this.render(t));
    let next = get(parts[0]);
    next.catch(() => {});                            // a late failure must not surface as an unhandled error
    for (let i = 0; i < parts.length; i++) {
      let audio;
      try {
        /* The laptop gets a few seconds to start speaking. If it is busy or slow, the phone's own voice answers
           at once instead of a long silence (the laptop keeps rendering, so the next one is cached). */
        audio = i === 0 ? await Promise.race([next, sleepMs(3500).then(() => { throw new Error('Kokoro was too slow'); })]) : await next;
      } catch (e) {
        if (i === 0) { if (!/too slow/.test(e.message)) this.hubDownUntil = Date.now() + 60000; return null; }
        return { interrupted: false, rest: parts.slice(i).join(' ') };    // never drop the rest of the reply
      }
      if (i + 1 < parts.length) { next = get(parts[i + 1]); next.catch(() => {}); } else next = null;
      if (my !== this.turn) return { interrupted: true };
      const r = await this.play(audio, my);
      if (!r) return i === 0 ? null : { interrupted: false, rest: parts.slice(i).join(' ') };
      if (r.interrupted) return r;
    }
    this.hub = 'ready';
    return { interrupted: false };
  },
  async piper(text, my) {
    if (!this.piperOk()) return null;
    if (!this.firstAudio) { this.firstAudio = Date.now(); Track.mark('audio'); }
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
      a.onplaying = () => { if (!this.firstAudio) { this.firstAudio = Date.now(); Track.mark('audio'); } };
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
      if (!(await Clips.get(clipKey(t)))) await this.render(t);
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
    this.piperOff = false; this.piperCrashes = [];
    await this.refresh();
    PL.DeskVoice.preload({ name }).catch(() => {});
  }
};

setInterval(() => { if (cfg.voice.speak && cfg.hub.url) Voice.checkHub(true); }, 60000);
setTimeout(() => Voice.refresh(), 1200);
/* The voice process can also stop while loading in the background, with nothing waiting on it. */
if (PL.DeskVoice) PL.DeskVoice.addListener('crashed', () => Voice.piperCrashed(true)).then(() => { Voice.crashEvents = true; }).catch(() => {});

/* Older code calls speak(); keep it pointing here. */
async function speak(text) { return Voice.say(text); }
