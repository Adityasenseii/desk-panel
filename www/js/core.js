'use strict';
/* Core: helpers, settings storage, network layer. */

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const pad = n => String(n).padStart(2, '0');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const toM = t => { const [h, m] = String(t || '0:0').split(':').map(Number); return h * 60 + m; };
const nowM = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const sleepMs = ms => new Promise(r => setTimeout(r, ms));
const uid = () => Math.random().toString(36).slice(2, 9);

const CAP = window.Capacitor;
const IS_APP = !!(CAP && CAP.isNativePlatform && CAP.isNativePlatform());
const PL = (CAP && CAP.Plugins) || {};

/* ---------- Colour ---------- */
const hex2rgb = h => { h = String(h || '#000').replace('#', ''); if (h.length === 3) h = [...h].map(c => c + c).join(''); const n = parseInt(h, 16) || 0; return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
const rgb2hex = c => '#' + c.slice(0, 3).map(x => clamp(Math.round(x), 0, 255).toString(16).padStart(2, '0')).join('');
function hsv2rgb(h, s, v) { const f = n => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); }; return [f(5), f(3), f(1)].map(x => Math.round(x * 255)); }
function rgb2hsv([r, g, b]) { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; let h = 0; if (d) { if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4; h *= 60; if (h < 0) h += 360; } return [h, mx ? d / mx : 0, mx]; }
function k2rgb(k) { const t = k / 100; let r, g, b; if (t <= 66) { r = 255; g = 99.47 * Math.log(t) - 161.12; b = t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04; } else { r = 329.7 * Math.pow(t - 60, -0.1332); g = 288.12 * Math.pow(t - 60, -0.0755); b = 255; } return [r, g, b].map(x => clamp(Math.round(x), 0, 255)); }
const pct255 = v => Math.round((v || 0) / 255 * 100);
const to255 = p => Math.round(p / 100 * 255);
const mmss = s => { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ':' + pad(s % 60); };

/* ---------- Settings ---------- */
const ACCENTS = { mist: ['Mist', '#a9bccd'], ivory: ['Ivory', '#e4dfd5'], sage: ['Sage', '#a8b89f'], copper: ['Copper', '#c9926c'], champagne: ['Champagne', '#cdb894'], lilac: ['Lilac', '#b5a9cf'] };
const PANEL_TYPES = { led: 'LED strip', bulb: 'Bulb', monitor: 'Monitor', proj: 'Projector', timer: 'Focus timer', weather: 'Weather' };
const INFO_WIDGETS = { agenda: 'Calendar', tasks: 'Tasks', news: 'Headlines', markets: 'Markets', weather: 'Weather' };
/* clock fonts: [label, css family, weight] */
const WAKE_PHRASE = () => cfg.voice.phrase === 'hey' ? 'Hey Jarvis' : 'Jarvis';
/* Weights of the four bundled families, plus the faces Android already has: more choice, no extra download. */
const CLOCK_FONTS = {
  tall: ['Tall', "'Oswald', sans-serif", 220],
  condensed: ['Condensed', "'Oswald', sans-serif", 500],
  slim: ['Slim', "'Manrope', sans-serif", 200],
  round: ['Round', "'Manrope', sans-serif", 500],
  heavy: ['Heavy', "'Manrope', sans-serif", 800],
  fine: ['Fine', "'Big Shoulders', sans-serif", 160],
  poster: ['Poster', "'Big Shoulders', sans-serif", 700],
  classic: ['Classic', "'Fraunces', serif", 260],
  editorial: ['Editorial', "'Fraunces', serif", 600],
  mono: ['Mono', 'ui-monospace, monospace', 400],
  system: ['System', 'system-ui, sans-serif', 300]
};

const defMode = (name, o) => ({ id: uid(), name, led: { act: 'keep', color: '#ffd2a0', fx: 'Aurora', bri: 50 }, bulb: { act: 'keep', k: 2700, color: '#ff9a4d', scene: 6, bri: 50 }, monitor: { act: 'keep', bri: 60 }, proj: { act: 'keep', vol: 30 }, timer: false, ...o });
function defaultModes() {
  return [
    defMode('Focus', { id: 'focus', led: { act: 'color', color: '#f3e3cc', fx: 'Aurora', bri: 40 }, bulb: { act: 'white', k: 4500, color: '#ffffff', scene: 15, bri: 85 }, monitor: { act: 'set', bri: 75 }, timer: true }),
    defMode('Evening', { id: 'evening', led: { act: 'color', color: '#ff9a4d', fx: 'Aurora', bri: 40 }, bulb: { act: 'white', k: 2700, color: '#ff9a4d', scene: 6, bri: 45 }, monitor: { act: 'set', bri: 45 } }),
    defMode('Movie', { id: 'movie', led: { act: 'off', color: '#ff9a4d', fx: 'Aurora', bri: 70 }, bulb: { act: 'off', k: 2200, color: '#ff9a4d', scene: 18, bri: 10 }, monitor: { act: 'keep', bri: 0 }, proj: { act: 'on', vol: 35 } }),
    defMode('Gaming', { id: 'gaming', led: { act: 'sync', color: '#7b5cff', fx: 'Aurora', bri: 95 }, bulb: { act: 'off', k: 2700, color: '#7b5cff', scene: 26, bri: 30 }, monitor: { act: 'set', bri: 90 } }),
    defMode('Night', { id: 'night', led: { act: 'color', color: '#ff6a1f', fx: 'Candle', bri: 10 }, bulb: { act: 'white', k: 2200, color: '#ff6a1f', scene: 14, bri: 10 }, monitor: { act: 'set', bri: 20 } }),
    defMode('Off', { id: 'off', led: { act: 'off', color: '#ffffff', fx: 'Solid', bri: 50 }, bulb: { act: 'off', k: 2700, color: '#ffffff', scene: 11, bri: 50 }, monitor: { act: 'keep', bri: 30 }, proj: { act: 'off', vol: 30 } })
  ];
}
const DEFAULT_CFG = () => ({
  v: 6,
  demo: false,
  wled: { host: '' },
  hyperion: { host: '', port: 8090, token: '', instance: 0 },
  hub: { url: '' },
  bulb: { ip: '', key: '' },
  monitor: { index: 0 },
  tv: { ip: '', name: '' },
  calendar: { ics: '', device: false, calId: -1 },
  localEvents: [],
  tasks: [],
  reminders: [],
  weather: { lat: null, lon: null, name: '' },
  news: { feeds: [
    { name: 'Top stories', url: 'https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en' },
    { name: 'Technology', url: 'https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=en-IN&gl=IN&ceid=IN:en' }
  ] },
  markets: { symbols: [{ s: '^NSEI', n: 'Nifty 50' }, { s: '^BSESN', n: 'Sensex' }, { s: 'USDINR=X', n: 'USD / INR' }, { s: 'BTC-INR', n: 'Bitcoin' }] },
  /* holdings: [{ s: 'TCS.NS', n: 'TCS', qty: 10, avg: 3400 }] — prices come from the same source as Markets */
  portfolio: { holdings: [] },
  home: { panels: ['led', 'bulb', 'monitor', 'proj'], modes: ['focus', 'evening', 'off'], next: true, weather: true, today: true },
  info: { widgets: ['agenda', 'tasks', 'news', 'markets', 'weather'] },
  modes: defaultModes(),
  voice: {
    wake: false, phrase: 'jarvis', sens: 0.55, speak: true, name: '', followUp: true, bargeIn: true,
    /* auto = Kokoro on the PC hub when it is on, else Piper on the phone, else the phone's own voice */
    tts: { engine: 'auto', kokoro: 'bm_george', piper: 'vits-piper-en_GB-alan-medium', system: '', speed: 1.0 },
    /* brain: gemini (free key), openai (OpenAI's API), or custom = any OpenAI-compatible server
       (Ollama or LM Studio on the laptop, Groq, OpenRouter…). key/model are Gemini's, oaKey/oaModel OpenAI's,
       url/okey/omodel the custom server's. */
    ai: { provider: 'gemini', key: '', model: 'gemini-flash-latest', oaKey: '', oaModel: 'gpt-5.4-mini', url: '', okey: '', omodel: '',
      persona: 'jarvis', research: true, learn: true, habits: true, suggest: false },
    clap: { on: false, action: 'listen' }
  },
  proactive: { brief: true, briefFrom: '06:00', briefTo: '12:00', meetSpeak: true, meetMin: 5, suggest: true, suggestAt: '21:00', suggestMode: 'movie' },
  auto: { sunset: '', bedtime: '', meeting: true },
  track: true,
  prefs: { idle: 45, nightFrom: '23:00', nightTo: '07:00', h24: false, ampm: true, focus: 25, accent: 'mist', level: 'fill', tapOutside: true, haptics: true, clockFont: 'tall' },
  fav: { colors: ['#ffd2a0', '#ff9a4d', '#ffffff', '#a8c8ff', '#4d6bff', '#a46bff', '#ff4f7b', '#ff3b1f'], effects: ['Solid', 'Breathe', 'Aurora', 'Colorloop', 'Rainbow', 'Fire 2012', 'Pacifica', 'Candle'] }
});
let cfg = DEFAULT_CFG();

function deepMerge(a, b) {
  for (const k in b) {
    if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] && typeof a[k] === 'object' && !Array.isArray(a[k])) deepMerge(a[k], b[k]);
    else a[k] = b[k];
  }
  return a;
}
const Store = {
  /* Saving is only allowed once the stored settings were read cleanly. A read that fails (the phone has
     just booted and storage is not ready yet) must never lead to empty defaults overwriting the real settings. */
  ready: false,
  async load() {
    let a = null, aErr = false;
    for (let i = 0; i < 4; i++) {                    // storage can be briefly unavailable right after boot
      try { a = PL.Preferences ? (await PL.Preferences.get({ key: 'cfg' })).value : null; aErr = false; break; }
      catch (e) { aErr = true; await sleepMs(400); }
    }
    let b = null; try { b = localStorage.getItem('deskpanel.cfg'); } catch (e) {}   // second copy, written on every save
    this.ready = !aErr;
    const parse = r => { try { return r ? JSON.parse(r) : null; } catch (e) { return null; } };
    const pick = [parse(a), parse(b)].filter(Boolean).sort((x, y) => (y._at || 0) - (x._at || 0))[0];   // newest copy wins
    if (!pick) return false;
    try {
      const saved = pick;
      if (!saved.v || saved.v < 2) {               // migrate settings from the first version
        delete saved.prefs; delete saved.fav; saved.v = 2;
      }
      if (saved.v < 3) {                            // v3: new wake word engine, tasks, reminders, Movie mode turns lights off
        if (saved.voice) { delete saved.voice.word; delete saved.voice.key; saved.voice.sens = 0.55; }
        const mv = (saved.modes || []).find(m => m.id === 'movie');
        if (mv && mv.led && mv.led.act === 'sync' && mv.bulb && mv.bulb.act === 'white' && mv.bulb.bri === 10) { mv.led.act = 'off'; mv.bulb.act = 'off'; mv.proj = { act: 'on', vol: (mv.proj && mv.proj.vol) || 35 }; }
        if (saved.info && Array.isArray(saved.info.widgets) && !saved.info.widgets.includes('tasks')) saved.info.widgets.splice(1, 0, 'tasks');
        saved.v = 3;
      }
      if (saved.v < 4) saved.v = 4;                // v4: voice engines, brain, clap, proactive (new keys come from the defaults)
      if (saved.v < 6) {                            // v6: the lite model chose the wrong action too often (it turned "remove the call" into a new event)
        const ai6 = saved.voice && saved.voice.ai;
        if (ai6 && /^gemini-flash-lite-latest$/.test(ai6.model || '')) ai6.model = 'gemini-flash-latest';
      }
      if (saved.v < 5) {                            // v5: "openai" used to mean any compatible server; the conversation and memory move to Mem
        const ai = saved.voice && saved.voice.ai;
        if (ai && ai.provider === 'openai') ai.provider = 'custom';
        if (saved.voice) { this.carry = { chat: saved.voice.chat || [], memory: saved.voice.memory || [] }; delete saved.voice.chat; delete saved.voice.memory; }
        saved.v = 5;
      }
      saved.v = 6;
      cfg = deepMerge(DEFAULT_CFG(), saved);
      return true;
    } catch (e) { return false; }
  },
  _t: null,
  save() {                                          // debounced, so sliders and typing do not hammer storage
    clearTimeout(this._t); this._dirty = true;
    this._t = setTimeout(() => this.flush(), 250);
  },
  async flush() {
    if (!this._dirty) return;
    clearTimeout(this._t); this._dirty = false;
    cfg._at = Date.now();
    const raw = JSON.stringify(cfg);
    try { localStorage.setItem('deskpanel.cfg', raw); } catch (e) {}
    if (PL.Preferences && this.ready) { try { await PL.Preferences.set({ key: 'cfg', value: raw }); } catch (e) {} }
  }
};

/* ---------- Memory store ----------
   What grows over time (the conversation, what Jarvis knows about you, the activity log behind habits) lives
   apart from settings, so a slider move never rewrites it. Kept in IndexedDB with a copy in localStorage;
   the newer copy wins, as with settings. */
const MEM_DEFAULT = () => ({ chat: [], facts: [], people: [], profile: '', log: [], learnedAt: 0, _at: 0 });
const Mem = {
  data: MEM_DEFAULT(), ready: false, _t: null, db: null,
  idb() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise(res => {
      try { const r = indexedDB.open('deskpanel-mem', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => { this.db = r.result; res(this.db); }; r.onerror = () => res(null); }
      catch (e) { res(null); }
    });
  },
  async idbGet() { const db = await this.idb(); if (!db) return null; return new Promise(res => { try { const q = db.transaction('kv').objectStore('kv').get('mem'); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); } catch (e) { res(null); } }); },
  async idbPut(v) { const db = await this.idb(); if (!db) return; try { db.transaction('kv', 'readwrite').objectStore('kv').put(v, 'mem'); } catch (e) {} },
  async load() {
    let a = null, b = null;
    try { a = await this.idbGet(); } catch (e) {}
    try { const r = localStorage.getItem('deskpanel.mem'); b = r ? JSON.parse(r) : null; } catch (e) {}
    const pick = [a, b].filter(x => x && typeof x === 'object').sort((x, y) => (y._at || 0) - (x._at || 0))[0];
    this.data = Object.assign(MEM_DEFAULT(), pick || {});
    for (const k of ['chat', 'facts', 'people', 'log']) if (!Array.isArray(this.data[k])) this.data[k] = [];
    this.ready = true;
    return !!pick;
  },
  save() {
    if (!this.ready) return;
    clearTimeout(this._t);
    this._dirty = true;
    this._t = setTimeout(() => this.flush(), 800);
  },
  /* Write now: also called when the app goes to the background, where a pending write could be lost. */
  flush() {
    if (!this.ready || !this._dirty) return;
    clearTimeout(this._t); this._dirty = false;
    this.data._at = Date.now();
    const json = JSON.stringify(this.data);
    try { localStorage.setItem('deskpanel.mem', json); }
    catch (e) {   // localStorage is small: keep the newest half of the log there; IndexedDB keeps everything
      try { localStorage.setItem('deskpanel.mem', JSON.stringify({ ...this.data, log: this.data.log.slice(-800), chat: this.data.chat.slice(-60) })); } catch (x) {}
    }
    this.idbPut(JSON.parse(json));
  },
  reset(part) { if (part) this.data[part] = MEM_DEFAULT()[part]; else this.data = MEM_DEFAULT(); this.save(); }
};

/* ---------- Feedback ---------- */
const buzz = (style = 'LIGHT') => { if (cfg.prefs.haptics && PL.Haptics) PL.Haptics.impact({ style }).catch(() => {}); };
let toastT;
function toast(msg, ms = 2600) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms); }
const lastToast = {};
function toastOnce(key, msg, every = 20000) { if (Date.now() - (lastToast[key] || 0) > every) { lastToast[key] = Date.now(); toast(msg); } }

/* ---------- Network ----------
   In the app, fetch() is patched by Capacitor to use the phone's native HTTP (no browser limits).
   Opened in a browser from the PC hub, calls to home-network devices go through the hub's relay. */
let RELAY = null;
const isLan = h => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|127\.)/.test(h) || /^localhost(:|$)/.test(h) || /\.local(:|$)/.test(h);
function viaRelay(url, method) {
  if (!RELAY) return url;
  const m = url.match(/^(https?):\/\/([^/?#]+)(.*)$/);
  if (!m || m[2] === location.host) return url;
  if (!isLan(m[2]) && (method !== 'GET' || /open-meteo\.com$/.test(m[2]))) return url;   // Open-Meteo allows browsers directly
  return `${RELAY}/relay/${m[1]}/${m[2]}${m[3] && m[3].startsWith('/') ? m[3] : '/' + (m[3] || '')}`;
}
class NetError extends Error { constructor(msg, kind, status) { super(msg); this.kind = kind; this.status = status; } }
/* Error bodies come in many shapes: {detail}, {error: "..."}, {error: {message}} (Google, OpenAI), {message}. */
const errText = j => { if (!j || typeof j !== 'object') return ''; const e = j.error; return String(j.detail || (typeof e === 'string' ? e : e && (e.message || e.status)) || j.message || ''); };
async function http(url, { method = 'GET', body, headers = {}, timeout = 4000, text = false, retry = method === 'GET' ? 1 : 0 } = {}) {
  const real = viaRelay(url, method);
  const opts = { method, headers: { ...headers } };
  if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  for (let attempt = 0; ; attempt++) {
    try {
      const req = fetch(real, opts).then(async r => {
        if (!r.ok) { let d = ''; try { d = errText(await r.clone().json()); } catch (e) {} throw new NetError(d || 'The device answered with error ' + r.status, 'http', r.status); }
        const tx = await r.text();
        if (text) return tx;
        try { return JSON.parse(tx); } catch (e) { return tx; }
      });
      const to = sleepMs(timeout).then(() => { throw new NetError('No answer within ' + (timeout / 1000) + ' s', 'timeout'); });
      return await Promise.race([req, to]);
    } catch (e) {
      if (attempt >= retry || (e.kind === 'http')) throw e;
      await sleepMs(250 + attempt * 400);
    }
  }
}
function explain(e) {
  const m = String(e && e.message || e);
  if (/Failed to fetch|NetworkError|Load failed|ERR_/i.test(m)) return IS_APP || RELAY ? 'Not reachable. Check the address and that it is on the same Wi-Fi.' : 'This preview cannot reach your network. Open the app from the PC hub or install the APK.';
  return m;
}
const hostOnly = h => String(h || '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
const normHub = u => { let h = hostOnly(u); if (!h) return ''; if (!/:\d+$/.test(h)) h += ':8765'; return 'http://' + h; };
const isIPish = h => /^(\d{1,3}\.){3}\d{1,3}(:\d+)?$/.test(h) || /\.local(:\d+)?$/.test(h) || /^[a-z0-9-]+(:\d+)?$/i.test(h);

const thr = {};
function throttle(key, fn, ms = 120) {
  const t = thr[key] || (thr[key] = { last: 0, timer: null });
  t.fn = fn;
  const now = Date.now();
  if (now - t.last >= ms) { t.last = now; fn(); }
  else if (!t.timer) t.timer = setTimeout(() => { t.timer = null; t.last = Date.now(); t.fn(); }, ms - (now - t.last));
}

/* ---------- Device health (shared by all connectors) ---------- */
const Health = {};
function healthOk(k) { Health[k] = { state: 'ok', msg: '', fails: 0, at: Date.now() }; }
function healthFail(k, e) { const h = Health[k] || { fails: 0 }; Health[k] = { state: 'err', msg: explain(e), fails: (h.fails || 0) + 1, at: Date.now() }; }
const healthState = k => (Health[k] && Health[k].state) || 'unknown';
/* After repeated failures, poll less often so a device that is off does not slow the app down. */
const pollDue = (k, base) => { const h = Health[k]; if (!h || h.state === 'ok') return true; const wait = Math.min(20000, base * Math.pow(2, Math.min(h.fails, 4))); return Date.now() - h.at > wait; };
/* A sleeping phone radio or a laptop that briefly dropped off Wi-Fi leaves everything backed off.
   Touching the panel, or coming back to it, means someone is looking: retry at once. */
function healthRetryNow() { for (const k in Health) if (Health[k].state === 'err') Health[k].fails = 0, Health[k].at = 0; }
