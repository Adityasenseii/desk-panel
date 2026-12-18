'use strict';
/* The assistant: "Jarvis" wake word, speech, and commands.
   Commands are understood on the phone first (instant, works offline). Anything else goes to the
   brain (Gemini's free key, or an AI server of your own), which can use every control itself. */

/* ================= Device commands ================= */
const COLORS = { red: '#ff0000', orange: '#ff6a00', amber: '#ffb000', yellow: '#ffdd00', green: '#00ff40', teal: '#00e0b0', cyan: '#00e5ff', blue: '#0040ff', purple: '#8a2be2', violet: '#8a2be2', pink: '#ff4f9a', magenta: '#ff00ff', white: '#ffffff', warm: '#ffb070' };
function deviceCommand(raw) {
  const t = raw.toLowerCase().replace(/[.,!?]/g, '').replace(/\b(please|can you|could you|set the|set|turn the|make the|switch|activate|start|enable|put on)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const num = (t.match(/(\d{1,3})\s*(%|percent)?/) || [])[1];
  for (const m of cfg.modes) {
    const n = m.name.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim(); if (!n) continue;
    const common = /^(off|on|all|up|down|light|lights)$/.test(n);   // "Off" mode only by "off mode", not "lights off"
    const hit = t === n || new RegExp(`\\b${n} mode\\b`).test(t) || (!common && new RegExp(`\\b${n}\\b`).test(t) && !/\b(led|strip|bulb|lamp|monitor)\b/.test(t));
    if (hit) { applyMode(m).then(renderAll); return `${m.name} mode.`; }
  }
  if (/\b(all )?(the )?lights? off\b|everything off|turn off (all )?(the )?lights/.test(t)) { Act.ledPower(false); Act.bulbPower(false); return 'Lights off.'; }
  if (/\b(all )?(the )?lights? on\b|turn on (all )?(the )?lights/.test(t)) { Act.ledPower(true); Act.bulbPower(true); return 'Lights on.'; }
  if (/\b(screen sync|sync|ambient)\b/.test(t)) { const on = !/\b(off|stop)\b/.test(t); Act.ledMode(on ? 'sync' : 'color'); return on ? 'Screen sync on.' : 'Screen sync off.'; }
  if (/\bmonitor\b/.test(t)) {
    if (num) { Act.monBri(clamp(+num, 0, 100), true); return `Monitor ${num}%.`; }
    if (/\b(up|brighter|increase)\b/.test(t)) { const v = clamp((L.mon.bri ?? 50) + 15, 0, 100); Act.monBri(v, true); return `Monitor ${v}%.`; }
    if (/\b(down|dimmer|dim|decrease|lower)\b/.test(t)) { const v = clamp((L.mon.bri ?? 50) - 15, 0, 100); Act.monBri(v, true); return `Monitor ${v}%.`; }
  }
  if (/\b(bulb|lamp)\b/.test(t)) {
    if (/\boff\b/.test(t)) { Act.bulbPower(false); return 'Bulb off.'; }
    if (/\bwarm\b/.test(t)) { Act.bulbK(2700, true); return 'Bulb warm white.'; }
    if (/\b(cool|daylight)\b/.test(t)) { Act.bulbK(6000, true); return 'Bulb daylight.'; }
    if (num) { Act.bulbBri(clamp(+num, 10, 100), true); return `Bulb ${num}%.`; }
    const sc = WIZ_SCENES.find(s => t.includes(s[1].toLowerCase())); if (sc) { Act.bulbScene(sc[0]); return `Bulb ${sc[1]}.`; }
    const c = Object.keys(COLORS).find(c => t.includes(c)); if (c) { Act.bulbRgb(hex2rgb(COLORS[c]), true); return `Bulb ${c}.`; }
    Act.bulbPower(true); return 'Bulb on.';
  }
  if (/\b(volume|louder|quieter)\b/.test(t)) {
    if (num) { Act.tvVol(clamp(+num, 0, 100), true); return `Volume ${num}%.`; }
    const v = clamp(L.tv.vol + (/\b(down|lower|quieter)\b/.test(t) ? -10 : 10), 0, 100); Act.tvVol(v, true); return `Volume ${v}%.`;
  }
  if (/^(pause|stop)( music| it| the music| the video)?$/.test(t)) { Act.tvMedia('pause'); return 'Paused.'; }
  if (/^(play|resume)( music| it| the video)?$/.test(t)) { Act.tvMedia('play'); return 'Playing.'; }
  if (/\b(next|skip)\b/.test(t) && !/\b(meeting|event|calendar)\b/.test(t)) { Act.tvMedia('next'); return 'Next.'; }
  if (/\b(projector|tv)\b/.test(t)) {
    if (/\boff\b/.test(t)) { Act.tvStandby(); return 'Turning the projector off.'; }
    if (/\bon\b/.test(t)) { TV.wake(); return L.tv.online ? 'The projector is already on.' : 'Trying to wake the projector. If it stays off, use its remote.'; }
  }
  if (/\b(led|strip|backlight)\b/.test(t) || COLORS[t]) {
    if (/\boff\b/.test(t)) { Act.ledPower(false); return 'Strip off.'; }
    if (num) { Act.ledBri(clamp(+num, 1, 100), true); return `Strip ${num}%.`; }
    const c = Object.keys(COLORS).find(c => t.includes(c)); if (c) { L.wled.slot = 0; Act.ledMode('color').then(() => Act.ledColor(hex2rgb(COLORS[c]), true)); return `Strip ${c}.`; }
    if (/\bon\b/.test(t)) { Act.ledPower(true); return 'Strip on.'; }
  }
  const fx = fxList().filter(x => x.n.length > 3).sort((a, b) => b.n.length - a.n.length).find(x => t.includes(x.n.toLowerCase()));
  if (fx) { Act.ledFx(fx.i); return `${fx.n}.`; }
  if (/\bweather|temperature|rain\b/.test(t)) return L.wx ? `${L.wx.t} degrees and ${WX.words(L.wx.code).toLowerCase()}. High of ${L.wx.hi}, ${L.wx.rain}% chance of rain.` : 'Weather is not set up yet.';
  if (/\b(news|headlines)\b/.test(t)) return L.news.items.length ? 'Top headlines. ' + L.news.items.slice(0, 3).map(x => x.title).join('. ') + '.' : 'No headlines loaded yet.';
  if (/\bwhat time\b|\bthe time\b|^time$/.test(t)) { const f = fmtTime(new Date()); return `It's ${f.hm} ${f.ap}.`; }
  return null;
}

/* ================= Phone features ================= */
const phoneCal = () => IS_APP && !!PL.DeskSystem;
async function ensureCalendar() {
  if (!phoneCal()) return false;
  if (cfg.calendar.device) return true;
  try { const r = await PL.DeskSystem.calendarAccess(); if (r.granted) { cfg.calendar.device = true; Store.save(); return true; } } catch (e) {}
  return false;
}
const cap = s => { s = String(s || '').trim(); return s.charAt(0).toUpperCase() + s.slice(1); };
const titleCase = s => cap(s).replace(/\bwith (\w)/g, (m, c) => 'with ' + c.toUpperCase());

const Assist = {
  async addEvent({ title, start, end, allDay = false, alert = 10 }) {
    if (await ensureCalendar()) {
      await PL.DeskSystem.addEvent({ title, start: +start, end: +end, allDay, alertMinutes: alert, calendarId: cfg.calendar.calId ?? -1 });
      setTimeout(() => Cal.load().then(renderAll), 800);
      return 'phone';
    }
    cfg.localEvents.push({ id: uid(), title, start: +start, end: +end });
    cfg.localEvents = cfg.localEvents.filter(e => e.end > Date.now() - 864e5);
    Store.save(); Cal.mergeLocal(); renderAll();
    return 'local';
  },
  async addReminder(text, at) {
    cfg.reminders.push({ id: uid(), text, at: +at, fired: false }); Store.save();
    // also on the phone's calendar with an alert, so it pings even if this app is closed
    if (await ensureCalendar()) { try { await PL.DeskSystem.addEvent({ title: text, start: +at, end: +at + 5 * 60e3, alertMinutes: 0, calendarId: cfg.calendar.calId ?? -1, notes: 'Reminder from Desk panel' }); } catch (e) {} }
  },
  timer(seconds, label) { Act.timerRun(seconds, label || 'Timer'); },
  async alarm(h, m, label) {
    if (!PL.DeskSystem) throw new Error('Alarms work in the installed app.');
    await PL.DeskSystem.setAlarm({ hour: h, minute: m, label: label || 'Desk panel' });
  },
  taskAdd(text) { cfg.tasks.unshift({ id: uid(), text: cap(text), done: false, at: Date.now() }); Store.save(); },
  taskFind(text) { const q = text.toLowerCase().replace(/^(the|my) /, ''); return cfg.tasks.find(x => !x.done && x.text.toLowerCase().includes(q)) || cfg.tasks.find(x => !x.done && q.includes(x.text.toLowerCase())); }
};

/* ================= Understanding a sentence ================= */
async function understand(raw) {
  const said = String(raw || '').replace(/^\s*(hey |ok |okay )?jarvis[,\s]*/i, '').trim();
  const t = normSpeech(said).trim();
  if (!t) return null;
  const q = await quickReply(t, said);
  if (q !== null) return q;
  // Several things in one sentence ("lights off and projector on"): the brain handles it best.
  if (Brain.configured() && /\b(and|then|also|but)\b/.test(t) && !/^(please )?(remind me|add|schedule|create|put|book|set (a|an) (reminder|alarm|timer))\b/.test(t)) return ai(said, null);

  // Reminders: "remind me to call mom at 6", "remind me in 20 minutes to stretch"
  if (/^(please )?(remind me|set (a|an) reminder|reminder)\b/.test(t)) {
    const w = parseWhen(said);
    const text = cap(w.rest.replace(/^(please )?(remind me|set (a|an) reminder|reminder)( to| about| that| for)?\s*/, '').replace(/\b(to|about)\s*$/, '')) || 'Reminder';
    if (!w.start) return ai(said, 'When should I remind you? For example, “remind me to call mom at 6 pm”.');
    await Assist.addReminder(text, w.start);
    return `Okay, I'll remind you to ${text.toLowerCase()} ${sayDay(w.start)} at ${sayTime(w.start)}.`;
  }

  // Tasks
  const listWord = /\b(to ?-?do|todo|task|tasks|shopping) ?(list)?\b|\bmy list\b/;
  if (listWord.test(t) || /^(add|new) task\b/.test(t) || /^(mark|tick|check off|complete|finish|done with)\b/.test(t)) {
    if (/\b(what|read|show|list|tell)\b/.test(t) && !/^add\b/.test(t)) {
      const open = cfg.tasks.filter(x => !x.done);
      return open.length ? `You have ${open.length} ${open.length === 1 ? 'task' : 'tasks'}. ` + open.slice(0, 6).map(x => x.text).join('. ') + '.' : 'Your list is empty.';
    }
    if (/\bclear\b.*\b(done|completed|finished)\b/.test(t)) { const n = cfg.tasks.filter(x => x.done).length; cfg.tasks = cfg.tasks.filter(x => !x.done); Store.save(); return `Cleared ${n} finished ${n === 1 ? 'task' : 'tasks'}.`; }
    let m = t.match(/^(?:mark|tick|check off|complete|finish|done with|remove|delete)\s+(.+?)(?:\s+(?:as )?(?:done|complete|completed|finished))?(?:\s+(?:from|on|off) (?:my |the )?(?:to ?-?do|todo|task|tasks|shopping)? ?list)?$/);
    if (m) {
      const x = Assist.taskFind(m[1]); if (!x) return `I couldn't find “${m[1]}” on your list.`;
      if (/^(remove|delete)/.test(t)) cfg.tasks = cfg.tasks.filter(y => y !== x); else x.done = true;
      Store.save(); return `${/^(remove|delete)/.test(t) ? 'Removed' : 'Done'}: ${x.text}.`;
    }
    m = t.match(/^(?:please )?(?:add a task|add task|new task|add|put|note down|write down)\s+(?:a task\s+)?(.+?)(?:\s+(?:to|on|in) (?:my |the )?(?:to ?-?do|todo|task|tasks|shopping)? ?list)?$/);
    if (m && m[1] && !/^(to|on) (my|the)/.test(m[1])) { Assist.taskAdd(m[1]); return `Added ${m[1]} to your list.`; }
  }

  // Alarms: "set an alarm for 7 am", "wake me up at 6:30"
  if (/\balarm\b|\bwake me( up)?\b/.test(t)) {
    const w = parseWhen(said);
    if (!w.start || !w.hasTime) return 'What time should the alarm be?';
    await Assist.alarm(w.start.getHours(), w.start.getMinutes(), 'Desk panel');
    return `Alarm set for ${sayTime(w.start)}.`;
  }

  // Timers: "set a timer for 10 minutes", "pasta timer 8 minutes"
  if (/\b(timer|countdown)\b/.test(t)) {
    if (/\b(stop|cancel|end|clear)\b/.test(t)) { Act.timerReset(); return 'Timer stopped.'; }
    if (/\b(pause|hold)\b/.test(t)) { Act.timerPause(); return 'Timer paused.'; }
    if (/\b(resume|continue)\b/.test(t)) { Act.timerStart(); return 'Timer running.'; }
    if (/\bhow (much|long)\b|\bleft\b/.test(t)) return L.timer.running ? mmss((L.timer.end - Date.now()) / 1000).replace(':', ' minutes ') + ' seconds left.' : 'No timer is running.';
    const s = parseDuration(t);
    if (!s) return 'How long should the timer be?';
    const label = cap(t.replace(/\b(set|start|a|an|the|for|timer|countdown|please|of|\d+ ?(hours?|hrs?|minutes?|mins?|seconds?|secs?)|and)\b/g, ' ').replace(/\s+/g, ' ').trim()) || 'Timer';
    Assist.timer(s, label);
    return `${label === 'Timer' ? 'Timer' : label + ' timer'} for ${spokenDur(s)}, starting now.`;
  }
  if (/\b(focus|pomodoro)\b/.test(t) && /\bstart\b/.test(t)) { Act.timerReset(); Act.timerStart(); return 'Focus session started.'; }

  // Calendar: asking
  const asking = /^(what|whats|what's|what is|do i|am i|any|read|tell|when|how many|is there|are there)\b/.test(t);
  if ((asking && /\b(calendar|schedule|agenda|meetings?|events?|plans?|busy|free|next|today|tomorrow|on (mon|tues|wednes|thurs|fri|satur|sun)day)\b/.test(t)) || /^(what'?s|what is) next\b|\bnext (meeting|event)\b/.test(t)) {
    const w = parseWhen(said), day = w.hasDate && w.start ? w.start : null;
    if (!day && /\bnext\b/.test(t)) { const e = nextEvent(); return e ? `Next is ${e.title || 'an event'} ${inMin(e.start)}.` : 'Nothing else on your calendar today.'; }
    const d = day || new Date(), evs = L.cal.events.filter(e => e.start.toDateString() === d.toDateString() && (day || (e.end || e.start) > Date.now()));
    const when = day ? sayDay(day) : 'today';
    return evs.length ? `${cap(when)} you have ${evs.length === 1 ? 'one thing' : evs.length + ' things'}: ` + evs.slice(0, 5).map(e => `${e.title || 'busy'} at ${sayTime(e.start)}`).join(', ') + '.' : `Nothing on your calendar ${when === 'today' ? 'for the rest of today' : when}.`;
  }

  // Calendar: adding
  const addVerb = /^(please )?(add|create|schedule|put|book|set up|make|new|plan)\b/;
  const calNoun = /\b(event|meeting|call|appointment|calendar|lunch|dinner|breakfast|interview|standup|sync|session|class|party|flight|birthday|deadline)\b/;
  if ((addVerb.test(t) && (calNoun.test(t) || /\b(tomorrow|today|tonight|on (mon|tue|wed|thu|fri|sat|sun)|at \d)/.test(t))) || (/\b(to|in|on|into) (my |the )?calendar\b/.test(t) && !asking)) {
    const w = parseWhen(said);
    let title = w.rest.replace(/^(please )?(add|create|schedule|put|book|set up|make|new|plan)( me)?( an?| the| my)?( new)?\s*/, '')
      .replace(/\b(to|in|on|into) (my |the )?calendar\b/, '').replace(/^(calendar )?(event|entry)\s*/, '').replace(/^(called|titled|named|for|about)\s+/, '').replace(/\s+(on|at|for|by)$/, '').trim();
    if (/^with\b/.test(title)) title = 'meeting ' + title;
    title = titleCase(title || 'Event');
    if (!w.start || (!w.hasTime && !w.hasDate)) return ai(said, `When is “${title}”? Say it with a day and time, like “tomorrow at 4 pm”.`);
    const allDay = !w.hasTime && /\b(birthday|deadline|holiday|leave)\b/i.test(title);
    let start = w.start, end;
    if (allDay) { start = new Date(Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())); end = new Date(+start + 864e5); }
    else end = new Date(+start + (w.durMin || 30) * 60e3);
    const where = await Assist.addEvent({ title, start, end, allDay, alert: allDay ? -1 : 10 });
    return `Added ${title} ${sayDay(w.start)}${allDay ? '' : ' at ' + sayTime(w.start)}` + (where === 'local' ? ', on the desk panel only. Allow calendar access to sync it.' : ' to your calendar.');
  }

  // Devices and modes
  const r = deviceCommand(said);
  if (r) return r;

  return ai(said, null);
}
const spokenDur = s => { const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60; return [h && h + (h === 1 ? ' hour' : ' hours'), m && m + (m === 1 ? ' minute' : ' minutes'), sec && sec + ' seconds'].filter(Boolean).join(' '); };

/* ================= The brain: an AI model that can use the panel's controls =================
   Free options: Gemini (key from aistudio.google.com) or any OpenAI-compatible server, such as
   Ollama or LM Studio on the laptop, Groq's free tier, or Hermes Agent's API server.
   The model is given "tools" (modes, lights, calendar, timers…) and calls them itself, so
   “dim the strip and put on something chill” works without a fixed phrase. */
const isoLocal = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const fromIso = s => { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/); return m ? new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) : null; };
const S = (type, description, extra) => ({ type, description, ...extra });

const CHAT_KEEP = 120;     // turns kept on the phone
const CHAT_SEND = 24;      // turns sent to the model each time
const TOOLS = [
  { name: 'run_mode', description: 'Run one of the saved modes, which sets several devices at once.', parameters: { type: 'object', properties: { name: S('string', 'Mode name') }, required: ['name'] } },
  { name: 'control_lights', description: 'Control the LED strip behind the monitor, the WiZ bulb, or both.', parameters: { type: 'object', properties: {
    target: S('string', 'Which light', { enum: ['strip', 'bulb', 'all'] }), power: S('boolean', 'On or off'), brightness: S('integer', 'Brightness 1 to 100'),
    color: S('string', 'Colour name or hex such as #ff8800'), effect: S('string', 'Strip animation name such as Aurora, Candle, Rainbow, Fire 2012, Pacifica, Breathe'),
    white: S('string', 'Bulb white tone', { enum: ['warm', 'neutral', 'cool'] }) }, required: ['target'] } },
  { name: 'screen_sync', description: 'Turn the strip’s screen sync (ambient light from the monitor picture) on or off.', parameters: { type: 'object', properties: { on: S('boolean', 'On or off') }, required: ['on'] } },
  { name: 'set_monitor', description: 'Set the monitor brightness.', parameters: { type: 'object', properties: { brightness: S('integer', '0 to 100') }, required: ['brightness'] } },
  { name: 'projector', description: 'Control the projector (Google TV). It can be turned off, and controlled once on; turning it on only works if it is still on the network.', parameters: { type: 'object', properties: {
    action: S('string', 'What to do', { enum: ['on', 'off', 'play', 'pause', 'next', 'previous', 'mute'] }), volume: S('integer', 'Volume 0 to 100') } } },
  { name: 'add_event', description: 'Add an event to the user’s calendar.', parameters: { type: 'object', properties: {
    title: S('string', 'Short title'), start: S('string', 'Local start, YYYY-MM-DDTHH:MM (or YYYY-MM-DD for all day)'), end: S('string', 'Local end, YYYY-MM-DDTHH:MM'), all_day: S('boolean', 'All-day event') }, required: ['title', 'start'] } },
  { name: 'get_calendar', description: 'List the events on a day.', parameters: { type: 'object', properties: { date: S('string', 'YYYY-MM-DD') }, required: ['date'] } },
  { name: 'add_reminder', description: 'Remind the user at a time (spoken on the panel and a phone alert).', parameters: { type: 'object', properties: { text: S('string', 'What to remind'), at: S('string', 'Local time YYYY-MM-DDTHH:MM') }, required: ['text', 'at'] } },
  { name: 'timer', description: 'Start, stop, pause or resume the countdown timer, or ask how long is left.', parameters: { type: 'object', properties: {
    action: S('string', 'What to do', { enum: ['start', 'stop', 'pause', 'resume', 'status'] }), seconds: S('integer', 'Length for start'), label: S('string', 'Name, such as Pasta') }, required: ['action'] } },
  { name: 'set_alarm', description: 'Set an alarm in the phone’s Clock app.', parameters: { type: 'object', properties: { time: S('string', 'HH:MM, 24-hour'), label: S('string', 'Label') }, required: ['time'] } },
  { name: 'tasks', description: 'The user’s to-do list.', parameters: { type: 'object', properties: {
    action: S('string', 'What to do', { enum: ['add', 'done', 'remove', 'list', 'clear_done'] }), text: S('string', 'The task') }, required: ['action'] } },
  { name: 'get_weather', description: 'Current weather and today’s forecast.', parameters: { type: 'object', properties: {} } },
  { name: 'get_news', description: 'Top headlines.', parameters: { type: 'object', properties: {} } },
  { name: 'remember', description: 'Save a fact or preference the user asks you to remember for later conversations.', parameters: { type: 'object', properties: { fact: S('string', 'The fact, in a short sentence') }, required: ['fact'] } },
  { name: 'forget', description: 'Delete a remembered fact.', parameters: { type: 'object', properties: { fact: S('string', 'Words from the fact to delete') }, required: ['fact'] } }
];

async function runTool(name, a = {}) {
  const rgb = c => { c = String(c || '').toLowerCase().trim(); if (COLORS[c]) return hex2rgb(COLORS[c]); if (/^#?[0-9a-f]{6}$/.test(c)) return hex2rgb(c); return null; };
  switch (name) {
    case 'run_mode': { const m = cfg.modes.find(x => x.name.toLowerCase() === String(a.name).toLowerCase()) || cfg.modes.find(x => String(a.name).toLowerCase().includes(x.name.toLowerCase())); if (!m) return { error: 'No such mode. Modes: ' + cfg.modes.map(x => x.name).join(', ') }; await applyMode(m); return { ok: true, mode: m.name }; }
    case 'control_lights': {
      const strip = a.target !== 'bulb', bulb = a.target !== 'strip';
      if (a.power === false) { if (strip) Act.ledPower(false); if (bulb) Act.bulbPower(false); return { ok: true, power: false }; }
      if (a.power === true) { if (strip) Act.ledPower(true); if (bulb) Act.bulbPower(true); }
      const c = rgb(a.color);
      if (a.color && !c) return { error: 'Unknown colour. Use a hex code.' };
      if (strip) {
        if (a.effect) { const fx = fxList().find(x => x.n.toLowerCase() === String(a.effect).toLowerCase()) || fxList().find(x => x.n.toLowerCase().includes(String(a.effect).toLowerCase())); if (fx) Act.ledFx(fx.i); }
        else if (c) { L.wled.slot = 0; await Act.ledMode('color'); Act.ledColor(c, true); }
        if (a.brightness) Act.ledBri(clamp(a.brightness, 1, 100), true);
      }
      if (bulb) {
        if (c) Act.bulbRgb(c, true); else if (a.white) Act.bulbK({ warm: 2700, neutral: 4000, cool: 6000 }[a.white] || 2700, true);
        if (a.brightness) Act.bulbBri(clamp(a.brightness, 10, 100), true);
      }
      return { ok: true };
    }
    case 'screen_sync': Act.ledMode(a.on ? 'sync' : 'color'); return { ok: true };
    case 'set_monitor': Act.monBri(clamp(+a.brightness || 0, 0, 100), true); return { ok: true };
    case 'projector': {
      if (a.volume != null) Act.tvVol(clamp(+a.volume, 0, 100), true);
      if (a.action === 'off') Act.tvStandby();
      if (a.action === 'on') { TV.wake(); return { ok: true, note: L.tv.online ? 'Already on' : 'Wake sent; if it stays off the user must use its remote' }; }
      if (a.action === 'mute') Act.tvKey('VOLUME_MUTE');
      if (['play', 'pause', 'next', 'previous'].includes(a.action)) Act.tvMedia(a.action);
      return { ok: true, online: L.tv.online };
    }
    case 'add_event': {
      let s = fromIso(a.start); if (!s) return { error: 'Bad start time' };
      const allDay = !!a.all_day || !/T\d/.test(a.start); let e = fromIso(a.end);
      if (allDay) { s = new Date(Date.UTC(s.getFullYear(), s.getMonth(), s.getDate())); e = new Date(+s + 864e5); } else if (!e || e <= s) e = new Date(+s + 30 * 60e3);
      const where = await Assist.addEvent({ title: titleCase(a.title || 'Event'), start: s, end: e, allDay, alert: allDay ? -1 : 10 });
      return { ok: true, saved_to: where === 'phone' ? 'phone calendar' : 'desk panel only (calendar access not given)' };
    }
    case 'get_calendar': { const d = fromIso(a.date) || new Date(); return { events: L.cal.events.filter(e => e.start.toDateString() === d.toDateString()).map(e => ({ title: e.title, start: isoLocal(e.start), end: e.end ? isoLocal(e.end) : null })) }; }
    case 'add_reminder': { const at = fromIso(a.at); if (!at) return { error: 'Bad time' }; await Assist.addReminder(cap(a.text || 'Reminder'), at); return { ok: true }; }
    case 'timer': {
      if (a.action === 'stop') Act.timerReset(); else if (a.action === 'pause') Act.timerPause(); else if (a.action === 'resume') Act.timerStart();
      else if (a.action === 'start') { if (!(a.seconds > 0)) return { error: 'Need seconds' }; Assist.timer(Math.round(a.seconds), a.label ? cap(a.label) : 'Timer'); }
      return { running: L.timer.running, seconds_left: L.timer.running ? Math.round((L.timer.end - Date.now()) / 1000) : 0 };
    }
    case 'set_alarm': { const [h, m] = String(a.time).split(':').map(Number); await Assist.alarm(h, m || 0, a.label); return { ok: true }; }
    case 'tasks': {
      if (a.action === 'add') { Assist.taskAdd(a.text || ''); return { ok: true }; }
      if (a.action === 'list') return { open: cfg.tasks.filter(x => !x.done).map(x => x.text) };
      if (a.action === 'clear_done') { cfg.tasks = cfg.tasks.filter(x => !x.done); Store.save(); return { ok: true }; }
      const x = Assist.taskFind(a.text || ''); if (!x) return { error: 'Not on the list' };
      if (a.action === 'remove') cfg.tasks = cfg.tasks.filter(y => y !== x); else x.done = true;
      Store.save(); return { ok: true, task: x.text };
    }
    case 'get_weather': return L.wx ? { now_c: L.wx.t, sky: WX.words(L.wx.code), high_c: L.wx.hi, low_c: L.wx.lo, rain_chance: L.wx.rain, place: cfg.weather.name } : { error: 'Weather is not set up' };
    case 'get_news': return { headlines: L.news.items.slice(0, 6).map(x => x.title) };
    case 'remember': { const f = cap(String(a.fact || '').trim()); if (f) { cfg.voice.memory = [...cfg.voice.memory.filter(x => x !== f), f].slice(-40); Store.save(); } return { ok: true }; }
    case 'forget': { const q = String(a.fact || '').toLowerCase(), n = cfg.voice.memory.length; cfg.voice.memory = cfg.voice.memory.filter(x => !x.toLowerCase().includes(q)); Store.save(); return { removed: n - cfg.voice.memory.length }; }
  }
  return { error: 'Unknown tool' };
}

const Brain = {
  at: 0, pending: null, noThinkCfg: false,
  configured() { const a = cfg.voice.ai; return a.provider === 'openai' ? !!a.url : !!a.key; },
  label() { return cfg.voice.ai.provider === 'openai' ? 'your AI server' : 'Gemini'; },
  system() {
    const now = new Date(), off = -now.getTimezoneOffset(), tz = (off >= 0 ? '+' : '-') + pad(Math.floor(Math.abs(off) / 60)) + ':' + pad(Math.abs(off) % 60);
    const name = cfg.voice.name ? `The user's name is ${cfg.voice.name}; use it now and then, not every reply.` : '';
    return `You are Jarvis, the voice assistant built into a desk control panel. You speak through a speaker, so:
- Reply in one to three short spoken sentences. No lists, no markdown, no emoji, no URLs. Say numbers and times the way a person would.
- Calm, capable, lightly witty, never servile. Don't repeat the question back.
- When the user asks for something to be done, do it with the tools, then confirm briefly. Several tools can be used in one turn.
- If a request is unclear and getting it wrong matters, ask one short question.
${name}
Now: ${isoLocal(now)} (${now.toLocaleDateString('en-GB', { weekday: 'long' })}), time zone ${tz}. Location: ${cfg.weather.name || 'India'}.
Modes: ${cfg.modes.map(m => m.name).join(', ')}.
Devices: LED strip behind the monitor (WLED: colours, effects, screen sync), WiZ bulb, monitor brightness, projector (Google TV; it can usually only be switched on with its remote).
Right now: strip ${L.wled.state ? (L.wled.state.on ? 'on' : 'off') : 'unknown'}, bulb ${L.bulb.on ? 'on' : 'off'}, projector ${L.tv.online ? 'on' : 'off'}${L.tv.title ? ', playing ' + L.tv.title : ''}${L.timer.running ? ', timer running' : ''}.
Upcoming events: ${L.cal.events.filter(e => e.start > now).slice(0, 8).map(e => `${e.title} ${isoLocal(e.start)}`).join('; ') || 'none'}.
Open tasks: ${cfg.tasks.filter(x => !x.done).slice(0, 10).map(x => x.text).join('; ') || 'none'}.
${cfg.voice.memory.length ? 'Things the user asked you to remember: ' + cfg.voice.memory.join(' | ') : ''}`;
  },
  /* The conversation is kept on the phone and survives a restart, so Jarvis picks up where you left off.
     A rolling window goes to the model: enough to follow a thread, small enough to stay fast and cheap. */
  remember(role, text) {
    const log = cfg.voice.chat || (cfg.voice.chat = []);
    log.push({ role, text: String(text || '').slice(0, 500) });
    if (log.length > CHAT_KEEP) cfg.voice.chat = log.slice(-CHAT_KEEP);
    this.at = Date.now();
    Store.save();
  },
  recent() { return (cfg.voice.chat || []).slice(-CHAT_SEND); },
  forget() { cfg.voice.chat = []; Store.save(); },

  async ask(said) {
    const out = cfg.voice.ai.provider === 'openai' ? await this.openai(said) : await this.gemini(said);
    this.remember('user', said); this.remember('model', out);
    renderAll();
    return out;
  },

  async gemini(said) {
    const a = cfg.voice.ai, model = a.model || 'gemini-flash-lite-latest';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(a.key)}`;
    const contents = this.recent().map(h => ({ role: h.role === 'user' ? 'user' : 'model', parts: [{ text: h.text }] }));
    contents.push({ role: 'user', parts: [{ text: said }] });
    const tools = [{ functionDeclarations: TOOLS }];
    /* Spoken replies are short, and a thinking pass costs seconds of silence before Jarvis answers,
       so thinking is off. Models that do not know the field reject the call: then ask again without it. */
    const gen = { temperature: 0.4, maxOutputTokens: 220 };
    const send = body => http(url, { method: 'POST', timeout: 12000, body });
    const ask = async () => {
      const base = { systemInstruction: { parts: [{ text: this.system() }] }, contents, tools };
      if (this.noThinkCfg) return send({ ...base, generationConfig: gen });
      try { return await send({ ...base, generationConfig: { ...gen, thinkingConfig: { thinkingBudget: 0 } } }); }
      catch (e) { if (!/thinking|400|invalid/i.test(String(e && e.message))) throw e; this.noThinkCfg = true; return send({ ...base, generationConfig: gen }); }
    };
    for (let round = 0; round < 5; round++) {
      const j = await ask();
      const c = j && j.candidates && j.candidates[0], parts = (c && c.content && c.content.parts) || [];
      const calls = parts.filter(p => p.functionCall);
      if (!calls.length) return parts.map(p => p.text || '').join('').trim() || 'Done.';
      contents.push(c.content);
      const responses = [];
      for (const p of calls) { let r; try { r = await runTool(p.functionCall.name, p.functionCall.args || {}); } catch (e) { r = { error: explain(e) }; } responses.push({ functionResponse: { name: p.functionCall.name, response: r } }); }
      contents.push({ role: 'user', parts: responses });
    }
    return 'Done.';
  },

  async openai(said) {
    const a = cfg.voice.ai, base = a.url.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
    const url = /\/v\d+$/.test(base) ? base + '/chat/completions' : base + '/v1/chat/completions';
    const headers = a.okey ? { Authorization: 'Bearer ' + a.okey } : {};
    const messages = [{ role: 'system', content: this.system() }, ...this.recent().map(h => ({ role: h.role === 'user' ? 'user' : 'assistant', content: h.text })), { role: 'user', content: said }];
    const tools = TOOLS.map(t => ({ type: 'function', function: t }));
    for (let round = 0; round < 5; round++) {
      const j = await http(url, { method: 'POST', headers, timeout: 45000, body: { model: a.omodel || 'default', messages, tools, temperature: 0.4, max_tokens: 600 } });
      const m = j && j.choices && j.choices[0] && j.choices[0].message;
      if (!m) throw new Error('The AI server gave no answer');
      if (!m.tool_calls || !m.tool_calls.length) return String(m.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim() || 'Done.';
      messages.push(m);
      for (const tc of m.tool_calls) {
        let args = {}; try { args = JSON.parse(tc.function.arguments || '{}'); } catch (e) {}
        let r; try { r = await runTool(tc.function.name, args); } catch (e) { r = { error: explain(e) }; }
        messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(r) });
      }
    }
    return 'Done.';
  }
};

/* Kept for older callers: answer with the brain, or a fallback line. */
async function ai(said, fallback) {
  if (!Brain.configured()) return fallback || (/^(what|who|how|why|when|where|which|tell me|explain|is |are |can |should |do |does )/i.test(said.trim()) ? 'To answer questions like that, connect a brain in Settings › Voice. Gemini’s free key works.' : null);
  try { return await Brain.ask(said); }
  catch (e) { return fallback || `I couldn't reach ${Brain.label()}. ${explain(e)}`; }
}

/* ================= Briefing ================= */
function briefing() {
  const now = new Date(), h = now.getHours();
  const hello = (h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening') + (cfg.voice.name ? ', ' + cfg.voice.name : '') + '.';
  const parts = [hello];
  if (L.wx) parts.push(`It's ${L.wx.t} degrees and ${WX.words(L.wx.code).toLowerCase()}, with a high of ${L.wx.hi}${L.wx.rain >= 30 ? ` and a ${L.wx.rain} percent chance of rain` : ''}.`);
  const evs = L.cal.events.filter(e => e.start.toDateString() === now.toDateString() && (e.end || e.start) > now);
  if (evs.length) parts.push(`You have ${evs.length === 1 ? 'one thing' : evs.length + ' things'} on today. ${evs.length === 1 ? 'It' : 'First up'} is ${evs[0].title || 'an event'} at ${sayTime(evs[0].start)}.`);
  else parts.push('Your calendar is clear for the rest of today.');
  const open = cfg.tasks.filter(x => !x.done);
  if (open.length) parts.push(`${open.length === 1 ? 'One task' : open.length + ' tasks'} on your list${open.length <= 3 ? ': ' + open.map(x => x.text).join(', ') : ''}.`);
  const rem = cfg.reminders.filter(r => !r.fired && new Date(r.at).toDateString() === now.toDateString()).sort((a, b) => a.at - b.at)[0];
  if (rem) parts.push(`I'll remind you to ${rem.text.toLowerCase()} at ${sayTime(new Date(rem.at))}.`);
  return parts.join(' ');
}

/* Short spoken replies before the general rules: yes/no to a question Jarvis asked, briefing, memory. */
async function quickReply(t, said) {
  if (Brain.pending && Date.now() - Brain.pending.at < 60000) {
    const p = Brain.pending;
    if (/^(yes|yeah|yep|yup|sure|ok|okay|go ahead|do it|please|alright|sounds good|why not)\b/.test(t)) { Brain.pending = null; return await p.yes(); }
    if (/^(no|nope|nah|not now|later|cancel|don'?t|skip)\b/.test(t)) { Brain.pending = null; return p.no || 'Okay.'; }
  }
  Brain.pending = null;
  if (/\b(brief me|briefing|good morning|morning update|daily brief|how('s| is) my day|what('s| does) my day look like)\b/.test(t)) return briefing();
  let m = t.match(/^(?:please )?remember (?:that )?(.+)$/);
  if (m && !Brain.configured()) { const f = cap(m[1]); cfg.voice.memory = [...cfg.voice.memory.filter(x => x !== f), f].slice(-40); Store.save(); return 'Noted.'; }
  if (/^(shut up|quiet|be quiet|that'?s all|never ?mind|nothing|cancel|no thanks|thanks?|thank you)( jarvis| you| very much| that| it)?$/.test(t)) return '';   // ends the conversation
  return null;
}

/* ================= Listening and talking =================
   Wake word -> listen -> answer out loud -> keep listening a few seconds for a follow-up.
   Saying the wake word while Jarvis is talking interrupts him. */
let vTimers = [], vSession = 0;
function closeVoice() { vSession++; vTimers.forEach(clearTimeout); vTimers = []; $('#voice').classList.remove('open', 'done', 'card', 'follow'); try { PL.SpeechRecognition && PL.SpeechRecognition.stop(); } catch (e) {} }
const voiceShow = (state, text, note) => { $('#vState').textContent = state; $('#vText').textContent = text || ''; $('#vNote').textContent = note || ''; };
const HINT = 'Try “movie mode”, “add lunch with Priya tomorrow at 1”, “remind me to stretch in 30 minutes”, “10 minute timer” or “brief me”.';
const voiceOpen = () => $('#voice').classList.contains('open');

/* Speak with the mic listening for the wake word, so "Jarvis" can cut in. */
async function talk(text, my) {
  if (!text) return { interrupted: false };
  if (cfg.voice.bargeIn && cfg.voice.wake) { Wake.bargeIn = true; Wake.resume(); }
  const r = await Voice.say(text);
  Wake.bargeIn = false;
  return { interrupted: r.interrupted || my !== vSession };
}
const endVoice = (ms, my) => vTimers.push(setTimeout(() => { if (my !== vSession) return; closeVoice(); Wake.resume(); if (!isClock()) wake(); }, ms));

async function listen(fromWake, typed, opt = {}) {
  Voice.stop(); closeVoice();
  const my = vSession;
  const v = $('#voice'); v.classList.add('open'); if (opt.follow) v.classList.add('follow');
  const finish = async (reply, heard) => {
    if (my !== vSession) return;
    const silent = reply === '';
    voiceShow(reply ? 'Jarvis' : silent ? 'Okay' : 'Not sure what to do', reply || (silent ? '' : `“${heard}”`), reply ? `“${heard}”` : silent ? '' : HINT);
    v.classList.add('done'); renderAll();
    const shown = Date.now();
    const r = await talk(reply, my);
    if (my !== vSession || r.interrupted) return;
    const ask = /\?\s*$/.test(reply || '') || !!Brain.pending;
    if (reply && (ask || cfg.voice.followUp) && PL.SpeechRecognition) return listen(false, null, { follow: true, after: reply });
    endVoice(Math.max(600, (reply ? (reply.length > 80 ? 5000 : 2200) : silent ? 600 : 6000) - (Date.now() - shown)), my);
  };
  const handle = async heard => {
    if (my !== vSession) return;
    voiceShow('Thinking', `“${heard}”`, '');
    let reply; try { reply = await understand(heard); } catch (e) { reply = explain(e); }
    finish(reply, heard);
  };
  if (typed) return handle(typed);
  await Wake.pause();                                   // free the microphone for speech recognition
  if (my !== vSession) return;
  if (!PL.SpeechRecognition) {
    voiceShow('Listening', '', 'Speech works in the installed app. Showing an example.');
    vTimers.push(setTimeout(() => handle('evening mode'), 1500));
    return;
  }
  try {
    const SR = PL.SpeechRecognition;
    const perm = await SR.checkPermissions().catch(() => ({ speechRecognition: 'prompt' }));
    if (perm.speechRecognition !== 'granted') { const p = await SR.requestPermissions(); if (p.speechRecognition !== 'granted') { voiceShow('Microphone blocked', '', 'Allow the microphone for Desk panel in Android settings.'); v.classList.add('done'); return; } }
    if (opt.follow) voiceShow('Listening', opt.after || '', 'Go on, or say nothing to close');
    else { voiceShow('Listening', '', ''); buzz(); }
    const r = await SR.start({ language: 'en-IN', maxResults: 3, partialResults: false, popup: false });
    if (my !== vSession) return;
    const heard = (r && r.matches && r.matches[0]) || '';
    if (!heard) { if (opt.follow) { closeVoice(); Wake.resume(); return; } voiceShow('Didn’t catch that', '', ''); v.classList.add('done'); endVoice(1200, my); return; }
    handle(heard);
  } catch (e) {
    if (my !== vSession) return;
    if (opt.follow) { closeVoice(); Wake.resume(); if (!isClock()) wake(); return; }
    voiceShow('Didn’t catch that', '', /no match|didn.t understand|7|11/i.test(String(e && e.message)) ? '' : explain(e)); v.classList.add('done'); endVoice(2500, my);
  }
}
$('#voice').addEventListener('pointerdown', () => { Voice.stop(); closeVoice(); Wake.resume(); });

/* Jarvis speaks first (reminders, timers, briefings, suggestions). With `ask`, he waits for a yes or no. */
async function announce(title, text, opt = {}) {
  if (voiceOpen() && !opt.force) { toast(text, 8000); return; }
  if (isClock()) openHome();
  Voice.stop(); closeVoice();
  const my = vSession, v = $('#voice');
  v.classList.add('open', 'done', 'card'); voiceShow(title, text, opt.ask ? 'Say yes or no' : 'Tap to dismiss');
  if (opt.ask) Brain.pending = { at: Date.now(), yes: opt.ask, no: opt.no };
  await Wake.pause();
  const r = await talk(text, my);
  if (my !== vSession || r.interrupted) return;
  if (opt.ask && PL.SpeechRecognition) return listen(false, null, { follow: true, after: text });
  endVoice(opt.hold || 12000, my);
}

/* Reminders pop up on the panel (and on the phone's calendar if that is connected). */
function checkReminders() {
  const now = Date.now(); let changed = false;
  for (const r of cfg.reminders) if (!r.fired && r.at <= now) {
    r.fired = true; changed = true;
    if (now - r.at > 10 * 60e3) continue;               // missed while the app was closed long ago
    buzz('HEAVY'); announce('Reminder', 'Reminder. ' + r.text, { hold: 20000 });
  }
  if (changed) { cfg.reminders = cfg.reminders.filter(r => !r.fired || now - r.at < 864e5); Store.save(); }
}

/* Proactive: spoken heads-up before events, the evening mode suggestion, the morning briefing. */
const spoken = {};
function proactive() {
  const P = cfg.proactive, now = Date.now(), today = new Date().toDateString();
  const e = nextEvent();
  if (P.meetSpeak && e && e.start - now > 0 && e.start - now <= P.meetMin * 60e3) {
    const id = 'm' + e.start.getTime() + (e.title || '');
    if (spoken.meet !== id) { spoken.meet = id; const mins = Math.max(1, Math.round((e.start - now) / 60e3)); announce('Coming up', `Heads up. ${e.title || 'Your next event'} starts in ${mins} ${mins === 1 ? 'minute' : 'minutes'}.`); }
  }
  if (P.suggest && nowM() === toM(P.suggestAt) && spoken.suggest !== today) {
    spoken.suggest = today;
    const m = modeById(P.suggestMode);
    if (m && !L.tv.online) announce('Suggestion', `It's ${sayTime(new Date())}. Shall I switch to ${m.name.toLowerCase()} mode?`, { ask: async () => { await applyMode(m); renderAll(); return `${m.name} mode.`; }, no: 'Alright.' });
  }
}
function briefDue() {
  const P = cfg.proactive, m = nowM(), key = 'brief:' + new Date().toDateString();
  if (!P.brief || m < toM(P.briefFrom) || m > toM(P.briefTo) || localStorage.getItem('deskpanel.brief') === key) return false;
  localStorage.setItem('deskpanel.brief', key); return true;
}
/* Called when the panel wakes from the clock: the first time each morning, Jarvis gives the briefing. */
function presence() { if (briefDue()) setTimeout(() => announce('Briefing', briefing(), { hold: 15000 }), 600); }

/* Double clap. */
function onClap() {
  if (voiceOpen()) return;
  const a = cfg.voice.clap.action;
  buzz('MEDIUM');
  if (a === 'listen') return listen(true);
  if (a === 'brief') return announce('Briefing', briefing(), { hold: 15000 });
  const m = modeById(a);
  if (m) { applyMode(m).then(renderAll); announce(m.name, `${m.name} mode.`, { hold: 2500 }); }
}

/* ================= Wake word: "Jarvis" (or "Hey Jarvis"), detected on the phone =================
   The microphone also feeds the double-clap detector. */
const Wake = {
  worker: null, ready: false, model: '', ctx: null, stream: null, node: null, active: false, busy: false, err: '', peak: 0, paused: false, bargeIn: false,
  wanted: () => cfg.voice.wake || cfg.voice.clap.on,
  /* "Jarvis" on its own scores lower on the model than "Hey Jarvis", so it triggers at a lower point. */
  /* A dedicated "Jarvis" model (wake/jarvis.onnx) is scored like "Hey Jarvis". */
  threshold: () => cfg.voice.phrase === 'hey' || Wake.model === 'jarvis' ? clamp(1.05 - cfg.voice.sens, 0.15, 0.95) : clamp(0.72 - cfg.voice.sens * 0.75, 0.06, 0.6),
  initWorker() {
    if (this.worker) return this.readyP;
    this.worker = new Worker('js/wake-worker.js');
    this.readyP = new Promise((res, rej) => {
      const to = setTimeout(() => rej(new Error('The wake word engine took too long to start.')), 45000);
      this.worker.onmessage = e => {
        const m = e.data;
        if (m.type === 'ready') { clearTimeout(to); this.ready = true; this.model = m.model; this.setThreshold(); res(); }
        else if (m.type === 'error') { clearTimeout(to); this.err = m.error; if (!this.ready) rej(new Error(m.error)); }
        else if (m.type === 'score') this.peak = Math.max(this.peak * 0.96, m.score);
        else if (m.type === 'wake') {
          this.peak = Math.max(this.peak, m.score);
          if (!this.active) return;
          if (Voice.speaking || this.bargeIn) { Voice.stop(); listen(true); }          // interrupt Jarvis
          else if (!voiceOpen()) { listen(true); }
        }
      };
    });
    this.worker.postMessage({ type: 'init', threshold: this.threshold(), phrase: cfg.voice.phrase });
    return this.readyP;
  },
  async openMic() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    this.ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
    await this.ctx.audioWorklet.addModule('js/mic-worklet.js');
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctx, 'mic-16k', { processorOptions: { clap: !!cfg.voice.clap.on } });
    const silent = this.ctx.createGain(); silent.gain.value = 0;
    this.node.port.onmessage = e => {
      if (!this.active) return;
      if (e.data && e.data.clap) { if (!this.bargeIn) onClap(); return; }
      if (this.worker && cfg.voice.wake) this.worker.postMessage({ type: 'audio', data: e.data, report: true }, [e.data.buffer]);
    };
    src.connect(this.node); this.node.connect(silent); silent.connect(this.ctx.destination);
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    if (this.worker) this.worker.postMessage({ type: 'reset' });
  },
  async closeMic() {
    try { this.node && this.node.disconnect(); } catch (e) {}
    try { this.stream && this.stream.getTracks().forEach(t => t.stop()); } catch (e) {}
    try { this.ctx && await this.ctx.close(); } catch (e) {}
    this.node = this.stream = this.ctx = null;
  },
  async start() {
    if (this.busy || this.active || !this.wanted()) return;
    this.busy = true; this.err = ''; this.paused = false; this.pauseReq = false;
    try {
      if (!navigator.mediaDevices || !window.AudioWorkletNode) throw new Error('This screen cannot use the microphone.');
      if (PL.SpeechRecognition) { const p = await PL.SpeechRecognition.requestPermissions().catch(() => ({})); if (p.speechRecognition && p.speechRecognition !== 'granted') throw new Error('Microphone permission was not given.'); }
      if (cfg.voice.wake) await this.initWorker();
      await this.openMic();
      if (this.pauseReq) { this.pauseReq = false; await this.closeMic(); this.paused = true; this.busy = false; return; }   // paused while starting
      this.active = true;
    } catch (e) { this.err = explain(e); await this.closeMic(); this.active = false; }
    this.busy = false; renderAll();
  },
  async pause() { if (!this.active) { if (this.busy) this.pauseReq = true; return; } this.active = false; this.paused = true; await this.closeMic(); },
  async resume() { if (!this.paused || !this.wanted()) return; this.paused = false; await this.start(); },
  async stop() { this.paused = false; this.active = false; await this.closeMic(); renderAll(); },
  async reload() { const on = this.active || this.paused; await this.stop(); if (this.worker) this.worker.terminate(); this.worker = null; this.ready = false; this.model = ''; if (on || this.wanted()) await this.start(); },
  setThreshold() { if (this.worker) this.worker.postMessage({ type: 'threshold', value: this.threshold() }); }
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (Wake.active) Wake.pause(); }
  else if (Wake.wanted() && !Wake.active && !voiceOpen()) { Wake.paused = true; Wake.resume(); }
});
