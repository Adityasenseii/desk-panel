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
  async addEvent({ title, start, end, allDay = false, alert = 10, location, notes }) {
    if (await ensureCalendar()) {
      await PL.DeskSystem.addEvent({ title, start: +start, end: +end, allDay, alertMinutes: alert, calendarId: cfg.calendar.calId ?? -1, ...(location ? { location } : {}), ...(notes ? { notes } : {}) });
      setTimeout(() => Cal.load().then(renderAll), 800);
      return 'phone';
    }
    cfg.localEvents.push({ id: uid(), title, start: +start, end: +end, ...(location ? { where: location } : {}) });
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

/* ================= Understanding a sentence =================
   Clear commands are understood on the phone (instant, offline). Everything else goes to the brain. Both kinds
   of exchange go into the conversation log, so the brain can follow up on a command handled locally. */
async function understand(raw) {
  const said = String(raw || '').replace(/^\s*(hey |ok |okay )?jarvis[,\s]*/i, '').trim();
  if (!said) return null;
  const local = await Track.time('parse_ms', () => understandLocal(said));
  if (local === AI) { Track.set('route', 'brain'); return ai(said, null); }
  Track.set('route', local == null || local === '' ? 'none' : 'local');
  if (local != null && local !== '') { Brain.remember('user', said); Brain.remember('model', local); }
  return local;
}
const AI = Symbol('ai');
async function understandLocal(said) {
  const t = normSpeech(said).trim();
  if (!t) return null;
  const q = await quickReply(t, said);
  if (q !== null) return q;
  // Several things in one sentence ("lights off and projector on"): the brain handles it best.
  if (Brain.configured() && /\b(and|then|also|but)\b/.test(t) && !/^(please )?(remind me|add|schedule|create|put|book|set (a|an) (reminder|alarm|timer))\b/.test(t)) return AI;

  // Reminders: "remind me to call mom at 6", "remind me in 20 minutes to stretch"
  if (/^(please )?(remind me|set (a|an) reminder|reminder)\b/.test(t)) {
    const w = parseWhen(said);
    const text = cap(w.rest.replace(/^(please )?(remind me|set (a|an) reminder|reminder)( to| about| that| for)?\s*/, '').replace(/\b(to|about)\s*$/, '')) || 'Reminder';
    if (!w.start) return Brain.configured() ? AI : 'When should I remind you? For example, “remind me to call mom at 6 pm”.';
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
    if (!w.start || (!w.hasTime && !w.hasDate)) return Brain.configured() ? AI : `When is “${title}”? Say it with a day and time, like “tomorrow at 4 pm”.`;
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

  return AI;
}
const spokenDur = s => { const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60; return [h && h + (h === 1 ? ' hour' : ' hours'), m && m + (m === 1 ? ' minute' : ' minutes'), sec && sec + ' seconds'].filter(Boolean).join(' '); };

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
  /* With a brain, a briefing is written fresh from day_brief; without one, the local summary below. */
  if (/\b(brief me|briefing|good morning|morning update|daily brief|summary of my (day|schedule)|how('s| is) my day|what('s| does) my day look like)\b/.test(t)) return Brain.configured() ? AI : briefing();
  let m = t.match(/^(?:please )?remember (?:that )?(.+)$/);
  if (m && !Brain.configured()) { Memory.addFact(m[1], 'other', 'said'); return 'Noted.'; }
  /* Instant, with or without a brain. */
  if (cfg.voice.name && /^(what('?s| is) my name|who am i|do you (know|remember) my name)\b/.test(t)) return `You're ${cfg.voice.name}.`;
  if (/^(what('?s| is) (the |today'?s )?date|what day is (it|today)|which day is it)\b/.test(t)) return 'It’s ' + new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }) + '.';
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
    Track.atEnd = Track.at(); Track.end({ reply: reply || '', interrupted: r && r.interrupted });
    if (my !== vSession || r.interrupted) return;
    const ask = /\?\s*$/.test(reply || '') || !!Brain.pending;
    if (reply && (ask || cfg.voice.followUp) && PL.SpeechRecognition) return listen(false, null, { follow: true, after: reply });
    endVoice(Math.max(600, (reply ? (reply.length > 80 ? 5000 : 2200) : silent ? 600 : 6000) - (Date.now() - shown)), my);
  };
  const handle = async heard => {
    if (my !== vSession) return;
    voiceShow('Thinking', `“${heard}”`, '');
    Track.set('heard', heard);
    let reply; try { reply = await understand(heard); } catch (e) { reply = explain(e); Track.set('error', String(e && e.message || e).slice(0, 120)); }
    Track.mark('reply');
    finish(reply, heard);
  };
  if (typed) { Track.start('typed'); return handle(typed); }
  Track.start(fromWake ? 'wake' : opt.follow ? 'follow' : 'tap');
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
    Track.mark('heard');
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
          if (Voice.speaking || this.bargeIn) {
            /* The speaker is right next to the microphone, and "Jarvis" or a word that sounds like it comes up in
               his own replies. While he talks, only a clear, strong detection after the first moments cuts him off. */
            if (m.score < 0.85 || Date.now() - Voice.startedAt < 1500) return;
            Voice.stop(); listen(true);                                                  // interrupt Jarvis
          }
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
