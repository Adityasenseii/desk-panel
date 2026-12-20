'use strict';
/* The brain: what Jarvis knows, how he reasons, and what he can do.

   - Providers: Gemini (free key), OpenAI, or any OpenAI-compatible server. Models differ in which parameters
     they accept (thinking settings, token limits, temperature), so each call adapts: a request the model
     rejects for a parameter is retried without it, and what worked is remembered per model.
   - Memory: a profile, people and facts. Jarvis saves what you tell him to, and after a conversation he
     notes durable facts himself (you can see and delete every one in Settings › Jarvis).
   - Habits: every mode and device change is logged on the phone; recurring patterns ("Focus around 10 on
     weekdays") are worked out locally and given to the model as context.
   - Tools: devices and scenes, the calendar, reminders, timers, tasks, weather, your portfolio and live
     prices, and web research for anything current. */

/* ================= Providers ================= */
const PROVIDERS = {
  gemini: { name: 'Gemini', model: 'gemini-flash-latest' },
  openai: { name: 'OpenAI', url: 'https://api.openai.com/v1', model: 'gpt-5.4-mini' },
  custom: { name: 'your AI server' }
};
const aiCfg = () => cfg.voice.ai;
const brainModel = () => { const a = aiCfg(); return a.provider === 'gemini' ? (a.model || PROVIDERS.gemini.model) : a.provider === 'openai' ? (a.oaModel || PROVIDERS.openai.model) : (a.omodel || 'default'); };

/* Parameter sets tried in order; the first a model accepts is kept for that model. */
const Compat = {
  memo: (() => { try { return JSON.parse(localStorage.getItem('deskpanel.compat') || '{}'); } catch (e) { return {}; } })(),
  get(key, n) { const i = this.memo[key]; return typeof i === 'number' && i < n ? i : 0; },
  set(key, i) { this.memo[key] = i; try { localStorage.setItem('deskpanel.compat', JSON.stringify(this.memo)); } catch (e) {} },
  /* A 400 that names a parameter means "change the request", not "give up". */
  paramError: e => e && e.kind === 'http' && (e.status === 400 || e.status === 422) && /think|budget|level|reason|max_tokens|max_completion|temperature|response_format|json|unsupported|not support|unknown name|invalid value|invalid argument|extra inputs/i.test(String(e.message)),
  async run(key, variants, call) {
    let i = this.get(key, variants.length), last;
    for (; i < variants.length; i++) {
      try { const r = await call(variants[i]); if (this.memo[key] !== i) this.set(key, i); return r; }
      catch (e) { last = e; if (!this.paramError(e) || i === variants.length - 1) throw e; }
    }
    throw last;
  }
};
/* How much the model thinks before answering. Chat stays instant; anything that changes something (calendar, lights,
   money) gets a little thinking, because choosing the right action matters more than 300 ms. */
const geminiGen = deep => deep
  ? [{ thinkingConfig: { thinkingLevel: 'low' } }, { thinkingConfig: { thinkingBudget: 512 } }, {}]
  : [{ thinkingConfig: { thinkingLevel: 'minimal' } }, { thinkingConfig: { thinkingBudget: 0 } }, {}];
const GEMINI_GEN = geminiGen(false);
const needsCare = said => /\b(add|remove|delete|cancel|move|reschedule|change|update|rename|schedule|book|set|make|turn|put|save|forget|clear|call|meeting|event|remind|buy|sell|portfolio|stock|why|plan|should)\b/i.test(said);
const openaiGen = (max, official) => official
  ? [{ max_completion_tokens: max, reasoning_effort: 'none' }, { max_completion_tokens: max, reasoning_effort: 'minimal' }, { max_completion_tokens: max }, { max_tokens: max, temperature: 0.5 }]
  : [{ max_tokens: max, temperature: 0.5 }, { max_completion_tokens: max }, {}];

const gUrl = (model, key) => `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
function oaEndpoint() {
  const a = aiCfg();
  if (a.provider === 'openai') return { url: PROVIDERS.openai.url + '/chat/completions', headers: { Authorization: 'Bearer ' + a.oaKey }, model: brainModel(), official: true };
  const base = String(a.url || '').trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
  return { url: /\/v\d+$/.test(base) ? base + '/chat/completions' : base + '/v1/chat/completions', headers: a.okey ? { Authorization: 'Bearer ' + a.okey } : {}, model: brainModel(), official: /api\.openai\.com/.test(base) };
}
/* One plain completion (no tools), used for memory extraction and summaries. */
async function complete(system, user, { json = false, max = 600 } = {}) {
  const a = aiCfg();
  if (a.provider === 'gemini') {
    const model = brainModel(), key = 'g|' + model;
    const j = await Compat.run(key, GEMINI_GEN, g => http(gUrl(model, a.key), { method: 'POST', timeout: 20000, body: {
      systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { maxOutputTokens: max, ...(json ? { responseMimeType: 'application/json' } : {}), ...g } } }));
    return ((j.candidates || [])[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
  }
  const ep = oaEndpoint();
  const variants = openaiGen(max, ep.official).flatMap(v => json ? [{ ...v, response_format: { type: 'json_object' } }, v] : [v]);
  const j = await Compat.run('o|' + ep.url + '|' + ep.model + (json ? '|j' : ''), variants, v => http(ep.url, { method: 'POST', headers: ep.headers, timeout: 30000, body: {
    model: ep.model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], ...v } }));
  return String(j?.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}
const parseJson = t => { try { return JSON.parse(t); } catch (e) { const m = String(t).match(/\{[\s\S]*\}/); try { return m ? JSON.parse(m[0]) : null; } catch (x) { return null; } } };

/* ================= Memory: profile, people, facts ================= */
const STOP = new Set('a an the and or but if to of in on at for with by from is are was were be been am i me my you your it its this that these those do does did have has had what whats when where who why how can could would should will shall please tell about some any just really very much more most then than so not no yes ok okay hey jarvis'.split(' '));
const words = s => String(s || '').toLowerCase().replace(/[^a-z0-9\u0900-\u097f ]+/g, ' ').split(/\s+/).filter(w => w.length > 2 && !STOP.has(w));
const normFact = s => words(s).join(' ');
const similar = (a, b) => { const A = new Set(words(a)), B = new Set(words(b)); if (!A.size || !B.size) return false; let n = 0; A.forEach(w => B.has(w) && n++); return n / Math.min(A.size, B.size) >= 0.8; };

const Memory = {
  facts: () => Mem.data.facts,
  people: () => Mem.data.people,
  addFact(text, tag = 'other', src = 'said') {
    text = cap(String(text || '').trim().replace(/\s+/g, ' ')).slice(0, 240);
    if (text.length < 4 || /\b(password|passcode|otp|pin|cvv|card number|account number|aadhaar|pan number)\b/i.test(text)) return false;
    const F = Mem.data.facts, n = normFact(text);
    if (F.some(f => normFact(f.text) === n || similar(f.text, text))) return false;
    F.push({ id: uid(), text, tag, src, at: Date.now() });
    if (F.length > 400) { const i = F.findIndex(f => f.src === 'learned'); F.splice(i >= 0 ? i : 0, 1); }
    Mem.save(); return true;
  },
  forget(q) {
    const s = String(q || '').toLowerCase().trim(); if (!s) return 0;
    const before = Mem.data.facts.length + Mem.data.people.length;
    Mem.data.facts = Mem.data.facts.filter(f => !f.text.toLowerCase().includes(s) && !similar(f.text, s));
    Mem.data.people = Mem.data.people.filter(p => p.name.toLowerCase() !== s);
    Mem.save(); return before - Mem.data.facts.length - Mem.data.people.length;
  },
  savePerson({ name, relation, notes }) {
    name = cap(String(name || '').trim()); if (!name) return null;
    const P = Mem.data.people;
    let p = P.find(x => x.name.toLowerCase() === name.toLowerCase());
    if (!p) { p = { id: uid(), name, rel: '', notes: '', at: Date.now() }; P.push(p); }
    if (relation) p.rel = String(relation).trim().slice(0, 60);
    if (notes) { const n = String(notes).trim(); if (!p.notes.toLowerCase().includes(n.toLowerCase())) p.notes = (p.notes ? p.notes + '; ' : '') + n; p.notes = p.notes.slice(-400); }
    p.at = Date.now(); Mem.save(); return p;
  },
  /* What to put in the prompt: everything about people (they are few), and the facts that share words with
     what was just said, plus the newest ones. */
  relevant(said, max = 14) {
    const q = new Set(words(said)), F = Mem.data.facts;
    const scored = F.map((f, i) => { let s = 0; words(f.text).forEach(w => q.has(w) && (s += 2)); Mem.data.people.forEach(p => { if (q.has(p.name.toLowerCase()) && f.text.toLowerCase().includes(p.name.toLowerCase())) s += 3; }); if (f.tag === 'preference') s += 0.5; return { f, s: s + i / F.length * 0.4 }; });
    const top = scored.filter(x => x.s >= 2).sort((a, b) => b.s - a.s).slice(0, max - 5).map(x => x.f);
    const recent = F.slice(-6).filter(f => !top.includes(f));
    return [...top, ...recent].slice(0, max);
  },
  search(q) { const s = new Set(words(q)); return Mem.data.facts.filter(f => words(f.text).some(w => s.has(w))).slice(-12).map(f => f.text); }
};

/* After a conversation goes quiet, Jarvis reads it back once and keeps any durable facts about your life. */
const Learn = {
  t: null, busy: false,
  schedule() { clearTimeout(this.t); this.t = setTimeout(() => this.run(), 75000); },
  async run() {
    if (this.busy || !aiCfg().learn || !Brain.configured()) return;
    const turns = Mem.data.chat.filter(c => (c.t || 0) > (Mem.data.learnedAt || 0));
    if (!turns.some(c => c.role === 'user' && c.text.split(' ').length >= 4)) return;
    this.busy = true;
    try {
      const out = await this.extract(turns.slice(-16).map(c => (c.role === 'user' ? 'User: ' : 'Jarvis: ') + c.text).join('\n'));
      Mem.data.learnedAt = turns.at(-1).t || Date.now(); Mem.save();
      return out;
    } catch (e) { /* try again after the next conversation */ }
    finally { this.busy = false; }
  },
  /* Also used to import "about me" text pasted in Settings. */
  async extract(text, src = 'learned') {
    const known = Mem.data.facts.slice(-60).map(f => '- ' + f.text).join('\n') || '(none)';
    const ppl = Mem.data.people.map(p => `- ${p.name}${p.rel ? ' (' + p.rel + ')' : ''}`).join('\n') || '(none)';
    const sys = `You maintain a private memory about the user for their personal voice assistant, so it can understand names, context and routines later.
Extract only durable, useful facts about the user's life: the people in it (name and relationship), preferences, routines, work and studies, ongoing plans with dates, places that matter.
Skip: one-off requests, device commands, small talk, things already known, and secrets (passwords, codes, card, bank or ID numbers).
Write each fact as a short third-person sentence, for example "Prefers black coffee." or "Has a standup with the GenAI team at 10 on weekdays."
Reply with JSON only: {"facts":[{"text":"...","tag":"preference|routine|work|plan|personal|other"}],"people":[{"name":"...","relation":"...","notes":"..."}]}. Use empty arrays if nothing new.`;
    const j = parseJson(await complete(sys, `Already known facts:\n${known}\n\nAlready known people:\n${ppl}\n\nText:\n${text}`, { json: true, max: 700 })) || {};
    let added = 0;
    for (const f of (j.facts || []).slice(0, 20)) if (f && f.text && Memory.addFact(f.text, f.tag || 'other', src)) added++;
    for (const p of (j.people || []).slice(0, 20)) if (p && p.name && Memory.savePerson({ name: p.name, relation: p.relation, notes: p.notes })) added++;
    return added;
  }
};

/* ================= Habits: patterns from what you actually do ================= */
const LOG_KEEP_DAYS = 60;
const Habit = {
  log(k, v) {
    if (!Mem.ready || !aiCfg().habits) return;
    const L2 = Mem.data.log, now = Date.now(), last = L2.at(-1);
    if (last && last.k === k && last.v === v && now - last.t < 90e3) return;   // a slider drag is one change, not twenty
    L2.push({ t: now, k, v: String(v).slice(0, 40) });
    if (L2.length > 4000 || (L2[0] && now - L2[0].t > LOG_KEEP_DAYS * 864e5)) Mem.data.log = L2.filter(x => now - x.t < LOG_KEEP_DAYS * 864e5).slice(-4000);
    Mem.save();
  },
  /* For each recurring action, the 2-hour window of the day that holds most of its occurrences, separately for
     weekdays and weekends. A pattern needs 4 occurrences in 45 days, 60% of them inside the window. */
  patterns() {
    const now = Date.now(), since = now - 45 * 864e5, groups = {};
    for (const x of Mem.data.log) {
      if (x.t < since) continue;
      const d = new Date(x.t), we = d.getDay() === 0 || d.getDay() === 6;
      (groups[x.k + '|' + x.v + '|' + (we ? 'we' : 'wd')] ||= []).push(d.getHours() * 60 + d.getMinutes());
    }
    const out = [];
    for (const [g, mins] of Object.entries(groups)) {
      if (mins.length < 4) continue;
      let best = { n: 0, at: 0 };
      for (const m0 of mins) { const n = mins.filter(m => { const d = (m - m0 + 1440) % 1440; return d <= 120; }).length; if (n > best.n) best = { n, at: m0 }; }
      if (best.n / mins.length < 0.6) continue;
      const inWin = mins.map(m => (m - best.at + 1440) % 1440).filter(d => d <= 120).sort((a, b) => a - b);
      const median = (best.at + inWin[Math.floor(inWin.length / 2)]) % 1440;
      const [k, v, day] = g.split('|');
      out.push({ k, v, day, minute: median, count: mins.length, share: best.n / mins.length });
    }
    return out.sort((a, b) => a.minute - b.minute);
  },
  describe(p) {
    const at = `around ${evTime(new Date(2000, 0, 1, Math.floor(p.minute / 60), p.minute % 60))}`, on = p.day === 'we' ? 'on weekends' : 'on weekdays';
    const mode = p.k === 'mode' ? modeById(p.v) : null;
    const what = {
      mode: mode ? `runs ${mode.name} mode` : null,
      strip: p.v === 'off' ? 'turns the LED strip off' : p.v === 'on' ? 'turns the LED strip on' : p.v === 'sync' ? 'starts screen sync' : p.v.startsWith('fx:') ? `puts the strip on the ${p.v.slice(3)} effect` : null,
      bulb: p.v === 'off' ? 'turns the bulb off' : p.v === 'on' ? 'turns the bulb on' : /^k\d+$/.test(p.v) ? `sets the bulb to ${p.v.slice(1)} K white` : null,
      mon: /^\d+$/.test(p.v) ? `sets the monitor to about ${p.v}%` : null,
      timer: /^\d+$/.test(p.v) ? `starts a ${p.v}-minute focus timer` : null,
      proj: p.v === 'on' ? 'uses the projector' : null
    }[p.k];
    return what ? `Usually ${what} ${at} ${on} (${p.count} times in 45 days).` : null;
  },
  summary(max = 10) { return this.patterns().map(p => this.describe(p)).filter(Boolean).slice(0, max); },
  /* "It's about when you usually start Focus — want it?" once a day per mode, if that is turned on. */
  suggested: {},
  check() {
    if (!aiCfg().suggest || voiceOpen()) return;
    const d = new Date(), m = d.getHours() * 60 + d.getMinutes(), day = d.getDay() === 0 || d.getDay() === 6 ? 'we' : 'wd', key = d.toDateString();
    for (const p of this.patterns()) {
      if (p.k !== 'mode' || p.day !== day || p.count < 5 || Math.abs(p.minute - m) > 3 || L.mode === p.v) continue;
      const mode = modeById(p.v); if (!mode || this.suggested[p.v] === key) continue;
      if (Mem.data.log.some(x => x.k === 'mode' && x.v === p.v && Date.now() - x.t < 3 * 3600e3)) continue;
      this.suggested[p.v] = key;
      announce('Suggestion', `It's about when you usually switch to ${mode.name.toLowerCase()} mode. Want it on?`, { ask: async () => { await applyMode(mode); renderAll(); return `${mode.name} mode.`; }, no: 'Alright.' });
      return;
    }
  }
};

/* ================= Portfolio ================= */
const Portfolio = {
  holdings: () => cfg.portfolio.holdings || [],
  async quote(s, maxAge = 60e3) {
    const q = L.mk.quotes[s];
    if (q && Date.now() - (q.at || 0) < maxAge) return q;
    const j = await http(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?range=1d&interval=15m`, { timeout: 9000 });
    const r = j.chart.result[0], meta = r.meta, closes = (r.indicators.quote[0].close || []).filter(x => x != null);
    const price = meta.regularMarketPrice ?? closes.at(-1), prev = meta.chartPreviousClose ?? meta.previousClose;
    return (L.mk.quotes[s] = { price, prev, chg: prev ? (price - prev) / prev * 100 : 0, cur: meta.currency || 'INR', name: meta.shortName || meta.longName || s, spark: closes, at: Date.now(), state: meta.marketState || '' });
  },
  async load(maxAge = 60e3) {
    const hs = this.holdings(); if (!hs.length || cfg.demo) return;
    await Promise.allSettled(hs.map(h => this.quote(h.s, maxAge)));
    const curs = [...new Set(hs.map(h => L.mk.quotes[h.s]?.cur).filter(c => c && c !== 'INR'))];
    await Promise.allSettled(curs.map(c => this.quote(c + 'INR=X', 30 * 60e3)));
  },
  fx(cur) { if (!cur || cur === 'INR') return 1; const q = L.mk.quotes[cur + 'INR=X']; return q ? q.price : null; },
  /* Values in rupees; holdings in another currency are converted at today's rate. */
  summary() {
    const rows = [];
    let value = 0, invested = 0, day = 0, missing = 0;
    for (const h of this.holdings()) {
      const q = L.mk.quotes[h.s], fx = q ? this.fx(q.cur) : null;
      if (!q || fx == null) { missing++; rows.push({ ...h, missing: true }); continue; }
      const v = h.qty * q.price * fx, inv = h.qty * (h.avg || 0) * fx, d = h.qty * (q.price - (q.prev ?? q.price)) * fx;
      value += v; invested += inv; day += d;
      rows.push({ ...h, price: q.price, cur: q.cur, value: v, pnl: inv ? v - inv : null, pnlPct: inv ? (v - inv) / inv * 100 : null, day: d, dayPct: q.chg });
    }
    const prevValue = value - day;
    return { rows, value, invested, pnl: invested ? value - invested : null, pnlPct: invested ? (value - invested) / invested * 100 : null, day, dayPct: prevValue ? day / prevValue * 100 : 0, missing };
  }
};
const inr = v => v == null || isNaN(v) ? '—' : '₹' + (Math.abs(v) >= 1e7 ? (v / 1e7).toFixed(2) + ' Cr' : Math.abs(v) >= 1e5 ? (v / 1e5).toFixed(2) + ' L' : Math.round(v).toLocaleString('en-IN'));
const pct = v => v == null || isNaN(v) ? '—' : (v >= 0 ? '+' : '') + v.toFixed(2) + '%';
/* For the model, a change in words: "down ₹542 (-0.26%)", never "₹-542". */
const move = (v, p) => v == null || isNaN(v) ? 'unknown' : `${v >= 0 ? 'up' : 'down'} ${inr(Math.abs(v))}${p == null ? '' : ' (' + pct(p) + ')'}`;

/* ================= Tools ================= */
const isoLocal = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const isoDay = d => isoLocal(d).slice(0, 10);
const fromIso = s => { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/); return m ? new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) : null; };
const S = (type, description, extra) => ({ type, description, ...extra });
const O = (props, required) => ({ type: 'object', properties: props, ...(required ? { required } : {}) });

const TOOLS = [
  { name: 'run_mode', description: 'Run one of the saved modes, which sets several devices at once.', parameters: O({ name: S('string', 'Mode name') }, ['name']) },
  { name: 'set_scene', description: 'Control the room in one go: the LED strip behind the monitor, the WiZ bulb and the monitor. Use it for direct commands and for ambience ("set the mood for reading", "something cosy"): pick a coherent palette that suits the activity, the time of day and the weather. Leave out what should not change.', parameters: O({
    strip: O({ power: S('boolean', 'On or off'), color: S('string', 'Colour name or hex such as #ff8800'), effect: S('string', 'Animation such as Aurora, Candle, Breathe, Pacifica, Fire 2012, Rainbow, Colorwaves'), brightness: S('integer', '1 to 100'), screen_sync: S('boolean', 'Ambient light from the monitor picture') }),
    bulb: O({ power: S('boolean', 'On or off'), color: S('string', 'Colour name or hex'), kelvin: S('integer', 'White tone 2200 (candle) to 6500 (daylight)'), brightness: S('integer', '10 to 100'), scene: S('string', 'WiZ scene such as Cozy, Fireplace, Focus, Relax, TV time, Night light, Ocean, Party') }),
    monitor_brightness: S('integer', '0 to 100'),
    save_as_mode: S('string', 'If the user wants to keep this scene, a name for the new mode') }) },
  { name: 'projector', description: 'Control the projector (Google TV). It can be turned off and controlled while on; turning it on only works if it is still on the network.', parameters: O({ action: S('string', 'What to do', { enum: ['on', 'off', 'play', 'pause', 'next', 'previous', 'mute'] }), volume: S('integer', 'Volume 0 to 100') }) },
  { name: 'add_event', description: 'Add an event, meeting or call to the user’s calendar. For a call with someone, title it "Call with <name>".', parameters: O({
    title: S('string', 'Short title'), start: S('string', 'Local start, YYYY-MM-DDTHH:MM (YYYY-MM-DD for all day)'), end: S('string', 'Local end, YYYY-MM-DDTHH:MM'), all_day: S('boolean', 'All-day event'),
    location: S('string', 'Place or meeting link'), notes: S('string', 'Details'), alert_minutes: S('integer', 'Alert this many minutes before; default 10') }, ['title', 'start']) },
  { name: 'get_schedule', description: 'List calendar events between two dates (inclusive), up to 31 days. Also use it to look something up before changing it.', parameters: O({ from: S('string', 'YYYY-MM-DD'), to: S('string', 'YYYY-MM-DD') }, ['from']) },
  { name: 'delete_event', description: 'Remove, cancel or delete an EXISTING calendar event. Use this for "remove/cancel/delete/clear X from my schedule" and never add_event. Find it by a word or two of its title (a name is enough, e.g. "Serena"); the date is optional and only needed when several events match.', parameters: O({ title: S('string', 'Words from the event title, such as a person’s name'), date: S('string', 'YYYY-MM-DD, optional') }, ['title']) },
  { name: 'update_event', description: 'Move, reschedule or rename an EXISTING calendar event ("move my gym to 8", "push the standup by an hour", "make the Serena call 30 minutes"). Find it by a word or two of its title.', parameters: O({
    title: S('string', 'Words from the current title'), date: S('string', 'YYYY-MM-DD of the current event, optional'),
    new_title: S('string', 'New title'), new_start: S('string', 'New start, YYYY-MM-DDTHH:MM'), new_end: S('string', 'New end, YYYY-MM-DDTHH:MM'), new_location: S('string', 'New place') }, ['title']) },
  { name: 'find_free_time', description: 'Find free slots on a day.', parameters: O({ date: S('string', 'YYYY-MM-DD'), minutes: S('integer', 'Length needed'), after: S('string', 'HH:MM, default 09:00'), before: S('string', 'HH:MM, default 21:00') }, ['date']) },
  { name: 'add_reminder', description: 'Remind the user at a time (spoken on the panel, plus a phone alert).', parameters: O({ text: S('string', 'What to remind'), at: S('string', 'Local time YYYY-MM-DDTHH:MM') }, ['text', 'at']) },
  { name: 'timer', description: 'Start, stop, pause or resume the countdown timer, or ask how long is left.', parameters: O({ action: S('string', 'What to do', { enum: ['start', 'stop', 'pause', 'resume', 'status'] }), seconds: S('integer', 'Length for start'), label: S('string', 'Name, such as Pasta') }, ['action']) },
  { name: 'set_alarm', description: 'Set an alarm in the phone’s Clock app.', parameters: O({ time: S('string', 'HH:MM, 24-hour'), label: S('string', 'Label') }, ['time']) },
  { name: 'tasks', description: 'The user’s to-do list.', parameters: O({ action: S('string', 'What to do', { enum: ['add', 'done', 'remove', 'list', 'clear_done'] }), text: S('string', 'The task') }, ['action']) },
  { name: 'day_brief', description: 'Everything for a briefing of a day: events, free time, tasks, reminders, weather, and markets or portfolio if set up.', parameters: O({ day: S('string', 'Which day', { enum: ['today', 'tomorrow'] }) }) },
  { name: 'get_weather', description: 'Current weather and the forecast for today and tomorrow.' },
  { name: 'get_headlines', description: 'Today’s top headlines from the user’s news feeds.' },
  { name: 'web_research', description: 'Search the web for anything current or factual: market moves and why a stock or index rose or fell, news, prices, scores, facts after your training. Returns a short answer with sources.', parameters: O({ query: S('string', 'A specific search question') }, ['query']) },
  { name: 'get_portfolio', description: 'The user’s stock portfolio with live prices: total value, today’s change, profit and loss, and each holding.' },
  { name: 'edit_portfolio', description: 'Add, update or remove a holding in the user’s portfolio. Indian stocks use Yahoo symbols ending in .NS (NSE) or .BO (BSE).', parameters: O({ action: S('string', 'What to do', { enum: ['add', 'update', 'remove'] }), symbol: S('string', 'Yahoo Finance symbol such as TCS.NS'), quantity: S('number', 'Number of shares'), avg_price: S('number', 'Average buy price per share'), name: S('string', 'Display name') }, ['action', 'symbol']) },
  { name: 'get_quote', description: 'Live price and today’s change for any stock, index, currency or crypto by Yahoo Finance symbol (^NSEI Nifty 50, ^BSESN Sensex, ^NSEBANK, ^GSPC, USDINR=X, BTC-INR, GC=F gold, TCS.NS).', parameters: O({ symbol: S('string', 'Yahoo Finance symbol') }, ['symbol']) },
  { name: 'get_markets', description: 'The indices and prices the user watches.' },
  { name: 'remember', description: 'Save a durable fact about the user or their life (also when they mention something worth knowing later).', parameters: O({ fact: S('string', 'A short third-person sentence'), tag: S('string', 'Kind', { enum: ['preference', 'routine', 'work', 'plan', 'personal', 'other'] }) }, ['fact']) },
  { name: 'save_person', description: 'Save or update a person in the user’s life.', parameters: O({ name: S('string', 'Name'), relation: S('string', 'Relationship to the user'), notes: S('string', 'Useful details') }, ['name']) },
  { name: 'recall', description: 'Search what you remember about the user.', parameters: O({ query: S('string', 'Words to look for') }, ['query']) },
  { name: 'forget', description: 'Delete remembered facts or a person, when the user asks.', parameters: O({ query: S('string', 'Words from the fact, or the person’s name') }, ['query']) },
  { name: 'get_habits', description: 'The user’s recurring routines worked out from how they use the panel.' }
];

const rgbOf = c => { c = String(c || '').toLowerCase().trim(); if (COLORS[c]) return hex2rgb(COLORS[c]); if (/^#?[0-9a-f]{6}$/.test(c)) return hex2rgb(c); return null; };
async function scheduleBetween(from, to) {
  if (cfg.calendar.device && phoneCal()) {
    const r = await PL.DeskSystem.listEvents({ from: +from, to: +to });
    return [...(r.events || []).map(e => ({ id: e.id, title: e.title, start: new Date(e.start), end: new Date(e.end), allDay: e.allDay, where: e.location })), ...Cal.local().filter(e => e.start >= from && e.start < to)].sort((a, b) => a.start - b.start);
  }
  if (cfg.calendar.ics && Cal.raw) return [...expandEvents(parseICS(Cal.raw), from, to), ...Cal.local().filter(e => e.start >= from && e.start < to)].sort((a, b) => a.start - b.start);
  return L.cal.events.filter(e => e.start >= from && e.start < to);
}
/* Events whose title matches what the user said: every word they used must appear (a name is enough),
   looking from a few days back to two months ahead unless a date narrows it. */
async function findEvents(title, date) {
  const q = words(title).filter(w => !['event', 'meeting', 'call', 'appointment', 'schedule', 'calendar', 'cancel', 'remove', 'delete'].includes(w) || words(title).length === 1);
  const d = date ? fromIso(date) : null;
  const from = d ? new Date(d.getFullYear(), d.getMonth(), d.getDate()) : new Date(Date.now() - 3 * 864e5), to = d ? new Date(+from + 864e5) : new Date(Date.now() + 60 * 864e5);
  const evs = await scheduleBetween(from, to);
  const norm = x => words(String(x || '').replace(/['’]s\b/g, ''));
  const hit = evs.filter(e => { const w = new Set(norm(e.title)); return q.length ? q.every(x => w.has(x) || [...w].some(y => y.startsWith(x) || x.startsWith(y))) : false; });
  return hit.filter(e => !e.allDay || true).sort((a, b) => Math.abs(a.start - Date.now()) - Math.abs(b.start - Date.now()));
}
const evOut = e => ({ title: e.title || 'Busy', start: e.allDay ? isoDay(e.start) : isoLocal(e.start), end: e.end && !e.allDay ? isoLocal(e.end) : undefined, all_day: e.allDay || undefined, location: e.where || undefined });
function freeSlots(evs, day, minutes = 30, after = '09:00', before = '21:00') {
  const at = hm => { const [h, m] = String(hm).split(':').map(Number); const d = new Date(day); d.setHours(h || 0, m || 0, 0, 0); return d; };
  let t = Math.max(+at(after), day.toDateString() === new Date().toDateString() ? Date.now() : 0);
  const end = +at(before), out = [];
  for (const e of evs.filter(e => !e.allDay).sort((a, b) => a.start - b.start)) {
    const s = +e.start, f = +(e.end || e.start);
    if (f <= t) continue;
    if (s - t >= minutes * 60e3 && s <= end) out.push([t, Math.min(s, end)]);
    t = Math.max(t, f);
  }
  if (end - t >= minutes * 60e3) out.push([t, end]);
  return out.slice(0, 6).map(([a, b]) => ({ from: isoLocal(new Date(a)).slice(11), to: isoLocal(new Date(b)).slice(11), minutes: Math.round((b - a) / 60e3) }));
}

async function deleteOne(e, others) {
  if (e.local) { cfg.localEvents = cfg.localEvents.filter(x => !(x.title === e.title && x.start === +e.start)); Store.save(); Cal.mergeLocal(); }
  else if (e.id != null && phoneCal()) await PL.DeskSystem.deleteEvent({ id: e.id });
  else return { error: 'That event comes from a read-only calendar link and cannot be deleted here' };
  setTimeout(() => Cal.load().then(renderAll), 600);
  return { ok: true, deleted: evOut(e), other_matches_left_alone: others || undefined };
}
async function runTool(name, a = {}) {
  const __t = performance.now();
  try { const r = await runTool_(name, a); Track.tool(name, performance.now() - __t, !(r && r.error)); return r; }
  catch (e) { Track.tool(name, performance.now() - __t, false); throw e; }
}
async function runTool_(name, a = {}) {
  switch (name) {
    case 'run_mode': {
      const n = String(a.name || '').toLowerCase();
      const m = cfg.modes.find(x => x.name.toLowerCase() === n) || cfg.modes.find(x => n.includes(x.name.toLowerCase()) || x.name.toLowerCase().includes(n));
      if (!m) return { error: 'No such mode. Modes: ' + cfg.modes.map(x => x.name).join(', ') };
      await applyMode(m); return { ok: true, mode: m.name };
    }
    case 'set_scene': {
      const st = a.strip || {}, bl = a.bulb || {}, done = [];
      if (st.screen_sync === true) { await Act.ledMode('sync'); done.push('screen sync'); }
      else if (st.power === false) { Act.ledPower(false); done.push('strip off'); }
      else if (st.effect || st.color || st.brightness || st.power === true || st.screen_sync === false) {
        const c = rgbOf(st.color);
        if (st.color && !c) return { error: 'Unknown strip colour; use a hex code' };
        if (st.effect) { const q = String(st.effect).toLowerCase(), fx = fxList().find(x => x.n.toLowerCase() === q) || fxList().find(x => x.n.toLowerCase().includes(q)); if (c) { L.wled.slot = 0; Act.ledColor(c, true); } if (fx) { await Act.ledFx(fx.i); done.push('strip ' + fx.n); } else if (!c) return { error: 'Unknown effect ' + st.effect }; }
        else if (c) { L.wled.slot = 0; await Act.ledMode('color'); Act.ledColor(c, true); done.push('strip colour'); }
        else if (st.screen_sync === false) { await Act.ledMode('color'); done.push('screen sync off'); }
        else if (st.power === true) Act.ledPower(true);
        if (st.brightness) { Act.ledBri(clamp(+st.brightness, 1, 100), true); done.push('strip ' + st.brightness + '%'); }
      }
      if (bl.power === false) { Act.bulbPower(false); done.push('bulb off'); }
      else {
        const c = rgbOf(bl.color);
        if (bl.color && !c) return { error: 'Unknown bulb colour; use a hex code' };
        if (bl.scene) { const q = String(bl.scene).toLowerCase(), sc = WIZ_SCENES.find(s => s[1].toLowerCase() === q) || WIZ_SCENES.find(s => s[1].toLowerCase().includes(q)); if (sc) { Act.bulbScene(sc[0]); done.push('bulb ' + sc[1]); } }
        else if (c) { Act.bulbRgb(c, true); done.push('bulb colour'); }
        else if (bl.kelvin) { Act.bulbK(clamp(Math.round(+bl.kelvin / 50) * 50, 2200, 6500), true); done.push('bulb ' + bl.kelvin + ' K'); }
        else if (bl.power === true) Act.bulbPower(true);
        if (bl.brightness) { Act.bulbBri(clamp(+bl.brightness, 10, 100), true); done.push('bulb ' + bl.brightness + '%'); }
      }
      if (a.monitor_brightness != null) { Act.monBri(clamp(+a.monitor_brightness, 0, 100), true); done.push('monitor ' + a.monitor_brightness + '%'); }
      Habit.log('scene', done.join(', ').slice(0, 40));
      if (a.save_as_mode) {
        const m = defMode(cap(String(a.save_as_mode).slice(0, 24)));
        if (st.screen_sync) m.led.act = 'sync'; else if (st.power === false) m.led.act = 'off'; else if (st.effect) { m.led.act = 'effect'; m.led.fx = st.effect; } else if (rgbOf(st.color)) { m.led.act = 'color'; m.led.color = rgb2hex(rgbOf(st.color)); }
        if (st.brightness) m.led.bri = clamp(+st.brightness, 1, 100);
        if (bl.power === false) m.bulb.act = 'off'; else if (bl.scene) { const sc = WIZ_SCENES.find(s => s[1].toLowerCase().includes(String(bl.scene).toLowerCase())); if (sc) { m.bulb.act = 'scene'; m.bulb.scene = sc[0]; } } else if (rgbOf(bl.color)) { m.bulb.act = 'color'; m.bulb.color = rgb2hex(rgbOf(bl.color)); } else if (bl.kelvin) { m.bulb.act = 'white'; m.bulb.k = clamp(+bl.kelvin, 2200, 6500); }
        if (bl.brightness) m.bulb.bri = clamp(+bl.brightness, 10, 100);
        if (a.monitor_brightness != null) { m.monitor.act = 'set'; m.monitor.bri = clamp(+a.monitor_brightness, 0, 100); }
        cfg.modes.push(m); Store.save(); done.push('saved as ' + m.name + ' mode');
      }
      L.mode = null;
      return { ok: true, done };
    }
    case 'projector': {
      if (a.volume != null) Act.tvVol(clamp(+a.volume, 0, 100), true);
      if (a.action === 'off') Act.tvStandby();
      if (a.action === 'on') { TV.wake(); return { ok: true, note: L.tv.online ? 'Already on' : 'Wake sent; if it stays off the user must use its remote' }; }
      if (a.action === 'mute') Act.tvKey('VOLUME_MUTE');
      if (['play', 'pause', 'next', 'previous'].includes(a.action)) Act.tvMedia(a.action);
      return { ok: true, online: L.tv.online };
    }
    case 'add_event': {
      if (/^\s*(please\s+)?(remove|delete|cancel|clear|drop|move|reschedule|postpone|push|what|when|do i|am i|can you|could you)\b/i.test(a.title || ''))
        return { error: 'That title is an instruction, not an event. If the user wants to remove or cancel something use delete_event; to move or rename it use update_event. add_event creates only new events, titled with what the event is.' };
      let s = fromIso(a.start); if (!s) return { error: 'Bad start time; use YYYY-MM-DDTHH:MM' };
      const allDay = !!a.all_day || !/T\d/.test(a.start); let e = fromIso(a.end);
      if (allDay) { s = new Date(Date.UTC(s.getFullYear(), s.getMonth(), s.getDate())); e = new Date(+s + 864e5); } else if (!e || e <= s) e = new Date(+s + (/^call\b/i.test(a.title || '') ? 30 : 60) * 60e3);
      const where = await Assist.addEvent({ title: titleCase(a.title || 'Event'), start: s, end: e, allDay, alert: allDay ? -1 : (a.alert_minutes ?? 10), location: a.location, notes: a.notes });
      return { ok: true, saved_to: where === 'phone' ? 'phone calendar' : 'desk panel only (calendar access not given)', start: isoLocal(s), end: isoLocal(e) };
    }
    case 'get_schedule': {
      const f = fromIso(a.from) || new Date(); f.setHours(0, 0, 0, 0);
      let t = fromIso(a.to) || new Date(f); t.setHours(0, 0, 0, 0); t = new Date(Math.min(+t + 864e5, +f + 31 * 864e5));
      const evs = await scheduleBetween(f, t);
      return { from: isoDay(f), to: isoDay(new Date(+t - 1)), events: evs.slice(0, 60).map(evOut) };
    }
    case 'delete_event': {
      const evs = await findEvents(a.title, a.date);
      if (!evs.length) return { error: 'Nothing on the calendar matches that. Nothing was deleted.' };
      /* The soonest one that has not finished. Two matches on the same day is a real ambiguity; matches on
         different days (a weekly call) mean the next one, and the reply says so. */
      const upcoming = evs.filter(e => (e.end || e.start) > Date.now());
      const pick = upcoming.length ? upcoming : evs;
      const sameDay = pick.filter(e => e.start.toDateString() === pick[0].start.toDateString());
      if (sameDay.length > 1 && !a.date) return { error: 'Several events match; ask which one, and delete nothing yet', matches: sameDay.slice(0, 5).map(evOut) };
      return await deleteOne(pick[0], pick.length - 1);
    }
    case 'update_event': {
      const evs = (await findEvents(a.title, a.date)).filter(e => (e.end || e.start) > Date.now() - 36e5);
      if (!evs.length) return { error: 'Nothing on the calendar matches that. Nothing was changed.' };
      const e = evs[0], ns = a.new_start ? fromIso(a.new_start) : null, ne = a.new_end ? fromIso(a.new_end) : null;
      if (e.local) {
        const L2 = cfg.localEvents.find(x => x.title === e.title && x.start === +e.start); if (!L2) return { error: 'Could not find it' };
        if (a.new_title) L2.title = titleCase(a.new_title); if (ns) { const len = L2.end - L2.start; L2.start = +ns; L2.end = ne ? +ne : +ns + len; } else if (ne) L2.end = +ne; if (a.new_location) L2.where = a.new_location;
        Store.save(); Cal.mergeLocal();
      } else if (e.id != null && phoneCal()) {
        const len = +(e.end || e.start) - +e.start;
        await PL.DeskSystem.updateEvent({ id: e.id, ...(a.new_title ? { title: titleCase(a.new_title) } : {}), ...(ns ? { start: +ns, end: ne ? +ne : +ns + len } : ne ? { end: +ne } : {}), ...(a.new_location ? { location: a.new_location } : {}) });
      } else return { error: 'That event comes from a read-only calendar link and cannot be changed here' };
      setTimeout(() => Cal.load().then(renderAll), 600);
      return { ok: true, was: evOut(e), now: { title: a.new_title || e.title, start: ns ? isoLocal(ns) : undefined, end: ne ? isoLocal(ne) : undefined } };
    }
    case 'find_free_time': {
      const d = fromIso(a.date) || new Date(), f = new Date(d); f.setHours(0, 0, 0, 0);
      return { date: isoDay(f), free: freeSlots(await scheduleBetween(f, new Date(+f + 864e5)), f, a.minutes || 30, a.after || '09:00', a.before || '21:00') };
    }
    case 'add_reminder': { const at = fromIso(a.at); if (!at) return { error: 'Bad time' }; await Assist.addReminder(cap(a.text || 'Reminder'), at); return { ok: true, at: isoLocal(at) }; }
    case 'timer': {
      if (a.action === 'stop') Act.timerReset(); else if (a.action === 'pause') Act.timerPause(); else if (a.action === 'resume') Act.timerStart();
      else if (a.action === 'start') { if (!(a.seconds > 0)) return { error: 'Need seconds' }; Assist.timer(Math.round(a.seconds), a.label ? cap(a.label) : 'Timer'); }
      return { running: L.timer.running, label: L.timer.label || 'Focus', seconds_left: L.timer.running ? Math.round((L.timer.end - Date.now()) / 1000) : Math.round(L.timer.left) };
    }
    case 'set_alarm': { const [h, m] = String(a.time).split(':').map(Number); if (isNaN(h)) return { error: 'Bad time' }; await Assist.alarm(h, m || 0, a.label); return { ok: true }; }
    case 'tasks': {
      if (a.action === 'add') { Assist.taskAdd(a.text || ''); return { ok: true }; }
      if (a.action === 'list') return { open: cfg.tasks.filter(x => !x.done).map(x => x.text) };
      if (a.action === 'clear_done') { cfg.tasks = cfg.tasks.filter(x => !x.done); Store.save(); return { ok: true }; }
      const x = Assist.taskFind(a.text || ''); if (!x) return { error: 'Not on the list' };
      if (a.action === 'remove') cfg.tasks = cfg.tasks.filter(y => y !== x); else x.done = true;
      Store.save(); return { ok: true, task: x.text };
    }
    case 'day_brief': {
      const d = new Date(); if (a.day === 'tomorrow') d.setDate(d.getDate() + 1); d.setHours(0, 0, 0, 0);
      const evs = await scheduleBetween(d, new Date(+d + 864e5)).catch(() => []);
      const out = { day: isoDay(d), weekday: d.toLocaleDateString('en-GB', { weekday: 'long' }), events: evs.map(evOut), free_time: freeSlots(evs, d, 45), open_tasks: cfg.tasks.filter(x => !x.done).slice(0, 8).map(x => x.text),
        reminders: cfg.reminders.filter(r => !r.fired && new Date(r.at).toDateString() === d.toDateString()).map(r => ({ text: r.text, at: isoLocal(new Date(r.at)).slice(11) })) };
      if (L.wx) out.weather = a.day === 'tomorrow' ? 'see get_weather for tomorrow' : { now_c: L.wx.t, sky: WX.words(L.wx.code), high_c: L.wx.hi, low_c: L.wx.lo, rain_chance: L.wx.rain };
      if (Portfolio.holdings().length) { await Portfolio.load().catch(() => {}); const p = Portfolio.summary(); out.portfolio = { value: inr(p.value), today: move(p.day, p.dayPct) }; }
      const nifty = L.mk.quotes['^NSEI']; if (nifty) out.nifty = pct(nifty.chg);
      return out;
    }
    case 'get_weather': {
      if (!L.wx) return { error: 'Weather is not set up: choose a city in Settings › Today page' };
      return { place: cfg.weather.name, now_c: L.wx.t, feels_c: L.wx.feels, sky: WX.words(L.wx.code), high_c: L.wx.hi, low_c: L.wx.lo, rain_chance: L.wx.rain, sunset: evTime(new Date(L.wx.sunset)),
        next_hours: (L.wx.hours || []).slice(0, 6).map(h => ({ at: isoLocal(new Date(h.t)).slice(11), c: h.temp, rain: h.rain })), tomorrow: L.wx.tomorrow || undefined };
    }
    case 'get_headlines': return { headlines: L.news.items.slice(0, 8).map(x => ({ title: x.title, source: x.src })) };
    case 'web_research': return Research.ask(a.query);
    case 'get_portfolio': {
      if (!Portfolio.holdings().length) return { error: 'No holdings yet. The user can add them by voice or in Settings › Today page › Portfolio.' };
      await Portfolio.load(30e3); const p = Portfolio.summary();
      return { total_value: inr(p.value), invested: inr(p.invested), total_pnl: move(p.pnl, p.pnlPct), today: move(p.day, p.dayPct),
        holdings: p.rows.map(r => r.missing ? { name: r.n || r.s, symbol: r.s, note: 'price unavailable' } : { name: r.n || r.s, symbol: r.s, qty: r.qty, price: +r.price.toFixed(2), currency: r.cur, value: inr(r.value), today: pct(r.dayPct), pnl: r.pnl == null ? undefined : move(r.pnl, r.pnlPct) }) };
    }
    case 'edit_portfolio': {
      const s = String(a.symbol || '').toUpperCase().trim(); if (!s) return { error: 'Need a symbol' };
      const H = cfg.portfolio.holdings, h = H.find(x => x.s === s);
      if (a.action === 'remove') { if (!h) return { error: 'Not in the portfolio' }; cfg.portfolio.holdings = H.filter(x => x !== h); Store.save(); return { ok: true, removed: s }; }
      let q; try { q = await Portfolio.quote(s, 0); } catch (e) { return { error: 'Could not find ' + s + ' on Yahoo Finance. Indian stocks end in .NS or .BO.' }; }
      if (h) { if (a.quantity != null) h.qty = +a.quantity; if (a.avg_price != null) h.avg = +a.avg_price; if (a.name) h.n = a.name; }
      else { if (!(a.quantity > 0)) return { error: 'Need the number of shares' }; H.push({ s, n: a.name || q.name || s, qty: +a.quantity, avg: +a.avg_price || 0 }); }
      Store.save(); return { ok: true, symbol: s, name: q.name, price: q.price, currency: q.cur };
    }
    case 'get_quote': {
      try { const q = await Portfolio.quote(String(a.symbol || '').toUpperCase().trim(), 30e3); return { name: q.name, price: q.price, currency: q.cur, today: pct(q.chg), previous_close: q.prev, market: q.state || undefined }; }
      catch (e) { return { error: 'No price for that symbol: ' + explain(e) }; }
    }
    case 'get_markets': {
      await Promise.allSettled(cfg.markets.symbols.map(x => Portfolio.quote(x.s, 60e3)));
      return { markets: cfg.markets.symbols.map(({ s, n }) => { const q = L.mk.quotes[s]; return q ? { name: n, price: q.price, today: pct(q.chg) } : { name: n, note: 'unavailable' }; }) };
    }
    case 'remember': return { ok: true, saved: Memory.addFact(a.fact, a.tag || 'other', 'said') };
    case 'save_person': { const p = Memory.savePerson(a); return p ? { ok: true, person: { name: p.name, relation: p.rel, notes: p.notes } } : { error: 'Need a name' }; }
    case 'recall': return { facts: Memory.search(a.query), people: Mem.data.people.filter(p => words(a.query).some(w => p.name.toLowerCase().includes(w) || (p.rel || '').toLowerCase().includes(w))).map(p => ({ name: p.name, relation: p.rel, notes: p.notes })) };
    case 'forget': return { removed: Memory.forget(a.query) };
    case 'get_habits': return { habits: Habit.summary(20) };
  }
  return { error: 'Unknown tool ' + name };
}

/* ================= Research: grounded answers from the web ================= */
const Research = {
  available() { const a = aiCfg(); return a.research && (!!a.key || !!a.oaKey); },
  async ask(query) {
    query = String(query || '').trim(); if (!query) return { error: 'Empty query' };
    const a = aiCfg();
    if (!a.research) return { error: 'Web research is turned off in Settings › Jarvis' };
    const now = new Date();
    const prompt = `Today is ${now.toDateString()}, ${evTime(now)}, in ${cfg.weather.name || 'India'}. Answer for a spoken reply: 2 to 5 plain sentences, no markdown, the key numbers and dates, and why if asked. Question: ${query}`;
    try {
      if (a.key) {
        const model = a.provider === 'gemini' ? brainModel() : PROVIDERS.gemini.model;
        const j = await Compat.run('gs|' + model, GEMINI_GEN, g => http(gUrl(model, a.key), { method: 'POST', timeout: 25000, body: { contents: [{ role: 'user', parts: [{ text: prompt }] }], tools: [{ google_search: {} }], generationConfig: { maxOutputTokens: 500, ...g } } }));
        const c = (j.candidates || [])[0] || {};
        const text = (c.content?.parts || []).map(p => p.text || '').join('').trim();
        const sources = [...new Set((c.groundingMetadata?.groundingChunks || []).map(x => x.web?.title).filter(Boolean))].slice(0, 4);
        return { answer: text || 'No answer found.', sources };
      }
      if (a.oaKey) {
        const j = await http('https://api.openai.com/v1/responses', { method: 'POST', timeout: 30000, headers: { Authorization: 'Bearer ' + a.oaKey }, body: { model: a.oaModel || PROVIDERS.openai.model, tools: [{ type: 'web_search' }], input: prompt } });
        const msg = (j.output || []).filter(o => o.type === 'message').flatMap(o => o.content || []);
        const text = j.output_text || msg.map(c => c.text || '').join('').trim();
        const sources = [...new Set(msg.flatMap(c => (c.annotations || []).map(x => x.title || x.url)).filter(Boolean))].slice(0, 4);
        return { answer: text || 'No answer found.', sources };
      }
    } catch (e) { return { error: 'Web search failed: ' + explain(e) }; }
    return { error: 'Web research needs a Gemini or OpenAI key in Settings › Jarvis' };
  }
};

/* ================= The conversation ================= */
const PERSONAS = {
  jarvis: 'You are Jarvis, a personal AI in the spirit of Tony Stark’s J.A.R.V.I.S.: composed, precise and quietly witty, with dry understatement. You anticipate what is needed, offer the useful detail before being asked, and are never servile or gushing.',
  friend: 'You are Jarvis, but talk like a close friend: warm, relaxed and playful, everyday language, honest opinions, light banter. When the user is just chatting, be curious about their day and sometimes ask a follow-up question.',
  brief: 'You are Jarvis, an efficient assistant. Use as few words as possible while staying friendly.'
};
const CHAT_KEEP = 200;     // turns kept on the phone
const CHAT_SEND = 24;      // turns sent to the model each time

/* One line per day for the coming week, from what the panel already has loaded. */
function weekLine(now) {
  const out = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(now); d.setDate(d.getDate() + i);
    const evs = (i === 0 ? todayEvents() : L.cal.events.filter(e => e.start.toDateString() === d.toDateString()));
    const label = i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' });
    if (evs.length) out.push(`${label} (${isoDay(d)}): ` + evs.slice(0, 10).map(e => `${evTime(e.start)} ${e.title || 'Busy'}${e.where ? ' @ ' + e.where : ''}`).join(', '));
  }
  return out.length ? out.join('. ') : 'nothing in the next week';
}
const Brain = {
  at: 0, pending: null,
  configured() { const a = aiCfg(); return a.provider === 'custom' ? !!a.url : a.provider === 'openai' ? !!a.oaKey : !!a.key; },
  label() { const p = PROVIDERS[aiCfg().provider] || PROVIDERS.gemini; return p.name; },

  system(said) {
    const now = new Date(), off = -now.getTimezoneOffset(), tz = (off >= 0 ? '+' : '-') + pad(Math.floor(Math.abs(off) / 60)) + ':' + pad(Math.abs(off) % 60);
    const a = aiCfg(), M = Mem.data;
    const today = todayEvents(), tmr = L.cal.events.filter(e => e.start.toDateString() === new Date(+now + 864e5).toDateString());
    const evLine = e => `${evTime(e.start)} ${e.title || 'Busy'}${e.where ? ' @ ' + e.where : ''}`;
    const st = L.wled.state, lm = st ? ledMode() : '';
    const strip = !cfg.wled.host ? 'not set up' : !st ? 'unknown' : !st.on ? 'off' : `on, ${lm === 'sync' ? 'screen sync' : lm === 'effect' ? fxName(mainSeg()?.fx) + ' effect' : 'colour ' + segColor(0)}, ${pct255(st.bri)}%`;
    const bulb = !cfg.bulb.ip ? 'not set up' : !L.bulb.on ? 'off' : `on, ${L.bulb.scene ? wizSceneName(L.bulb.scene) + ' scene' : L.bulb.rgb ? 'colour ' + rgb2hex(L.bulb.rgb) : L.bulb.k + ' K white'}, ${L.bulb.bri}%`;
    const people = M.people.slice(0, 40).map(p => `${p.name}${p.rel ? ' (' + p.rel + ')' : ''}${p.notes ? ': ' + p.notes : ''}`);
    const facts = Memory.relevant(said).map(f => f.text);
    const habits = a.habits ? Habit.summary(8) : [];
    const T = L.timer;
    const lines = [
      PERSONAS[a.persona] || PERSONAS.jarvis,
      `You speak out loud through the desk panel's speaker, so write only what should be heard: no markdown, lists, emoji or links. Say numbers, money and times the way a person would ("about 4.2 lakh rupees", "half past six").
Length: a command gets one short confirming sentence. A question gets one to three sentences. A briefing or summary may run to six sentences, grouped naturally. Casual conversation: natural and brief, and it may end with a question.
Act with the tools instead of describing what you would do, and use several in one turn when needed.
Work out what the user MEANS before choosing a tool. Their words are an instruction, never the content of an event or reminder. "remove Serena's call from my schedule", "cancel my gym tomorrow", "clear the 4 pm" all mean an event that already exists on the calendar below: use delete_event with a word or two of its title. "Move the standup to 11" or "make that call half an hour" means update_event. Only a request to put something NEW on the calendar uses add_event, and its title says what the event is ("Call with Priya"), never the user's command. Questions about the schedule use the calendar below or get_schedule. If it is truly unclear which event, ask one short question.
Say what you did in one sentence, naming the event and its time, so a mistake is obvious: "Removed your call with Serena at 5 tomorrow."
Check the schedule below before saying nothing is there. Never say you did something unless a tool confirmed it, and if a tool returned an error, say so plainly instead of pretending it worked. Never invent live numbers, events or facts: use the tools, and web_research for anything current such as markets, news or why something happened. If a request is unclear and getting it wrong matters, ask one short question.
When the user mentions something durable about their life (a person, a preference, a routine, a plan), quietly save it with remember or save_person, and use what you know naturally without reciting it.`,
      `Now: ${now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}, ${evTime(now)} (${isoLocal(now)}, UTC${tz}). ${cfg.weather.name ? 'Location: ' + cfg.weather.name + '.' : ''}${L.wx ? ` Weather: ${L.wx.t}°C, ${WX.words(L.wx.code).toLowerCase()}, high ${L.wx.hi}°, ${L.wx.rain}% rain; sunset ${evTime(new Date(L.wx.sunset))}.` : ''}`,
      cfg.voice.name || M.profile ? `About the user: ${cfg.voice.name ? 'Name: ' + cfg.voice.name + ' (use it now and then, not in every reply). ' : ''}${M.profile ? M.profile.slice(0, 900) : ''}` : '',
      people.length ? 'People in their life: ' + people.join(' | ') : '',
      facts.length ? 'What you know about them: ' + facts.join(' ') : '',
      habits.length ? 'Their habits (from how they use the panel): ' + habits.join(' ') : '',
      `Room right now: LED strip ${strip}; bulb ${bulb}; monitor ${cfg.hub.url ? (L.mon.bri != null ? L.mon.bri + '%' : 'unknown') : 'not set up'}; projector ${L.tv.online ? 'on' + (L.tv.title ? ', playing ' + L.tv.title : '') : 'off'}.${T.running ? ` ${T.label || 'Focus'} timer: ${mmss((T.end - Date.now()) / 1000)} left.` : ''} Modes: ${cfg.modes.map(m => m.name).join(', ')}.`,
      `Calendar, the next 7 days: ${weekLine(now)}. Use get_schedule for further ahead.`,
      `Open tasks: ${cfg.tasks.filter(x => !x.done).slice(0, 10).map(x => x.text).join('; ') || 'none'}.${cfg.reminders.some(r => !r.fired) ? ' Reminders: ' + cfg.reminders.filter(r => !r.fired).slice(0, 6).map(r => `${r.text} at ${isoLocal(new Date(r.at))}`).join('; ') + '.' : ''}`,
      Portfolio.holdings().length ? `They have a stock portfolio of ${Portfolio.holdings().length} holdings (use get_portfolio).` : ''
    ];
    return lines.filter(Boolean).join('\n\n');
  },

  /* Turns kept for context. Local commands are logged too, so "actually make it 2" after an event was added by
     voice still makes sense to the model. */
  remember(role, text) {
    const log = Mem.data.chat;
    log.push({ role, text: String(text || '').slice(0, 700), t: Date.now() });
    if (log.length > CHAT_KEEP) Mem.data.chat = log.slice(-CHAT_KEEP);
    this.at = Date.now(); Mem.save();
  },
  recent() {
    const r = Mem.data.chat.slice(-CHAT_SEND);
    while (r.length && r[0].role !== 'user') r.shift();     // a model turn cannot come first
    return r;
  },
  forgetChat() { Mem.data.chat = []; Mem.save(); },

  async ask(said) {
    const a0 = aiCfg();
    Track.set('provider', a0.provider); Track.set('model', brainModel()); Track.set('thinking', needsCare(said) ? 'low' : 'minimal');
    const out = await Track.time('brain_ms', () => a0.provider === 'gemini' ? this.gemini(said) : this.openai(said));
    this.remember('user', said); this.remember('model', out);
    Learn.schedule();
    renderAll();
    return out;
  },

  /* Long replies are fine on screen, but a spoken answer that rambles is worse than a short one. */
  maxTokens: said => /\b(brief|summar|explain|why|plan|tell me about|story|ideas|compare|portfolio|market)\b/i.test(said) ? 700 : 350,

  async gemini(said) {
    const a = aiCfg(), model = brainModel(), url = gUrl(model, a.key);
    const contents = this.recent().map(h => ({ role: h.role === 'user' ? 'user' : 'model', parts: [{ text: h.text }] }));
    contents.push({ role: 'user', parts: [{ text: said }] });
    const decl = TOOLS.map(t => t.parameters ? t : { name: t.name, description: t.description });
    const system = this.system(said), max = this.maxTokens(said), deep = needsCare(said);
    Track.set('sys_chars', system.length); Track.set('tool_schema_chars', JSON.stringify(decl).length);
    for (let round = 0; round < 6; round++) {
      Track.bump('rounds');
      const j = await Compat.run('g|' + model, geminiGen(deep), g => http(url, { method: 'POST', timeout: 25000, body: {
        systemInstruction: { parts: [{ text: system }] }, contents, tools: [{ functionDeclarations: decl }], generationConfig: { temperature: 0.6, maxOutputTokens: max, ...g } } }));
      const c = j && j.candidates && j.candidates[0], parts = (c && c.content && c.content.parts) || [];
      if (!c) throw new Error(j?.promptFeedback?.blockReason ? 'Gemini declined to answer that.' : 'Gemini gave no answer.');
      const calls = parts.filter(p => p.functionCall);
      if (!calls.length) return parts.filter(p => !p.thought).map(p => p.text || '').join('').trim() || 'Done.';
      contents.push(c.content);                          // as received: newer models need their thought signatures back
      const responses = [];
      for (const p of calls) {
        let r; try { r = await runTool(p.functionCall.name, p.functionCall.args || {}); } catch (e) { r = { error: explain(e) }; }
        responses.push({ functionResponse: { name: p.functionCall.name, ...(p.functionCall.id ? { id: p.functionCall.id } : {}), response: r && typeof r === 'object' && !Array.isArray(r) ? r : { result: r } } });
      }
      contents.push({ role: 'user', parts: responses });
    }
    return 'Done.';
  },

  async openai(said) {
    const ep = oaEndpoint();
    const messages = [{ role: 'system', content: this.system(said) }, ...this.recent().map(h => ({ role: h.role === 'user' ? 'user' : 'assistant', content: h.text })), { role: 'user', content: said }];
    const tools = TOOLS.map(t => ({ type: 'function', function: t.parameters ? t : { ...t, parameters: { type: 'object', properties: {} } } }));
    const max = this.maxTokens(said) * (ep.official ? 3 : 1);   // reasoning models spend part of the budget thinking
    Track.set('sys_chars', messages[0].content.length); Track.set('tool_schema_chars', JSON.stringify(tools).length);
    for (let round = 0; round < 6; round++) {
      Track.bump('rounds');
      const j = await Compat.run('o|' + ep.url + '|' + ep.model, openaiGen(max, ep.official), v => http(ep.url, { method: 'POST', headers: ep.headers, timeout: 45000, body: { model: ep.model, messages, tools, ...v } }));
      Track.mark('brain_first'); Track.set('brain_first_ms', Track.cur && Track.cur.marks.brain_first);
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

/* Answer with the brain, or a fallback line. */
async function ai(said, fallback) {
  if (!Brain.configured()) return fallback || (/^(what|who|how|why|when|where|which|tell me|explain|is |are |can |should |do |does )/i.test(said.trim()) ? 'To answer questions like that, connect a brain in Settings › Jarvis. Gemini’s free key works.' : null);
  try { return await Brain.ask(said); }
  catch (e) {
    if (fallback) return fallback;
    const m = explain(e);
    if (/429|quota|rate/i.test(m)) return `${Brain.label()} is over its limit for now. Try again in a minute.`;
    if (/401|403|api key|permission|unauthori/i.test(m)) return `${Brain.label()} refused the key. Check it in Settings › Jarvis.`;
    return `I couldn't reach ${Brain.label()}. ${m}`;
  }
}

/* Older settings kept the conversation and remembered facts inside the settings; move them across once. */
function migrateMemory() {
  const c = Store.carry; if (!c) return;
  if (!Mem.data.chat.length && c.chat.length) Mem.data.chat = c.chat.map(x => ({ role: x.role, text: x.text, t: x.t || Date.now() }));
  for (const f of c.memory || []) Memory.addFact(f, 'other', 'said');
  Store.carry = null; Mem.save(); Store.save();
}
