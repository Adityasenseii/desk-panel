'use strict';
/* Per-command telemetry.

   Every spoken or typed command becomes one row with millisecond timings for each stage: how long the phone took
   to hear it, how long the brain took to understand and answer, how long each tool ran, and how long until the
   first word came out of the speaker. Rows are buffered on the phone and appended to a CSV on the laptop hub, so
   a run of tests on one model can be compared against another afterwards.

   The headline number is `speak_first_ms`: from the microphone opening to the first sound of the reply. That is
   what the wait actually feels like, and it is the one to watch when changing a model or a voice. */

/* Column order is fixed, because the CSV is appended to over weeks and the columns must keep lining up. */
const TRACK_COLS = [
  'started_at', 'source', 'heard', 'reply',
  'stt_ms',            // microphone open -> words recognised
  'parse_ms',          // understand() -> the local parser decided (answered, or handed to the brain)
  'route',             // local | brain | quick | none
  'brain_first_ms',    // request sent -> first token of the reply (same as brain_ms until streaming lands)
  'brain_ms',          // request sent -> the model's whole answer, tool rounds included
  'brain_rounds',      // model calls made for this one command
  'tools', 'tools_ms',
  'reply_ms',          // command understood -> reply text ready
  'tts_engine',        // the engine that actually spoke (clip | kokoro | piper | system)
  'tts_tried',         // engines attempted before it, with why each failed
  'tts_first_ms',      // say() -> first audio out
  'speak_first_ms',    // MICROPHONE OPEN -> FIRST AUDIO. the number that matters
  'total_ms',          // microphone open -> finished speaking
  'provider', 'model', 'thinking', 'voice', 'piper_voice',
  'reply_chars', 'sys_chars', 'tool_schema_chars',
  'interrupted', 'error', 'hub'
];

const Track = {
  cur: null,
  rows: [],                                   // rows not yet accepted by the hub
  MAX: 400,                                   // kept on the phone if the hub is unreachable

  load() {
    try { this.rows = JSON.parse(localStorage.getItem('deskpanel.track') || '[]'); } catch (e) { this.rows = []; }
  },
  save() {
    try { localStorage.setItem('deskpanel.track', JSON.stringify(this.rows.slice(-this.MAX))); } catch (e) {}
  },
  on() { return cfg.track !== false; },

  /* A command begins the moment the microphone opens, not when the words arrive: the wait starts there. */
  start(source) {
    if (!this.on()) return;
    this.cur = { t0: performance.now(), started_at: new Date().toISOString(), source, marks: {}, tools: [], rounds: 0 };
  },
  at() { return this.cur ? Math.round(performance.now() - this.cur.t0) : null; },
  mark(name) { if (this.cur && this.cur.marks[name] == null) this.cur.marks[name] = this.at(); },
  set(k, v) { if (this.cur) this.cur[k] = v; },
  bump(k) { if (this.cur) this.cur[k] = (this.cur[k] || 0) + 1; },
  tool(name, ms, ok) { if (this.cur) this.cur.tools.push({ name, ms: Math.round(ms), ok }); },

  /* A phase timer that works whether or not tracking is on, so callers need no branches. */
  async time(name, fn) {
    const t = performance.now();
    try { return await fn(); }
    finally { if (this.cur) this.cur[name] = Math.round(performance.now() - t); }
  },

  end(extra = {}) {
    const c = this.cur; if (!c) return;
    this.cur = null;
    Object.assign(c, extra);
    const m = c.marks, v = (Voice.trace && Voice.trace[Voice.trace.length - 1]) || {};
    const row = {
      started_at: c.started_at, source: c.source, heard: c.heard || '', reply: c.reply || '',
      stt_ms: m.heard ?? '', parse_ms: c.parse_ms ?? '', route: c.route || '',
      brain_first_ms: c.brain_first_ms ?? '', brain_ms: c.brain_ms ?? '', brain_rounds: c.rounds || '',
      tools: c.tools.map(t => t.name + (t.ok ? '' : '!')).join(' '), tools_ms: c.tools.map(t => t.ms).join(' '),
      reply_ms: m.reply != null && m.heard != null ? m.reply - m.heard : '',
      tts_engine: v.engine || '', tts_tried: (v.tried || []).join(' | '),
      tts_first_ms: v.startMs ?? '', speak_first_ms: m.audio ?? '', total_ms: this.atEnd ?? m.done ?? '',
      provider: c.provider || '', model: c.model || '', thinking: c.thinking ?? '',
      voice: cfg.voice.tts.engine, piper_voice: cfg.voice.tts.piper,
      reply_chars: (c.reply || '').length, sys_chars: c.sys_chars ?? '', tool_schema_chars: c.tool_schema_chars ?? '',
      interrupted: c.interrupted ? 1 : '', error: c.error || '', hub: L.hub && L.hub.ok ? 1 : 0
    };
    this.rows.push(row); this.save(); this.flush();
  },

  /* The laptop keeps the real log. Rows stay on the phone until it accepts them, so nothing is lost when it sleeps. */
  flush() {
    if (!cfg.hub.url || !this.rows.length) return Promise.resolve();
    if (this.sending) return this.sending;              // a caller that awaits gets the send already in flight
    this.sending = (async () => {
      const batch = this.rows.slice(0, 50);
      try {
        await http(cfg.hub.url.replace(/\/$/, '') + '/log', { method: 'POST', timeout: 6000, body: { cols: TRACK_COLS, rows: batch } });
        this.rows = this.rows.slice(batch.length); this.save();
      } catch (e) { /* the hub is asleep; the rows wait here and go with the next command */ }
      finally { this.sending = null; }
    })();
    return this.sending;
  },

  /* Everything still on the phone, as a CSV, for when the hub was never reachable. */
  csv() {
    const esc = x => { const s = x == null ? '' : String(x); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    return [TRACK_COLS.join(','), ...this.rows.map(r => TRACK_COLS.map(c => esc(r[c])).join(','))].join('\n');
  },
  clear() { this.rows = []; this.save(); }
};
Track.load();
