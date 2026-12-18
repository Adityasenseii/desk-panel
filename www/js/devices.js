'use strict';
/* Devices, modes and information sources. */

const L = {
  wled: { info: null, state: null, effects: [], palettes: [], presets: [], slot: 0, lastFx: null },
  hyp: { sync: false, ver: '' },
  hub: { feat: {}, ver: '' },
  mon: { bri: null },
  bulb: { on: false, bri: 50, k: 2700, rgb: null, scene: 0, speed: 100 },
  tv: { online: false, vol: 0, muted: false, app: '', title: '', artist: '', playing: false, dur: 0, pos: 0, at: 0, paired: false },
  wx: null,
  cal: { events: [], err: '' },
  news: { items: [], err: '', at: 0 },
  mk: { quotes: {}, err: '', at: 0 },
  timer: { dur: 25 * 60, end: 0, left: 25 * 60, running: false },
  mode: null
};
const WIZ_SCENES = [[6, 'Cozy'], [5, 'Fireplace'], [29, 'Candlelight'], [11, 'Warm white'], [30, 'Golden white'], [12, 'Daylight'], [13, 'Cool white'], [15, 'Focus'], [16, 'Relax'], [18, 'TV time'], [14, 'Night light'], [10, 'Bedtime'], [9, 'Wake-up'], [3, 'Sunset'], [1, 'Ocean'], [7, 'Forest'], [2, 'Romance'], [4, 'Party'], [26, 'Club'], [8, 'Pastel colors'], [17, 'True colors'], [19, 'Plant growth'], [20, 'Spring'], [21, 'Summer'], [22, 'Fall'], [23, 'Deep dive'], [24, 'Jungle'], [25, 'Mojito'], [31, 'Pulse'], [32, 'Steampunk'], [27, 'Christmas'], [28, 'Halloween'], [33, 'Diwali'], [36, 'Snowy sky']];
const wizSceneName = id => (WIZ_SCENES.find(s => s[0] === id) || [0, 'Scene ' + id])[1];

/* ================= WLED (the strip behind the monitor) ================= */
const segs = () => (L.wled.state?.seg || []).filter(s => (s.stop ?? 0) > (s.start ?? 0) || s.len);
const mainSeg = () => segs()[0] || null;
const fxList = () => L.wled.effects.map((n, i) => ({ n, i })).filter(x => x.n && x.n !== 'RSVD' && x.n !== '-');
const fxName = i => L.wled.effects[i] || 'Effect ' + i;
const fxIndex = name => L.wled.effects.findIndex(n => n && n.toLowerCase() === String(name).toLowerCase());
const allSegs = obj => ({ seg: segs().map(s => ({ id: s.id, ...obj })) });
function mergeWled(st, p) {
  if (!st) return;
  for (const k of Object.keys(p)) {
    if (k === 'v') continue;
    if (k === 'seg') {
      (Array.isArray(p.seg) ? p.seg : [p.seg]).forEach(sp => {
        const targets = sp.id != null ? st.seg.filter(s => s.id === sp.id) : st.seg;
        targets.forEach(s => { for (const kk in sp) { if (kk === 'id') continue; if (kk === 'col') sp.col.forEach((c, i) => { if (c && c.length) s.col[i] = c; }); else s[kk] = sp[kk]; } });
      });
    } else if (k === 'nl') st.nl = { ...(st.nl || {}), ...p.nl };
    else st[k] = p[k];
  }
}
let wSeq = 0;
const Wled = {
  base: () => 'http://' + hostOnly(cfg.wled.host),
  configured: () => cfg.demo || !!cfg.wled.host,
  async load(full) {
    if (cfg.demo || !cfg.wled.host || !pollDue('wled', 4000)) return;
    try {
      if (full || !L.wled.effects.length) {
        const j = await http(this.base() + '/json', { timeout: 6000 });
        L.wled.state = j.state; L.wled.info = j.info; L.wled.effects = j.effects || []; L.wled.palettes = j.palettes || [];
        try {
          const p = await http(this.base() + '/presets.json', { timeout: 5000 });
          L.wled.presets = Object.entries(p || {}).filter(([k, v]) => k !== '0' && v && v.n).map(([k, v]) => ({ id: +k, n: v.n })).sort((a, b) => a.id - b.id);
        } catch (e) { L.wled.presets = []; }
      } else {
        const seq = wSeq, j = await http(this.base() + '/json/si');
        if (seq === wSeq) { L.wled.state = j.state; L.wled.info = j.info; }
      }
      const fx = mainSeg()?.fx; if (fx) L.wled.lastFx = fx;
      healthOk('wled');
    } catch (e) { healthFail('wled', e); }
  },
  async set(patch) {
    mergeWled(L.wled.state, patch);
    if (cfg.demo || !cfg.wled.host) return;
    const seq = ++wSeq;
    try {
      const st = await http(this.base() + '/json/state', { method: 'POST', body: { ...patch, v: true }, retry: 1 });
      if (seq === wSeq && st && st.seg) L.wled.state = st;
      healthOk('wled');
    } catch (e) { healthFail('wled', e); toastOnce('wled', 'LED strip: ' + explain(e)); }
  },
  async test(host) {
    const j = await http('http://' + hostOnly(host) + '/json/info', { timeout: 5000 });
    if (!j || !j.leds) throw new Error('Something answered, but it is not WLED.');
    return `${j.name || 'WLED'} · ${j.leds.count} LEDs · version ${j.ver}`;
  }
};

/* ================= Hyperion (screen sync) ================= */
const Hyp = {
  configured: () => cfg.demo || !!cfg.hyperion.host,
  rpc(body, c = cfg.hyperion) {
    return http('http://' + hostOnly(c.host) + ':' + (c.port || 8090) + '/json-rpc', { method: 'POST', body, retry: 1, headers: c.token ? { Authorization: 'token ' + c.token } : {} });
  },
  async load() {
    if (cfg.demo || !cfg.hyperion.host || !pollDue('hyp', 6000)) return;
    try {
      const r = await this.rpc({ command: 'serverinfo' });
      if (r && r.success === false) throw new Error(r.error || 'Hyperion refused the request. Check the API token.');
      const led = (r.info?.components || []).find(c => c.name === 'LEDDEVICE');
      L.hyp.sync = !!(led && led.enabled);
      L.hyp.ver = r.info?.hyperion?.[0]?.version || '';
      healthOk('hyp');
    } catch (e) { healthFail('hyp', e); }
  },
  async setSync(on) {
    L.hyp.sync = on;
    if (cfg.demo || !cfg.hyperion.host) return;
    try {
      const r = await this.rpc({ command: 'componentstate', componentstate: { component: 'LEDDEVICE', state: on } });
      if (r && r.success === false) throw new Error(r.error || 'Hyperion refused the request');
      healthOk('hyp');
    } catch (e) { healthFail('hyp', e); toastOnce('hyp', 'Screen sync: ' + explain(e)); }
  },
  async test(c) {
    const r = await this.rpc({ command: 'serverinfo' }, c);
    if (r && r.success === false) throw new Error(r.error || 'Refused. If API authentication is on in Hyperion, add a token.');
    const led = (r.info?.components || []).find(x => x.name === 'LEDDEVICE');
    return `Hyperion ${r.info?.hyperion?.[0]?.version || ''} · LED output ${led && led.enabled ? 'on' : 'off'}`;
  }
};

/* ================= PC hub ================= */
const Hub = {
  base: () => normHub(cfg.hub.url),
  configured: () => cfg.demo || !!cfg.hub.url,
  async load() {
    if (cfg.demo || !cfg.hub.url || !pollDue('hub', 4000)) return;
    try {
      const s = await http(this.base() + '/state', { timeout: 7000 });
      L.hub.feat = s.features || {};
      healthOk('hub');
      if (s.monitor) { if (s.monitor.ok) { L.mon.bri = s.monitor.bri; healthOk('mon'); } else healthFail('mon', s.monitor.error || 'The PC cannot reach the monitor. Turn on DDC/CI in its menu.'); }
      if (s.tv) { Object.assign(L.tv, s.tv, { at: Date.now() }); s.tv.ok === false ? healthFail('tv', s.tv.error || 'Not reachable') : healthOk('tv'); }
    } catch (e) {
      /* Wi-Fi on a phone drops a packet now and then, and the laptop blips when it wakes. One missed poll
         is not an outage: say nothing until a second one fails, so the panel stops crying wolf. */
      if (Health.hub && Health.hub.soft) { healthFail('hub', e); healthFail('mon', 'PC hub not reachable'); healthFail('tv', 'PC hub not reachable'); }
      else Health.hub = { state: 'ok', msg: '', fails: 0, at: 0, soft: 1 };   // at 0, so the retry happens on the next tick
    }
  },
  async send(path, body, key, label) {
    if (cfg.demo) return demoHub(path, body);
    if (!cfg.hub.url) { toastOnce('nohub', 'Set up the PC hub in Settings first'); return; }
    try { const r = await http(this.base() + path, { method: 'POST', body, retry: 1, timeout: 6000 }); if (key) healthOk(key); return r; }
    catch (e) { if (key) healthFail(key, e); toastOnce(key || 'hub', (label || 'PC hub') + ': ' + explain(e)); }
  },
  async test(url) {
    const s = await http(normHub(url) + '/health', { timeout: 5000 });
    if (!s.deskpanel) throw new Error('Something answered, but it is not the Desk panel hub.');
    return 'Hub is running on ' + (s.host || 'your PC');
  },
  async config(o) { if (!cfg.demo && cfg.hub.url) return http(this.base() + '/config', { method: 'POST', body: o }); }
};

/* ================= WiZ bulb ================= */
/* The installed app talks to the bulb directly over the local network (UDP 38899), so the PC is not needed.
   In a browser (testing from the hub), the hub forwards the same messages. */
const Wiz = {
  configured: () => cfg.demo || !!cfg.bulb.ip,
  direct: () => !!PL.WizUdp,
  /* Newer WiZ firmware ("env":"pro") refuses unsigned writes with -32602 Invalid params.
     Signed form: sigTs inside params, plus top-level env/hmac = base64 HMAC-SHA256 of the
     compact params JSON, keyed with the hex-decoded signing key. Reads stay unsigned. */
  async sign(method, params) {
    const key = (cfg.bulb.key || '').trim();
    if (!key || !method.startsWith('set') || !globalThis.crypto?.subtle) return { method, params };
    const p = { ...params, sigTs: Math.floor(Date.now() / 1000) };
    const raw = Uint8Array.from(key.match(/../g).map(h => parseInt(h, 16)));
    const k = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(JSON.stringify(p)));
    return { method, params: p, env: 'pro', hmac: btoa(String.fromCharCode(...new Uint8Array(sig))) };
  },
  async rpc(method, params = {}, ip = cfg.bulb.ip, timeout = 1500) {
    for (let attempt = 0; attempt < 2; attempt++) {         // UDP can drop a packet, so try twice
      try {
        if (PL.WizUdp) { const message = JSON.stringify(await this.sign(method, params)); const r = await PL.WizUdp.send({ ip, message, timeout }); return JSON.parse(r.response); }
        if (cfg.hub.url) return await http(Hub.base() + '/wiz', { method: 'POST', body: { ip, method, params, key: (cfg.bulb.key || '').trim() }, timeout: timeout + 2500 });
        throw new NetError('Install the app, or run the PC hub, to control the bulb.', 'none');
      } catch (e) { if (attempt || e.kind === 'none') throw e; await sleepMs(150); }
    }
  },
  read(r) {
    const p = r && r.result; if (!p) throw new Error('The bulb sent an unexpected answer');
    const b = L.bulb;
    b.on = !!p.state; b.bri = p.dimming ?? b.bri; b.scene = p.sceneId || 0; b.speed = p.speed ?? b.speed;
    if (p.temp) { b.k = p.temp; b.rgb = null; }
    else if (p.r != null && (p.r || p.g || p.b) && !p.sceneId) b.rgb = [p.r, p.g, p.b];
  },
  async load() {
    if (cfg.demo || !cfg.bulb.ip || !pollDue('bulb', 5000)) return;
    try { this.read(await this.rpc('getPilot')); healthOk('bulb'); } catch (e) { healthFail('bulb', e); }
  },
  async set(params) {
    if (cfg.demo || !cfg.bulb.ip) return;
    try {
      const r = await this.rpc('setPilot', params);
      if (r && r.error) throw new Error(r.error.message || 'The bulb refused the command');
      healthOk('bulb');
    } catch (e) { healthFail('bulb', e); toastOnce('bulb', 'Bulb: ' + explain(e)); }
  },
  async test(ip) {
    const r = await this.rpc('getPilot', {}, ip, 2000);
    if (!r || !r.result) throw new Error('Something answered, but not like a WiZ bulb.');
    return `WiZ bulb answered · ${r.result.state ? 'on, ' + r.result.dimming + '%' : 'off'}`;
  },
  async discover() {
    if (PL.WizUdp) { const r = await PL.WizUdp.discover({ timeout: 2500 }); return (r.bulbs || []).map(b => ({ ip: b.ip, mac: b.mac || '' })); }
    if (cfg.hub.url) return (await http(Hub.base() + '/wiz/discover', { timeout: 8000 })).bulbs || [];
    throw new Error('Finding bulbs needs the installed app or the PC hub.');
  }
};

/* ================= Monitor (through the hub) ================= */
const Mon = {
  configured: () => cfg.demo || !!cfg.hub.url,
  set(bri) { L.mon.bri = bri; return Hub.send('/monitor', { bri, index: cfg.monitor.index }, 'mon', 'Monitor'); }
};

/* ================= Projector (Google TV, through the hub) ================= */
const TV = {
  configured: () => cfg.demo || (!!cfg.hub.url && !!cfg.tv.ip),
  vol(v) { L.tv.vol = v; return Hub.send('/tv/volume', { level: v }, 'tv', 'Projector'); },
  media(action) { return Hub.send('/tv/media', { action }, 'tv', 'Projector'); },
  key(key) { return Hub.send('/tv/key', { key }, 'tvkey', 'Projector remote'); },
  standby() { return Hub.send('/tv/standby', {}, 'tvkey', 'Projector'); },
  /* Only works if the projector keeps its network on in standby; otherwise its remote is needed. */
  wake() { return http(Hub.base() + '/tv/key', { method: 'POST', body: { key: 'WAKEUP' }, timeout: 6000, retry: 0 }).catch(() => {}); }
};
const tvPos = () => L.tv.playing ? Math.min(L.tv.dur || 0, L.tv.pos + (Date.now() - L.tv.at) / 1000) : L.tv.pos;

/* ================= Discovery ================= */
const Discover = {
  async all() {
    const out = { wled: [], hyperion: [], wiz: [], cast: [], monitors: [], via: '' };
    if (cfg.hub.url) {
      try { Object.assign(out, await http(Hub.base() + '/discover', { timeout: 25000, retry: 0 }), { via: 'hub' }); return out; }
      catch (e) { out.err = 'PC hub: ' + explain(e); }
    }
    if (IS_APP) {
      out.via = 'phone';
      try { out.wiz = await Wiz.discover(); } catch (e) {}
      out.wled = await this.scanWled();
    }
    return out;
  },
  /* Without the hub, look for WLED on the phone's likely subnet. */
  async scanWled() {
    const known = [cfg.bulb.ip, hostOnly(cfg.hub.url), cfg.hyperion.host, cfg.tv.ip].map(h => (h || '').match(/^(\d+\.\d+\.\d+)\./)).filter(Boolean).map(m => m[1]);
    const nets = [...new Set([...known, '192.168.1', '192.168.0'])].slice(0, 2);
    const found = [];
    for (const net of nets) {
      const ips = Array.from({ length: 254 }, (_, i) => `${net}.${i + 1}`);
      for (let i = 0; i < ips.length; i += 48) {
        await Promise.all(ips.slice(i, i + 48).map(async ip => {
          try { const j = await http(`http://${ip}/json/info`, { timeout: 900, retry: 0 }); if (j && j.leds) found.push({ ip, name: j.name, leds: j.leds.count }); } catch (e) {}
        }));
      }
      if (found.length) break;
    }
    return found;
  }
};

/* ================= Calendar (private ICS link) ================= */
function parseICS(txt) {
  const lines = txt.replace(/\r\n[ \t]/g, '').split(/\r?\n/);
  const evs = []; let cur = null;
  for (const ln of lines) {
    if (ln === 'BEGIN:VEVENT') cur = { ex: [] };
    else if (ln === 'END:VEVENT') { if (cur && cur.start) evs.push(cur); cur = null; }
    else if (cur) {
      const i = ln.indexOf(':'); if (i < 0) continue;
      const key = ln.slice(0, i), val = ln.slice(i + 1), name = key.split(';')[0];
      if (name === 'DTSTART') { cur.start = icsDate(val); cur.allDay = /VALUE=DATE(?!-)/.test(key) || /^\d{8}$/.test(val); }
      else if (name === 'DTEND') cur.end = icsDate(val);
      else if (name === 'SUMMARY') cur.title = val.replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\n/gi, ' ');
      else if (name === 'RRULE') cur.rrule = Object.fromEntries(val.split(';').map(p => p.split('=')));
      else if (name === 'EXDATE') val.split(',').forEach(v => { const d = icsDate(v); if (d) cur.ex.push(d.toDateString()); });
      else if (name === 'STATUS') cur.status = val;
    }
  }
  return evs.filter(e => e.status !== 'CANCELLED' && e.start);
}
function icsDate(v) {
  const m = String(v).match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/);
  if (!m) return null;
  const [, y, mo, d, h = '0', mi = '0', s = '0', z] = m;
  return z ? new Date(Date.UTC(+y, mo - 1, +d, +h, +mi, +s)) : new Date(+y, mo - 1, +d, +h, +mi, +s);
}
function expandEvents(evs, from, to) {
  const out = [], DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  for (const e of evs) {
    const dur = e.end ? e.end - e.start : 30 * 60e3;
    if (!e.rrule || !['DAILY', 'WEEKLY'].includes(e.rrule.FREQ)) { if (e.start >= from && e.start < to) out.push(e); continue; }
    const r = e.rrule, interval = +(r.INTERVAL || 1), until = r.UNTIL ? icsDate(r.UNTIL) : null;
    const byday = r.BYDAY ? r.BYDAY.split(',').map(x => x.slice(-2)) : [DAYS[e.start.getDay()]];
    for (let d = new Date(from); d < to; d.setDate(d.getDate() + 1)) {
      const occ = new Date(d.getFullYear(), d.getMonth(), d.getDate(), e.start.getHours(), e.start.getMinutes());
      if (occ < e.start || (until && occ > until)) continue;
      const days = Math.round((new Date(occ.getFullYear(), occ.getMonth(), occ.getDate()) - new Date(e.start.getFullYear(), e.start.getMonth(), e.start.getDate())) / 864e5);
      if (r.FREQ === 'DAILY' && days % interval) continue;
      if (r.FREQ === 'WEEKLY' && (!byday.includes(DAYS[occ.getDay()]) || Math.floor(days / 7) % interval)) continue;
      if (e.ex.includes(occ.toDateString())) continue;
      out.push({ ...e, start: occ, end: new Date(occ.getTime() + dur) });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}
const Cal = {
  url: u => String(u || cfg.calendar.ics).trim().replace(/^webcal:/, 'https:'),
  range() { const from = new Date(); from.setHours(0, 0, 0, 0); const to = new Date(from); to.setDate(to.getDate() + 8); return [from, to]; },
  /* Events added by voice when the phone calendar is not connected are kept on the panel. */
  local() { const n = Date.now() - 864e5; return (cfg.localEvents || []).filter(e => e.end > n).map(e => ({ title: e.title, start: new Date(e.start), end: new Date(e.end), where: e.where, local: true })); },
  mergeLocal() { L.cal.events = [...L.cal.events.filter(e => !e.local), ...this.local()].sort((a, b) => a.start - b.start); },
  async load() {
    if (cfg.demo) return;
    const [from, to] = this.range();
    if (cfg.calendar.device && phoneCal()) {
      try {
        const r = await PL.DeskSystem.listEvents({ from: +from, to: +to });
        L.cal = { events: (r.events || []).filter(e => !e.allDay).map(e => ({ id: e.id, title: e.title, start: new Date(e.start), end: new Date(e.end), where: e.location })), err: '' };
        this.mergeLocal(); healthOk('cal');
      } catch (e) { L.cal.err = explain(e); healthFail('cal', e); this.mergeLocal(); }
      return;
    }
    if (!cfg.calendar.ics) { this.mergeLocal(); return; }
    try {
      const txt = await http(this.url(), { text: true, timeout: 12000 });
      this.raw = txt;
      L.cal = { events: expandEvents(parseICS(txt), from, to).filter(e => !e.allDay), err: '' };
      this.mergeLocal(); healthOk('cal');
    } catch (e) { L.cal.err = explain(e); healthFail('cal', e); this.mergeLocal(); }
  },
  async test(u) {
    const txt = await http(this.url(u), { text: true, timeout: 12000 });
    if (!/BEGIN:VCALENDAR/.test(txt)) throw new Error('That link did not return a calendar. Use the secret iCal address.');
    return parseICS(txt).length + ' events found';
  }
};

/* ================= Weather (Open-Meteo, no key) ================= */
const WX = {
  words: c => c === 0 ? 'Clear' : c <= 2 ? 'Partly cloudy' : c === 3 ? 'Cloudy' : c <= 48 ? 'Fog' : c <= 57 ? 'Drizzle' : c <= 67 ? 'Rain' : c <= 77 ? 'Snow' : c <= 82 ? 'Showers' : 'Thunderstorm',
  async load() {
    if (cfg.demo || cfg.weather.lat == null) return;
    try {
      const w = cfg.weather;
      const u = `https://api.open-meteo.com/v1/forecast?latitude=${w.lat}&longitude=${w.lon}&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code&hourly=temperature_2m,precipitation_probability,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max&timezone=auto&forecast_days=2`;
      const j = await http(u, { timeout: 9000 });
      const nowIso = Date.now();
      const hrs = j.hourly.time.map((t, i) => ({ t: new Date(t).getTime(), temp: Math.round(j.hourly.temperature_2m[i]), rain: j.hourly.precipitation_probability[i], code: j.hourly.weather_code[i] })).filter(h => h.t > nowIso - 30 * 60e3).slice(0, 8);
      L.wx = {
        t: Math.round(j.current.temperature_2m), feels: Math.round(j.current.apparent_temperature), hum: j.current.relative_humidity_2m, code: j.current.weather_code,
        hi: Math.round(j.daily.temperature_2m_max[0]), lo: Math.round(j.daily.temperature_2m_min[0]), rain: j.daily.precipitation_probability_max[0],
        sunrise: new Date(j.daily.sunrise[0]).getTime(), sunset: new Date(j.daily.sunset[0]).getTime(), hours: hrs, name: w.name,
        tomorrow: j.daily.temperature_2m_max[1] != null ? { high_c: Math.round(j.daily.temperature_2m_max[1]), low_c: Math.round(j.daily.temperature_2m_min[1]), rain_chance: j.daily.precipitation_probability_max[1], sky: j.daily.weather_code ? WX.words(j.daily.weather_code[1]) : undefined } : null
      };
      healthOk('wx');
    } catch (e) { healthFail('wx', e); }
  },
  async search(q) {
    const j = await http('https://geocoding-api.open-meteo.com/v1/search?count=6&name=' + encodeURIComponent(q), { timeout: 8000 });
    return (j.results || []).map(r => ({ name: r.name, lat: r.latitude, lon: r.longitude, where: [r.admin1, r.country].filter(Boolean).join(', ') }));
  }
};

/* ================= Headlines (RSS) ================= */
const News = {
  async load() {
    if (cfg.demo || !cfg.news.feeds.length) return;
    const all = [];
    await Promise.all(cfg.news.feeds.map(async f => {
      try {
        const xml = new DOMParser().parseFromString(await http(f.url, { text: true, timeout: 10000 }), 'text/xml');
        xml.querySelectorAll('item').forEach(it => {
          let title = it.querySelector('title')?.textContent?.trim() || '';
          let src = it.querySelector('source')?.textContent?.trim() || f.name;
          const m = title.match(/^(.*) - ([^-]{2,40})$/); if (m) { title = m[1]; src = src || m[2]; if (src === f.name) src = m[2]; }
          const t = Date.parse(it.querySelector('pubDate')?.textContent || '') || 0;
          if (title) all.push({ title, src, t, link: it.querySelector('link')?.textContent?.trim() || '' });
        });
      } catch (e) { L.news.err = f.name + ': ' + explain(e); }
    }));
    const seen = new Set();
    L.news.items = all.sort((a, b) => b.t - a.t).filter(x => { const k = x.title.toLowerCase().slice(0, 60); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 14);
    L.news.at = Date.now();
    if (L.news.items.length) L.news.err = '';
  }
};

/* ================= Markets (Yahoo Finance chart data, no key; unofficial) ================= */
const Markets = {
  async load() {
    if (cfg.demo || !cfg.markets.symbols.length) return;
    await Promise.all(cfg.markets.symbols.map(async ({ s }) => {
      try {
        const j = await http(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?range=1d&interval=15m`, { timeout: 9000 });
        const r = j.chart.result[0], meta = r.meta;
        const closes = (r.indicators.quote[0].close || []).filter(x => x != null);
        const price = meta.regularMarketPrice ?? closes.at(-1), prev = meta.chartPreviousClose ?? meta.previousClose;
        L.mk.quotes[s] = { price, prev, chg: prev ? (price - prev) / prev * 100 : 0, cur: meta.currency, spark: closes, at: Date.now() };
      } catch (e) { L.mk.err = s + ': ' + explain(e); }
    }));
    L.mk.at = Date.now();
  },
  async test(s) {
    const j = await http(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?range=1d&interval=1h`, { timeout: 9000 });
    const meta = j.chart.result[0].meta; return (meta.shortName || meta.symbol) + ' · ' + meta.regularMarketPrice;
  }
};

/* ================= Actions used by the UI and voice ================= */
function ledMode() {
  if ((Hyp.configured() && L.hyp.sync) || L.wled.info?.live) return 'sync';
  const s = mainSeg();
  return !s || s.fx === 0 ? 'color' : 'effect';
}
const segColor = (slot = 0) => { const c = mainSeg()?.col?.[slot]; return c ? rgb2hex(c) : '#000000'; };
async function leaveSync() { if (ledMode() === 'sync' && Hyp.configured()) await Hyp.setSync(false); }
/* WLED keeps showing the live stream for a couple of seconds after Hyperion stops, then falls back to the
   state it held before the stream started, which is usually off. That is why picking a colour or an effect
   made the strip go dark a moment later. Send the new state, and send it again once the stream has ended. */
async function applyAfterSync(patch) {
  const wasSync = ledMode() === 'sync';
  await leaveSync();
  mergeWled(L.wled.state, patch);
  Wled.set(patch);
  if (wasSync) setTimeout(() => Wled.set(patch), 3200);
}

const Act = {
  ledPower(on) { Wled.set({ on }); L.mode = null; typeof Habit !== 'undefined' && Habit.log('strip', on ? 'on' : 'off'); },
  ledBri(p, final) {
    const b = Math.max(1, to255(p));
    mergeWled(L.wled.state, { bri: b, on: p > 0 });
    final ? Wled.set({ bri: b, on: p > 0 }) : throttle('wb', () => Wled.set({ bri: L.wled.state.bri, on: L.wled.state.on }), 140);
    L.mode = null;
  },
  async ledMode(m) {
    L.mode = null;
    if (m === 'sync') { await Hyp.setSync(true); Wled.set({ on: true, lor: 0 }); typeof Habit !== 'undefined' && Habit.log('strip', 'sync'); return; }
    const fx = m === 'color' ? 0 : (L.wled.lastFx || Math.max(0, fxIndex('Aurora')) || 2);
    await applyAfterSync({ on: true, lor: 1, ...allSegs({ fx }) });
  },
  ledColor(rgb, final) {
    const s = mainSeg(); if (!s) return;
    const col = s.col.map(c => c.slice()); const old = col[L.wled.slot] || [];
    col[L.wled.slot] = rgb.concat(old.length > 3 ? [old[3]] : []);
    const patch = { on: true, lor: 1, ...allSegs({ col }) };
    mergeWled(L.wled.state, patch);
    if (final) { applyAfterSync(patch); } else throttle('wc', () => Wled.set(patch), 160);
    L.mode = null;
  },
  ledWhite(p, final) {
    const s = mainSeg(); if (!s) return;
    const col = s.col.map(c => c.slice()); col[L.wled.slot][3] = to255(p);
    const patch = allSegs({ col }); mergeWled(L.wled.state, patch);
    final ? Wled.set(patch) : throttle('ww', () => Wled.set(patch), 160);
  },
  async ledFx(i) { if (i > 0) L.wled.lastFx = i; typeof Habit !== 'undefined' && Habit.log('strip', 'fx:' + fxName(i)); await applyAfterSync({ on: true, lor: 1, ...allSegs({ fx: i }) }); L.mode = null; },
  ledPal(i) { Wled.set(allSegs({ pal: i })); },
  ledSx(p, final) { const patch = allSegs({ sx: to255(p) }); mergeWled(L.wled.state, patch); final ? Wled.set(patch) : throttle('sx', () => Wled.set(patch)); },
  ledIx(p, final) { const patch = allSegs({ ix: to255(p) }); mergeWled(L.wled.state, patch); final ? Wled.set(patch) : throttle('ix', () => Wled.set(patch)); },
  async ledPreset(id) { await applyAfterSync({ ps: id, lor: 1 }); L.mode = null; },
  /* WLED ignores its own nightlight while a live stream is driving the strip, so screen sync has to stop
     first or the fade never starts. "Never" cancels a fade that is already counting down. */
  async ledNight(min) {
    if (!min) { Wled.set({ nl: { on: false } }); toast('The strip will stay on'); L.mode = null; return; }
    await applyAfterSync({ on: true, lor: 1, nl: { on: true, dur: min, mode: 1, tbri: 0 } });
    toast(`The strip fades out over ${min} min`);
    L.mode = null;
  },

  bulbPower(on) { L.bulb.on = on; Wiz.set({ state: on }); L.mode = null; typeof Habit !== 'undefined' && Habit.log('bulb', on ? 'on' : 'off'); },
  bulbBri(p, final) {
    const v = clamp(Math.round(p), 0, 100); L.bulb.bri = Math.max(10, v); L.bulb.on = v > 0; L.mode = null;
    const send = () => Wiz.set(L.bulb.on ? { state: true, dimming: L.bulb.bri } : { state: false });
    final ? send() : throttle('bb', send, 220);
  },
  bulbK(k, final) { Object.assign(L.bulb, { k, rgb: null, scene: 0, on: true }); L.mode = null; if (final) typeof Habit !== 'undefined' && Habit.log('bulb', 'k' + Math.round(k / 100) * 100); const send = () => Wiz.set({ state: true, temp: L.bulb.k, dimming: L.bulb.bri }); final ? send() : throttle('bk', send, 220); },
  bulbRgb(rgb, final) { Object.assign(L.bulb, { rgb, scene: 0, on: true }); L.mode = null; const send = () => { const [r, g, b] = L.bulb.rgb; Wiz.set({ state: true, r, g, b, dimming: L.bulb.bri }); }; final ? send() : throttle('br', send, 220); },
  bulbScene(id) { Object.assign(L.bulb, { scene: id, rgb: null, on: true }); L.mode = null; Wiz.set({ state: true, sceneId: id, dimming: L.bulb.bri, speed: L.bulb.speed }); },
  bulbSpeed(p, final) { L.bulb.speed = clamp(Math.round(10 + p * 1.9), 10, 200); if (final && L.bulb.scene) Wiz.set({ state: true, sceneId: L.bulb.scene, speed: L.bulb.speed }); },

  monBri(p, final) { L.mon.bri = p; L.mode = null; if (final) typeof Habit !== 'undefined' && Habit.log('mon', Math.round(p / 10) * 10); final ? Mon.set(p) : throttle('mb', () => Mon.set(L.mon.bri), 350); },
  tvVol(p, final) { L.tv.vol = p; final ? TV.vol(p) : throttle('tv', () => TV.vol(L.tv.vol), 300); },
  tvMedia(a) { if (a === 'play' || a === 'pause') { L.tv.pos = tvPos(); L.tv.at = Date.now(); L.tv.playing = a === 'play'; } TV.media(a); },
  tvKey(k) { TV.key(k); },
  tvStandby() { TV.standby(); if (cfg.demo) L.tv.online = false; },

  timerStart() { const T = L.timer; if (T.left <= 0) T.left = T.dur; if (T.left >= T.dur) typeof Habit !== 'undefined' && Habit.log('timer', Math.round(T.dur / 60)); T.end = Date.now() + T.left * 1000; T.running = true; },
  timerPause() { const T = L.timer; T.left = Math.max(0, (T.end - Date.now()) / 1000); T.running = false; },
  timerReset() { const T = L.timer; T.running = false; if (T.label) { T.label = ''; T.dur = (cfg.prefs.focus || 25) * 60; } T.left = T.dur; },
  timerSet(min) { const T = L.timer; T.label = ''; T.dur = min * 60; if (!T.running) T.left = T.dur; cfg.prefs.focus = min; Store.save(); },
  timerRun(sec, label) { const T = L.timer; T.label = label || 'Timer'; T.dur = sec; T.left = sec; T.end = Date.now() + sec * 1000; T.running = true; }
};

/* ================= Modes ================= */
const modeById = id => cfg.modes.find(m => m.id === id);
async function applyMode(m) {
  if (!m) return;
  const jobs = [];
  // LED strip
  const ld = m.led;
  if (ld.act === 'off') jobs.push(Wled.set({ on: false }));
  else if (ld.act === 'sync') jobs.push((async () => { if (Hyp.configured()) await Hyp.setSync(true); await Wled.set({ on: true, bri: Math.max(1, to255(ld.bri)), lor: 0 }); })());
  else if (ld.act === 'color' || ld.act === 'effect') jobs.push((async () => {
    await leaveSync();
    const fx = ld.act === 'color' ? 0 : Math.max(0, fxIndex(ld.fx));
    const col = [hex2rgb(ld.color), ...(mainSeg()?.col?.slice(1) || [[0, 0, 0], [0, 0, 0]])];
    await Wled.set({ on: true, lor: 1, bri: Math.max(1, to255(ld.bri)), ...allSegs(ld.act === 'color' ? { fx: 0, col } : { fx, col }) });
  })());
  // Bulb
  const bd = m.bulb, dim = clamp(bd.bri, 10, 100);
  if (bd.act === 'off') { L.bulb.on = false; jobs.push(Wiz.set({ state: false })); }
  else if (bd.act === 'white') { Object.assign(L.bulb, { on: true, k: bd.k, rgb: null, scene: 0, bri: dim }); jobs.push(Wiz.set({ state: true, temp: bd.k, dimming: dim })); }
  else if (bd.act === 'color') { const [r, g, b] = hex2rgb(bd.color); Object.assign(L.bulb, { on: true, rgb: [r, g, b], scene: 0, bri: dim }); jobs.push(Wiz.set({ state: true, r, g, b, dimming: dim })); }
  else if (bd.act === 'scene') { Object.assign(L.bulb, { on: true, scene: bd.scene, rgb: null, bri: dim }); jobs.push(Wiz.set({ state: true, sceneId: bd.scene, dimming: dim })); }
  // Monitor
  if (m.monitor.act === 'set' && Mon.configured()) jobs.push(Mon.set(m.monitor.bri));
  // Projector
  if (m.proj.act === 'off' && L.tv.online) jobs.push(TV.standby());
  if (m.proj.act === 'on' && !L.tv.online && TV.configured()) { jobs.push(TV.wake()); typeof Habit !== 'undefined' && Habit.log('proj', 'on'); }
  if (m.proj.act === 'volume' && L.tv.online) jobs.push(TV.vol(m.proj.vol));
  // Timer
  if (m.timer && !L.timer.running) { Act.timerReset(); Act.timerStart(); }
  L.mode = m.id;
  typeof Habit !== 'undefined' && Habit.log('mode', m.id);
  await Promise.allSettled(jobs);
}

/* ================= Demo data (shown only in the preview) ================= */
const DEMO_FX = ['Solid', 'Blink', 'Breathe', 'Wipe', 'Wipe Random', 'Random Colors', 'Sweep', 'Dynamic', 'Colorloop', 'Rainbow', 'Scan', 'Scan Dual', 'Fade', 'Theater', 'Theater Rainbow', 'Running', 'Saw', 'Twinkle', 'Dissolve', 'Dissolve Rnd', 'Sparkle', 'Sparkle Dark', 'Sparkle+', 'Strobe', 'Strobe Rainbow', 'Strobe Mega', 'Blink Rainbow', 'Android', 'Chase', 'Chase Random', 'Chase Rainbow', 'Chase Flash', 'Chase Flash Rnd', 'Rainbow Runner', 'Colorful', 'Traffic Light', 'Sweep Random', 'Chase 2', 'Aurora', 'Stream', 'Scanner', 'Lighthouse', 'Fireworks', 'Rain', 'Tetrix', 'Fire Flicker', 'Gradient', 'Loading', 'Rolling Balls', 'Fairy', 'Two Dots', 'Fairytwinkle', 'Running Dual', 'RSVD', 'Chase 3', 'Tri Wipe', 'Tri Fade', 'Lightning', 'ICU', 'Multi Comet', 'Scanner Dual', 'Stream 2', 'Oscillate', 'Pride 2015', 'Juggle', 'Palette', 'Fire 2012', 'Colorwaves', 'Bpm', 'Fill Noise', 'Noise 1', 'Noise 2', 'Noise 3', 'Noise 4', 'Colortwinkles', 'Lake', 'Meteor', 'Meteor Smooth', 'Railway', 'Ripple', 'Twinklefox', 'Twinklecat', 'Halloween Eyes', 'Solid Pattern', 'Solid Pattern Tri', 'Spots', 'Spots Fade', 'Glitter', 'Candle', 'Fireworks Starburst', 'Fireworks 1D', 'Bouncing Balls', 'Sinelon', 'Sinelon Dual', 'Sinelon Rainbow', 'Popcorn', 'Drip', 'Plasma', 'Percent', 'Ripple Rainbow', 'Heartbeat', 'Pacifica', 'Candle Multi', 'Solid Glitter', 'Sunrise', 'Phased', 'Twinkleup', 'Noise Pal', 'Sine', 'Phased Noise', 'Flow', 'Chunchun', 'Dancing Shadows', 'Washing Machine'];
const DEMO_PAL = ['Default', '* Random Cycle', '* Color 1', '* Colors 1&2', '* Color Gradient', '* Colors Only', 'Party', 'Cloud', 'Lava', 'Ocean', 'Forest', 'Rainbow', 'Rainbow Bands', 'Sunset', 'Rivendell', 'Breeze', 'Red & Blue', 'Yellowout', 'Analogous', 'Splash', 'Pastel', 'Sunset 2', 'Beach', 'Vintage', 'Departure', 'Landscape', 'Beech', 'Sherbet', 'Hult', 'Hult 64', 'Drywet', 'Jul', 'Grintage', 'Rewhi', 'Tertiary', 'Fire', 'Icefire', 'Cyane', 'Light Pink', 'Autumn', 'Magenta', 'Magred', 'Yelmag', 'Yelblu', 'Orange & Teal', 'Tiamat', 'April Night', 'Orangery', 'C9', 'Sakura', 'Aurora', 'Atlantica'];
function demoInit() {
  Object.assign(L.wled, {
    effects: DEMO_FX, palettes: DEMO_PAL, presets: [{ id: 1, n: 'Evening' }, { id: 2, n: 'Reading' }, { id: 3, n: 'Party' }],
    info: { name: 'Monitor backlight', ver: '0.15', leds: { count: 96, rgbw: false }, live: false },
    state: { on: true, bri: 178, transition: 7, nl: { on: false, dur: 30 }, seg: [{ id: 0, start: 0, stop: 96, on: true, bri: 255, col: [[255, 154, 77], [0, 0, 0], [0, 0, 0]], fx: 0, sx: 128, ix: 128, pal: 0 }] }
  });
  L.hyp.sync = false;
  L.mon.bri = 60;
  Object.assign(L.bulb, { on: true, bri: 45, k: 2700, rgb: null, scene: 0 });
  Object.assign(L.tv, { online: true, vol: 35, muted: false, app: '', title: '', artist: '', playing: false, dur: 0, pos: 0, at: Date.now(), paired: true });
  const d = new Date(), at = (o, h, m) => { const x = new Date(d); x.setDate(x.getDate() + o); x.setHours(h, m, 0, 0); return x; };
  const ev = (o, h, m, dur, title) => ({ start: at(o, h, m), end: new Date(at(o, h, m).getTime() + dur * 60e3), title });
  L.cal = { events: [ev(0, 10, 30, 30, 'Team standup'), ev(0, 13, 0, 60, 'Lunch'), ev(0, 14, 30, 90, 'Deep work'), ev(0, 16, 30, 45, 'Project sync'), ev(0, 18, 30, 60, 'Gym'), ev(1, 9, 30, 60, 'Planning'), ev(1, 15, 0, 30, 'Design review')], err: '' };
  const hrs = Array.from({ length: 8 }, (_, i) => ({ t: Date.now() + i * 36e5, temp: 24 - Math.round(i * 0.7), rain: [5, 5, 10, 20, 35, 30, 15, 10][i], code: i > 3 && i < 6 ? 61 : 2 }));
  L.wx = { t: 24, feels: 25, hum: 58, code: 2, hi: 28, lo: 17, rain: 35, sunrise: at(0, 6, 38).getTime(), sunset: at(0, 18, 4).getTime(), hours: hrs, name: 'Sample city' };
  L.news.items = [
    ['Sample headline about the economy and markets today', 'Sample source', 18], ['Sample technology story on new chips and devices', 'Sample source', 42],
    ['Sample city news about traffic and the metro line', 'Sample source', 65], ['Sample sports result from last night', 'Sample source', 120],
    ['Sample science story about a new discovery', 'Sample source', 180], ['Sample business story on a startup funding round', 'Sample source', 240]
  ].map(([title, src, m]) => ({ title, src, t: Date.now() - m * 60e3, link: '' }));
  const spark = (a, n = 26) => Array.from({ length: n }, (_, i) => a * (1 + Math.sin(i / 3) * 0.003 + i * 0.0002));
  L.mk.quotes = { '^NSEI': { price: 24312.4, prev: 24180, chg: 0.55, cur: 'INR', spark: spark(24200) }, '^BSESN': { price: 80120.7, prev: 80310, chg: -0.24, cur: 'INR', spark: spark(80300).reverse() }, 'USDINR=X': { price: 84.92, prev: 84.88, chg: 0.05, cur: 'INR', spark: spark(84.9) }, 'BTC-INR': { price: 8540000, prev: 8410000, chg: 1.55, cur: 'INR', spark: spark(8420000) } };
}
function demoHub(path, b) {
  if (path === '/tv/standby') { L.tv.online = false; }
  if (path === '/tv/key') toast('Demo · ' + b.key);
}
