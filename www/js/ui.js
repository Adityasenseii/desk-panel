'use strict';
/* Screens: clock, home, Today; tiles and sliders; voice; polling and start-up. */

const isClock = () => document.body.classList.contains('clock');
const onToday = () => !isClock() && $('#pages').scrollLeft > $('#pages').clientWidth / 2;
function applyLook() {
  document.documentElement.style.setProperty('--acc', (ACCENTS[cfg.prefs.accent] || ACCENTS.mist)[1]);
  document.body.classList.toggle('lvl-line', cfg.prefs.level === 'line');
  document.body.classList.toggle('no-today', !cfg.home.today);
}

/* ================= Time helpers ================= */
function fmtTime(d) {
  let h = d.getHours(); const m = pad(d.getMinutes());
  if (cfg.prefs.h24) return { hm: pad(h) + ':' + m, ap: '' };
  const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12;
  return { hm: h + ':' + m, ap: cfg.prefs.ampm ? ap : '' };
}
const evTime = d => cfg.prefs.h24 ? pad(d.getHours()) + ':' + pad(d.getMinutes()) : (d.getHours() % 12 || 12) + ':' + pad(d.getMinutes()) + (d.getHours() < 12 ? ' am' : ' pm');
const inMin = d => { const m = Math.round((d - Date.now()) / 60e3); return m <= 0 ? 'now' : m < 60 ? 'in ' + m + ' min' : 'in ' + Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + m % 60 + ' min' : ''); };
const ago = t => { const m = Math.round((Date.now() - t) / 60e3); return m < 60 ? m + ' min' : m < 1440 ? Math.round(m / 60) + ' h' : Math.round(m / 1440) + ' d'; };
const todayEvents = () => { const t = new Date().toDateString(); return L.cal.events.filter(e => e.start.toDateString() === t); };
const nextEvent = () => { const n = Date.now(); return L.cal.events.find(e => (e.end || e.start).getTime() > n && e.start.getTime() > n - 10 * 60e3) || null; };
const hasCal = () => cfg.demo || !!cfg.calendar.ics;
const dateLine = d => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

/* ================= Clock screen ================= */
function renderClock() {
  const d = new Date(), t = fmtTime(d);
  $('#ckTime').innerHTML = `${t.hm}${t.ap ? `<small>${t.ap}</small>` : ''}`;
  $('#ckDate').textContent = dateLine(d) + (L.wx ? `  ·  ${L.wx.t}°` : '');
  let sub = '', hot = false;
  const T = L.timer, e = nextEvent();
  if (cfg.auto.meeting && e && e.start - Date.now() <= 5 * 60e3 && e.start - Date.now() > -60e3) { sub = (e.title || 'Event') + '  ·  ' + inMin(e.start); hot = true; }
  else if (T.running) sub = 'Focus  ' + mmss((T.end - Date.now()) / 1000);
  else if (e && e.start - Date.now() < 2 * 3600e3) sub = evTime(e.start) + '   ' + (e.title || 'Busy');
  else if (L.tv.online && L.tv.playing && L.tv.title) sub = L.tv.title;
  $('#ckSub').textContent = sub; $('#ckSub').classList.toggle('hot', hot);
}

/* ================= Home ================= */
function renderHome() {
  const d = new Date(), t = fmtTime(d);
  const e = cfg.home.next && hasCal() ? nextEvent() : null, T = L.timer;
  let line = '';
  if (T.running || T.left < T.dur) line = `<button class="nx" data-a="sheet" data-k="timer"><span class="dot acc"></span><span data-live="timer">${mmss(T.running ? (T.end - Date.now()) / 1000 : T.left)}</span><span class="dim">${T.running ? 'focus' : 'paused'}</span></button>`;
  else if (e) {
    const mins = (e.start - Date.now()) / 60e3, soon = mins <= 15;
    const when = mins <= 0 ? 'now' : e.start.toDateString() === d.toDateString() ? (mins < 180 ? inMin(e.start) : 'at ' + evTime(e.start)) : 'tomorrow ' + evTime(e.start);
    line = `<button class="nx${soon ? ' soon' : ''}" data-a="today">${soon ? '<span class="dot acc"></span>' : ''}<span class="ttl">${esc(e.title || 'Busy')}</span><span class="dim">${when}</span></button>`;
  } else if (cfg.home.next && hasCal()) line = `<div class="nx"><span class="dim">Nothing else today</span></div>`;
  const wx = cfg.home.weather && L.wx ? `<span class="dim"> · </span>${L.wx.t}°` : '';
  const voice = cfg.voice.wake && Wake.active ? `<span class="dot acc"></span>Say “${esc(cfg.voice.word)}”` : 'Voice';
  $('#homeL').innerHTML = `
    <div class="clockwrap" data-a="clock"><div class="big-t num">${t.hm}${t.ap ? `<small>${t.ap}</small>` : ''}</div></div>
    <div class="big-d">${dateLine(d)}${wx}</div>
    ${line}
    <div class="hbar">
      <button data-a="voice">${voice}</button>
      ${cfg.home.today ? '<button data-a="today">Today</button>' : ''}
      <button data-a="sheet" data-k="settings">Settings</button>
      ${cfg.demo ? '<span class="tag">Demo</span>' : ''}
    </div>`;

  const panels = cfg.home.panels.filter(p => PANEL_TYPES[p]);
  const n = panels.length, land = innerWidth > innerHeight && innerWidth > 720;
  const cols = land ? (n <= 2 ? Math.max(1, n) : n === 4 ? 2 : 3) : (n === 1 ? 1 : 2);
  const modes = cfg.home.modes.map(modeById).filter(Boolean);
  $('#homeR').innerHTML = `
    <div class="tiles" style="grid-template-columns:repeat(${cols},minmax(0,1fr));grid-template-rows:repeat(${Math.ceil(n / cols) || 1},minmax(0,1fr))">${panels.map(tileHtml).join('') || `<button class="tile empty" data-a="settings-sec" data-k="home"><span class="ts">Add panels in Settings</span></button>`}</div>
    ${modes.length ? `<div class="modes">${modes.map(m => `<button data-a="mode" data-k="${m.id}" aria-pressed="${L.mode === m.id}">${esc(m.name)}</button>`).join('')}</div>` : ''}`;
  paintSliders($('#homeR'));
}

/* A tile: tap for the main action, drag across to set the level, hold or tap › for everything else. */
function tile(o) {
  const { k, name, on, status, sl, value, dot, setup, power } = o;
  return `<div class="tile${on ? ' on' : ''}${setup ? ' setup' : ''}" data-tile="${k}" ${sl ? `data-sl="${sl}"` : ''} role="${sl ? 'slider' : 'button'}" tabindex="0" aria-label="${esc(name)}, ${esc(status)}">
    <i class="fill"></i>
    <div class="th"><span class="tn">${esc(name)}</span>${dot ? `<i class="cdot" style="background:${dot}"></i>` : ''}<span class="sp"></span>${power ? `<button class="pwr" data-a="${power}" aria-pressed="${!!on}" aria-label="${esc(name)}: turn ${on ? 'off' : 'on'}"><i></i></button>` : ''}</div>
    <div class="tb"><div class="tv num">${value ?? ''}</div><div class="ts">${esc(status)}</div></div>
  </div>`;
}
const setupTile = (k, name, hint) => tile({ k, name, on: false, status: hint, setup: true, value: '<span class="nc">Set up</span>' });
const failing = k => !cfg.demo && healthState(k) === 'err';
function tileHtml(p) {
  if (p === 'led') {
    if (!Wled.configured()) return setupTile('led', 'LED strip', 'Connect WLED');
    const st = L.wled.state, on = !!st?.on, m = st ? ledMode() : '';
    if (!st) return tile({ k: 'led', name: 'LED strip', on: false, status: failing('wled') ? 'Not responding' : 'Connecting…', value: '—' });
    const status = failing('wled') ? 'Not responding' : !on ? '' : m === 'sync' ? 'Screen sync' : m === 'effect' ? fxName(mainSeg().fx) : 'Colour';
    return tile({ k: 'led', name: 'LED strip', on, status, sl: 'led-bri', dot: on && m !== 'sync' ? segColor(0) : null, power: 'led-power' });
  }
  if (p === 'bulb') {
    if (!Wiz.configured()) return setupTile('bulb', 'Bulb', 'Connect WiZ bulb');
    const b = L.bulb;
    const status = failing('bulb') ? 'Not responding' : !b.on ? '' : b.scene ? wizSceneName(b.scene) : b.rgb ? 'Colour' : b.k + ' K';
    return tile({ k: 'bulb', name: 'Bulb', on: b.on, status, sl: 'bulb-bri', dot: b.on ? (b.rgb ? rgb2hex(b.rgb) : b.scene ? null : rgb2hex(k2rgb(b.k))) : null, power: 'bulb-power' });
  }
  if (p === 'monitor') {
    if (!Mon.configured()) return setupTile('monitor', 'Monitor', 'Needs the PC hub');
    const ok = cfg.demo || (healthState('mon') !== 'err' && L.mon.bri != null);
    return tile({ k: 'monitor', name: 'Monitor', on: ok, status: ok ? 'Brightness' : healthState('hub') === 'err' ? 'PC hub not reachable' : 'Monitor not answering', sl: ok ? 'mon-bri' : null, value: ok ? null : '—' });
  }
  if (p === 'proj') {
    if (!TV.configured()) return setupTile('proj', 'Projector', cfg.hub.url ? 'Add the projector' : 'Needs the PC hub');
    const t = L.tv;
    if (!t.online) return tile({ k: 'proj', name: 'Projector', on: false, status: 'Turn on with its remote', value: 'Off' });
    const playing = !!(t.title && (t.playing || t.pos > 0));
    return tile({ k: 'proj', name: 'Projector', on: true, sl: 'tv-vol', status: playing ? (t.playing ? '' : 'Paused · ') + t.title : 'Volume · nothing playing' });
  }
  if (p === 'timer') {
    const T = L.timer, left = T.running ? Math.max(0, (T.end - Date.now()) / 1000) : T.left;
    return tile({ k: 'timer', name: 'Focus timer', on: T.running, status: T.running ? 'Running' : left < T.dur ? 'Paused' : T.dur / 60 + ' minutes', value: `<span data-live="timer">${mmss(left)}</span>`, power: T.running ? 'timer-pause' : 'timer-start' });
  }
  if (p === 'weather') {
    if (!L.wx) return setupTile('weather', 'Weather', cfg.weather.lat == null ? 'Choose your city' : 'Loading…');
    return tile({ k: 'weather', name: L.wx.name || 'Weather', on: true, status: `${WX.words(L.wx.code)} · ${L.wx.hi}° / ${L.wx.lo}°`, value: `${L.wx.t}°` });
  }
  return '';
}
/* Tapping a panel opens its controls; the round button switches it on or off. */
function tileTap(k) {
  const setupKey = { led: 'wled', bulb: 'bulb', monitor: 'hub', proj: cfg.hub.url ? 'tv' : 'hub', weather: 'weather' }[k];
  const el = $(`.tile[data-tile="${k}"]`);
  if (el && el.classList.contains('setup')) return openSheet('settings', { sec: k === 'weather' ? 'today' : 'devices', dev: setupKey });
  if (k === 'weather') return goToday();
  openDetails(k);
}
function openDetails(k) { openSheet({ led: 'led', bulb: 'bulb', monitor: 'monitor', proj: 'proj', timer: 'timer', weather: null }[k] || 'settings'); if (k === 'weather') goToday(); }

/* ================= Today page ================= */
function dayTimeline() {
  const d = new Date(), evs = todayEvents();
  const from = Math.min(8, ...evs.map(e => e.start.getHours())), to = Math.max(20, ...evs.map(e => (e.end || e.start).getHours() + 1));
  const t0 = new Date(d); t0.setHours(from, 0, 0, 0);
  const span = (to - from) * 3600e3, pos = x => clamp((x - t0) / span * 100, 0, 100), nxt = nextEvent();
  const blocks = evs.map(e => { const end = e.end || new Date(e.start.getTime() + 30 * 60e3); const l = pos(e.start); return `<i class="blk${end < d ? ' past' : ''}${e === nxt ? ' next' : ''}" style="left:${l}%;width:${Math.max(1.4, pos(end) - l)}%"></i>`; }).join('');
  const lab = h => cfg.prefs.h24 ? pad(h % 24) : ((h % 12) || 12) + (h % 24 < 12 ? 'a' : 'p');
  return `<div class="day"><div class="track"><i class="rail"></i>${blocks}${d >= t0 && d - t0 <= span ? `<i class="now" style="left:${pos(d)}%"></i>` : ''}</div><div class="scale"><span>${lab(from)}</span><span>${lab(Math.round((from + to) / 2))}</span><span>${lab(to)}</span></div></div>`;
}
function spark(arr, up) {
  if (!arr || arr.length < 2) return '';
  const mn = Math.min(...arr), mx = Math.max(...arr), w = 64, h = 20, r = mx - mn || 1;
  const pts = arr.map((v, i) => `${(i / (arr.length - 1) * w).toFixed(1)},${(h - (v - mn) / r * h).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="${up ? 'var(--up)' : 'var(--down)'}" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}
const fmtNum = (v, cur) => v == null ? '—' : v >= 100000 ? v.toLocaleString('en-IN', { maximumFractionDigits: 0 }) : v.toLocaleString('en-IN', { maximumFractionDigits: v < 10 ? 3 : 2 });
function renderToday() {
  const w = cfg.info.widgets;
  const col = (cls, title, body, extra = '') => `<section class="tcol ${cls}"><div class="th2"><span>${title}</span>${extra}</div><div class="tscroll">${body}</div></section>`;
  const parts = [];
  if (w.includes('agenda')) {
    let body;
    if (!hasCal()) body = `<button class="empty" data-a="settings-sec" data-k="today">Connect your calendar in Settings</button>`;
    else {
      const d = new Date(), tm = new Date(d.getTime() + 864e5), nxt = nextEvent(), n = Date.now();
      const row = e => `<div class="ev${e === nxt ? ' next' : ''}${(e.end || e.start) < n ? ' past' : ''}"><time class="num">${evTime(e.start)}</time><span>${esc(e.title || 'Busy')}</span>${e.end ? `<em>${Math.round((e.end - e.start) / 60e3)}m</em>` : ''}</div>`;
      const today = todayEvents(), tomorrow = L.cal.events.filter(e => e.start.toDateString() === tm.toDateString());
      body = dayTimeline() + (today.length ? today.map(row).join('') : '<div class="empty">No events today</div>') +
        `<div class="sub">Tomorrow</div>` + (tomorrow.length ? tomorrow.slice(0, 4).map(row).join('') : '<div class="empty">Nothing yet</div>') +
        (L.cal.err ? `<div class="empty warn">${esc(L.cal.err)}</div>` : '');
    }
    parts.push(col('c-agenda', 'Calendar', body));
  }
  if (w.includes('news')) {
    const items = L.news.items;
    const body = !cfg.news.feeds.length ? `<button class="empty" data-a="settings-sec" data-k="today">Add news sources in Settings</button>` :
      items.length ? items.map(x => `<a class="nw" ${x.link ? `href="${esc(x.link)}" target="_blank" rel="noopener"` : ''}><span class="t">${esc(x.title)}</span><span class="m">${esc(x.src)}${x.t ? ' · ' + ago(x.t) : ''}</span></a>`).join('') :
      `<div class="empty">${L.news.err ? esc(L.news.err) : 'Loading headlines…'}</div>`;
    parts.push(col('c-news', 'Headlines', body, cfg.demo ? '<em>Sample</em>' : ''));
  }
  const side = [];
  if (w.includes('weather')) {
    const x = L.wx;
    side.push(!x ? `<div class="wx"><div class="th2"><span>Weather</span></div><button class="empty" data-a="settings-sec" data-k="today">Choose your city in Settings</button></div>` :
      `<div class="wx"><div class="th2"><span>${esc(x.name || 'Weather')}</span></div>
        <div class="wnow"><span class="wt num">${x.t}°</span><span class="wd">${WX.words(x.code)}<br><span class="dim">H ${x.hi}° · L ${x.lo}° · feels ${x.feels}°</span></span></div>
        <div class="hours">${(x.hours || []).slice(0, 6).map(h => `<div><span class="dim">${cfg.prefs.h24 ? pad(new Date(h.t).getHours()) : ((new Date(h.t).getHours() % 12) || 12) + (new Date(h.t).getHours() < 12 ? 'a' : 'p')}</span><b class="num">${h.temp}°</b><span class="${h.rain >= 40 ? 'rain' : 'dim'}">${h.rain}%</span></div>`).join('')}</div>
        <div class="dim small">Sunrise ${evTime(new Date(x.sunrise))} · Sunset ${evTime(new Date(x.sunset))}</div></div>`);
  }
  if (w.includes('markets')) {
    const rows = cfg.markets.symbols.map(({ s, n }) => { const q = L.mk.quotes[s]; const up = q && q.chg >= 0;
      return `<div class="mk"><span class="n">${esc(n || s)}</span>${q ? spark(q.spark, up) : ''}<span class="p num">${q ? fmtNum(q.price) : '—'}</span><span class="c num ${q ? (up ? 'up' : 'down') : ''}">${q ? (up ? '+' : '') + q.chg.toFixed(2) + '%' : ''}</span></div>`; }).join('');
    side.push(`<div class="mks"><div class="th2"><span>Markets</span>${cfg.demo ? '<em>Sample</em>' : ''}</div>${rows || '<button class="empty" data-a="settings-sec" data-k="today">Add symbols in Settings</button>'}</div>`);
  }
  if (side.length) parts.push(`<section class="tcol c-side"><div class="tscroll">${side.join('')}</div></section>`);
  const tb = $('#todayBody'), pos = [...tb.querySelectorAll('.tscroll')].map(el => el.scrollTop), pageTop = $('#pToday').scrollTop;
  tb.innerHTML = parts.join('') || `<button class="empty" data-a="settings-sec" data-k="today">Choose what to show on this page in Settings</button>`;
  tb.style.setProperty('--cols', parts.length || 1);
  tb.querySelectorAll('.tscroll').forEach((el, i) => { if (pos[i]) el.scrollTop = pos[i]; });
  $('#pToday').scrollTop = pageTop;
}
const goToday = () => { const p = $('#pages'); p.scrollTo({ left: p.clientWidth, behavior: 'smooth' }); setTimeout(renderToday, 50); };
const goHome = (smooth = true) => { const p = $('#pages'); p.scrollTo({ left: 0, behavior: smooth ? 'smooth' : 'auto' }); };

/* ================= Render all ================= */
function renderAll() {
  if (isClock()) renderClock();
  else if (!drag) { renderHome(); if (cfg.home.today) renderToday(); }
  if (sheet.kind) renderSheet();
}

/* ================= Sliders and tiles ================= */
const SL = {
  'led-bri': { get: () => L.wled.state?.on ? pct255(L.wled.state.bri) : 0, set: Act.ledBri, fmt: v => L.wled.state && !L.wled.state.on ? 'Off' : v + '%' },
  'led-sx': { get: () => pct255(mainSeg()?.sx ?? 128), set: Act.ledSx, fmt: v => v + '%' },
  'led-ix': { get: () => pct255(mainSeg()?.ix ?? 128), set: Act.ledIx, fmt: v => v + '%' },
  'led-w': { get: () => pct255(mainSeg()?.col?.[L.wled.slot]?.[3] ?? 0), set: Act.ledWhite, fmt: v => v + '%' },
  'bulb-bri': { get: () => L.bulb.on ? L.bulb.bri : 0, set: Act.bulbBri, fmt: v => v ? v + '%' : 'Off' },
  'bulb-k': { get: () => Math.round((L.bulb.k - 2200) / 43), set: (p, f) => Act.bulbK(2200 + Math.round(p * 43 / 50) * 50, f), fmt: v => (2200 + Math.round(v * 43 / 50) * 50) + ' K' },
  'bulb-sp': { get: () => Math.round((L.bulb.speed - 10) / 1.9), set: Act.bulbSpeed, fmt: v => Math.round(v) + '%' },
  'mon-bri': { get: () => L.mon.bri ?? 0, set: Act.monBri, fmt: v => v + '%' },
  'tv-vol': { get: () => L.tv.online ? L.tv.vol : 0, set: Act.tvVol, fmt: v => L.tv.online ? v + '%' : 'Off' },
  'voice-sens': { get: () => Math.round(cfg.voice.sens * 100), set: (p, f) => { cfg.voice.sens = clamp(p, 10, 100) / 100; Store.save(); if (f) Wake.restart(); }, fmt: v => v + '%' }
};
/* Mode editor sliders: m:<modeId>:<device>.<field> */
function getSL(key) {
  if (SL[key]) return SL[key];
  const m = key.match(/^m:([^:]+):(\w+)\.(\w+)$/);
  if (m) {
    const mode = modeById(m[1]); if (!mode) return null;
    const o = mode[m[2]], f = m[3];
    if (f === 'k') return { get: () => Math.round((o.k - 2200) / 43), set: p => { o.k = 2200 + Math.round(p * 43 / 50) * 50; Store.save(); }, fmt: v => (2200 + Math.round(v * 43 / 50) * 50) + ' K' };
    return { get: () => o[f], set: p => { o[f] = Math.round(p); Store.save(); }, fmt: v => v + '%' };
  }
  return null;
}
function paintSliders(root = document) {
  root.querySelectorAll('[data-sl]').forEach(el => {
    const d = getSL(el.dataset.sl); if (!d) return;
    const v = clamp(d.get(), 0, 100);
    el.style.setProperty('--lv', v + '%');
    const tv = el.querySelector('.tv'), vv = el.querySelector('.v');
    const f = d.fmt(v);
    if (tv) tv.innerHTML = /%$/.test(f) ? f.slice(0, -1) + '<span class="u">%</span>' : esc(f);
    if (vv) vv.textContent = f;
    el.setAttribute('aria-valuenow', v);
  });
}
let drag = null, busyUntil = 0;
document.addEventListener('pointerdown', e => {
  if (e.target.closest('button, input, select, a, .wheel')) return;
  const el = e.target.closest('[data-sl], [data-tile]'); if (!el || el.classList.contains('dis')) return;
  drag = { el, id: e.pointerId, x: e.clientX, y: e.clientY, active: false, held: false };
  if (el.dataset.tile) drag.hold = setTimeout(() => { if (drag && !drag.active) { drag.held = true; buzz('MEDIUM'); openDetails(el.dataset.tile); } }, 480);
});
document.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.active) {
    if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { clearTimeout(drag.hold); drag = null; return; }
    if (Math.abs(dx) > 7) {
      clearTimeout(drag.hold);
      if (!drag.el.dataset.sl) { drag = null; return; }
      drag.active = true; drag.el.classList.add('dragging');
      try { drag.el.setPointerCapture(e.pointerId); } catch (x) {}
    }
  }
  if (drag && drag.active) slideTo(drag.el, e.clientX, false);
});
document.addEventListener('pointerup', e => {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag; drag = null; clearTimeout(d.hold); d.el.classList.remove('dragging');
  if (d.active) return slideTo(d.el, e.clientX, true);
  if (d.held) return;
  if (d.el.dataset.tile) return tileTap(d.el.dataset.tile);
  if (d.el.dataset.sl) slideTo(d.el, e.clientX, true);
});
document.addEventListener('pointercancel', () => { if (drag) { clearTimeout(drag.hold); drag.el.classList.remove('dragging'); } drag = null; });
function slideTo(el, x, final) {
  const s = getSL(el.dataset.sl); if (!s) return;
  const r = el.getBoundingClientRect();
  const v = Math.round(clamp((x - r.left - 6) / (r.width - 12), 0, 1) * 100);
  const dec = Math.round(v / 10); if (el._dec !== undefined && el._dec !== dec) buzz(dec === 0 || dec === 10 ? 'MEDIUM' : 'LIGHT'); el._dec = dec;
  s.set(v, final);
  busyUntil = Date.now() + 1500;
  if (final) { el._dec = undefined; renderAll(); } else paintSliders(el.closest('#panel') || el.closest('#homeR') || document);
}
document.addEventListener('keydown', e => {
  const el = document.activeElement; if (!el) return;
  if ((e.key === 'Enter' || e.key === ' ') && el.dataset.tile) { e.preventDefault(); tileTap(el.dataset.tile); return; }
  if (!el.dataset.sl) return;
  const step = e.key === 'ArrowRight' ? 5 : e.key === 'ArrowLeft' ? -5 : 0; if (!step) return;
  const s = getSL(el.dataset.sl); s.set(clamp(s.get() + step, 0, 100), true); renderAll();
});

/* ================= Voice: wake word, speech, commands ================= */
const COLORS = { red: '#ff0000', orange: '#ff6a00', amber: '#ffb000', yellow: '#ffdd00', green: '#00ff40', teal: '#00e0b0', cyan: '#00e5ff', blue: '#0040ff', purple: '#8a2be2', violet: '#8a2be2', pink: '#ff4f9a', magenta: '#ff00ff', white: '#ffffff', warm: '#ffb070' };
function routeCommand(raw) {
  const t = raw.toLowerCase().replace(/[.,!?]/g, '').replace(/\b(please|can you|could you|set the|set|turn the|make the|switch)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const num = (t.match(/(\d{1,3})\s*(%|percent)?/) || [])[1];
  for (const m of cfg.modes) if (new RegExp(`\\b${m.name.toLowerCase().replace(/[^a-z0-9 ]/g, '')}\\b`).test(t) && !/\b(led|strip|bulb|lamp|monitor)\b/.test(t)) { applyMode(m).then(renderAll); return `${m.name} mode.`; }
  if (/\b(all )?lights? off\b|everything off/.test(t)) { const off = modeById('off'); if (off) applyMode(off); else { Act.ledPower(false); Act.bulbPower(false); } return 'Lights off.'; }
  if (/\b(screen sync|sync|ambient)\b/.test(t)) { const on = !/\b(off|stop)\b/.test(t); Act.ledMode(on ? 'sync' : 'color'); return on ? 'Screen sync on.' : 'Screen sync off.'; }
  if (/\bmonitor\b/.test(t) && num) { Act.monBri(clamp(+num, 0, 100), true); return `Monitor ${num}%.`; }
  if (/\b(bulb|lamp)\b/.test(t)) {
    if (/\boff\b/.test(t)) { Act.bulbPower(false); return 'Bulb off.'; }
    if (/\bwarm\b/.test(t)) { Act.bulbK(2700, true); return 'Bulb warm white.'; }
    if (/\b(cool|daylight)\b/.test(t)) { Act.bulbK(6000, true); return 'Bulb daylight.'; }
    if (num) { Act.bulbBri(clamp(+num, 10, 100), true); return `Bulb ${num}%.`; }
    const sc = WIZ_SCENES.find(s => t.includes(s[1].toLowerCase())); if (sc) { Act.bulbScene(sc[0]); return `Bulb ${sc[1]}.`; }
    const c = Object.keys(COLORS).find(c => t.includes(c)); if (c) { Act.bulbRgb(hex2rgb(COLORS[c]), true); return `Bulb ${c}.`; }
    Act.bulbPower(true); return 'Bulb on.';
  }
  if (/\bvolume\b/.test(t)) {
    if (num) { Act.tvVol(clamp(+num, 0, 100), true); return `Volume ${num}%.`; }
    const v = clamp(L.tv.vol + (/\b(down|lower)\b/.test(t) ? -10 : 10), 0, 100); Act.tvVol(v, true); return `Volume ${v}%.`;
  }
  if (/^(pause|stop)( music| it| the music)?$/.test(t)) { Act.tvMedia('pause'); return 'Paused.'; }
  if (/^(play|resume)( music| it)?$/.test(t)) { Act.tvMedia('play'); return 'Playing.'; }
  if (/\b(next|skip)\b/.test(t)) { Act.tvMedia('next'); return 'Next track.'; }
  if (/\b(projector|tv)\b.*\boff\b/.test(t)) { Act.tvStandby(); return 'Turning the projector off.'; }
  const tm = t.match(/(\d{1,3})\s*(min|minute)/); if (/\b(timer|focus)\b/.test(t) && tm) { Act.timerSet(+tm[1]); Act.timerReset(); Act.timerStart(); return `${tm[1]} minute timer started.`; }
  if (/\b(stop|cancel)\b.*\btimer\b/.test(t)) { Act.timerReset(); return 'Timer stopped.'; }
  if (/\b(next|schedule|meeting|calendar|agenda)\b/.test(t)) { const e = nextEvent(); return e ? `Next is ${e.title || 'an event'} ${inMin(e.start)}.` : 'Nothing else on your calendar today.'; }
  if (/\bweather|temperature\b/.test(t)) return L.wx ? `${L.wx.t} degrees and ${WX.words(L.wx.code).toLowerCase()}. High of ${L.wx.hi}, ${L.wx.rain}% chance of rain.` : 'Weather is not set up yet.';
  if (/\b(news|headlines)\b/.test(t)) return L.news.items.length ? 'Top headlines. ' + L.news.items.slice(0, 3).map(x => x.title).join('. ') + '.' : 'No headlines loaded yet.';
  if (/\btime\b/.test(t)) { const f = fmtTime(new Date()); return `It's ${f.hm} ${f.ap}.`; }
  if (/\b(led|strip|lights?|backlight)\b/.test(t) || COLORS[t]) {
    if (/\boff\b/.test(t)) { Act.ledPower(false); return 'Strip off.'; }
    if (num) { Act.ledBri(clamp(+num, 1, 100), true); return `Strip ${num}%.`; }
    const c = Object.keys(COLORS).find(c => t.includes(c)); if (c) { L.wled.slot = 0; Act.ledMode('color').then(() => Act.ledColor(hex2rgb(COLORS[c]), true)); return `Strip ${c}.`; }
    if (/\bon\b/.test(t)) { Act.ledPower(true); return 'Strip on.'; }
  }
  const fx = fxList().filter(x => x.n.length > 3).sort((a, b) => b.n.length - a.n.length).find(x => t.includes(x.n.toLowerCase()));
  if (fx) { Act.ledFx(fx.i); return `${fx.n}.`; }
  return null;
}
function speak(text) { if (cfg.voice.speak && PL.TextToSpeech && text) PL.TextToSpeech.speak({ text, lang: 'en-IN', rate: 1.0 }).catch(() => {}); }
let vTimers = [];
function closeVoice() { vTimers.forEach(clearTimeout); vTimers = []; $('#voice').classList.remove('open', 'done'); try { PL.SpeechRecognition && PL.SpeechRecognition.stop(); } catch (e) {} }
const voiceShow = (state, text, note) => { $('#vState').textContent = state; $('#vText').textContent = text || ''; $('#vNote').textContent = note || ''; };
async function listen(fromWake) {
  closeVoice();
  const v = $('#voice'); v.classList.add('open');
  const done = (reply, heard) => {
    voiceShow(reply ? 'Done' : 'Not sure what to do', reply || `“${heard}”`, reply ? `“${heard}”` : 'Try “movie mode”, “strip blue”, “bulb 40”, “monitor 70”, “what’s next” or “news”.');
    v.classList.add('done'); speak(reply); renderAll();
    vTimers.push(setTimeout(() => { closeVoice(); if (fromWake) Wake.resume(); if (!isClock()) wake(); }, reply ? (reply.length > 60 ? 9000 : 2800) : 6000));
  };
  if (!PL.SpeechRecognition) {
    voiceShow('Listening', '', 'Speech works in the installed app. Showing an example.');
    vTimers.push(setTimeout(() => done(routeCommand('evening mode'), 'evening mode'), 1500));
    return;
  }
  try {
    const SR = PL.SpeechRecognition;
    const perm = await SR.checkPermissions().catch(() => ({ speechRecognition: 'prompt' }));
    if (perm.speechRecognition !== 'granted') { const p = await SR.requestPermissions(); if (p.speechRecognition !== 'granted') { voiceShow('Microphone blocked', '', 'Allow the microphone for Desk panel in Android settings.'); v.classList.add('done'); return; } }
    if (fromWake) await Wake.pause();
    voiceShow('Listening', '', '');
    buzz();
    const r = await SR.start({ language: 'en-IN', maxResults: 3, partialResults: false, popup: false });
    const heard = (r && r.matches && r.matches[0]) || '';
    if (!v.classList.contains('open')) { if (fromWake) Wake.resume(); return; }
    if (!heard) { voiceShow('Didn’t catch that', '', ''); v.classList.add('done'); vTimers.push(setTimeout(() => { closeVoice(); if (fromWake) Wake.resume(); }, 1800)); return; }
    done(routeCommand(heard), heard);
  } catch (e) { voiceShow('Voice is not available', '', explain(e)); v.classList.add('done'); vTimers.push(setTimeout(() => { closeVoice(); if (fromWake) Wake.resume(); }, 4000)); }
}
$('#voice').addEventListener('pointerdown', () => { closeVoice(); Wake.resume(); });

/* Wake word: Porcupine runs on the phone and listens only for the chosen word. */
const Wake = {
  handle: null, active: false, err: '', busy: false,
  loadScript: src => new Promise((res, rej) => { if ($(`script[src="${src}"]`)) return res(); const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src)); document.head.appendChild(s); }),
  async start() {
    if (this.busy || this.handle) return;
    this.err = '';
    if (!cfg.voice.wake) return;
    if (!IS_APP) { this.err = 'The wake word works in the installed app.'; return; }
    if (!cfg.voice.key) { this.err = 'Add your free Picovoice access key.'; return; }
    this.busy = true;
    try {
      if (PL.SpeechRecognition) { const p = await PL.SpeechRecognition.requestPermissions(); if (p.speechRecognition !== 'granted') throw new Error('Microphone permission was not given.'); }
      await this.loadScript('vendor/web-voice-processor.js'); await this.loadScript('vendor/porcupine.js');
      const PW = window.PorcupineWeb;
      this.handle = await PW.PorcupineWorker.create(cfg.voice.key, [{ builtin: PW.BuiltInKeyword[cfg.voice.word] || PW.BuiltInKeyword.Jarvis, sensitivity: cfg.voice.sens }],
        () => { if (!$('#voice').classList.contains('open')) listen(true); },
        { publicPath: 'wake/porcupine_params.pv', forceWrite: true }, { processErrorCallback: err => { this.err = String(err); } });
      await window.WebVoiceProcessor.WebVoiceProcessor.subscribe(this.handle);
      this.active = true;
    } catch (e) { this.err = explain(e); this.active = false; this.handle = null; }
    this.busy = false; renderAll();
  },
  async pause() { if (this.handle && this.active) { try { await window.WebVoiceProcessor.WebVoiceProcessor.unsubscribe(this.handle); } catch (e) {} this.active = false; } },
  async resume() { if (this.handle && !this.active && cfg.voice.wake) { try { await window.WebVoiceProcessor.WebVoiceProcessor.subscribe(this.handle); this.active = true; } catch (e) { this.err = explain(e); } } },
  async stop() { await this.pause(); if (this.handle) { try { await this.handle.release(); this.handle.terminate && this.handle.terminate(); } catch (e) {} } this.handle = null; this.active = false; },
  async restart() { await this.stop(); await this.start(); }
};

/* ================= Clock, idle, night ================= */
let idleT, driftT;
function isNight() { const m = nowM(), f = toM(cfg.prefs.nightFrom), t = toM(cfg.prefs.nightTo); return f > t ? (m >= f || m < t) : (m >= f && m < t); }
function applyNight() { document.body.classList.toggle('night', isNight()); }
function drift() { const r = Math.min(innerWidth, innerHeight) * .025; $('#clkc').style.transform = `translate(${Math.round((Math.random() - .5) * 2 * r)}px,${Math.round((Math.random() - .5) * 2 * r)}px)`; }
function showClock() {
  if (sheet.kind) closeSheet(true);
  clearTimeout(idleT);
  document.body.classList.add('clock'); applyNight(); drift(); renderClock();
  clearInterval(driftT); driftT = setInterval(drift, 60000);
}
function openHome() { document.body.classList.remove('clock'); clearInterval(driftT); goHome(false); renderAll(); wake(); refresh(false); }
function wake(ms) {
  clearTimeout(idleT);
  if (isClock()) return;
  const t = typeof ms === 'number' ? ms : cfg.prefs.idle * 1000;
  if (t > 0) idleT = setTimeout(() => { if (!drag && !document.activeElement?.matches('input, select')) showClock(); else wake(); }, t);
}
document.addEventListener('pointerdown', () => wake(), true);
(() => {
  const c = $('#clockscr'); let t = null, h = false;
  c.addEventListener('pointerdown', () => { h = false; t = setTimeout(() => { h = true; openHome(); openSheet('settings'); }, 800); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => c.addEventListener(ev, () => clearTimeout(t)));
  c.addEventListener('click', () => { if (h) { h = false; return; } openHome(); });
})();

/* ================= Polling ================= */
const last = { full: 0, slow: 0, news: 0, mk: 0, hyp: 0, bulb: 0 };
async function refresh(full) {
  if (cfg.demo) { renderAll(); return; }
  const now = Date.now(), jobs = [];
  if (full || now - last.full > 10 * 60e3) { jobs.push(Wled.load(true)); last.full = now; } else jobs.push(Wled.load(false));
  if (full || now - last.hyp > 8000) { jobs.push(Hyp.load()); last.hyp = now; }
  if (full || now - last.bulb > 6000) { jobs.push(Wiz.load()); last.bulb = now; }
  jobs.push(Hub.load());
  if (full || now - last.slow > 15 * 60e3) { jobs.push(Cal.load(), WX.load()); last.slow = now; }
  if (cfg.home.today && (full || now - last.news > 15 * 60e3)) { jobs.push(News.load()); last.news = now; }
  if (cfg.home.today && (full || now - last.mk > (onToday() ? 2 : 10) * 60e3)) { jobs.push(Markets.load()); last.mk = now; }
  await Promise.allSettled(jobs);
  if (!drag && Date.now() > busyUntil) renderAll();
}
function loop() { refresh(false).finally(() => setTimeout(loop, isClock() ? 30000 : 4000)); }

/* Automations: a mode at sunset, a mode at bedtime, heads-up before events. */
const ran = {};
function automations() {
  const today = new Date().toDateString(), now = Date.now();
  if (cfg.auto.sunset && L.wx && L.wx.sunset && now >= L.wx.sunset && now - L.wx.sunset < 3 * 3600e3 && ran.sunset !== today) { ran.sunset = today; const m = modeById(cfg.auto.sunset); if (m) { applyMode(m); toast('Sunset · ' + m.name + ' mode'); } }
  if (cfg.auto.bedtime && nowM() === toM(cfg.prefs.nightFrom) && ran.bed !== today) { ran.bed = today; const m = modeById(cfg.auto.bedtime); if (m) applyMode(m); }
  const e = nextEvent();
  if (cfg.auto.meeting && e && e.start - now > 0 && e.start - now <= 5 * 60e3) { const id = e.start.getTime() + (e.title || ''); if (ran.meet !== id) { ran.meet = id; buzz('HEAVY'); toast(`${e.title || 'Event'} starts ${inMin(e.start)}`, 6000); } }
}
setInterval(() => {
  const T = L.timer;
  if (T.running && Date.now() >= T.end) { T.running = false; T.left = T.dur; buzz('HEAVY'); toast('Focus session done', 5000); speak('Focus session done.'); if (isClock()) openHome(); else renderAll(); }
  if (new Date().getSeconds() % 15 === 0) automations();
  if (isClock()) { renderClock(); if (new Date().getSeconds() === 0) applyNight(); return; }
  if (T.running) $$('[data-live="timer"]').forEach(el => el.textContent = mmss((T.end - Date.now()) / 1000));
  $$('[data-live="pos"]').forEach(el => el.textContent = mmss(tvPos()));
  if (new Date().getSeconds() === 0 && !drag && Date.now() > busyUntil) renderAll();
}, 1000);

/* Android back button: close a popup, else go to the clock. Never leave the app. */
if (PL.App) PL.App.addListener('backButton', () => { if ($('#voice').classList.contains('open')) closeVoice(); else if (sheet.kind) backSheet(); else if (onToday()) goHome(); else showClock(); });

/* ================= Start ================= */
(async () => {
  if (!IS_APP && /^https?:$/.test(location.protocol)) {
    try { const h = await http(location.origin + '/health', { timeout: 2500, retry: 0 }); if (h && h.deskpanel) RELAY = location.origin; } catch (e) {}
  }
  const had = await Store.load();
  if (!had) cfg.demo = !IS_APP && !RELAY;
  if (RELAY && !cfg.hub.url) { cfg.hub.url = RELAY; cfg.demo = false; Store.save(); }
  L.timer.dur = L.timer.left = (cfg.prefs.focus || 25) * 60;
  applyLook();
  if (cfg.demo) demoInit();
  showClock();
  refresh(true);
  setTimeout(loop, 4000);
  if (cfg.voice.wake) setTimeout(() => Wake.start(), 1500);
  let rz; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (!drag) { if (!onToday()) goHome(false); renderAll(); } }, 120); });
})();
