'use strict';
/* Screens: clock, home, Today; tiles and sliders; voice; polling and start-up. */

const isClock = () => document.body.classList.contains('clock');
const onToday = () => !isClock() && $('#pages').scrollLeft > $('#pages').clientWidth / 2;
function applyLook() {
  document.documentElement.style.setProperty('--acc', (ACCENTS[cfg.prefs.accent] || ACCENTS.mist)[1]);
  document.body.classList.toggle('lvl-line', cfg.prefs.level === 'line');
  document.body.classList.toggle('no-today', !cfg.home.today);
  const f = CLOCK_FONTS[cfg.prefs.clockFont] || CLOCK_FONTS.tall;
  document.documentElement.style.setProperty('--clock-font', f[1]);
  document.documentElement.style.setProperty('--clock-w', f[2]);
  fitClock();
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
const hasCal = () => cfg.demo || !!cfg.calendar.ics || cfg.calendar.device || cfg.localEvents.length > 0;
const dateLine = d => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

/* ================= Clock screen ================= */
function renderClock() {
  const d = new Date(), t = fmtTime(d), [hh, mm] = t.hm.split(':');
  const html = `<span class="hh">${hh}</span><span class="co">:</span><span class="mm">${mm}</span>${t.ap ? `<small>${t.ap}</small>` : ''}`;
  if ($('#ckTime').dataset.v !== html) { $('#ckTime').innerHTML = html; $('#ckTime').dataset.v = html; fitClock(); }
  $('#ckDate').textContent = dateLine(d) + (L.wx ? `  ·  ${L.wx.t}°` : '');
  /* The next event and a running timer are both shown: one never hides the other. */
  const T = L.timer, e = nextEvent(), parts = [];
  let hot = false;
  if (cfg.auto.meeting && e && e.start - Date.now() <= 5 * 60e3 && e.start - Date.now() > -60e3) { parts.push((e.title || 'Event') + '  ·  ' + inMin(e.start)); hot = true; }
  else if (e && e.start - Date.now() < 2 * 3600e3) parts.push(evTime(e.start) + '   ' + (e.title || 'Busy'));
  if (T.running) parts.push((T.label || 'Focus') + '  ' + mmss((T.end - Date.now()) / 1000));
  if (!parts.length && L.tv.online && L.tv.playing && L.tv.title) parts.push(L.tv.title);
  $('#ckSub').textContent = parts.join('     ·     '); $('#ckSub').classList.toggle('hot', hot);
}
/* Size the clock to fill the screen: one line in landscape, hours over minutes in portrait. */
let fitCtx;
function fitClock() {
  const el = $('#ckTime'); if (!el) return;
  const W = innerWidth, H = innerHeight, port = H > W;
  document.body.classList.toggle('ck-stack', port);
  const f = CLOCK_FONTS[cfg.prefs.clockFont] || CLOCK_FONTS.tall, spec = `${f[2]} 100px ${f[1]}`;
  if (document.fonts && !document.fonts.check(spec)) { document.fonts.load(spec).then(() => document.fonts.check(spec) && fitClock()); }
  fitCtx = fitCtx || document.createElement('canvas').getContext('2d');
  fitCtx.font = spec;
  const t = fmtTime(new Date()), [hh, mm] = t.hm.split(':');
  const cap = (fitCtx.measureText('0').actualBoundingBoxAscent || 72) / 100;
  let size;
  if (port) {
    const w = Math.max(fitCtx.measureText(hh).width, fitCtx.measureText(mm).width) / 100;
    size = Math.min(W * 0.86 / w, H * 0.32 / cap);
  } else {
    const w = (fitCtx.measureText(t.hm).width + (t.ap ? 30 : 0)) / 100;
    size = Math.min(W * 0.88 / w, (H - 2 * 30) * 0.72 / cap);
  }
  el.style.fontSize = Math.floor(size) + 'px';
  el.style.setProperty('--cap', cap);
}

/* ================= Home ================= */
function renderHome() {
  const d = new Date(), t = fmtTime(d);
  /* Next event and timer each get their own line, so a running timer never hides what is coming up. */
  const e = cfg.home.next && hasCal() ? nextEvent() : null, T = L.timer, lines = [];
  if (e) {
    const mins = (e.start - Date.now()) / 60e3, soon = mins <= 15;
    const when = mins <= 0 ? 'now' : e.start.toDateString() === d.toDateString() ? (mins < 180 ? inMin(e.start) : 'at ' + evTime(e.start)) : 'tomorrow ' + evTime(e.start);
    lines.push(`<button class="nx${soon ? ' soon' : ''}" data-a="today">${soon ? '<span class="dot acc"></span>' : ''}<span class="ttl">${esc(e.title || 'Busy')}</span><span class="dim">${when}</span></button>`);
  } else if (cfg.home.next && hasCal()) lines.push(`<div class="nx"><span class="dim">Nothing else today</span></div>`);
  if (T.running || T.left < T.dur) lines.push(`<button class="nx tmr" data-a="sheet" data-k="timer"><span class="dot acc"></span><span class="ttl">${esc(T.label || 'Focus')}</span><span class="num" data-live="timer">${mmss(T.running ? (T.end - Date.now()) / 1000 : T.left)}</span>${T.running ? '' : '<span class="dim">paused</span>'}</button>`);
  const line = lines.length ? `<div class="nxs">${lines.join('')}</div>` : '';
  const wx = cfg.home.weather && L.wx ? `<span class="dim"> · </span>${L.wx.t}°` : '';
  /* When the wake word is listening, the dot alone says so: the standing "Say ..." line is noise on a panel
     that is looked at all day. Errors still say what is wrong, because those need action. */
  const voice = cfg.voice.wake && Wake.active ? '<span class="dot acc"></span>Voice' : cfg.voice.wake && Wake.err ? '<span class="dot warn"></span>Voice off · tap' : 'Voice';
  $('#homeL').innerHTML = `
    <div class="clockwrap" data-a="clock"><div class="big-t num">${t.hm}${t.ap ? `<small>${t.ap}</small>` : ''}</div></div>
    <div class="big-d">${dateLine(d)}${wx}</div>
    ${line}
    <div class="hbar">
      <button class="gear" data-a="sheet" data-k="settings" aria-label="Settings">${GEAR}</button>
      <button data-a="voice">${voice}</button>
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

const GEAR = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.1"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.56 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.56-1.11 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34H9a1.7 1.7 0 0 0 1.03-1.56V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V9a1.7 1.7 0 0 0 1.56 1.03H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.56 1.03z"/></svg>';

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
    return tile({ k: 'timer', name: T.label || 'Focus timer', on: T.running, status: T.running ? 'Running' : left < T.dur ? 'Paused' : Math.round(T.dur / 60) + ' minutes', value: `<span data-live="timer">${mmss(left)}</span>`, power: T.running ? 'timer-pause' : 'timer-start' });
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
    if (!hasCal() && !L.cal.events.length) body = `<button class="empty" data-a="settings-sec" data-k="today">Connect your calendar in Settings</button>`;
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
  if (w.includes('tasks')) {
    const open = cfg.tasks.filter(x => !x.done), done = cfg.tasks.filter(x => x.done);
    const item = x => `<button class="task${x.done ? ' done' : ''}" data-a="task-tog" data-k="${x.id}"><i></i><span>${esc(x.text)}</span></button>`;
    const body = `<form class="taskadd" data-form="task"><input data-f="_task" placeholder="Add a task" enterkeyhint="done" autocomplete="off"></form>` +
      (open.length ? open.map(item).join('') : '<div class="empty">Nothing to do. Say “Jarvis”, then “add … to my list”.</div>') +
      (done.length ? `<div class="sub">Done<button class="link" data-a="task-clear">Clear</button></div>` + done.slice(0, 6).map(item).join('') : '');
    parts.push(col('c-tasks', 'Tasks', body, open.length ? `<em>${open.length}</em>` : ''));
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
  if (Portfolio.holdings().length) {
    const p = Portfolio.summary(), up = p.day >= 0;
    const rows = p.rows.map(r => r.missing ? `<div class="mk pr"><span class="n">${esc(r.n || r.s)}</span><span class="p num">—</span><span class="c num"></span></div>`
      : `<div class="mk pr"><span class="n">${esc(r.n || r.s)}<em>${r.qty} × ${fmtNum(r.price)}</em></span><span class="p num">${inr(r.value)}</span><span class="c num ${r.dayPct >= 0 ? 'up' : 'down'}">${pct(r.dayPct)}</span></div>`).join('');
    side.push(`<div class="mks pf"><div class="th2"><span>Portfolio</span></div>
      ${p.value ? `<div class="pfv"><b class="num">${inr(p.value)}</b><span class="num ${up ? 'up' : 'down'}">${up ? '+' : '−'}${inr(Math.abs(p.day))} today · ${pct(p.dayPct)}</span>${p.pnl != null ? `<span class="num dim">P&amp;L ${p.pnl >= 0 ? '+' : '−'}${inr(Math.abs(p.pnl))} · ${pct(p.pnlPct)}</span>` : ''}</div>` : '<div class="empty">Loading prices…</div>'}
      ${rows}</div>`);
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
  'voice-sens': { get: () => Math.round(cfg.voice.sens * 100), set: (p, f) => { cfg.voice.sens = clamp(p, 10, 100) / 100; Store.save(); Wake.setThreshold(); }, fmt: v => v + '%' },
  'tts-speed': { get: () => Math.round((cfg.voice.tts.speed - 0.7) / 0.006), set: p => { cfg.voice.tts.speed = Math.round((0.7 + clamp(p, 0, 100) * 0.006) * 20) / 20; Store.save(); }, fmt: () => cfg.voice.tts.speed.toFixed(2) + '×' }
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
  healthRetryNow();
  if (isClock()) return;
  const t = typeof ms === 'number' ? ms : cfg.prefs.idle * 1000;
  if (t > 0) idleT = setTimeout(() => { if (!drag && !document.activeElement?.matches('input, select') && !$('#voice').classList.contains('open')) showClock(); else wake(); }, t);
}
document.addEventListener('pointerdown', () => wake(), true);
/* Wi-Fi came back, or the panel was brought to the front: drop the backoff and poll now. */
addEventListener('online', healthRetryNow);

/* ================= Where you were =================
   Switching apps must not lose your place. The idle timer is paused while the app is in the background (before,
   it ran on, went to the clock and closed whatever was open). And the exact screen — clock, home or Today, an open
   popup with its settings section and device, and its scroll position — is saved, so it comes back as left even
   if Android closed the app meanwhile (within 30 minutes; after that the panel starts on the clock). */
const Nav = {
  KEY: 'deskpanel.nav',
  snap() {
    return { at: Date.now(), view: isClock() ? 'clock' : onToday() ? 'today' : 'home',
      sheet: sheet.kind ? { kind: sheet.kind, arg: sheet.arg ? JSON.parse(JSON.stringify(sheet.arg)) : null, scroll: keepScroll($('#panel')) } : null,
      today: $('#pToday') ? $('#pToday').scrollTop : 0 };
  },
  save() { try { localStorage.setItem(this.KEY, JSON.stringify(this.snap())); } catch (e) {} },
  read() { try { const n = JSON.parse(localStorage.getItem(this.KEY) || 'null'); return n && Date.now() - n.at < 30 * 60e3 ? n : null; } catch (e) { return null; } },
  restore(n) {
    if (!n || n.view === 'clock') { showClock(); return false; }
    document.body.classList.remove('clock'); clearInterval(driftT);
    renderAll();
    if (n.view === 'today' && cfg.home.today) { const p = $('#pages'); p.scrollTo({ left: p.clientWidth, behavior: 'auto' }); renderToday(); requestAnimationFrame(() => { $('#pToday').scrollTop = n.today || 0; }); }
    else goHome(false);
    if (n.sheet && SHEETS[n.sheet.kind]) {
      sheet.kind = n.sheet.kind; sheet.arg = n.sheet.arg; $('#sheet').classList.add('open');
      try { renderSheet(true, true); } catch (e) { closeSheet(true); }
      requestAnimationFrame(() => restoreScroll($('#panel'), n.sheet.scroll));
    }
    wake();
    return true;
  }
};
let hiddenAt = 0;
function onHide() { hiddenAt = Date.now(); clearTimeout(idleT); Nav.save(); Mem.flush(); Store.flush(); }
function onShow() {
  if (!hiddenAt) return;
  hiddenAt = 0; healthRetryNow();
  if (!isClock()) wake();          // the full idle time again, from now
  refresh(false);
}
document.addEventListener('visibilitychange', () => document.hidden ? onHide() : onShow());
addEventListener('pagehide', onHide);
if (PL.App) { PL.App.addListener('pause', onHide); PL.App.addListener('resume', onShow); }
setInterval(() => { if (!document.hidden) Nav.save(); }, 5000);
(() => {
  const c = $('#clockscr'); let t = null, h = false;
  c.addEventListener('pointerdown', () => { h = false; t = setTimeout(() => { h = true; openHome(); openSheet('settings'); }, 800); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => c.addEventListener(ev, () => clearTimeout(t)));
  c.addEventListener('click', () => { if (h) { h = false; return; } openHome(); presence(); });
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
  proactive();
  if (cfg.auto.meeting && !cfg.proactive.meetSpeak && e && e.start - now > 0 && e.start - now <= 5 * 60e3) { const id = e.start.getTime() + (e.title || ''); if (ran.meet !== id) { ran.meet = id; buzz('HEAVY'); toast(`${e.title || 'Event'} starts ${inMin(e.start)}`, 6000); } }
}
setInterval(() => {
  const T = L.timer;
  if (T.running && Date.now() >= T.end) {
    const what = T.label ? T.label + (/timer$/i.test(T.label) ? '' : ' timer') : 'Focus session';
    T.running = false; buzz('HEAVY'); toast(what + ' done', 8000); announce(T.label || 'Timer', what + ' is done.', { hold: 8000 });
    if (T.label) { T.label = ''; T.dur = (cfg.prefs.focus || 25) * 60; } T.left = T.dur;
    if (!isClock()) renderAll();
  }
  checkReminders();
  const wp = $('[data-live="wakepeak"]'); if (wp) { wp.style.setProperty('--p', Math.round(Wake.peak * 100) + '%'); wp.style.setProperty('--t', Math.round(Wake.threshold() * 100) + '%'); }
  if (new Date().getSeconds() % 15 === 0) automations();
  if (isClock()) { renderClock(); if (new Date().getSeconds() === 0) applyNight(); return; }
  if (T.running) $$('[data-live="timer"]').forEach(el => el.textContent = mmss((T.end - Date.now()) / 1000));
  $$('[data-live="pos"]').forEach(el => el.textContent = mmss(tvPos()));
  if (new Date().getSeconds() === 0 && !drag && Date.now() > busyUntil) renderAll();
}, 1000);

/* Android back button: close a popup, else go to the clock. Never leave the app. */
if (PL.App) PL.App.addListener('backButton', () => { if ($('#voice').classList.contains('open')) closeVoice(); else if (sheet.kind) backSheet(); else if (onToday()) goHome(); else showClock(); });

/* ================= Start =================
   After every script has loaded (the brain and assistant come after this file). */
function boot(fn) { document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', fn) : setTimeout(fn, 0); }
boot(async () => {
  if (!IS_APP && /^https?:$/.test(location.protocol)) {
    try { const h = await http(location.origin + '/health', { timeout: 2500, retry: 0 }); if (h && h.deskpanel) RELAY = location.origin; } catch (e) {}
  }
  const had = await Store.load();
  if (!had) cfg.demo = !IS_APP && !RELAY;
  if (RELAY && !cfg.hub.url) { cfg.hub.url = RELAY; cfg.demo = false; Store.save(); }
  L.timer.dur = L.timer.left = (cfg.prefs.focus || 25) * 60;
  applyLook();
  if (cfg.demo) demoInit();
  await Mem.load(); migrateMemory();
  Nav.restore(Nav.read());
  refresh(true);
  if (Portfolio.holdings().length) Portfolio.load().then(() => onToday() && renderToday()).catch(() => {});
  setInterval(() => { Habit.check(); }, 60e3);
  setInterval(() => { if (onToday() && Portfolio.holdings().length) Portfolio.load(60e3).then(renderToday).catch(() => {}); }, 2 * 60e3);
  /* Right after the phone boots, Wi-Fi comes up late. For the first two minutes keep trying every 5 seconds
     instead of backing off, so every device connects the moment the network is there. */
  { let n = 0; const t = setInterval(() => { healthRetryNow(); if (++n >= 24) clearInterval(t); }, 5000); }
  setTimeout(loop, 4000);
  if (Wake.wanted()) setTimeout(() => Wake.start(), 1500);
  if (document.fonts) document.fonts.ready.then(fitClock);
  let rz; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { fitClock(); if (!drag) { if (!onToday()) goHome(false); renderAll(); } }, 120); });
});
