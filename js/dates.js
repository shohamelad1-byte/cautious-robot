// עזרי תאריכים. תאריך יעד נשמר כמחרוזת YYYY-MM-DD בזמן מקומי.

export function toISO(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function fromISO(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function startOfDay(d = new Date()) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function addDays(d, n) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

export function todayISO(now = new Date()) {
  return toISO(startOfDay(now));
}

// מספר הימים מהיום עד התאריך (שלילי = עבר)
export function daysFromToday(iso, now = new Date()) {
  const ms = fromISO(iso) - startOfDay(now);
  return Math.round(ms / 86400000);
}

const WEEKDAYS_SHORT = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'שבת'];

export function formatDate(iso) {
  const d = fromISO(iso);
  const wd = WEEKDAYS_SHORT[d.getDay()];
  const base = `${d.getDate()}.${d.getMonth() + 1}`;
  const thisYear = new Date().getFullYear();
  const withYear = d.getFullYear() === thisYear ? base : `${base}.${d.getFullYear()}`;
  return `${wd === 'שבת' ? 'שבת' : 'יום ' + wd} ${withYear}`;
}

// תיאור קצר של תאריך יעד ביחס להיום
export function describeDue(iso, now = new Date()) {
  const n = daysFromToday(iso, now);
  if (n === 0) return 'היום';
  if (n === 1) return 'מחר';
  if (n === -1) return 'אתמול · באיחור של יום';
  if (n === -2) return 'באיחור של יומיים';
  if (n < 0) return `באיחור של ${-n} ימים`;
  return formatDate(iso);
}

export function formatDateTime(ts) {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()} ${hh}:${mm}`;
}

export function daysSince(ts, now = Date.now()) {
  return Math.floor((now - ts) / 86400000);
}

// ---------- תזכורת: תאריך ושעה מקומיים, בפורמט YYYY-MM-DDTHH:MM ----------
export function toRemind(date, hh, mm) {
  return `${toISO(date)}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function remindToDate(s) {
  const [y, m, d] = s.slice(0, 10).split('-').map(Number);
  const [hh, mm] = s.slice(11, 16).split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm);
}

export function remindIsDue(s, now = new Date()) {
  return !!s && remindToDate(s) <= now;
}

export function describeRemind(s, now = new Date()) {
  const iso = s.slice(0, 10);
  const n = daysFromToday(iso, now);
  const day = n === 0 ? 'היום' : n === 1 ? 'מחר' : n === -1 ? 'אתמול' : formatDate(iso);
  return `${day} ${s.slice(11, 16)}`;
}
