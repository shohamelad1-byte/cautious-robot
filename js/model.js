// הגדרות הנתונים: נושאים, סטטוסים ושדות נוספים לכל נושא.

export const TOPICS = [
  { id: 'health', name: 'בריאות', icon: '🩺' },
  { id: 'therapy', name: 'טיפולים', icon: '💬' },
  { id: 'school', name: 'בית ספר', icon: '🎒' },
  { id: 'activities', name: 'פעילויות וחוגים', icon: '⚽' },
  { id: 'wishes', name: 'דברים שאני רוצה שיקרו', icon: '⭐' },
  { id: 'contacts', name: 'אנשי קשר', icon: '📞' },
];

export const STATUSES = [
  { id: 'new', name: 'עוד לא התחיל' },
  { id: 'progress', name: 'בתהליך' },
  { id: 'waiting', name: 'מחכה למישהו' },
  { id: 'done', name: 'נסגר' },
];

// type: text | date | tel
export const EXTRA_FIELDS = {
  therapy: [
    { key: 'who', label: 'אצל מי', type: 'text' },
    { key: 'dayTime', label: 'יום ושעה', type: 'text', placeholder: 'למשל: יום ג׳ ב־16:30' },
    { key: 'goal', label: 'מטרת הטיפול', type: 'text' },
    { key: 'nextUpdate', label: 'שיחת עדכון הבאה', type: 'date' },
  ],
  health: [
    { key: 'who', label: 'אצל מי', type: 'text' },
    { key: 'lastTime', label: 'פעם אחרונה', type: 'date' },
    { key: 'nextTime', label: 'הפעם הבאה', type: 'date' },
  ],
  contacts: [
    { key: 'name', label: 'שם', type: 'text' },
    { key: 'role', label: 'תפקיד', type: 'text', placeholder: 'למשל: מחנכת, רופא ילדים' },
    { key: 'phone', label: 'טלפון', type: 'tel' },
  ],
};

export const STALE_DAYS = 14;

export function topicById(id) {
  return TOPICS.find((t) => t.id === id);
}

export function statusById(id) {
  return STATUSES.find((s) => s.id === id);
}

export function isContact(item) {
  return item.topic === 'contacts';
}

// "פתוח" = פריט מעקב (לא איש קשר) שעוד לא נסגר
export function isOpen(item) {
  return !isContact(item) && item.status !== 'done';
}

export function newId() {
  if (globalThis.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

export function blankItem(topic = '') {
  const now = Date.now();
  return {
    id: newId(),
    topic,
    title: '',
    details: '',
    nextStep: '',
    dueDate: '',
    remindAt: '', // תזכורת: YYYY-MM-DDTHH:MM, או ריק
    status: 'new',
    extra: {},
    createdAt: now,
    updatedAt: now,
    closedAt: null,
  };
}

// בדיקה וניקוי של פריט שמגיע מקובץ גיבוי
export function sanitizeItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!TOPICS.some((t) => t.id === raw.topic)) return null;
  const str = (v) => (typeof v === 'string' ? v : '');
  const num = (v, fallback) => (Number.isFinite(v) ? v : fallback);
  const now = Date.now();
  const extra = {};
  for (const f of EXTRA_FIELDS[raw.topic] || []) {
    const v = raw.extra && raw.extra[f.key];
    if (typeof v === 'string' && v) extra[f.key] = v;
  }
  const due = str(raw.dueDate);
  const remind = str(raw.remindAt).slice(0, 16);
  return {
    id: str(raw.id) || newId(),
    topic: raw.topic,
    title: str(raw.title),
    details: str(raw.details),
    nextStep: str(raw.nextStep),
    dueDate: /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : '',
    remindAt: raw.topic !== 'contacts' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(remind) ? remind : '',
    status: STATUSES.some((s) => s.id === raw.status) ? raw.status : 'new',
    extra,
    createdAt: num(raw.createdAt, now),
    updatedAt: num(raw.updatedAt, now),
    closedAt: Number.isFinite(raw.closedAt) ? raw.closedAt : null,
  };
}
