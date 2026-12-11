// ניתוח משפט בעברית שנאמר או הוקלד: הצעת נושא, חילוץ תאריך יעד,
// "הצעד הבא" ופרטי איש קשר. הכול רץ במכשיר, בלי שום שירות חיצוני.

import { toISO, fromISO, startOfDay, addDays, toRemind } from './dates.js';

const HEB = 'א-ת';
const B = `(^|[^${HEB}\\d])`; // גבול תחילת מילה (נלכד כקבוצה 1)
const E = `(?![${HEB}\\d])`; // גבול סוף מילה

export function normalize(raw) {
  return String(raw || '')
    .replace(/[֑-ׇ]/g, '') // ניקוד וטעמים
    .replace(/[׳`’‘]/g, "'")
    .replace(/[״”“]/g, '"')
    .replace(/[־–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ---------- נושא לפי מילות מפתח ----------
// [מילה, משקל, מילה מדויקת?] – ברירת המחדל היא התאמה לתחילת מילה (כולל הטיות),
// עם אותיות שימוש אפשריות לפניה (ו, ש, ב, ל, מ, כ, ה).
const KEYWORDS = {
  health: [
    ['רופא', 3], ['חיסון', 3], ['חיסונים', 3], ['בדיק', 2], ['קופת חולים', 3], ['מרפא', 2],
    ['תרופ', 3], ['מרשם', 3], ['שיניים', 3], ['שיננית', 3], ['עיניים', 2], ['משקפיים', 3],
    ['אורתודנט', 3], ['אורתופד', 3], ['נוירולוג', 3], ['אלרגי', 2], ['אחות', 2, true],
    ['טיפת חלב', 3], ['התפתחות הילד', 3], ['בית מרקחת', 3], ['שמיעה', 2], ['ראייה', 2],
    ['דיאטנית', 3], ['גסטרו', 3], ['תור', 1, true], ['מיון', 2, true], ['בית חולים', 3],
    ['ריטלין', 3], ['אנטיביוטיקה', 3], ['הפניה', 2], ['הפנייה', 2], ['טופס 17', 3],
  ],
  therapy: [
    ['טיפול', 2], ['מטפל', 3], ['קלינאי', 4], ['ריפוי בעיסוק', 5], ['מרפאה בעיסוק', 5],
    ['פיזיותרפי', 4], ['פסיכולוג', 4], ['פסיכיאטר', 3], ['רגשי', 3], ['הדרכת הורים', 4],
    ['תרפי', 3], ['שיחת עדכון', 4], ['רכיבה טיפולית', 5], ['מפגש טיפולי', 4], ['אבחון', 3],
  ],
  school: [
    ['בית ספר', 4], ['בית הספר', 4], ['בי"ס', 4], ['מורה', 3], ['מורים', 3], ['מחנכ', 4],
    ['כיתה', 3], ['שיעורי בית', 4], ['שיעורים', 2], ['מבחן', 3], ['בוחן', 3], ['תעודה', 3],
    ['אסיפת הורים', 5], ['יום הורים', 5], ['יועצת', 3], ['מנהלת', 2], ['סייעת', 3],
    ['גננת', 3], ['גן', 2, true], ['צהרון', 3], ['הסעה', 2], ['ועד הורים', 3], ['תלמיד', 2],
    ['שילוב', 2], ['ועדת', 2], ['משרד החינוך', 3], ['חינוך מיוחד', 4], ['הוראה מתקנת', 3],
    ['מערכת שעות', 3], ['ילקוט', 2],
  ],
  activities: [
    ['חוג', 4], ['כדורגל', 4], ['כדורסל', 4], ['שחיי', 3], ['בריכה', 2], ["ג'ודו", 4],
    ['קראטה', 4], ['אימון', 2], ['מאמן', 3], ['קייטנ', 4], ['צופים', 4], ['תנועת נוער', 4],
    ['גיטרה', 3], ['פסנתר', 3], ['תופים', 3], ['ריקוד', 3], ['התעמלות', 3], ['טיול', 2],
    ['יום הולדת', 3], ['מסיבה', 2], ['רובוטיקה', 3], ['שחמט', 3], ['אופניים', 2],
    ['סדנ', 2], ['פעילות', 2], ['מחנה', 2], ['טניס', 3], ['אומנויות לחימה', 4],
  ],
  wishes: [
    ['אני רוצה ש', 4], ['הייתי רוצה', 4], ['אני רוצה', 2], ['חשוב לי', 3], ['הלוואי', 4],
    ['חלום', 3], ['מקווה', 3], ['שיהיו לו', 3], ['שיהיה לו', 3], ['שילמד', 3],
    ['שיצליח', 3], ['שירגיש', 3], ['יום אחד', 2], ['עצמאי', 2], ['ביטחון עצמי', 3],
  ],
  contacts: [
    ['איש קשר', 5], ['אשת קשר', 5], ['מספר טלפון', 4], ['טלפון של', 4], ['מספר של', 4],
    ['נייד של', 4],
  ],
};

const TOPIC_ORDER = ['health', 'therapy', 'school', 'activities', 'wishes', 'contacts'];
const PHONE_RE = /(?:\+?972[\s-]?|0)(?:\d[\s-]?){8,9}(?!\d)/;

function keywordRe(word, exact) {
  return new RegExp(`(^|[^${HEB}])[ושבלמכה]{0,3}${escapeRe(word)}${exact ? `(?![${HEB}])` : ''}`);
}

export function suggestTopic(rawText) {
  const text = normalize(rawText);
  let best = null;
  for (const topic of TOPIC_ORDER) {
    let score = 0;
    let reason = '';
    let reasonWeight = 0;
    for (const [word, weight, exact] of KEYWORDS[topic]) {
      if (keywordRe(word, exact).test(text)) {
        score += weight;
        if (weight > reasonWeight) {
          reason = word;
          reasonWeight = weight;
        }
      }
    }
    if (topic === 'contacts' && PHONE_RE.test(text)) {
      score += 5;
      if (!reason) reason = 'מספר טלפון';
    }
    if (score > 0 && (!best || score > best.score)) best = { topic, score, reason };
  }
  return best;
}

// ---------- מספרים במילים ----------
const UNITS = {
  אחד: 1, אחת: 1, ראשון: 1, שניים: 2, שתיים: 2, שנים: 2, שתים: 2, שני: 2, שתי: 2,
  שלושה: 3, שלוש: 3, ארבעה: 4, ארבע: 4, חמישה: 5, חמש: 5, שישה: 6, שש: 6,
  שבעה: 7, שבע: 7, שמונה: 8, תשעה: 9, תשע: 9, עשרה: 10, עשר: 10,
};
const TENS = { עשרים: 20, שלושים: 30 };
const byLen = (a, b) => b.length - a.length;
const UNITS_RE = Object.keys(UNITS).sort(byLen).join('|');
const TENS_RE = Object.keys(TENS).join('|');
const WORDNUM = `(?:(?:${TENS_RE})(?:\\s+ו(?:${UNITS_RE}))?|(?:${UNITS_RE})(?:\\s+(?:עשרה|עשר))?)`;
const NUM = (name) => `(?<${name}>\\d{1,2}|${WORDNUM})`;

export function parseNum(s) {
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  const t = s.trim().split(/\s+/);
  if (t[0] in TENS) return TENS[t[0]] + (t[1] ? UNITS[t[1].replace(/^ו/, '')] || 0 : 0);
  if (t[1] === 'עשר' || t[1] === 'עשרה') return 10 + (UNITS[t[0]] || 0);
  return UNITS[t[0]] || NaN;
}

// ---------- תאריכים ----------
const MONTHS = {
  ינואר: 0, פברואר: 1, מרץ: 2, מרס: 2, אפריל: 3, מאי: 4, יוני: 5, יולי: 6,
  אוגוסט: 7, ספטמבר: 8, אוקטובר: 9, נובמבר: 10, דצמבר: 11,
};
const MONTHS_RE = Object.keys(MONTHS).join('|');
const WEEKDAYS = {
  ראשון: 0, שני: 1, שלישי: 2, רביעי: 3, חמישי: 4, שישי: 5, שבת: 6,
  "א'": 0, "ב'": 1, "ג'": 2, "ד'": 3, "ה'": 4, "ו'": 5,
};
const WD_NAMES = 'ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת';

function find(text, pattern) {
  const m = new RegExp(B + pattern).exec(text);
  if (!m) return null;
  const lead = m[1].length;
  return { index: m.index + lead, length: m[0].length - lead, g: m.groups || {}, text: m[0].slice(lead) };
}

function validDate(y, m, d) {
  const dt = new Date(y, m, d);
  return dt.getFullYear() === y && dt.getMonth() === m && dt.getDate() === d ? dt : null;
}

function addMonths(d, n) {
  const target = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  return new Date(target.getFullYear(), target.getMonth(), Math.min(d.getDate(), last));
}

// מחזיר { iso, phrase, spans } או null
export function extractDate(rawText, now = new Date()) {
  const text = normalize(rawText);
  const today = startOfDay(now);
  const done = (date, ...hits) => ({
    iso: toISO(date),
    phrase: hits.map((h) => h.text.trim()).join(' '),
    spans: hits.map((h) => ({ index: h.index, length: h.length })),
  });
  let r;

  // 15 בינואר / ב-15 לינואר / חמישה עשר בינואר 2027
  r = find(text, `(?:עד\\s+)?(?:ה|ב|ל)?-?\\s*${NUM('n')}\\s+(?:ב|ל)?-?\\s*(?<mon>${MONTHS_RE})${E}(?:\\s+(?<y>\\d{4})${E})?`);
  if (r) {
    const day = parseNum(r.g.n);
    const mon = MONTHS[r.g.mon];
    let dt = validDate(r.g.y ? parseInt(r.g.y, 10) : today.getFullYear(), mon, day);
    if (dt && !r.g.y && dt < today) dt = validDate(today.getFullYear() + 1, mon, day);
    if (dt) return done(dt, r);
  }

  // 15.1 / 15/1/27 / 15.1.2027
  r = find(text, `(?:עד\\s+)?(?:ה|ב|ל)?-?\\s*(?<d>\\d{1,2})[./](?<m>\\d{1,2})(?:[./](?<y>\\d{4}|\\d{2}))?(?![\\d.:/])`);
  if (r) {
    const day = parseInt(r.g.d, 10);
    const mon = parseInt(r.g.m, 10) - 1;
    let year = r.g.y ? parseInt(r.g.y, 10) : today.getFullYear();
    if (year < 100) year += 2000;
    let dt = validDate(year, mon, day);
    if (dt && !r.g.y && dt < today) dt = validDate(year + 1, mon, day);
    if (dt) return done(dt, r);
  }

  // ב-15 לחודש
  r = find(text, `(?:עד\\s+)?(?:ה|ב|ל)?-?\\s*${NUM('n')}\\s+(?:ל|ב)חודש${E}`);
  if (r) {
    const day = parseNum(r.g.n);
    let dt = validDate(today.getFullYear(), today.getMonth(), day);
    if (!dt || dt < today) {
      const nm = new Date(today.getFullYear(), today.getMonth() + 1, 1);
      dt = validDate(nm.getFullYear(), nm.getMonth(), day);
    }
    if (dt) return done(dt, r);
  }

  // בעוד שבועיים / עוד 3 ימים / תוך חודש
  r = find(text, `(?:ב?עוד|ב?תוך)\\s+(?:(?<unit1>שבועיים|חודשיים|יומיים|שבוע|חודש|יום)|${NUM('n')}\\s+(?<unit2>ימים|יום|שבועות|חודשים))${E}`);
  if (r) {
    let dt = null;
    if (r.g.unit1) {
      const u = r.g.unit1;
      dt = u === 'שבועיים' ? addDays(today, 14)
        : u === 'שבוע' ? addDays(today, 7)
        : u === 'יומיים' ? addDays(today, 2)
        : u === 'יום' ? addDays(today, 1)
        : u === 'חודשיים' ? addMonths(today, 2)
        : addMonths(today, 1);
    } else {
      const n = parseNum(r.g.n);
      if (Number.isFinite(n)) {
        const u = r.g.unit2;
        dt = u === 'שבועות' ? addDays(today, 7 * n) : u === 'חודשים' ? addMonths(today, n) : addDays(today, n);
      }
    }
    if (dt) return done(dt, r);
  }

  // מחרתיים / מחר / היום
  r = find(text, `(?:עד\\s+|עוד\\s+)?[למ]?(?<w>מחרתיים|מחר|היום)${E}`);
  if (r) {
    const add = r.g.w === 'מחרתיים' ? 2 : r.g.w === 'מחר' ? 1 : 0;
    return done(addDays(today, add), r);
  }

  const weekday = find(text, `(?:עד\\s+)?(?:(?:ב|ל)?יום\\s+(?<wd1>${WD_NAMES}|[א-ו]')|ב(?<wd2>${WD_NAMES}))${E}(?:\\s+(?:הבא|הקרוב)${E})?`);
  const nextWeek = find(text, `(?:עד\\s+)?ב?שבוע\\s+(?:הבא|שבא)${E}`);
  const sundayNext = addDays(today, 7 - today.getDay());

  if (weekday) {
    const wd = WEEKDAYS[weekday.g.wd1 || weekday.g.wd2];
    if (nextWeek) return done(addDays(sundayNext, wd), weekday, nextWeek);
    const diff = (wd - today.getDay() + 7) % 7 || 7; // תמיד בעתיד
    return done(addDays(today, diff), weekday);
  }
  if (nextWeek) return done(sundayNext, nextWeek);

  r = find(text, `(?:עד\\s+)?ב?חודש\\s+(?:הבא|שבא)${E}`);
  if (r) return done(new Date(today.getFullYear(), today.getMonth() + 1, 1), r);

  r = find(text, `(?:עד\\s+)?(?:ב|ל)?סוף\\s+(?<u>השבוע|החודש)${E}`);
  if (r) {
    if (r.g.u === 'השבוע') return done(addDays(today, (5 - today.getDay() + 7) % 7), r);
    return done(new Date(today.getFullYear(), today.getMonth() + 1, 0), r);
  }

  return null;
}

// ---------- שעה (לתזכורת) ----------
const DAYPART = 'בבוקר|בצהריים|אחר הצהריים|אחרי הצהריים|אחה"צ|בערב|בלילה';

// בלי ציון חלק היום, שעות 1–6 מתפרשות כאחר הצהריים ("בשעה 4" = 16:00)
function to24(h, part) {
  if (!Number.isFinite(h) || h < 0 || h > 23) return NaN;
  if (!part) return h >= 1 && h <= 6 ? h + 12 : h;
  if (part === 'בבוקר') return h;
  if (part === 'בצהריים') return h < 6 ? h + 12 : h;
  if (part === 'בלילה') return h >= 6 && h < 12 ? h + 12 : h;
  return h < 12 ? h + 12 : h; // אחר הצהריים / בערב
}

// מחזיר { hh, mm, phrase, spans } לשעה ביום, או { at: Date, phrase, spans } ל"בעוד שעה"
export function extractTime(rawText, now = new Date()) {
  const text = normalize(rawText);
  const hit = (r, rest) => ({ phrase: r.text.trim(), spans: [{ index: r.index, length: r.length }], ...rest });
  let r;

  // בעוד שעה / בעוד חצי שעה / בעוד 3 שעות / בעוד 20 דקות
  r = find(text, `ב?עוד\\s+(?:(?<fixed>חצי שעה|רבע שעה|שעתיים|שעה)|${NUM('n')}\\s+(?<unit>שעות|דקות))${E}`);
  if (r) {
    let minutes;
    if (r.g.fixed) minutes = { 'חצי שעה': 30, 'רבע שעה': 15, 'שעתיים': 120, 'שעה': 60 }[r.g.fixed];
    else minutes = parseNum(r.g.n) * (r.g.unit === 'שעות' ? 60 : 1);
    if (Number.isFinite(minutes)) return hit(r, { at: new Date(now.getTime() + minutes * 60000) });
  }

  // 16:30 / בשעה 16:30 / ב-8:15 בבוקר
  r = find(text, `(?:בשעה\\s+|ב-?\\s*)?(?<h>\\d{1,2}):(?<m>\\d{2})(?!\\d)(?:\\s+(?<part>${DAYPART})${E})?`);
  if (r) {
    const hh = to24(parseInt(r.g.h, 10), r.g.part);
    const mm = parseInt(r.g.m, 10);
    if (Number.isFinite(hh) && mm <= 59) return hit(r, { hh, mm });
  }

  // בשעה 4 / בשעה ארבע וחצי / בשעה 8 בבוקר
  r = find(text, `בשעה\\s+${NUM('h')}${E}(?:\\s+(?<frac>וחצי|ורבע)${E})?(?:\\s+(?<part>${DAYPART})${E})?`)
    // ב-5 בערב / בארבע וחצי / בשבע בבוקר
    || find(text, `ב-?\\s*${NUM('h')}${E}\\s+(?<frac>וחצי|ורבע)${E}(?:\\s+(?<part>${DAYPART})${E})?`)
    || find(text, `ב-?\\s*${NUM('h')}${E}\\s+(?<part>${DAYPART})${E}`);
  // "בשני בבוקר" הוא יום שני, לא השעה שתיים
  if (r && !['ראשון', 'שני'].includes(r.g.h)) {
    const hh = to24(parseNum(r.g.h), r.g.part);
    const mm = r.g.frac === 'וחצי' ? 30 : r.g.frac === 'ורבע' ? 15 : 0;
    if (Number.isFinite(hh)) return hit(r, { hh, mm });
  }

  return null;
}

// ---------- ניקוי וכותרת ----------
function stripSpans(text, spans) {
  let out = text;
  for (const s of [...spans].sort((a, b) => b.index - a.index)) {
    out = out.slice(0, s.index) + ' ' + out.slice(s.index + s.length);
  }
  return out;
}

function clean(s) {
  return s
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.])/g, '$1')
    .replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '')
    .trim();
}

const LEAD_FILLER = /^(?:תזכירי? לי|תזכורת|להזכיר לי|תוסיפי?|תרשו?מי?|לרשום|צריך לזכור|לזכור)[\s,:]+(?:את\s+)?/;
const TITLE_MAX = 60;

function shorten(s) {
  if (s.length <= TITLE_MAX) return s;
  const cut = s.slice(0, TITLE_MAX);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > 20 ? cut.slice(0, lastSpace) : cut).replace(/[\s,.:;-]+$/, '') + '…';
}

// ---------- איש קשר ----------
const ROLES = [
  'קלינאית תקשורת', 'מרפאה בעיסוק', 'רופאת ילדים', 'רופא ילדים', 'רופאת שיניים', 'רופא שיניים',
  'פיזיותרפיסטית', 'פיזיותרפיסט', 'פסיכולוגית', 'פסיכולוג', 'קלינאית', 'מחנכת', 'מחנך', 'גננת',
  'סייעת', 'יועצת', 'מנהלת', 'מנהל', 'מזכירה', 'מדריכה', 'מדריך', 'מטפלת', 'מטפל', 'מאמנת', 'מאמן',
  'רופאה', 'רופא', 'אחות', 'מורה',
];

export function formatPhone(raw) {
  let digits = String(raw || '').replace(/\D/g, '');
  if (digits.startsWith('972')) digits = '0' + digits.slice(3);
  if (digits.length === 10) return `${digits.slice(0, 3)}-${digits.slice(3)}`;
  if (digits.length === 9) return `${digits.slice(0, 2)}-${digits.slice(2)}`;
  return digits;
}

function parseContact(text) {
  const extra = {};
  let rest = text;
  const phone = PHONE_RE.exec(rest);
  if (phone) {
    extra.phone = formatPhone(phone[0]);
    rest = rest.slice(0, phone.index) + ' ' + rest.slice(phone.index + phone[0].length);
  }
  rest = rest.replace(/(?:איש קשר|אשת קשר|מספר הטלפון|מספר טלפון|הטלפון|המספר|הנייד|טלפון|נייד)(?:\s+של)?/g, ' ');
  for (const role of ROLES) {
    const m = new RegExp(`(^|[^${HEB}])ה?${role}(?![${HEB}])`).exec(rest);
    if (m) {
      extra.role = role;
      const start = m.index + m[1].length;
      rest = rest.slice(0, start) + ' ' + rest.slice(m.index + m[0].length);
      break;
    }
  }
  const name = clean(rest.replace(/(^|\s)(?:של|זה|זאת|הוא|היא|חדש|חדשה|להוסיף|תוסיף|שמור|לשמור)(?=\s|$)/g, ' '));
  if (name) extra.name = name;
  return extra;
}

// ---------- הפונקציה הראשית ----------
export function parseUtterance(raw, now = new Date()) {
  const text = normalize(raw);
  if (!text) return null;

  const topicRes = suggestTopic(text);
  const dateRes = extractDate(text, now);
  const result = {
    transcript: text,
    topic: topicRes ? topicRes.topic : '',
    topicReason: topicRes ? topicRes.reason : '',
    dueDate: dateRes ? dateRes.iso : '',
    datePhrase: dateRes ? dateRes.phrase : '',
    remindAt: '',
    timePhrase: '',
    title: '',
    details: '',
    nextStep: '',
    extra: {},
  };

  if (result.topic === 'contacts') {
    result.extra = parseContact(text);
    result.title = result.extra.name || result.extra.role || '';
    result.dueDate = '';
    result.datePhrase = '';
    return result;
  }

  // שעה שנאמרה הופכת לתזכורת: בתאריך שזוהה, ואם לא נאמר תאריך – בפעם הקרובה שהשעה הזו מגיעה
  const timeRes = extractTime(text, now);
  if (timeRes) {
    if (timeRes.at) {
      result.remindAt = toRemind(timeRes.at, timeRes.at.getHours(), timeRes.at.getMinutes());
    } else {
      let day = dateRes ? fromISO(dateRes.iso) : startOfDay(now);
      if (!dateRes && new Date(day.getFullYear(), day.getMonth(), day.getDate(), timeRes.hh, timeRes.mm) <= now) {
        day = addDays(day, 1);
      }
      result.remindAt = toRemind(day, timeRes.hh, timeRes.mm);
    }
    result.timePhrase = timeRes.phrase;
  }

  const spans = [...(dateRes ? dateRes.spans : []), ...(timeRes ? timeRes.spans : [])];
  let body = clean(spans.length ? stripSpans(text, spans) : text);
  body = body.replace(LEAD_FILLER, '').replace(/^שצריך\s/, 'צריך ');

  const ns = /(?:^|\s)ו?הצעד הבא(?:\s+(?:הוא|זה|יהיה))?\s*[:,-]?\s+(.+)$/.exec(body);
  if (ns) {
    result.nextStep = clean(ns[1]);
    body = clean(body.slice(0, ns.index));
  }

  body = clean(body) || result.nextStep || text;
  result.title = shorten(body);
  if (result.title !== body) result.details = text;
  return result;
}
