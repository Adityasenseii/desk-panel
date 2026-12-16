'use strict';
/* Understands spoken dates and times: "tomorrow at 4", "on Friday at 11:30 am", "20th December at 3 pm",
   "in 20 minutes", "next Monday morning", "for an hour". Returns what it found and the words it used,
   so the rest of the sentence can become the event title. Works offline. */

const WHEN_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty five': 45, fifty: 50, sixty: 60, ninety: 90 };
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

function normSpeech(s) {
  let t = ' ' + String(s || '').toLowerCase() + ' ';
  t = t.replace(/\ba\.\s?m\.?/g, 'am').replace(/\bp\.\s?m\.?/g, 'pm').replace(/(\d)\s?(am|pm)\b/g, '$1 $2');
  t = t.replace(/o'?clock/g, '').replace(/[,!?]/g, ' ').replace(/\.(?!\d)/g, ' ');
  t = t.replace(/\bhalf an? hour\b/g, '30 minutes').replace(/\ban hour and a half\b/g, '90 minutes').replace(/\bquarter of an hour\b/g, '15 minutes');
  t = t.replace(/\b(an?|one) (hour|minute|day|week)\b/g, '1 $2');
  t = t.replace(/\bhalf past (\d{1,2})\b/g, '$1:30').replace(/\bquarter past (\d{1,2})\b/g, '$1:15');
  t = t.replace(/\bquarter to (\d{1,2})\b/g, (m, h) => ((+h + 11) % 12 || 12) + ':45');
  for (const [w, n] of Object.entries(WHEN_WORDS).sort((a, b) => b[0].length - a[0].length)) t = t.replace(new RegExp(`\\b${w}\\b`, 'g'), n);
  return t.replace(/\s+/g, ' ');
}

/* parseWhen(text, now) -> { start: Date|null, hasDate, hasTime, durMin, rest } */
function parseWhen(input, now = new Date()) {
  let t = normSpeech(input);
  const used = [];
  const take = (re, fn) => { const m = t.match(re); if (!m) return null; used.push(m[0]); t = t.replace(m[0], ' '); return fn ? fn(m) : m; };

  let date = null, hasDate = false, hasTime = false, h = null, min = 0, durMin = null, relMs = null, part = null;
  const base = new Date(now); base.setSeconds(0, 0);

  // duration: "for 30 minutes", "for 2 hours", "for 1 hour 30 minutes"
  take(/\bfor (\d{1,3}) ?(hours?|hrs?|h)( (?:and )?(\d{1,2}) ?(minutes?|mins?))?\b/, m => { durMin = +m[1] * 60 + (m[4] ? +m[4] : 0); });
  if (durMin == null) take(/\bfor (\d{1,3}) ?(minutes?|mins?)\b/, m => { durMin = +m[1]; });

  // relative: "in 20 minutes", "in 2 hours", "in 3 days", "after 10 minutes"
  take(/\b(?:in|after) (\d{1,3}) ?(seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?)\b/, m => {
    const n = +m[1], u = m[2][0] === 's' ? 1e3 : m[2][0] === 'm' ? 60e3 : m[2][0] === 'h' ? 3600e3 : m[2][0] === 'd' ? 864e5 : 7 * 864e5;
    relMs = n * u; hasTime = /^(s|m|h)/.test(m[2]); hasDate = true;
  });

  // day words
  if (take(/\bday after tomorrow\b/)) { date = addDays(base, 2); hasDate = true; }
  else if (take(/\btomorrow\b/)) { date = addDays(base, 1); hasDate = true; }
  else if (take(/\b(today|tonight)\b/, m => { if (m[1] === 'tonight') part = 'night'; return 1; })) { date = new Date(base); hasDate = true; }

  // weekday: "on friday", "next monday", "this sunday"
  if (!hasDate) take(/\b(?:on |this |next |coming )?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/, m => {
    const want = DAYS.indexOf(m[1]); let d = (want - base.getDay() + 7) % 7;
    if (d === 0) d = 7;                                    // "friday" said on a Friday means next week
    date = addDays(base, d); hasDate = true;
  });

  // explicit dates: "20th december", "december 20", "on the 20th", "20/12", "20-12-2026"
  if (!hasDate) take(new RegExp(`\\b(?:on )?(?:the )?(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${MONTH_RE}(?: (\\d{4}))?\\b`), m => { date = mkDate(base, +m[1], monthIdx(m[2]), m[3]); hasDate = true; });
  if (!hasDate) take(new RegExp(`\\b(?:on )?${MONTH_RE} (?:the )?(\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?\\b`), m => { date = mkDate(base, +m[2], monthIdx(m[1]), m[3]); hasDate = true; });
  if (!hasDate) take(/\b(?:on )?(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/, m => { date = mkDate(base, +m[1], +m[2] - 1, m[3] && (m[3].length === 2 ? '20' + m[3] : m[3])); hasDate = true; });
  if (!hasDate) take(/\bon the (\d{1,2})(?:st|nd|rd|th)\b/, m => { let d = new Date(base); d.setDate(+m[1]); if (d < startOfDay(base)) d.setMonth(d.getMonth() + 1); date = d; hasDate = true; });

  // times: "at 4:30 pm", "4 pm", "16:00", "at 7", "noon", "midnight"
  if (take(/\b(?:at )?noon\b|\bmidday\b/)) { h = 12; hasTime = true; }
  else if (take(/\b(?:at )?midnight\b/)) { h = 0; hasTime = true; if (!hasDate) { date = addDays(base, 1); hasDate = true; } }
  if (!hasTime) take(/\b(?:at |by |around )?(\d{1,2})(?:[:.](\d{2}))? ?(am|pm)\b/, m => { h = +m[1] % 12 + (m[3] === 'pm' ? 12 : 0); min = +(m[2] || 0); hasTime = true; });
  if (!hasTime) take(/\b(?:at |by |around )?([01]?\d|2[0-3])[:.](\d{2})\b/, m => { h = +m[1]; min = +m[2]; hasTime = true; if (h < 12) part = part || 'guess'; });
  if (!hasTime) take(/\b(?:at|by|around) (\d{1,2})\b/, m => { h = +m[1]; hasTime = true; part = part || 'guess'; });

  // parts of the day
  // "in the evening" always; a bare "night" only when no time was said ("movie night at 9 pm" keeps its name)
  const pm = take(hasTime ? /\b(?:in the|this|at) (morning|afternoon|evening|night)\b/ : /\b(?:in the |this )?(morning|afternoon|evening|night)\b/, m => m[1]);
  if (pm) part = pm;
  if (hasTime && h != null && h < 12 && part && part !== 'guess') { if (part === 'afternoon' || part === 'evening' || part === 'night') h += 12; }
  if (!hasTime && part && part !== 'guess') { h = { morning: 9, afternoon: 14, evening: 18, night: 20 }[part]; hasTime = true; }

  let start = null;
  if (relMs != null) start = new Date(now.getTime() + relMs);
  else if (hasDate || hasTime) {
    start = new Date(date || base);
    if (hasTime) {
      // a bare "at 4" means 4 pm; "at 8" means 8 am unless that has already passed today
      if (part === 'guess' && h >= 1 && h <= 7) h += 12;
      start.setHours(h, min, 0, 0);
      if (!hasDate && start <= now) {
        const later = new Date(start); later.setHours(h + 12);
        start = part === 'guess' && h < 12 && later > now ? later : addDays(start, 1);
      }
    } else start.setHours(9, 0, 0, 0);
  }
  const rest = t.replace(/\b(on|at|by|for|in|the)\s*$/g, '').replace(/\s+(on|at|by|for)\s+(on|at|by|for)\b/g, ' ').replace(/\s+/g, ' ').trim();
  return { start, hasDate, hasTime, durMin, rest, used };
}
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
function monthIdx(s) { return MONTHS.indexOf(s.slice(0, 3)); }
function mkDate(base, day, month, year) {
  const d = new Date(base); d.setHours(0, 0, 0, 0); d.setMonth(month, day);
  if (year) d.setFullYear(+year); else if (d < startOfDay(base)) d.setFullYear(d.getFullYear() + 1);
  return d;
}
/* "in 10 minutes", "for 90 seconds", "1 hour 30 minutes" -> seconds */
function parseDuration(input) {
  const t = normSpeech(input);
  let s = 0, found = false;
  const re = /(\d{1,3}) ?(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b/g; let m;
  while ((m = re.exec(t))) { found = true; s += +m[1] * (m[2][0] === 'h' ? 3600 : m[2][0] === 'm' ? 60 : 1); }
  return found ? s : null;
}
const sayTime = d => (d.getHours() % 12 || 12) + (d.getMinutes() ? ':' + String(d.getMinutes()).padStart(2, '0') : '') + (d.getHours() < 12 ? ' am' : ' pm');
function sayDay(d, now = new Date()) {
  const a = startOfDay(now), b = startOfDay(d), diff = Math.round((b - a) / 864e5);
  if (diff === 0) return 'today'; if (diff === 1) return 'tomorrow';
  if (diff > 1 && diff < 7) return DAYS[d.getDay()][0].toUpperCase() + DAYS[d.getDay()].slice(1);
  return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
}
if (typeof module !== 'undefined') module.exports = { parseWhen, parseDuration, normSpeech, sayDay, sayTime };
