'use strict';
/* Popups: device controls, timer and settings. Changes apply and save immediately. */

const sheet = { kind: null, arg: null, found: null, monitors: null, confirm: null, res: {} };
const SIZE = { led: 'w-l', bulb: 'w-l', monitor: 'w-s', proj: 'w-m', timer: 'w-s', settings: 'w-l tall' };
const land = () => innerWidth > innerHeight;

function openSheet(kind, arg) {
  if (!kind) return;
  sheet.kind = kind; sheet.arg = arg || (kind === 'settings' ? (land() ? { sec: 'home' } : {}) : null);
  if (kind === 'settings' && land() && !sheet.arg.sec) sheet.arg.sec = 'home';
  $('#sheet').classList.add('open'); renderSheet(true, true);
}
function closeSheet(silent) { $('#sheet').classList.remove('open'); sheet.kind = null; sheet.confirm = null; if (!silent) renderAll(); }
function backSheet() {
  const a = sheet.arg;
  if (sheet.kind === 'settings' && a) {
    if (a.dev || a.mode) { delete a.dev; delete a.mode; return renderSheet(true, true); }
    if (a.sec && !land()) { delete a.sec; return renderSheet(true, true); }
  }
  closeSheet();
}
let typingUntil = 0;
/* Scroll positions are kept across redraws; only opening a popup or changing section starts at the top. */
const SCROLLERS = '.pbody, .pcol, .scont, .snav, .list, .scenes';
function keepScroll(root) { return [...root.querySelectorAll(SCROLLERS)].map(el => el.scrollTop); }
function restoreScroll(root, pos) { if (pos) root.querySelectorAll(SCROLLERS).forEach((el, i) => { if (pos[i]) el.scrollTop = pos[i]; }); }
function renderSheet(force, top) {
  if (!sheet.kind) return;
  const p = $('#panel');
  /* Background refreshes never rebuild the popup: they only update slider levels and the colour wheel. */
  if (!force) { if (!drag) { paintSliders(p); paintWheels(p); } return; }
  const B = SHEETS[sheet.kind]; if (!B) return;
  const pos = top ? null : keepScroll(p);
  const [title, body, back] = B(sheet.arg);
  p.className = SIZE[sheet.kind] || 'w-m';
  p.innerHTML = `<header>${back ? '<button class="back" data-a="back">‹</button>' : ''}<h3>${esc(title)}</h3><span class="sp"></span>${!cfg.prefs.tapOutside || sheet.kind === 'settings' && !land() && !back ? '<button class="done" data-a="close">Done</button>' : ''}</header><div class="pbody">${body}</div>`;
  restoreScroll(p, pos);
  paintSliders(p); paintWheels(p);
}
$('#sheet').addEventListener('pointerdown', e => { if (e.target.id === 'sheet' && cfg.prefs.tapOutside) closeSheet(); });

/* ---------- Building blocks ---------- */
const slider = (key, label, cls = '') => `<div class="sl ${cls}" data-sl="${key}" role="slider" aria-label="${esc(label)}" tabindex="0"><span class="l">${esc(label)}</span><span class="v num"></span></div>`;
const tgl = (a, on, label, k = '') => `<button class="tg" role="switch" data-a="${a}" ${k ? `data-k="${esc(k)}"` : ''} aria-checked="${!!on}" aria-label="${esc(label)}"></button>`;
const seg = (a, opts, cur, k = '') => `<div class="seg">${opts.map(([v, n]) => `<button data-a="${a}" data-k="${esc(k ? k + '|' + v : v)}" aria-pressed="${String(cur) === String(v)}">${esc(n)}</button>`).join('')}</div>`;
const row = (label, ctrl, note) => `<div class="srow"><div class="sl-t"><div>${label}</div>${note ? `<div class="note">${note}</div>` : ''}</div>${ctrl}</div>`;
const field = (path, label, val, ph = '', type = 'text', note = '') => `<label class="field"><span>${label}</span><input data-f="${path}" type="${type}" value="${esc(val ?? '')}" placeholder="${esc(ph)}" autocomplete="off" autocapitalize="off" spellcheck="false" ${type === 'number' ? 'inputmode="numeric"' : ''}>${note ? `<span class="note">${note}</span>` : ''}</label>`;
const swatches = (a, cur, k = '') => `<div class="sws">${cfg.fav.colors.map(c => `<button class="sw" style="background:${c}" data-a="${a}" data-k="${k ? k + '|' + c : c}" aria-label="Colour ${c}" aria-pressed="${(cur || '').toLowerCase() === c.toLowerCase()}"></button>`).join('')}</div>`;
const empty = (msg, a, k, btn) => `<div class="empty">${msg}${a ? ` <button class="link" data-a="${a}" data-k="${k || ''}">${btn}</button>` : ''}</div>`;
const dotFor = st => st === 'ok' ? 'ok' : st === 'err' ? 'err' : '';

/* ================= Device popups ================= */
const SHEETS = {
  led() {
    if (!Wled.configured()) return ['LED strip', empty('The strip is not connected yet.', 'set-dev', 'wled', 'Set it up')];
    const st = L.wled.state; if (!st) return ['LED strip', empty(failing('wled') ? Health.wled.msg : 'Connecting…', 'set-dev', 'wled', 'Check settings')];
    const m = ledMode(), s = mainSeg() || {}, rgbw = !!L.wled.info?.leds?.rgbw, q = (sheet.arg && sheet.arg.q) || '';
    const fx = fxList().filter(x => !q || x.n.toLowerCase().includes(q.toLowerCase()));
    const cur = segColor(L.wled.slot), muted = m === 'sync' ? ' muted' : '';
    const a = `<div class="pcol">
        <div class="srow"><div class="sl-t"><div>Power</div></div>${tgl('led-power', st.on, 'LED strip power')}</div>
        ${seg('led-mode', [['color', 'Colour'], ['effect', 'Effect'], ...(Hyp.configured() ? [['sync', 'Sync']] : [])], m)}
        ${slider('led-bri', 'Brightness', 'lg')}
        ${m === 'sync' ? `<p class="note">Hyperion is driving the strip from your screen. Choose a colour or an effect to take over.</p>` : ''}
        ${L.wled.presets.length ? `<div class="lab">WLED presets</div><div class="chips wrap">${L.wled.presets.map(p => `<button class="chip" data-a="led-preset" data-k="${p.id}" aria-pressed="${st.ps === p.id}">${esc(p.n)}</button>`).join('')}</div>` : ''}
        <div class="lab">Fade out and turn off</div>${seg('led-nl', [[0, 'Never'], [15, '15 min'], [30, '30 min'], [60, '1 hour']], st.nl && st.nl.on ? st.nl.dur : 0)}
        <p class="note">Screen sync stops when a fade starts: WLED ignores the fade while the strip is being streamed to.</p>
      </div>`;
    const b = `<div class="pcol${muted}">
        <div class="lab-row"><span class="lab">Colour</span>${seg('led-slot', [[0, '1'], [1, '2'], [2, '3']], L.wled.slot)}</div>
        <div class="wheel" data-wheel="led"><i></i></div>
        ${rgbw ? slider('led-w', 'White channel') : ''}
        <div class="sws">${cfg.fav.colors.map(c => `<button class="sw" style="background:${c}" data-a="led-col" data-k="${c}" aria-label="Colour ${c}" aria-pressed="${m !== 'sync' && cur === c.toLowerCase()}"></button>`).join('')}<button class="sw add" data-a="fav-add" aria-label="Save this colour">+</button></div>
        <p class="note">Colour 2 and 3 are used by some effects. Hold a saved colour to remove it.</p>
      </div>`;
    const c = `<div class="pcol${muted}">
        <div class="lab-row"><span class="lab">Effect · ${esc(m === 'effect' ? fxName(s.fx) : 'none')}</span></div>
        <input class="search" data-in="fxq" placeholder="Search ${fxList().length} effects" value="${esc(q)}">
        <div class="list" data-keep>${fx.map(x => `<button data-a="led-fx" data-k="${x.i}" aria-pressed="${m === 'effect' && s.fx === x.i}"><span>${esc(x.n)}</span><span class="star ${cfg.fav.effects.includes(x.n) ? 'on' : ''}" data-a="fav-fx" data-k="${esc(x.n)}">★</span></button>`).join('')}</div>
        ${slider('led-sx', 'Speed', m === 'effect' ? '' : 'dis')}${slider('led-ix', 'Intensity', m === 'effect' ? '' : 'dis')}
        <label class="selrow"><span>Palette</span><select data-in="led-pal">${L.wled.palettes.map((n, i) => `<option value="${i}" ${s.pal === i ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
      </div>`;
    return ['LED strip', `<div class="cols3">${a}${b}${c}</div>`];
  },
  bulb() {
    if (!Wiz.configured()) return ['Bulb', empty('The bulb is not connected yet.', 'set-dev', 'bulb', 'Set it up')];
    const bl = L.bulb, temps = [[2200, 'Candle'], [2700, 'Warm'], [4000, 'Neutral'], [6000, 'Daylight']];
    return ['Bulb', `<div class="cols3">
      <div class="pcol">
        <div class="srow"><div class="sl-t"><div>Power</div>${failing('bulb') ? `<div class="note err">${esc(Health.bulb.msg)}</div>` : ''}</div>${tgl('bulb-power', bl.on, 'Bulb power')}</div>
        ${slider('bulb-bri', 'Brightness', 'lg')}
        <div class="lab">White</div>
        ${slider('bulb-k', 'Temperature', 'cct')}
        <div class="chips wrap">${temps.map(([k, n]) => `<button class="chip" data-a="bulb-k" data-k="${k}" aria-pressed="${bl.on && !bl.rgb && !bl.scene && Math.abs(bl.k - k) < 150}">${n}</button>`).join('')}</div>
      </div>
      <div class="pcol"><div class="lab">Colour</div><div class="wheel" data-wheel="bulb"><i></i></div>${swatches('bulb-col', bl.rgb ? rgb2hex(bl.rgb) : '')}</div>
      <div class="pcol"><div class="lab">WiZ scenes</div>
        <div class="chips wrap scenes" data-keep>${WIZ_SCENES.map(([id, n]) => `<button class="chip" data-a="bulb-scene" data-k="${id}" aria-pressed="${bl.scene === id}">${n}</button>`).join('')}</div>
        ${slider('bulb-sp', 'Scene speed', bl.scene ? '' : 'dis')}
      </div></div>`];
  },
  monitor() {
    if (!Mon.configured()) return ['Monitor', empty('Monitor brightness works through the PC hub.', 'set-dev', 'hub', 'Set up the hub')];
    const ok = cfg.demo || healthState('mon') !== 'err';
    return ['Monitor', `<div class="pcol">
      ${slider('mon-bri', 'Brightness', 'lg' + (ok ? '' : ' dis'))}
      <div class="chips">${[0, 25, 50, 75, 100].map(v => `<button class="chip" data-a="mon-set" data-k="${v}" aria-pressed="${L.mon.bri === v}">${v}%</button>`).join('')}</div>
      ${ok ? '' : `<p class="note err">${esc(Health.mon?.msg || '')}</p>`}
    </div>`];
  },
  proj() {
    if (!TV.configured()) return ['Projector', empty('The projector is controlled through the PC hub.', 'set-dev', cfg.hub.url ? 'tv' : 'hub', 'Set it up')];
    const t = L.tv;
    if (!t.online) return ['Projector', `<div class="pcol"><p class="big-note">The projector is off.</p><p class="note">Turn it on with its remote. It connects here by itself within about 10 seconds. To play a video, open YouTube or Spotify on your phone, tap Cast and choose the projector.</p></div>`];
    const playing = !!(t.title && (t.playing || t.pos > 0)), pos = tvPos();
    return ['Projector', `<div class="cols2">
      <div class="pcol">
        ${playing ? `<div class="np"><div class="lab">${esc(t.app || 'Now playing')}</div><div class="tt">${esc(t.title)}</div><div class="ar">${esc(t.artist || '')}</div>
          ${t.dur ? `<div class="prog"><i style="width:${(pos / t.dur * 100).toFixed(1)}%"></i></div><div class="ptime num"><span data-live="pos">${mmss(pos)}</span><span>${mmss(t.dur)}</span></div>` : ''}
          <div class="tp"><button class="cb" data-a="tv-media" data-k="previous" aria-label="Previous">⏮</button><button class="cb main" data-a="tv-media" data-k="${t.playing ? 'pause' : 'play'}">${t.playing ? 'Pause' : 'Play'}</button><button class="cb" data-a="tv-media" data-k="next" aria-label="Next">⏭</button></div></div>`
        : `<p class="note">Nothing is playing. Cast from YouTube or Spotify on your phone and it shows up here.</p>`}
        ${slider('tv-vol', t.muted ? 'Muted' : 'Volume', 'lg')}
        <div class="btnrow"><button class="btn" data-a="tv-key" data-k="VOLUME_MUTE">${t.muted ? 'Unmute' : 'Mute'}</button><button class="btn" data-a="tv-standby">Turn off</button></div>
      </div>
      <div class="pcol center">
        <div class="dpad">
          <button data-a="tv-key" data-k="BACK">Back</button><button data-a="tv-key" data-k="DPAD_UP" aria-label="Up">▲</button><button data-a="tv-key" data-k="HOME">Home</button>
          <button data-a="tv-key" data-k="DPAD_LEFT" aria-label="Left">◀</button><button class="ok" data-a="tv-key" data-k="DPAD_CENTER">OK</button><button data-a="tv-key" data-k="DPAD_RIGHT" aria-label="Right">▶</button>
          <span></span><button data-a="tv-key" data-k="DPAD_DOWN" aria-label="Down">▼</button><span></span>
        </div>
        ${t.paired === false ? `<p class="note">Pair the remote once in Settings › Devices › Projector.</p>` : ''}
      </div></div>`];
  },
  timer() {
    const T = L.timer, left = T.running ? Math.max(0, (T.end - Date.now()) / 1000) : T.left;
    return ['Focus timer', `<div class="pcol center">
      <div class="bigtime num" data-live="timer">${mmss(left)}</div>
      ${seg('timer-set', [[15, '15 min'], [25, '25 min'], [45, '45 min'], [60, '1 hour']], T.dur / 60)}
      <div class="btnrow"><button class="btn pri" data-a="${T.running ? 'timer-pause' : 'timer-start'}">${T.running ? 'Pause' : left < T.dur ? 'Resume' : 'Start'}</button>${left < T.dur ? '<button class="btn" data-a="timer-reset">Reset</button>' : ''}</div>
    </div>`];
  },
  settings(a) { return settingsView(a || {}); }
};

/* ================= Settings ================= */
const SECS = [['home', 'Home screen'], ['modes', 'Modes'], ['devices', 'Devices'], ['today', 'Today page'], ['jarvis', 'Jarvis'], ['voice', 'Voice'], ['auto', 'Automations'], ['display', 'Display'], ['about', 'About']];
function settingsView(a) {
  let title = 'Settings', content = '', back = false;
  if (a.dev) { [title, content] = devSetup(a.dev); back = true; }
  else if (a.mode) { const m = modeById(a.mode); [title, content] = m ? modeEditor(m) : ['Mode', '']; back = true; }
  else if (a.sec) { title = SECS.find(s => s[0] === a.sec)[1]; content = SEC[a.sec](); back = !land(); }
  const nav = `<nav class="snav">${SECS.map(([k, n]) => `<button data-a="set-sec" data-k="${k}" aria-pressed="${a.sec === k}">${n}${k === 'devices' ? devBadge() : ''}</button>`).join('')}</nav>`;
  if (land()) return [title, `<div class="settings">${nav}<div class="scont" data-keep>${content}</div></div>`, back];
  return [title, a.sec || a.dev || a.mode ? `<div class="scont" data-keep>${content}</div>` : nav, back];
}
function devBadge() { const bad = devList().filter(d => d.state === 'err').length; return bad ? `<span class="badge">${bad}</span>` : ''; }

const SEC = {
  home() {
    const inc = cfg.home.panels, all = [...inc, ...Object.keys(PANEL_TYPES).filter(k => !inc.includes(k))];
    return `<div class="group"><div class="gt">Panels</div><p class="note">Pick up to 6 and set their order. Tap a panel for all its controls, drag across it to set the level, and use its round button to switch it on or off.</p>
        ${all.map(k => { const on = inc.includes(k), i = inc.indexOf(k);
          return `<div class="srow"><div class="sl-t"><div>${PANEL_TYPES[k]}</div></div>${on ? `<button class="mini" data-a="panel-move" data-k="${k}|-1" ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button><button class="mini" data-a="panel-move" data-k="${k}|1" ${i === inc.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button>` : ''}${tgl('panel-tog', on, PANEL_TYPES[k], k)}</div>`; }).join('')}
      </div>
      <div class="group"><div class="gt">Modes on the home screen</div><p class="note">Up to 4. Create and edit modes in Modes.</p>
        <div class="chips wrap">${cfg.modes.map(m => `<button class="chip" data-a="home-mode" data-k="${m.id}" aria-pressed="${cfg.home.modes.includes(m.id)}">${esc(m.name)}</button>`).join('')}</div></div>
      <div class="group"><div class="gt">Clock and details</div>
        ${row('24-hour clock', tgl('pref', cfg.prefs.h24, '24-hour clock', 'prefs.h24'))}
        ${row('Show AM / PM', tgl('pref', cfg.prefs.ampm, 'Show AM and PM', 'prefs.ampm'))}
        ${row('Next event under the clock', tgl('pref', cfg.home.next, 'Next event', 'home.next'))}
        ${row('Temperature next to the date', tgl('pref', cfg.home.weather, 'Temperature', 'home.weather'))}
        ${row('Today page', tgl('pref', cfg.home.today, 'Today page', 'home.today'), 'Swipe left on the home screen for calendar, tasks, headlines, markets and weather.')}
      </div>`;
  },
  modes() {
    const sum = m => {
      const l = { keep: '', off: 'strip off', color: 'strip colour', effect: 'strip ' + m.led.fx, sync: 'screen sync' }[m.led.act];
      const b = { keep: '', off: 'bulb off', white: 'bulb ' + m.bulb.k + ' K', color: 'bulb colour', scene: 'bulb ' + wizSceneName(m.bulb.scene) }[m.bulb.act];
      const mo = m.monitor.act === 'set' ? 'monitor ' + m.monitor.bri + '%' : '';
      const pr = { keep: '', on: 'projector on', off: 'projector off', volume: 'volume ' + m.proj.vol + '%' }[m.proj.act];
      return [l, b, mo, pr, m.timer ? 'focus timer' : ''].filter(Boolean).join(' · ') || 'Changes nothing yet';
    };
    return `<div class="group"><p class="note">A mode sets several devices at once. Run one from the home screen or by voice: say its name.</p>
      <div class="box">${cfg.modes.map(m => `<button class="conn" data-a="set-mode" data-k="${m.id}"><div><div class="nm">${esc(m.name)}${cfg.home.modes.includes(m.id) ? ' <span class="tag">Home</span>' : ''}</div><div class="ds">${esc(sum(m))}</div></div><span class="chev">›</span></button>`).join('')}</div>
      <div class="btnrow"><button class="btn" data-a="mode-add">Add a mode</button></div></div>`;
  },
  devices() {
    const f = sheet.found;
    return `<div class="group"><div class="btnrow"><button class="btn pri" data-a="discover">${sheet.discovering ? 'Searching…' : 'Find devices on my network'}</button></div>
        <p class="note">${f ? (f.err ? esc(f.err) + ' ' : '') + `Found ${f.wled.length} WLED, ${f.wiz.length} WiZ, ${f.cast.length} Cast, ${f.hyperion.length} Hyperion${f.via ? ' (searched from the ' + f.via + ')' : ''}. Open a device below to use what was found.` : cfg.hub.url ? 'Searches your Wi-Fi through the PC hub. Takes about 10 seconds.' : IS_APP ? 'Searches for WiZ bulbs and WLED from the phone. Set up the PC hub to find everything.' : 'Set up the PC hub first, then search.'}</p></div>
      <div class="box">${devList().map(d => `<button class="conn" data-a="set-dev" data-k="${d.k}"><span class="dot ${dotFor(d.state)}"></span><div><div class="nm">${d.name}</div><div class="ds">${esc(d.desc)}</div></div><span class="chev">›</span></button>`).join('')}</div>`;
  },
  today() {
    const w = cfg.info.widgets, all = [...w, ...Object.keys(INFO_WIDGETS).filter(k => !w.includes(k))];
    const feedsQuick = [['Top stories', 'https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en'], ['Technology', 'https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=en-IN&gl=IN&ceid=IN:en'], ['Business', 'https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=en-IN&gl=IN&ceid=IN:en'], ['Sports', 'https://news.google.com/rss/headlines/section/topic/SPORTS?hl=en-IN&gl=IN&ceid=IN:en'], ['Science', 'https://news.google.com/rss/headlines/section/topic/SCIENCE?hl=en-IN&gl=IN&ceid=IN:en'], ['World', 'https://news.google.com/rss/headlines/section/topic/WORLD?hl=en-IN&gl=IN&ceid=IN:en']];
    const symQuick = [['^NSEI', 'Nifty 50'], ['^BSESN', 'Sensex'], ['^NSEBANK', 'Bank Nifty'], ['USDINR=X', 'USD / INR'], ['GC=F', 'Gold'], ['BTC-INR', 'Bitcoin'], ['ETH-INR', 'Ethereum'], ['^GSPC', 'S&P 500'], ['^IXIC', 'Nasdaq']];
    return `<div class="group"><div class="gt">On this page</div>
        ${all.map(k => { const on = w.includes(k), i = w.indexOf(k); return `<div class="srow"><div class="sl-t"><div>${INFO_WIDGETS[k]}</div></div>${on ? `<button class="mini" data-a="widget-move" data-k="${k}|-1" ${i === 0 ? 'disabled' : ''}>↑</button><button class="mini" data-a="widget-move" data-k="${k}|1" ${i === w.length - 1 ? 'disabled' : ''}>↓</button>` : ''}${tgl('widget-tog', on, INFO_WIDGETS[k], k)}</div>`; }).join('')}</div>
      <div class="group"><div class="gt">Calendar</div>
        ${row('Use the phone’s calendar', tgl('cal-device', cfg.calendar.device, 'Use the phone calendar'), phoneCal() ? 'Recommended. Shows every calendar on this phone and lets voice add events and reminders, which sync to your Google Calendar.' : 'Works in the installed app.')}
        ${cfg.calendar.device && sheet.cals ? `<div class="lab">Add new events to</div>${seg('cal-pick', [[-1, 'Automatic'], ...sheet.cals.filter(c => c.writable && c.visible).map(c => [c.id, c.name || c.account])], cfg.calendar.calId)}` : ''}
        ${resDiv('caldev')}
        <div class="lab">${cfg.calendar.device ? 'Or a' : 'A'} private calendar link</div>
        ${field('calendar.ics', 'Private calendar link (iCal)', cfg.calendar.ics, 'https://calendar.google.com/calendar/ical/…/basic.ics', 'url', 'Google Calendar on a computer › Settings › your calendar › Integrate calendar › Secret address in iCal format.')}
        <div class="btnrow"><button class="btn" data-a="test" data-k="calendar">Test</button></div>${resDiv('calendar')}</div>
      <div class="group"><div class="gt">Weather</div>
        <div class="inline"><input class="search" data-f="_wxq" placeholder="Search a city" value="${esc(cfg.weather.name)}"><button class="btn" data-a="wx-search">Search</button></div>
        <div class="box" id="wxres"></div><p class="note">${cfg.weather.name ? 'Showing ' + esc(cfg.weather.name) + '. ' : ''}From Open-Meteo, no account needed.</p></div>
      <div class="group"><div class="gt">Headlines</div>
        <div class="box">${cfg.news.feeds.map((f, i) => `<div class="conn"><div><div class="nm">${esc(f.name)}</div><div class="ds">${esc(f.url)}</div></div><button class="mini" data-a="feed-del" data-k="${i}" aria-label="Remove">✕</button></div>`).join('') || '<div class="conn"><span class="ds">No sources</span></div>'}</div>
        <div class="chips wrap">${feedsQuick.filter(([n, u]) => !cfg.news.feeds.some(f => f.url === u)).map(([n, u]) => `<button class="chip" data-a="feed-add" data-k="${esc(n + '|' + u)}">+ ${n}</button>`).join('')}</div>
        <div class="inline"><input class="search" data-f="_feedName" placeholder="Name"><input class="search grow" data-f="_feedUrl" placeholder="Any RSS feed link"><button class="btn" data-a="feed-custom">Add</button></div></div>
      <div class="group"><div class="gt">Markets</div>
        <div class="box">${cfg.markets.symbols.map((s, i) => `<div class="conn"><div><div class="nm">${esc(s.n)}</div><div class="ds">${esc(s.s)}</div></div><button class="mini" data-a="sym-del" data-k="${i}" aria-label="Remove">✕</button></div>`).join('')}</div>
        <div class="chips wrap">${symQuick.filter(([s]) => !cfg.markets.symbols.some(x => x.s === s)).map(([s, n]) => `<button class="chip" data-a="sym-add" data-k="${esc(s + '|' + n)}">+ ${n}</button>`).join('')}</div>
        <div class="inline"><input class="search" data-f="_symS" placeholder="Symbol, e.g. TCS.NS"><input class="search grow" data-f="_symN" placeholder="Name"><button class="btn" data-a="sym-custom">Add</button></div>
        ${resDiv('sym')}<p class="note">Prices from Yahoo Finance. Indian stocks end in .NS (NSE) or .BO (BSE).</p></div>
      <div class="group"><div class="gt">Portfolio</div>
        <p class="note">Your holdings, shown on the Today page with live value and today’s change. Jarvis can read and edit them: “how’s my portfolio”, “I bought 10 more Infosys at 1,520”.</p>
        ${Portfolio.holdings().length ? `<div class="box">${Portfolio.holdings().map((h, i) => { const q = L.mk.quotes[h.s]; return `<div class="conn"><div><div class="nm">${esc(h.n || h.s)}</div><div class="ds">${esc(h.s)} · ${fmtNum(h.qty)} × ${h.avg ? fmtNum(h.avg) : '?'}${q ? ' · now ' + fmtNum(q.price) : ''}</div></div><button class="mini" data-a="pf-del" data-k="${i}" aria-label="Remove">✕</button></div>`; }).join('')}</div>` : ''}
        <div class="inline"><input class="search" data-f="_pfS" placeholder="Symbol, e.g. INFY.NS"><input class="search sm" data-f="_pfQ" type="number" inputmode="decimal" placeholder="Shares"><input class="search sm" data-f="_pfA" type="number" inputmode="decimal" placeholder="Avg price"><button class="btn" data-a="pf-add">Add</button></div>
        ${resDiv('pf')}</div>`;
  },
  voice() {
    const st = !cfg.voice.wake ? 'Off' : Wake.active ? 'Listening for “' + WAKE_PHRASE() + '”' : Wake.busy ? 'Starting…' : (Wake.err || 'Not running');
    const V = cfg.voice, T = V.tts;
    const opt = (list, cur) => list.map(([k, n]) => `<option value="${esc(k)}" ${k === cur ? 'selected' : ''}>${esc(n)}</option>`).join('');
    const engineName = { kokoro: 'Kokoro on the PC · ' + (KOKORO_VOICES.find(x => x[0] === T.kokoro) || [, T.kokoro])[1], piper: 'Piper on the phone · ' + (PIPER_VOICES.find(x => x[0] === T.piper) || [, ''])[1], system: 'the phone’s own voice' }[Voice.current()];
    const hubLine = !cfg.hub.url ? 'Needs the PC hub.' : { ready: 'Ready on the PC hub.', downloading: 'The hub is downloading the voice (about 120 MB, once).', loading: 'Starting on the hub…', missing: 'Not installed on the hub. On the laptop run: python -m pip install -r requirements.txt, then restart the hub.', error: 'The hub could not start it: ' + (Voice.hubErr || ''), unreachable: 'The hub is not reachable right now. The phone voice is used until it is back.' }[Voice.hub] || 'Checking the hub…';
    const piperRows = PIPER_VOICES.map(([k, n]) => {
      const have = Voice.voices.includes(k), dl = Voice.dl === k;
      return `<div class="conn"><div><div class="nm">${esc(n)}</div><div class="ds">${dl ? 'Downloading… ' + Voice.dlPct + '%' : have ? (T.piper === k ? 'In use' : 'Downloaded') : 'About 65 MB, once'}</div></div>
        ${have ? (T.piper === k ? `<button class="btn" data-a="piper-del" data-k="${k}">Remove</button>` : `<button class="btn" data-a="piper-use" data-k="${k}">Use</button>`) : dl ? '' : `<button class="btn" data-a="piper-get" data-k="${k}">Download</button>`}</div>`;
    }).join('');
    const clapActs = [['listen', 'Start listening'], ['brief', 'Give the briefing'], ...cfg.modes.map(m => [m.id, m.name + ' mode'])];
    return `<div class="group"><div class="gt">Wake word</div>
        ${row('Listen for the wake word', tgl('voice-wake', V.wake, 'Wake word'), esc(st))}
        <div class="lab">Wake word</div>${seg('wake-phrase', [['jarvis', 'Jarvis'], ['hey', 'Hey Jarvis']], V.phrase)}
        ${slider('voice-sens', 'Sensitivity')}
        <div class="meter"><span>Heard</span><i data-live="wakepeak" style="--p:0%"></i><em class="note">Say “${WAKE_PHRASE()}” to test. The bar should pass the mark.</em></div>
        <p class="note">Detected on the phone with open-source openWakeWord: no account, no key, and no audio leaves the phone until you speak a command. Say “${WAKE_PHRASE()}”, pause until the ring, then speak. ${V.phrase === 'jarvis' && Wake.model !== 'jarvis' ? 'The built-in model is trained on “Hey Jarvis”, so plain “Jarvis” is caught only about half the time and can wake on similar words. Add a model trained for “Jarvis” (see the README) to make it reliable.' : ''}</p>
        ${row('Double clap', tgl('clap-tog', V.clap.on, 'Double clap'), 'Two quick claps, then quiet. Works with the wake word off too.')}
        ${V.clap.on ? `<label class="selrow"><span>Double clap will</span><select data-in="set:voice.clap.action">${opt(clapActs, V.clap.action)}</select></label>` : ''}</div>

      <div class="group"><div class="gt">Jarvis’s voice</div>
        ${row('Speak replies', tgl('pref', V.speak, 'Speak replies', 'voice.speak'), 'Now speaking with ' + esc(engineName) + '.')}
        ${seg('tts-engine', [['auto', 'Best available'], ['kokoro', 'Kokoro'], ['piper', 'Piper'], ['system', 'Phone']], T.engine)}
        <p class="note">Best available uses Kokoro on the PC hub when the laptop is on, Piper on the phone when it isn’t, and the phone’s own voice as a last resort. All free.</p>
        ${slider('tts-speed', 'Speed')}
        <div class="btnrow"><button class="btn pri" data-a="tts-hear">Hear it</button></div>
        <div class="lab">Kokoro (PC hub, best quality)</div>
        <label class="selrow"><span>Voice</span><select data-in="set:voice.tts.kokoro">${opt(KOKORO_VOICES, T.kokoro)}</select></label>
        <p class="note">${esc(hubLine)} ${Voice.clipCount ? `${Voice.clipCount} phrases are saved on the phone and play instantly, even with the laptop off.` : ''}</p>
        <div class="btnrow"><button class="btn" data-a="tts-prep">Save common phrases to the phone</button></div>${resDiv('prep')}
        <div class="lab">Piper (on the phone, offline)</div>
        ${IS_APP ? piperRows : '<p class="note">Piper voices work in the installed app.</p>'}${resDiv('piper')}
        <div class="lab">Phone voice</div>
        <div class="btnrow"><button class="btn" data-a="tts-sys">Android voice settings</button></div></div>

      <div class="group"><div class="gt">Brain and memory</div>
        <button class="conn" data-a="set-sec" data-k="jarvis"><div><div class="nm">${Brain.configured() ? esc(Brain.label()) + ' · ' + esc(brainModel()) : 'Not connected'}</div><div class="ds">Personality, what Jarvis knows about you, habits and research are in Jarvis.</div></div><span class="chev">Open</span></button></div>

      <div class="group"><div class="gt">Conversation</div>
        ${row('Keep listening after a reply', tgl('pref', V.followUp, 'Follow-up', 'voice.followUp'), 'For a few seconds, so you can answer or ask more without the wake word.')}
        ${row('Interrupt by saying the wake word', tgl('pref', V.bargeIn, 'Interrupt', 'voice.bargeIn'), 'Say “' + WAKE_PHRASE() + '” while Jarvis is talking to cut in. Tapping the screen also stops him.')}
        <div class="btnrow"><button class="btn" data-a="voice">Try a command now</button></div></div>

      <div class="group"><div class="gt">Things you can say</div><p class="note">
        <b>Modes</b> · “movie mode”, “focus”, “lights off”.<br>
        <b>Devices</b> · “strip blue”, “strip 40”, “aurora”, “screen sync off”, “bulb warm”, “bulb 30”, “monitor 70”, “volume 25”, “pause”.<br>
        <b>Calendar</b> · “add a meeting with Rahul tomorrow at 4 pm”, “what’s on my calendar tomorrow”.<br>
        <b>Reminders</b> · “remind me to call mom at 6”, “remind me in 20 minutes to stretch”.<br>
        <b>Timers and alarms</b> · “10 minute timer”, “cancel the timer”, “set an alarm for 6:30 am”.<br>
        <b>Tasks</b> · “add buy milk to my list”, “what’s on my list”, “mark buy milk as done”.<br>
        <b>Day</b> · “brief me”, “weather”, “news”, “what’s next”.<br>
        <b>With a brain</b> · “set the mood for reading”, “add a call with Priya Friday at 6”, “summarise my day”, “how’s my portfolio doing and why”, “why is the market down today”, “remember that my standup is at 10”, or just talk.</p></div>`;
  },
  jarvis() {
    const A = cfg.voice.ai, M = Mem.data, c = sheet.confirm;
    const P = A.provider;
    const facts = [...M.facts].reverse(), habits = Habit.summary(12);
    const TAGS = { preference: 'Likes', routine: 'Routine', work: 'Work', plan: 'Plan', personal: 'Personal', other: 'Note' };
    const keyFor = { gemini: field('voice.ai.key', 'Gemini API key', A.key, 'Paste your key', 'password', 'Free at aistudio.google.com › Get API key. The free tier is plenty for a desk panel.')
        + `<div class="lab">Model</div>${seg('ai-model', [['gemini-flash-latest', 'Flash · smarter (recommended)'], ['gemini-flash-lite-latest', 'Flash Lite · fastest, makes more mistakes']], A.model, 'model')}`,
      openai: field('voice.ai.oaKey', 'OpenAI API key', A.oaKey, 'sk-…', 'password', 'platform.openai.com › API keys. Paid per use: a day of normal talking costs a few rupees with GPT-5.4 mini.')
        + `<div class="lab">Model</div>${seg('ai-model', [['gpt-5.4-mini', 'GPT-5.4 mini · best'], ['gpt-5.4-nano', 'GPT-5.4 nano · cheapest']], A.oaModel, 'oaModel')}`,
      custom: field('voice.ai.url', 'Server address', A.url, 'http://192.168.0.150:11434/v1', 'text', 'Any OpenAI-compatible server: Ollama or LM Studio on the laptop, Groq, OpenRouter. Pick a model that supports tools.')
        + field('voice.ai.omodel', 'Model', A.omodel, 'qwen3:8b') + field('voice.ai.okey', 'API key (if it needs one)', A.okey, '', 'password') };
    return `<div class="group"><div class="gt">Brain</div>
        <p class="note">Clear commands (modes, lights, timers, reminders) are understood on the phone instantly, even offline. The brain handles everything else: free wording, questions, planning your day, ambience, research and conversation.</p>
        ${seg('ai-provider', [['gemini', 'Gemini'], ['openai', 'OpenAI'], ['custom', 'Other server']], P)}
        ${keyFor[P] || ''}
        <div class="btnrow"><button class="btn pri" data-a="ai-test">Test</button></div>${resDiv('ai')}</div>

      <div class="group"><div class="gt">Personality</div>
        ${seg('ai-persona', [['jarvis', 'Jarvis'], ['friend', 'Friend'], ['brief', 'Brief']], A.persona)}
        <p class="note">${{ jarvis: 'Composed, precise, quietly witty. Anticipates what you need.', friend: 'Warm and relaxed, with banter. Asks about your day when you just want to talk.', brief: 'As few words as possible.' }[A.persona] || ''}</p>
        ${field('voice.name', 'What should Jarvis call you?', cfg.voice.name, 'Your first name')}</div>

      <div class="group"><div class="gt">Abilities</div>
        ${row('Research the web', tgl('pref', A.research, 'Research the web', 'voice.ai.research'), A.key || A.oaKey ? 'For news, markets and anything current, Jarvis searches the web (Google Search through Gemini, or OpenAI web search) and answers with sources.' : 'Needs a Gemini or OpenAI key.')}
        ${row('Learn from conversations', tgl('pref', A.learn, 'Learn from conversations', 'voice.ai.learn'), 'A minute after you stop talking, Jarvis notes lasting facts about your life: people, preferences, routines, plans. Everything learned is listed below.')}
        ${row('Learn your habits', tgl('pref', A.habits, 'Learn habits', 'voice.ai.habits'), 'Keeps a private log of modes and device changes on this phone (60 days) and finds your routines.')}
        ${row('Suggest routines', tgl('pref', A.suggest, 'Suggest routines', 'voice.ai.suggest'), 'At the time you usually switch to a mode, Jarvis offers to do it. Once a day per mode.')}</div>

      <div class="group"><div class="gt">About you</div>
        <label class="field"><span>Profile</span><textarea data-in="mem-profile" rows="4" placeholder="Who you are, what you do, your routine, what matters to you. Jarvis always keeps this in mind.">${esc(M.profile)}</textarea></label>
        <label class="field"><span>Teach Jarvis</span><textarea data-in="_teach" rows="3" placeholder="Paste or type anything about your life: people, routines, preferences, plans. Jarvis picks out what is worth remembering."></textarea></label>
        <div class="btnrow"><button class="btn" data-a="mem-teach">Learn from this</button></div>${resDiv('teach')}</div>

      <div class="group"><div class="gt">People · ${M.people.length}</div>
        ${M.people.length ? `<div class="box list">${M.people.map(p => `<div class="conn"><div><div class="nm">${esc(p.name)}${p.rel ? ` <span class="dim">· ${esc(p.rel)}</span>` : ''}</div>${p.notes ? `<div class="ds">${esc(p.notes)}</div>` : ''}</div><button class="mini" data-a="mem-person-del" data-k="${p.id}" aria-label="Forget ${esc(p.name)}">✕</button></div>`).join('')}</div>`
          : '<p class="note">Nobody yet. Mention people naturally (“my sister Riya is visiting Sunday”) or say “remember that Arjun is my manager”.</p>'}</div>

      <div class="group"><div class="gt">What Jarvis knows · ${M.facts.length}</div>
        ${facts.length ? `<div class="box list">${facts.map(f => `<div class="conn"><div><div class="nm">${esc(f.text)}</div><div class="ds">${TAGS[f.tag] || 'Note'} · ${f.src === 'learned' ? 'learned' : 'you said'} · ${Date.now() - f.at < 60e3 ? 'just now' : ago(f.at) + ' ago'}</div></div><button class="mini" data-a="mem-fact-del" data-k="${f.id}" aria-label="Forget">✕</button></div>`).join('')}</div>`
          : '<p class="note">Nothing yet. Say “remember that I take my coffee black”, or just talk: Jarvis learns as you go.</p>'}
        ${M.facts.length || M.people.length ? `<div class="btnrow"><button class="btn danger" data-a="mem-clear">${c === 'mem' ? 'Tap again to forget everything' : 'Forget everything'}</button></div>` : ''}</div>

      <div class="group"><div class="gt">Habits</div>
        ${habits.length ? `<div class="box">${habits.map(h => `<div class="conn"><div class="nm">${esc(h)}</div></div>`).join('')}</div>` : `<p class="note">${A.habits ? 'Patterns show up after a week or two of normal use.' : 'Turned off.'}</p>`}
        <p class="note">${M.log.length} ${M.log.length === 1 ? 'action' : 'actions'} logged on this phone.</p>
        ${M.log.length ? `<div class="btnrow"><button class="btn" data-a="log-clear">${c === 'log' ? 'Tap again to clear' : 'Clear activity log'}</button></div>` : ''}</div>

      <div class="group"><div class="gt">Conversation</div>
        <p class="note">${M.chat.length ? `${Math.ceil(M.chat.length / 2)} ${Math.ceil(M.chat.length / 2) === 1 ? 'exchange' : 'exchanges'} kept on this phone; the last ${Math.ceil(CHAT_SEND / 2)} are sent with each question so follow-ups make sense.` : 'Nothing yet.'}</p>
        ${M.chat.length ? `<div class="btnrow"><button class="btn" data-a="chat-clear">Start a fresh conversation</button></div>` : ''}</div>`;
  },
  auto() {
    const P = cfg.proactive;
    const opts = sel => `<option value="">Nothing</option>${cfg.modes.map(m => `<option value="${m.id}" ${sel === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}`;
    return `<div class="group">
      <label class="selrow"><span>At sunset, run</span><select data-in="auto.sunset">${opts(cfg.auto.sunset)}</select></label>
      <p class="note">${cfg.weather.lat == null && !cfg.demo ? 'Needs your city (Today page settings) to know when sunset is.' : 'Uses today’s sunset time for your city.'}</p>
      <label class="selrow"><span>At bedtime (${cfg.prefs.nightFrom}), run</span><select data-in="auto.bedtime">${opts(cfg.auto.bedtime)}</select></label>
      ${row('Heads-up before events', tgl('pref', cfg.auto.meeting, 'Heads-up before events', 'auto.meeting'), 'Vibrates and shows the event 5 minutes before it starts, also on the clock screen.')}
    </div>
    <div class="group"><div class="gt">Jarvis speaks first</div>
      ${row('Say when an event is coming up', tgl('pref', P.meetSpeak, 'Spoken heads-up', 'proactive.meetSpeak'), 'Spoken on the panel before each calendar event.')}
      ${P.meetSpeak ? `<div class="lab">How long before</div>${seg('meet-min', [[2, '2 min'], [5, '5 min'], [10, '10 min'], [15, '15 min']], P.meetMin)}` : ''}
      ${row('Morning briefing', tgl('pref', P.brief, 'Morning briefing', 'proactive.brief'), 'The first time you tap the clock each morning: weather, your day, tasks. Or say “brief me” any time.')}
      ${P.brief ? `<label class="selrow"><span>Between</span><span class="inline"><input type="time" data-in="set:proactive.briefFrom" value="${P.briefFrom}"><input type="time" data-in="set:proactive.briefTo" value="${P.briefTo}"></span></label>` : ''}
      ${row('Evening suggestion', tgl('pref', P.suggest, 'Evening suggestion', 'proactive.suggest'), 'Jarvis asks once a day if you want a mode. Answer yes or no.')}
      ${P.suggest ? `<label class="selrow"><span>At</span><input type="time" data-in="set:proactive.suggestAt" value="${P.suggestAt}"></label>
        <label class="selrow"><span>Suggest</span><select data-in="set:proactive.suggestMode">${cfg.modes.map(m => `<option value="${m.id}" ${P.suggestMode === m.id ? 'selected' : ''}>${esc(m.name)} mode</option>`).join('')}</select></label>` : ''}
    </div>`;
  },
  display() {
    return `<div class="group"><div class="gt">Accent</div><p class="note">Used for sliders, switches and the active mode.</p>
        <div class="accents">${Object.entries(ACCENTS).map(([k, [n, c]]) => `<button data-a="accent" data-k="${k}" aria-pressed="${cfg.prefs.accent === k}"><i style="background:${c}"></i><span>${n}</span></button>`).join('')}</div>
        <div class="lab">Level on panels</div>${seg('level', [['fill', 'Soft fill'], ['line', 'Thin line']], cfg.prefs.level)}</div>
      <div class="group"><div class="gt">Clock screen</div>
        <div class="lab">Clock font</div><div class="fonts">${Object.entries(CLOCK_FONTS).map(([k, [n, fam, wt]]) => `<button data-a="clock-font" data-k="${k}" aria-pressed="${cfg.prefs.clockFont === k}"><b style="font-family:${esc(fam)};font-weight:${wt}">10:47</b><span>${n}</span></button>`).join('')}</div>
        <div class="lab">Go back to the clock after</div>${seg('idle', [[30, '30 s'], [45, '45 s'], [120, '2 min'], [300, '5 min'], [0, 'Never']], cfg.prefs.idle)}
        <div class="srow"><div class="sl-t"><div>Night hours</div><div class="note">The clock is dimmer during these hours.</div></div><input class="search tm" type="time" data-f="prefs.nightFrom" value="${cfg.prefs.nightFrom}"><span class="dim">to</span><input class="search tm" type="time" data-f="prefs.nightTo" value="${cfg.prefs.nightTo}"></div></div>
      <div class="group"><div class="gt">Behaviour</div>
        ${row('Close popups by tapping outside', tgl('pref', cfg.prefs.tapOutside, 'Close popups by tapping outside', 'prefs.tapOutside'), 'Changes save as you make them. Turn this off to close popups only with Done.')}
        ${row('Haptic feedback', tgl('pref', cfg.prefs.haptics, 'Haptic feedback', 'prefs.haptics'), 'Light taps on switches and every 10% while dragging.')}
        ${row('Demo mode', tgl('demo', cfg.demo, 'Demo mode'), 'Sample data, nothing is controlled.')}</div>`;
  },
  about() {
    const names = { wled: 'LED strip', hyp: 'Screen sync', bulb: 'Bulb', hub: 'PC hub', mon: 'Monitor', tv: 'Projector', cal: 'Calendar', wx: 'Weather' };
    return `<div class="group"><div class="gt">Connections</div><div class="box">${Object.entries(names).map(([k, n]) => { const h = Health[k]; return `<div class="conn"><span class="dot ${h ? dotFor(h.state) : ''}"></span><div><div class="nm">${n}</div><div class="ds">${h ? (h.state === 'ok' ? 'Working · checked ' + ago(h.at) + ' ago' : esc(h.msg)) : 'Not checked yet'}</div></div></div>`; }).join('')}</div></div>
      <div class="group"><div class="gt">Command log</div>
        <p class="note">Every command is timed — how long the phone took to hear it, the brain to answer, and the voice to speak the first word — and written to <b>desk-panel-logs/commands.csv</b> on the PC hub, so runs on different models and voices can be compared afterwards.${cfg.hub.url ? '' : ' Set up the PC hub to collect it.'}</p>
        ${row('Time every command', tgl('pref', cfg.track !== false, 'Command log', 'track'), 'Adds no delay; rows wait on the phone while the laptop is asleep.')}
        <div class="btnrow"><button class="btn" data-a="log-copy">Copy as CSV${Track.rows.length ? ' (' + Track.rows.length + ' waiting)' : ''}</button><button class="btn" data-a="log-send">Send to hub</button><button class="btn danger" data-a="log-clear">Clear</button></div>${resDiv('log')}</div>
      <div class="group"><div class="gt">Diagnostics</div>
        <p class="note">If the app ever closes by itself, this shows why (from Android’s own records), so it can be fixed instead of guessed at.${Voice.piperOff ? ' Piper is paused for now after stopping twice; the next voice is used.' : ''}</p>
        ${sheet.diag ? `<textarea class="diag" readonly rows="10">${esc(sheet.diag)}</textarea>
          <div class="btnrow"><button class="btn pri" data-a="diag-copy">Copy report</button><button class="btn" data-a="diag-clear">Clear</button></div>`
          : `<div class="btnrow"><button class="btn" data-a="diag-load">Show report</button></div>`}${resDiv('diag')}</div>
      <div class="group"><div class="gt">Desk panel 3.0</div><p class="note">${IS_APP ? 'Installed app' : RELAY ? 'Running in a browser from the PC hub' : 'Preview'}${PL.WizUdp ? ' · direct bulb control' : ''}</p>
        <div class="btnrow"><button class="btn danger" data-a="reset">${sheet.confirm === 'reset' ? 'Tap again to reset everything' : 'Reset all settings'}</button></div></div>`;
  }
};

function devList() {
  const st = k => cfg.demo ? 'ok' : healthState(k) === 'unknown' ? '' : healthState(k);
  return [
    { k: 'wled', name: 'LED strip · WLED', state: cfg.wled.host ? st('wled') : 'none', desc: cfg.wled.host || 'Not set up' },
    { k: 'hyperion', name: 'Screen sync · Hyperion', state: cfg.hyperion.host ? st('hyp') : 'none', desc: cfg.hyperion.host ? cfg.hyperion.host + ':' + cfg.hyperion.port : 'Not set up' },
    { k: 'bulb', name: 'Bulb · Philips WiZ', state: cfg.bulb.ip ? st('bulb') : 'none', desc: cfg.bulb.ip ? cfg.bulb.ip + (PL.WizUdp ? ' · direct' : ' · via hub') : 'Not set up' },
    { k: 'monitor', name: 'Monitor · Acer', state: cfg.hub.url ? st('mon') : 'none', desc: cfg.hub.url ? 'Through the PC hub' : 'Needs the PC hub' },
    { k: 'tv', name: 'Projector · Lumio Arc 7', state: cfg.tv.ip ? st('tv') : 'none', desc: cfg.tv.ip ? cfg.tv.ip + (cfg.tv.name ? ' · ' + cfg.tv.name : '') : 'Not set up' },
    { k: 'hub', name: 'PC hub', state: cfg.hub.url ? st('hub') : 'none', desc: cfg.hub.url ? normHub(cfg.hub.url) : 'Needed for monitor and projector' }
  ];
}
function foundList(items, a, label) {
  if (!items || !items.length) return '';
  return `<div class="lab">Found on your network</div><div class="box">${items.map(x => `<button class="conn" data-a="${a}" data-k="${esc(JSON.stringify(x))}"><div><div class="nm">${esc(label(x))}</div><div class="ds">${esc(x.ip || x.host)}</div></div><span class="chev">Use</span></button>`).join('')}</div>`;
}
function devSetup(k) {
  const f = sheet.found || {}, res = resDiv(k);
  const testBtn = (extra = '') => `<div class="btnrow"><button class="btn pri" data-a="test" data-k="${k}">Test connection</button>${extra}</div>${res}`;
  if (k === 'wled') return ['LED strip · WLED', `<div class="group">
      ${field('wled.host', 'WLED address', cfg.wled.host, '192.168.1.50', 'text', 'In the WLED app, open the strip and check its IP. Give it a fixed IP in your router so it never changes.')}
      ${testBtn()}${foundList(f.wled, 'use-wled', x => `${x.name || 'WLED'} · ${x.leds || '?'} LEDs`)}
      <p class="note">Brightness, colour, effects and presets go straight to WLED. Screen sync on and off goes through Hyperion.</p></div>`];
  if (k === 'hyperion') return ['Screen sync · Hyperion', `<div class="group">
      ${field('hyperion.host', 'Address of the computer running Hyperion', cfg.hyperion.host, hostOnly(cfg.hub.url).split(':')[0] || '192.168.1.10')}
      <div class="pair">${field('hyperion.port', 'Port', cfg.hyperion.port, '8090', 'number')}${field('hyperion.token', 'API token (optional)', cfg.hyperion.token, 'Only if authentication is on', 'password')}</div>
      ${testBtn(cfg.hub.url && !cfg.hyperion.host ? '<button class="btn" data-a="hyp-same">Same PC as the hub</button>' : '')}${foundList(f.hyperion, 'use-hyp', x => 'Hyperion ' + (x.version || ''))}
      <p class="note">The app turns Hyperion’s LED output on for screen sync and off when you pick a colour or effect.</p></div>`];
  if (k === 'bulb') return ['Bulb · Philips WiZ', `<div class="group">
      ${field('bulb.ip', 'Bulb IP address', cfg.bulb.ip, '192.168.1.60')}
      ${field('bulb.key', 'Signing key (newer firmware)', cfg.bulb.key, 'leave empty if not needed', 'text', 'Newer WiZ bulbs refuse on/off and brightness unless each command is signed. In the WiZ app, open the local integration export for your home and copy the udp_signing_key.')}
      ${testBtn('<button class="btn" data-a="wiz-find">Find bulbs</button>')}${foundList(f.wiz, 'use-wiz', x => 'WiZ bulb' + (x.mac ? ' · ' + x.mac.slice(-6) : ''))}
      <p class="note">Set the bulb up once in the WiZ app so it joins your Wi-Fi. In the WiZ app turn on Settings › Security › Allow local communication, otherwise the bulb ignores local control. After that, colour, white, brightness and scenes work here without the WiZ app${PL.WizUdp ? ', directly from the phone' : ', through the PC hub in a browser and directly in the installed app'}.</p></div>`];
  if (k === 'monitor') {
    const mons = sheet.monitors;
    return ['Monitor · Acer', `<div class="group">
      ${!cfg.hub.url ? empty('Brightness is changed over the display cable, so it goes through the PC hub.', 'set-dev', 'hub', 'Set up the hub') :
        `${mons && mons.length > 1 ? `<div class="lab">Which monitor</div>${seg('mon-index', mons.map(m => [m.index, m.model || 'Monitor ' + (m.index + 1)]), cfg.monitor.index)}` : mons && mons.length === 1 ? `<p class="note">Found ${esc(mons[0].model || 'one monitor')}.</p>` : ''}
        ${testBtn('<button class="btn" data-a="mon-list">Detect monitors</button>')}
        <p class="note">On the Acer, open the on-screen menu and turn on DDC/CI. Connect it to the PC directly over HDMI or DisplayPort; some docks and adapters block brightness control.</p>`}</div>`];
  }
  if (k === 'tv') return ['Projector · Lumio Arc 7', `<div class="group">
      ${!cfg.hub.url ? empty('The projector is controlled through the PC hub.', 'set-dev', 'hub', 'Set up the hub') : `
      ${field('tv.ip', 'Projector IP address', cfg.tv.ip, '192.168.1.70', 'text', 'On the projector: Settings › Network & Internet › your Wi-Fi shows the IP. Turn the projector on to test.')}
      ${testBtn('<button class="btn" data-a="tv-pair">Pair remote</button>')}${foundList(f.cast, 'use-cast', x => x.name + (x.model ? ' · ' + x.model : ''))}
      <div class="pairbox ${sheet.pairing ? 'on' : ''}"><label class="field"><span>Code shown on the projector</span><input data-f="_code" autocomplete="off" autocapitalize="characters"></label><div class="btnrow"><button class="btn pri" data-a="tv-pair-finish">Finish pairing</button></div></div>
      <p class="note">Now playing, volume and media use Cast. The remote buttons and Turn off need a one-time pairing. Turning it on still needs its own remote.</p>`}</div>`];
  if (k === 'hub') return ['PC hub', `<div class="group">
      ${field('hub.url', 'Hub address', cfg.hub.url ? hostOnly(cfg.hub.url) : '', '192.168.1.10', 'text', 'The IP your PC shows when you start the hub. Port 8765 is added for you.')}
      ${testBtn()}
      <p class="note">On the PC: open the hub folder and run <b>python hub.py</b>. Allow it on private networks if Windows asks. To start it with Windows, put a shortcut to <b>pythonw hub.py</b> in shell:startup.</p></div>`];
  return ['Device', ''];
}

function modeEditor(m) {
  const card = (dev, title, acts, body) => `<div class="mcard"><div class="mt">${title}</div>${seg('m-act', acts, m[dev].act, m.id + '|' + dev)}${body}</div>`;
  const effects = (L.wled.effects.length ? fxList() : DEMO_FX.map((n, i) => ({ n, i })).filter(x => x.n !== 'RSVD'));
  const led = m.led, bl = m.bulb;
  const ledBody = led.act === 'keep' || led.act === 'off' ? '' :
    (led.act === 'color' ? swatches('m-col', led.color, m.id + '|led') : led.act === 'effect' ? `<select data-in="m-fx" data-k="${m.id}">${effects.map(x => `<option ${x.n === led.fx ? 'selected' : ''}>${esc(x.n)}</option>`).join('')}</select>` : `<p class="note">${Hyp.configured() ? 'Hyperion takes over the strip.' : 'Set up Hyperion in Devices for screen sync.'}</p>`) + slider(`m:${m.id}:led.bri`, 'Brightness');
  const bulbBody = bl.act === 'keep' || bl.act === 'off' ? '' :
    (bl.act === 'white' ? slider(`m:${m.id}:bulb.k`, 'Temperature', 'cct') : bl.act === 'color' ? swatches('m-col', bl.color, m.id + '|bulb') : `<select data-in="m-scene" data-k="${m.id}">${WIZ_SCENES.map(([id, n]) => `<option value="${id}" ${id === bl.scene ? 'selected' : ''}>${n}</option>`).join('')}</select>`) + slider(`m:${m.id}:bulb.bri`, 'Brightness');
  return [m.name || 'Mode', `<div class="group">
      <label class="field"><span>Name</span><input data-in="mode-name" data-k="${m.id}" value="${esc(m.name)}" autocomplete="off"></label>
      ${row('Show on the home screen', tgl('home-mode', cfg.home.modes.includes(m.id), 'Show on home screen', m.id))}
      ${row('Start the focus timer', tgl('m-timer', m.timer, 'Start focus timer', m.id))}
    </div>
    <div class="mgrid">
      ${card('led', 'LED strip', [['keep', 'Leave'], ['off', 'Off'], ['color', 'Colour'], ['effect', 'Effect'], ['sync', 'Sync']], ledBody)}
      ${card('bulb', 'Bulb', [['keep', 'Leave'], ['off', 'Off'], ['white', 'White'], ['color', 'Colour'], ['scene', 'Scene']], bulbBody)}
      ${card('monitor', 'Monitor', [['keep', 'Leave'], ['set', 'Set']], m.monitor.act === 'set' ? slider(`m:${m.id}:monitor.bri`, 'Brightness') : '')}
      ${card('proj', 'Projector', [['keep', 'Leave'], ['on', 'Turn on'], ['off', 'Turn off'], ['volume', 'Volume']], m.proj.act === 'volume' ? slider(`m:${m.id}:proj.vol`, 'Volume') : '')}
    </div>
    <div class="btnrow"><button class="btn pri" data-a="mode-try" data-k="${m.id}">Try it now</button><button class="btn danger" data-a="mode-del" data-k="${m.id}">${sheet.confirm === 'del' + m.id ? 'Tap again to delete' : 'Delete mode'}</button></div>`];
}

/* ================= Colour wheels ================= */
function paintWheels(root) {
  root.querySelectorAll('[data-wheel]').forEach(w => {
    const rgb = w.dataset.wheel === 'led' ? (mainSeg()?.col?.[L.wled.slot] || [255, 255, 255]) : (L.bulb.rgb || k2rgb(L.bulb.k));
    const [h, s] = rgb2hsv(rgb), a = h * Math.PI / 180, i = w.querySelector('i');
    i.style.left = (50 + 50 * s * Math.sin(a)) + '%'; i.style.top = (50 - 50 * s * Math.cos(a)) + '%'; i.style.background = rgb2hex(rgb);
  });
}
let wdrag = null;
document.addEventListener('pointerdown', e => { const w = e.target.closest('[data-wheel]'); if (!w) return; wdrag = w; w.setPointerCapture(e.pointerId); wheelPick(e, false); });
document.addEventListener('pointermove', e => { if (wdrag) wheelPick(e, false); });
document.addEventListener('pointerup', e => { if (wdrag) { wheelPick(e, true); wdrag = null; } });
function wheelPick(e, final) {
  const r = wdrag.getBoundingClientRect(), dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
  let h = Math.atan2(dx, -dy) * 180 / Math.PI; if (h < 0) h += 360;
  const rgb = hsv2rgb(h, clamp(Math.hypot(dx, dy) / (r.width / 2), 0, 1), 1);
  busyUntil = Date.now() + 1500;
  if (wdrag.dataset.wheel === 'led') Act.ledColor(rgb, final); else Act.bulbRgb(rgb, final);
  if (final) renderAll(); else paintWheels($('#panel'));
}

/* ================= Actions ================= */
let holdT = null, held = false;
document.addEventListener('pointerdown', e => {
  const sw = e.target.closest('#panel .sw[data-a="led-col"]'); if (!sw) return;
  held = false; holdT = setTimeout(() => { held = true; cfg.fav.colors = cfg.fav.colors.filter(c => c !== sw.dataset.k); Store.save(); renderSheet(true); toast('Colour removed'); }, 650);
});
['pointerup', 'pointercancel'].forEach(ev => document.addEventListener(ev, () => clearTimeout(holdT)));

const setPath = (path, val) => { const ks = path.split('.'); let o = cfg; ks.slice(0, -1).forEach(k => o = o[k]); o[ks.at(-1)] = val; };
const getPath = path => path.split('.').reduce((o, k) => o?.[k], cfg);
const setRes = (k, msg, kind) => { sheet.res[k] = { msg, kind: kind || '' }; const r = $('#res-' + k); if (r) { r.textContent = msg; r.className = 'result ' + (kind || ''); } };
const resDiv = k => { const r = sheet.res[k] || { msg: '', kind: '' }; return `<div class="result ${r.kind}" id="res-${k}">${esc(r.msg)}</div>`; };
const fv = path => ($(`#panel [data-f="${path}"]`)?.value || '').trim();
function reconnect(k) { delete Health[k]; if (cfg.demo) { cfg.demo = false; resetLive(); } Store.save(); refresh(true); }
function resetLive() {
  Object.assign(L.wled, { info: null, state: null, effects: [], palettes: [], presets: [] });
  L.hyp.sync = false; L.mon.bri = null; Object.assign(L.tv, { online: false, title: '', playing: false });
  L.wx = null; L.cal = { events: [], err: '' }; L.news.items = []; L.mk.quotes = {};
}
const moveIn = (arr, k, d) => { const i = arr.indexOf(k), j = i + d; if (i < 0 || j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; };

const A = {
  close: () => closeSheet(), back: backSheet,
  sheet: el => openSheet(el.dataset.k),
  details: el => openDetails(el.dataset.k),
  'settings-sec': el => openSheet('settings', { sec: el.dataset.k }),
  'set-sec': el => { if (el.dataset.k === 'voice') Voice.refresh().then(() => renderSheet(true)); sheet.arg = { sec: el.dataset.k }; sheet.confirm = null; sheet.res = {}; if (el.dataset.k === 'today' && cfg.calendar.device && phoneCal() && !sheet.cals) PL.DeskSystem.listCalendars().then(r => { sheet.cals = r.calendars; renderSheet(true); }).catch(() => {}); },
  'set-dev': el => { sheet.res = {}; if (sheet.kind !== 'settings') openSheet('settings', { sec: 'devices', dev: el.dataset.k }); else sheet.arg = { sec: 'devices', dev: el.dataset.k }; if (el.dataset.k === 'monitor') A['mon-list'](); },
  'set-mode': el => { sheet.arg = { sec: 'modes', mode: el.dataset.k }; },
  clock: () => showClock(), today: () => goToday(), home: () => goHome(),
  mode: el => { buzz('MEDIUM'); return applyMode(modeById(el.dataset.k)); },
  voice: () => { closeSheet(true); listen(false); },

  'led-power': () => Act.ledPower(!L.wled.state?.on),
  'led-mode': el => Act.ledMode(el.dataset.k),
  'led-col': el => { if (held) { held = false; return; } return Act.ledColor(hex2rgb(el.dataset.k), true); },
  'led-fx': (el, e) => { if (e.target.closest('[data-a="fav-fx"]')) return; return Act.ledFx(+el.dataset.k); },
  'fav-fx': el => { const n = el.dataset.k; cfg.fav.effects = cfg.fav.effects.includes(n) ? cfg.fav.effects.filter(x => x !== n) : [...cfg.fav.effects, n]; Store.save(); },
  'fav-add': () => { const c = segColor(L.wled.slot); if (!cfg.fav.colors.includes(c)) { cfg.fav.colors = [...cfg.fav.colors, c].slice(-14); Store.save(); toast('Colour saved'); } },
  'led-preset': el => Act.ledPreset(+el.dataset.k),
  'led-nl': el => Act.ledNight(+el.dataset.k),
  'led-slot': el => { L.wled.slot = +el.dataset.k; },

  'bulb-power': () => Act.bulbPower(!L.bulb.on),
  'bulb-k': el => Act.bulbK(+el.dataset.k, true),
  'bulb-col': el => Act.bulbRgb(hex2rgb(el.dataset.k), true),
  'bulb-scene': el => Act.bulbScene(+el.dataset.k),
  'mon-set': el => Act.monBri(+el.dataset.k, true),

  'tv-media': el => Act.tvMedia(el.dataset.k),
  'tv-key': el => Act.tvKey(el.dataset.k),
  'tv-standby': () => { Act.tvStandby(); closeSheet(); },

  'timer-start': () => Act.timerStart(), 'timer-pause': () => Act.timerPause(), 'timer-reset': () => Act.timerReset(),
  'timer-set': el => Act.timerSet(+el.dataset.k),

  pref: el => { const p = el.dataset.k; setPath(p, !getPath(p)); Store.save(); applyLook(); if (p === 'home.today' && !cfg.home.today) goHome(false); },
  demo: () => { cfg.demo = !cfg.demo; Store.save(); resetLive(); if (cfg.demo) demoInit(); refresh(true); },
  accent: el => { cfg.prefs.accent = el.dataset.k; Store.save(); applyLook(); },
  level: el => { cfg.prefs.level = el.dataset.k; Store.save(); applyLook(); },
  idle: el => { cfg.prefs.idle = +el.dataset.k; Store.save(); wake(); },
  'panel-tog': el => { const k = el.dataset.k, p = cfg.home.panels; if (p.includes(k)) cfg.home.panels = p.filter(x => x !== k); else if (p.length < 6) p.push(k); else toast('Up to 6 panels'); Store.save(); },
  'panel-move': el => { const [k, d] = el.dataset.k.split('|'); moveIn(cfg.home.panels, k, +d); Store.save(); },
  'home-mode': el => { const k = el.dataset.k, h = cfg.home.modes; if (h.includes(k)) cfg.home.modes = h.filter(x => x !== k); else if (h.length < 4) h.push(k); else toast('Up to 4 modes on the home screen'); Store.save(); },
  'widget-tog': el => { const k = el.dataset.k, w = cfg.info.widgets; cfg.info.widgets = w.includes(k) ? w.filter(x => x !== k) : [...w, k]; Store.save(); },
  'widget-move': el => { const [k, d] = el.dataset.k.split('|'); moveIn(cfg.info.widgets, k, +d); Store.save(); },

  'mode-add': () => { const m = defMode('New mode'); cfg.modes.push(m); Store.save(); sheet.arg = { sec: 'modes', mode: m.id }; },
  'm-act': el => { const [id, dev, v] = el.dataset.k.split('|'); modeById(id)[dev].act = v; Store.save(); },
  'm-col': el => { const [id, dev, c] = el.dataset.k.split('|'); modeById(id)[dev].color = c; Store.save(); },
  'm-timer': el => { const m = modeById(el.dataset.k); m.timer = !m.timer; Store.save(); },
  'mode-try': el => applyMode(modeById(el.dataset.k)).then(() => toast('Mode applied')),
  'mode-del': el => { const id = el.dataset.k; if (sheet.confirm !== 'del' + id) { sheet.confirm = 'del' + id; return; } cfg.modes = cfg.modes.filter(m => m.id !== id); cfg.home.modes = cfg.home.modes.filter(x => x !== id); ['sunset', 'bedtime'].forEach(k => { if (cfg.auto[k] === id) cfg.auto[k] = ''; }); Store.save(); sheet.confirm = null; sheet.arg = { sec: 'modes' }; },

  'voice-wake': () => { cfg.voice.wake = !cfg.voice.wake; Store.save(); return cfg.voice.wake ? Wake.start() : Wake.stop(); },
  'ai-test': async () => {
    const P = cfg.voice.ai.provider;
    if (!Brain.configured()) return setRes('ai', P === 'custom' ? 'Add the server address first.' : 'Paste a key first.', 'err');
    setRes('ai', 'Asking ' + Brain.label() + '…');
    const t0 = Date.now();
    try {
      const r = P === 'gemini' ? await Brain.gemini('Reply with just the word ready.') : await Brain.openai('Reply with just the word ready.');
      const ms = ((Date.now() - t0) / 1000).toFixed(1);
      setRes('ai', /ready/i.test(r || '') ? `${Brain.label()} · ${brainModel()} is working (${ms} s).` : 'It answered: ' + r, /ready/i.test(r || '') ? 'ok' : 'err');
    }
    catch (e) { setRes('ai', explain(e), 'err'); }
  },
  'cal-device': async () => {
    if (cfg.calendar.device) { cfg.calendar.device = false; Store.save(); return Cal.load(); }
    if (!phoneCal()) return setRes('caldev', 'This works in the installed app.', 'err');
    const r = await PL.DeskSystem.calendarAccess().catch(e => ({ granted: false, e }));
    if (!r.granted) return setRes('caldev', 'Calendar access was not given. Allow it in Android settings › Apps › Desk panel › Permissions.', 'err');
    cfg.calendar.device = true; Store.save(); await Cal.load();
    try { sheet.cals = (await PL.DeskSystem.listCalendars()).calendars; } catch (e) {}
    setRes('caldev', `Connected · ${L.cal.events.length} events in the next week.`, 'ok');
  },
  'clap-tog': () => { cfg.voice.clap.on = !cfg.voice.clap.on; Store.save(); return Wake.reload(); },
  'tts-engine': el => { cfg.voice.tts.engine = el.dataset.k; Store.save(); },
  'tts-hear': () => { const h = new Date().getHours();
    Voice.say(`${h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'}${cfg.voice.name ? ', ' + cfg.voice.name : ''}. All systems are ready. Movie mode is one word away.`)
      .catch(e => setRes('tts', explain(e), 'err')); },
  'tts-prep': async () => {
    setRes('prep', 'Rendering on the hub…');
    try { const n = await Voice.prepare((i, of) => setRes('prep', `Saving ${i} of ${of}…`)); setRes('prep', `${n} phrases saved on the phone.`, 'ok'); }
    catch (e) { setRes('prep', explain(e), 'err'); }
  },
  'tts-sys': () => PL.DeskVoice ? PL.DeskVoice.openSettings().catch(() => {}) : toast('Works in the installed app'),
  'piper-get': async el => {
    const k = el.dataset.k; setRes('piper', 'Downloading the voice…');
    const tick = setInterval(() => renderSheet(true), 1500);
    try { await Voice.installPiper(k); cfg.voice.tts.piper = k; Store.save(); setRes('piper', 'Voice ready.', 'ok'); Voice.say('Piper voice ready.'); }
    catch (e) { setRes('piper', explain(e), 'err'); }
    clearInterval(tick);
  },
  'piper-use': el => { cfg.voice.tts.piper = el.dataset.k; Store.save(); PL.DeskVoice && PL.DeskVoice.preload({ name: el.dataset.k }).catch(() => {}); },
  'piper-del': async el => { await PL.DeskVoice.remove({ name: el.dataset.k }).catch(() => {}); await Voice.refresh(); },
  'ai-provider': el => { cfg.voice.ai.provider = el.dataset.k; sheet.res.ai = null; Store.save(); },
  'ai-model': el => { const [k, v] = el.dataset.k.split('|'); cfg.voice.ai[k] = v; Store.save(); },
  'ai-persona': el => { cfg.voice.ai.persona = el.dataset.k; Store.save(); },
  'mem-fact-del': el => { Mem.data.facts = Mem.data.facts.filter(f => f.id !== el.dataset.k); Mem.save(); },
  'mem-person-del': el => { Mem.data.people = Mem.data.people.filter(p => p.id !== el.dataset.k); Mem.save(); },
  'mem-clear': () => { if (sheet.confirm !== 'mem') { sheet.confirm = 'mem'; return; } sheet.confirm = null; Mem.data.facts = []; Mem.data.people = []; Mem.save(); toast('Forgotten'); },
  'log-clear': () => { if (sheet.confirm !== 'log') { sheet.confirm = 'log'; return; } sheet.confirm = null; Mem.reset('log'); },
  'chat-clear': () => { Brain.forgetChat(); toast('Fresh conversation'); },
  'mem-teach': async () => {
    const t = ($('#panel [data-in="_teach"]')?.value || '').trim();
    if (t.length < 10) return setRes('teach', 'Write a little more first.', 'err');
    if (!Brain.configured()) { let n = 0; t.split(/(?<=[.!?])\s+|\n+/).forEach(x => Memory.addFact(x, 'other', 'said') && n++); return setRes('teach', n ? `Saved ${n} notes as written. Connect a brain to have Jarvis sort them.` : 'Nothing new.', n ? 'ok' : ''); }
    setRes('teach', 'Reading…');
    try { const n = await Learn.extract(t.slice(0, 12000), 'said'); setRes('teach', n ? `Learned ${n} new ${n === 1 ? 'thing' : 'things'}.` : 'Nothing new in that.', 'ok'); const ta = $('#panel [data-in="_teach"]'); if (ta && n) ta.value = ''; }
    catch (e) { setRes('teach', explain(e), 'err'); }
  },
  'pf-add': async () => {
    const s = fv('_pfS').toUpperCase(), q = parseFloat(fv('_pfQ')), a = parseFloat(fv('_pfA'));
    if (!s || !(q > 0)) return setRes('pf', 'Enter a symbol and the number of shares.', 'err');
    setRes('pf', 'Checking ' + s + '…');
    try {
      const r = await runTool('edit_portfolio', { action: Portfolio.holdings().some(h => h.s === s) ? 'update' : 'add', symbol: s, quantity: q, avg_price: a > 0 ? a : undefined });
      if (r.error) return setRes('pf', r.error, 'err');
      setRes('pf', `Added ${r.name || s} · now ${fmtNum(r.price)} ${r.currency}`, 'ok');
      ['_pfS', '_pfQ', '_pfA'].forEach(k => { const el = $(`#panel [data-f="${k}"]`); if (el) el.value = ''; });
      Portfolio.load().then(renderAll);
    } catch (e) { setRes('pf', explain(e), 'err'); }
  },
  'pf-del': el => { cfg.portfolio.holdings.splice(+el.dataset.k, 1); Store.save(); },
  'diag-load': async () => { sheet.diag = await diagReport(); },
  'log-copy': () => { copyText(Track.csv()).then(ok => setRes('log', ok ? `Copied ${Track.rows.length} rows as CSV.` : 'Could not copy.')); },
  'log-send': async () => { await Track.flush(); setRes('log', Track.rows.length ? Track.rows.length + ' rows still waiting — is the hub awake?' : 'Sent. The CSV is in desk-panel-logs on the laptop.'); },
  'log-clear': () => { Track.clear(); setRes('log', 'Cleared the rows held on the phone. The CSV on the laptop is untouched.'); },
  'diag-copy': () => { copyText(sheet.diag || '').then(ok => setRes('diag', ok ? 'Copied. Paste it into the chat with Claude.' : 'Select the text above and copy it.', ok ? 'ok' : '')); },
  'diag-clear': async () => { try { if (PL.DeskSystem && PL.DeskSystem.clearDiagnostics) await PL.DeskSystem.clearDiagnostics(); } catch (e) {} Voice.piperCrashes = []; sheet.diag = null; toast('Cleared'); },
  'meet-min': el => { cfg.proactive.meetMin = +el.dataset.k; Store.save(); },
  'wake-phrase': el => { cfg.voice.phrase = el.dataset.k; Store.save(); return Wake.reload(); },
  'cal-pick': el => { cfg.calendar.calId = +el.dataset.k; Store.save(); },
  'clock-font': el => { cfg.prefs.clockFont = el.dataset.k; Store.save(); applyLook(); },
  'task-tog': el => { const x = cfg.tasks.find(t => t.id === el.dataset.k); if (x) { x.done = !x.done; Store.save(); } },
  'task-clear': () => { cfg.tasks = cfg.tasks.filter(t => !t.done); Store.save(); },
  reset: () => { if (sheet.confirm !== 'reset') { sheet.confirm = 'reset'; return; } cfg = DEFAULT_CFG(); Store.save(); location.reload(); },

  discover: async () => {
    if (sheet.discovering) return;
    sheet.discovering = true; renderSheet(true);
    try { sheet.found = await Discover.all(); } catch (e) { sheet.found = { wled: [], wiz: [], cast: [], hyperion: [], err: explain(e) }; }
    sheet.discovering = false; renderSheet(true);
  },
  'use-wled': el => { cfg.wled.host = JSON.parse(el.dataset.k).ip; reconnect('wled'); },
  'use-hyp': el => { const x = JSON.parse(el.dataset.k); cfg.hyperion.host = x.host; cfg.hyperion.port = x.port || 8090; reconnect('hyp'); },
  'use-wiz': el => { cfg.bulb.ip = JSON.parse(el.dataset.k).ip; reconnect('bulb'); },
  'use-cast': el => { const x = JSON.parse(el.dataset.k); cfg.tv.ip = x.ip; cfg.tv.name = x.name; Hub.config({ tv_ip: x.ip }).catch(() => {}); reconnect('tv'); },
  'hyp-same': () => { cfg.hyperion.host = hostOnly(cfg.hub.url).split(':')[0]; reconnect('hyp'); },
  'wiz-find': async () => {
    setRes('bulb', 'Looking for WiZ bulbs…');
    try { const b = await Wiz.discover(); sheet.found = { ...(sheet.found || { wled: [], cast: [], hyperion: [] }), wiz: b }; renderSheet(true); setRes('bulb', b.length ? `Found ${b.length}. Tap one to use it.` : 'No bulbs answered. Check that the bulb is on and Allow local communication is on in the WiZ app.', b.length ? 'ok' : 'err'); }
    catch (e) { setRes('bulb', explain(e), 'err'); }
  },
  'mon-list': async () => {
    if (!cfg.hub.url || cfg.demo) return;
    try { sheet.monitors = (await http(Hub.base() + '/monitors', { timeout: 15000 })).monitors || []; renderSheet(true); } catch (e) { setRes('monitor', explain(e), 'err'); }
  },
  'mon-index': el => { cfg.monitor.index = +el.dataset.k; Store.save(); Hub.config({ monitor_index: cfg.monitor.index }).catch(() => {}); },
  'tv-pair': async () => {
    setRes('tv', 'Asking the projector for a code… keep it on.');
    try { await Hub.config({ tv_ip: cfg.tv.ip }); await http(Hub.base() + '/tv/pair/start', { method: 'POST', body: {}, timeout: 12000 }); sheet.pairing = true; renderSheet(true); setRes('tv', 'A code is on the projector screen. Type it below.', 'ok'); }
    catch (e) { setRes('tv', explain(e), 'err'); }
  },
  'tv-pair-finish': async () => {
    try { await http(Hub.base() + '/tv/pair/finish', { method: 'POST', body: { code: fv('_code') }, timeout: 12000 }); sheet.pairing = false; L.tv.paired = true; renderSheet(true); setRes('tv', 'Remote paired.', 'ok'); }
    catch (e) { setRes('tv', explain(e), 'err'); }
  },
  test: async el => {
    const k = el.dataset.k; setRes(k, 'Testing…');
    try {
      let msg;
      if (k === 'wled') msg = await Wled.test(cfg.wled.host);
      if (k === 'hyperion') msg = await Hyp.test(cfg.hyperion);
      if (k === 'hub') msg = await Hub.test(cfg.hub.url);
      if (k === 'bulb') msg = await Wiz.test(cfg.bulb.ip);
      if (k === 'monitor') { const r = await http(Hub.base() + '/monitor?index=' + cfg.monitor.index, { timeout: 8000 }); if (!r.ok) throw new Error(r.error || 'The monitor did not answer'); msg = 'Monitor answered · brightness ' + r.bri + '%'; }
      if (k === 'tv') { await Hub.config({ tv_ip: cfg.tv.ip }); const r = await http(Hub.base() + '/tv', { timeout: 15000 }); msg = r.online ? 'Projector is on and reachable' + (r.paired ? ' · remote paired' : ' · remote not paired yet') : 'Saved. The projector is off or not reachable right now; turn it on and test again.'; }
      if (k === 'calendar') msg = await Cal.test(cfg.calendar.ics);
      setRes(k, msg, 'ok'); reconnect({ hyperion: 'hyp', monitor: 'mon', calendar: 'cal' }[k] || k);
    } catch (e) { setRes(k, explain(e), 'err'); }
  },
  'wx-search': async () => {
    const box = $('#wxres'); box.innerHTML = '<div class="conn"><span class="ds">Searching…</span></div>';
    try { const r = await WX.search(fv('_wxq')); box.innerHTML = r.map(x => `<button class="conn" data-a="wx-pick" data-k="${esc(JSON.stringify(x))}"><div><div class="nm">${esc(x.name)}</div><div class="ds">${esc(x.where)}</div></div><span class="chev">Use</span></button>`).join('') || '<div class="conn"><span class="ds">No matches</span></div>'; }
    catch (e) { box.innerHTML = `<div class="conn"><span class="ds">${esc(explain(e))}</span></div>`; }
  },
  'wx-pick': async el => { const x = JSON.parse(el.dataset.k); cfg.weather = { lat: x.lat, lon: x.lon, name: x.name }; if (cfg.demo) { cfg.demo = false; resetLive(); } Store.save(); await WX.load(); toast('Weather set to ' + x.name); },
  'feed-add': el => { const [n, ...u] = el.dataset.k.split('|'); cfg.news.feeds.push({ name: n, url: u.join('|') }); Store.save(); News.load().then(renderAll); },
  'feed-custom': () => { const u = fv('_feedUrl'); if (!/^https?:\/\//.test(u)) return toast('Paste a full feed link starting with https://'); cfg.news.feeds.push({ name: fv('_feedName') || 'News', url: u }); Store.save(); News.load().then(renderAll); },
  'feed-del': el => { cfg.news.feeds.splice(+el.dataset.k, 1); Store.save(); News.load().then(renderAll); },
  'sym-add': el => { const [s, n] = el.dataset.k.split('|'); cfg.markets.symbols.push({ s, n }); Store.save(); Markets.load().then(renderAll); },
  'sym-custom': async () => { const s = fv('_symS').toUpperCase(); if (!s) return; setRes('sym', 'Checking ' + s + '…'); try { const msg = await Markets.test(s); cfg.markets.symbols.push({ s, n: fv('_symN') || s }); Store.save(); setRes('sym', 'Added · ' + msg, 'ok'); Markets.load().then(renderAll); } catch (e) { setRes('sym', 'Could not find ' + s + '. ' + explain(e), 'err'); } },
  'sym-del': el => { cfg.markets.symbols.splice(+el.dataset.k, 1); Store.save(); }
};
const NO_RENDER = new Set(['ai-test', 'mem-teach', 'diag-copy', 'log-copy', 'log-send', 'tts-hear', 'tts-prep', 'tts-sys', 'home', 'test', 'wx-search', 'wiz-find', 'mon-list', 'tv-pair', 'tv-pair-finish', 'discover', 'close', 'back', 'sheet', 'clock', 'today', 'voice', 'sym-custom', 'details', 'settings-sec']);
document.addEventListener('click', e => {
  const el = e.target.closest('[data-a]'); if (!el || el.disabled) return;
  const a = el.dataset.a;
  if (a === 'fav-fx') { e.stopPropagation(); A['fav-fx'](el); renderSheet(true); return; }
  const fn = A[a]; if (!fn) return;
  if (/power|mode$|^mode|tv-media|timer-|^pref|tog$/.test(a)) buzz(/mode/.test(a) ? 'MEDIUM' : 'LIGHT');
  const r = fn(el, e);
  if (NO_RENDER.has(a)) return;
  const nav = /^set-(sec|dev|mode)$|^mode-add$|^mode-del$/.test(a);
  const after = () => { if (sheet.kind) renderSheet(true, nav); renderAll(); };
  if (r && r.then) r.then(after, after); after();
});
/* Text fields save as you type; connections re-check when you leave the field. */
document.addEventListener('input', e => {
  const t = e.target, f = t.dataset.f, k = t.dataset.in;
  typingUntil = Date.now() + 2500;
  if (f && !f.startsWith('_')) {
    let v = t.type === 'number' ? (+t.value || 0) : t.value.trim();
    if (f === 'hub.url') v = v ? normHub(v) : '';
    if (f === 'wled.host' || f === 'bulb.ip' || f === 'tv.ip' || f === 'hyperion.host') v = hostOnly(v);
    setPath(f, v); Store.save();
  }
  if (k === 'fxq') { sheet.arg = { ...(sheet.arg || {}), q: t.value }; const pos = t.selectionStart; renderSheet(true); const inp = $('#panel [data-in="fxq"]'); inp.focus(); inp.setSelectionRange(pos, pos); }
  if (k === 'mode-name') { const m = modeById(t.dataset.k); m.name = t.value; Store.save(); }
  if (k === 'mem-profile') { Mem.data.profile = t.value.slice(0, 2000); Mem.save(); }
});
document.addEventListener('change', e => {
  const t = e.target, f = t.dataset.f, k = t.dataset.in;
  if (f && !f.startsWith('_')) {
    const dev = { 'wled.host': 'wled', 'hyperion.host': 'hyp', 'hyperion.port': 'hyp', 'hyperion.token': 'hyp', 'bulb.ip': 'bulb', 'bulb.key': 'bulb', 'hub.url': 'hub', 'tv.ip': 'tv', 'calendar.ics': 'cal' }[f];
    if (f === 'tv.ip') Hub.config({ tv_ip: cfg.tv.ip }).catch(() => {});
    if (f.startsWith('prefs.night')) applyNight();
    if (dev) reconnect(dev);
  }
  if (k && k.startsWith('set:')) {
    const path = k.slice(4); setPath(path, t.value); Store.save();
    if (path === 'voice.tts.kokoro') { Voice.say('This is ' + t.selectedOptions[0].text.split(' · ')[0] + '.'); }
    if (path === 'voice.clap.action' || path.startsWith('proactive.')) renderSheet(true);
  }
  if (k === 'led-pal') Act.ledPal(+t.value);
  if (k === 'auto.sunset' || k === 'auto.bedtime') { setPath(k, t.value); Store.save(); }
  if (k === 'm-fx') { modeById(t.dataset.k).led.fx = t.value; Store.save(); }
  if (k === 'm-scene') { modeById(t.dataset.k).bulb.scene = +t.value; Store.save(); }
  typingUntil = 0;
});

/* Typing a task on the Today page and pressing enter adds it. */
document.addEventListener('submit', e => {
  const f = e.target; if (f.dataset.form !== 'task') return;
  e.preventDefault();
  const inp = f.querySelector('input'), v = inp.value.trim(); if (!v) return;
  Assist.taskAdd(v); inp.value = ''; renderToday(); f.ownerDocument.querySelector('.taskadd input').focus();
});

/* ================= Diagnostics ================= */
async function diagReport() {
  const lines = [`Desk panel 3.0 · ${new Date().toISOString()}`, `Voice: ${Voice.current()}${Voice.piperOff ? ' (Piper paused after crashes)' : ''} · brain: ${Brain.configured() ? Brain.label() + ' ' + brainModel() : 'none'}`];
  if (!PL.DeskSystem || !PL.DeskSystem.diagnostics) { lines.push('Native diagnostics are available in the installed app.'); return lines.join('\n'); }
  const tr = Voice.trace.slice(-6).reverse();
  if (tr.length) { lines.push('', 'Recent replies (newest first): engine, seconds until sound, characters'); for (const x of tr) lines.push(`- ${new Date(x.at).toLocaleTimeString('en-GB')} · ${x.engine || 'none'} · ${x.startMs == null ? 'no sound' : (x.startMs / 1000).toFixed(1) + ' s'} · ${x.chars} chars${x.dropped ? ' · finished by the next voice' : ''}${x.interrupted ? ' · interrupted' : ''}${x.tried.length ? ' · ' + x.tried.join('; ') : ''}`); }
  try {
    const d = await PL.DeskSystem.diagnostics();
    lines.push(`Android ${d.sdk} · ${d.device || ''}`);
    const ex = (d.exits || []).slice(0, 8);
    lines.push('', ex.length ? 'Recent exits (newest first):' : 'No recent exits recorded by Android.');
    for (const e of ex) lines.push(`- ${new Date(e.time).toLocaleString('en-GB')} · ${e.process} · ${e.reason}${e.description ? ' · ' + e.description : ''}${e.status ? ' · status ' + e.status : ''}${e.pssKb ? ' · ' + Math.round(e.pssKb / 1024) + ' MB' : ''}${e.trace ? '\n    ' + e.trace.slice(0, 1500).replace(/\n/g, '\n    ') : ''}`);
    if (d.javaCrash) lines.push('', 'App crash:', d.javaCrash.slice(0, 2500));
    if (d.voiceJavaCrash) lines.push('', 'Voice process crash:', d.voiceJavaCrash.slice(0, 2500));
    if (d.webviewGone) lines.push('', 'Page renderer stopped:', d.webviewGone.slice(0, 800));
    if (d.voiceBreadcrumb) lines.push('', 'Last voice step: ' + d.voiceBreadcrumb.slice(0, 400));
  } catch (e) { lines.push('Could not read diagnostics: ' + explain(e)); }
  return lines.join('\n');
}
async function copyText(t) {
  try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(t); return true; } } catch (e) {}
  try { const ta = $('#panel textarea.diag'); if (!ta) return false; ta.removeAttribute('readonly'); ta.select(); const ok = document.execCommand('copy'); ta.setAttribute('readonly', ''); return ok; } catch (e) { return false; }
}
