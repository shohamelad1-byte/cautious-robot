import * as store from './store.js';
import {
  TOPICS, STATUSES, EXTRA_FIELDS, STALE_DAYS,
  topicById, statusById, isContact, isOpen, blankItem, sanitizeItem,
} from './model.js';
import {
  toISO, addDays, startOfDay, todayISO, daysFromToday, describeDue,
  formatDate, formatDateTime, daysSince,
  toRemind, remindToDate, remindIsDue, describeRemind,
} from './dates.js';
import { parseUtterance, formatPhone } from './parse.js';
import { speechSupported, startDictation, errorMessage } from './speech.js';

const APP_VERSION = '1.1.0';
const HOME_LIMIT = 6;

const state = {
  items: [],
  navCount: 0,
  homeQuery: '',
  homeExpanded: false,
  topicFilter: {}, // topicId -> status filter
  topicQuery: {},
  voiceDraft: null, // תוצאת ניתוח הדיבור, מחכה לכרטיס האישור
  form: null, // הטופס הפתוח כרגע
};

const view = document.getElementById('view');
const overlayRoot = document.getElementById('overlay-root');
const toastRoot = document.getElementById('toast-root');

// ---------- עזרי DOM ----------
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false || c === '') continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

const ICONS = {
  back: '<path d="M9 5l7 7-7 7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  phone: '<path d="M6.5 3.5h3l1.5 4-2 1.5a12 12 0 0 0 6 6l1.5-2 4 1.5v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.5 5.7a2 2 0 0 1 2-2.2z"/>',
};

function icon(name) {
  const t = document.createElement('template');
  t.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
  return t.content.firstChild;
}

// כמו replaceChildren, אבל מדלג על ערכים ריקים (null / false)
function setChildren(el, ...nodes) {
  el.replaceChildren(...nodes.flat(Infinity).filter(Boolean));
}

function mount(...nodes) {
  setChildren(view, ...nodes);
}

// ---------- נתונים ----------
function getItem(id) {
  return state.items.find((i) => i.id === id);
}

async function persist(item) {
  const idx = state.items.findIndex((i) => i.id === item.id);
  if (idx >= 0) state.items[idx] = item;
  else state.items.push(item);
  await store.put(item);
  updateBadge();
}

async function saveItem(item) {
  item.updatedAt = Date.now();
  await persist(item);
  store.requestPersistence();
}

async function setStatus(id, status) {
  const item = getItem(id);
  if (!item) return;
  item.status = status;
  item.closedAt = status === 'done' ? Date.now() : null;
  await saveItem(item);
}

async function closeItem(id) {
  const item = getItem(id);
  if (!item) return;
  const prev = { status: item.status, updatedAt: item.updatedAt };
  await setStatus(id, 'done');
  render();
  toast(`נסגר: ${item.title}`, {
    actionText: 'ביטול',
    onAction: async () => {
      item.status = prev.status;
      item.closedAt = null;
      item.updatedAt = prev.updatedAt;
      await persist(item);
      render();
    },
  });
}

async function reopenItem(id) {
  const item = getItem(id);
  if (item && remindIsDue(item.remindAt)) item.remindAt = ''; // תזכורת ישנה לא קופצת מחדש
  await setStatus(id, 'progress');
  render();
  toast('הפריט נפתח מחדש');
}

function overdue(item) {
  return isOpen(item) && !!item.dueDate && daysFromToday(item.dueDate) < 0;
}

function stale(item) {
  return isOpen(item) && daysSince(item.updatedAt) >= STALE_DAYS;
}

// תזכורת שהגיע זמנה, בפריט שעוד פתוח
function reminding(item) {
  return isOpen(item) && remindIsDue(item.remindAt);
}

// פריט בלי תאריך יעד אבל עם תזכורת ממוין לפי יום התזכורת
function sortDate(item) {
  return item.dueDate || (item.remindAt ? item.remindAt.slice(0, 10) : '');
}

function byDue(a, b) {
  const da = sortDate(a);
  const db = sortDate(b);
  if (da && db) {
    if (da !== db) return da < db ? -1 : 1;
    return a.createdAt - b.createdAt;
  }
  if (da) return -1;
  if (db) return 1;
  return b.createdAt - a.createdAt;
}

// תזכורות שהגיע זמנן קודם, ואחריהן לפי תאריך יעד
function byUrgency(a, b) {
  return (reminding(b) - reminding(a)) || byDue(a, b);
}

async function dismissReminder(item) {
  item.remindAt = '';
  await saveItem(item);
  render();
  toast('התזכורת הוסרה');
}

async function snoozeReminder(item, when) {
  const now = new Date();
  if (when === 'hour') {
    const at = new Date(now.getTime() + 3600000);
    item.remindAt = toRemind(at, at.getHours(), at.getMinutes());
  } else {
    const old = remindToDate(item.remindAt);
    item.remindAt = toRemind(addDays(startOfDay(now), 1), old.getHours(), old.getMinutes());
  }
  await saveItem(item);
  render();
  toast(`תזכורת חדשה: ${describeRemind(item.remindAt)}`);
}

function matches(item, query) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const topic = topicById(item.topic);
  const hay = [item.title, item.details, item.nextStep, topic ? topic.name : '', ...Object.values(item.extra || {})]
    .join(' ')
    .toLowerCase();
  return q.split(/\s+/).every((word) => hay.includes(word));
}

function updateBadge() {
  const n = state.items.filter((i) => overdue(i) || reminding(i)).length;
  const badge = document.getElementById('review-badge');
  badge.hidden = n === 0;
  badge.textContent = String(n);
}

// ---------- הודעות ודיאלוגים ----------
let toastTimer = null;

function toast(message, { actionText, onAction } = {}) {
  clearTimeout(toastTimer);
  const close = () => toastRoot.replaceChildren();
  const el = h('div', { class: 'toast', role: 'status' }, h('span', null, message));
  if (actionText) {
    el.append(h('button', { type: 'button', onclick: () => { close(); onAction(); } }, actionText));
  }
  toastRoot.replaceChildren(el);
  toastTimer = setTimeout(close, actionText ? 6000 : 3000);
}

function confirmDialog({ title, body, okText, cancelText = 'ביטול', danger = false }) {
  return new Promise((resolve) => {
    const done = (answer) => {
      backdrop.remove();
      resolve(answer);
    };
    const backdrop = h('div', { class: 'backdrop center', onclick: (e) => { if (e.target === backdrop) done(false); } },
      h('div', { class: 'dialog', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': title },
        h('h2', null, title),
        h('p', null, body),
        h('div', { class: 'dialog-actions' },
          h('button', { type: 'button', class: 'btn', onclick: () => done(false) }, cancelText),
          h('button', { type: 'button', class: `btn ${danger ? 'danger solid' : 'primary'}`, onclick: () => done(true) }, okText),
        ),
      ),
    );
    overlayRoot.append(backdrop);
  });
}

// ---------- רכיבים משותפים ----------
function statusTag(item) {
  const s = statusById(item.status);
  return h('span', { class: `tag st-${item.status}` }, s ? s.name : '');
}

function dueLabel(item) {
  if (!item.dueDate) return null;
  if (item.status === 'done') return h('span', { class: 'due' }, formatDate(item.dueDate));
  const n = daysFromToday(item.dueDate);
  const cls = n < 0 ? 'due overdue' : n === 0 ? 'due today' : 'due';
  return h('span', { class: cls }, describeDue(item.dueDate));
}

function extraSummary(item) {
  const e = item.extra || {};
  const parts = [];
  if (e.who) parts.push(`אצל ${e.who}`);
  if (item.topic === 'therapy') {
    if (e.dayTime) parts.push(e.dayTime);
    if (e.nextUpdate) parts.push(`שיחת עדכון: ${formatDate(e.nextUpdate)}`);
  }
  if (item.topic === 'health' && e.nextTime) parts.push(`הפעם הבאה: ${formatDate(e.nextTime)}`);
  return parts.join(' · ');
}

function remindTag(item) {
  if (!item.remindAt || item.status === 'done') return null;
  const due = remindIsDue(item.remindAt);
  return h('span', { class: `tag remind${due ? ' due' : ''}` }, `🔔 ${due ? 'תזכורת: ' : ''}${describeRemind(item.remindAt)}`);
}

function itemRow(item, { showTopic = false, actions = null } = {}) {
  const done = item.status === 'done';
  const topic = topicById(item.topic);
  const extra = extraSummary(item);
  const ringing = reminding(item);
  // תזכורת שהגיע זמנה מקבלת כפתורים משלה, אלא אם המסך ביקש כפתורים אחרים
  if (ringing && !actions) {
    actions = [
      h('button', { type: 'button', class: 'mini-btn', onclick: () => dismissReminder(item) }, 'ראיתי'),
      h('button', { type: 'button', class: 'mini-btn', onclick: () => snoozeReminder(item, 'hour') }, 'בעוד שעה'),
      h('button', { type: 'button', class: 'mini-btn', onclick: () => snoozeReminder(item, 'tomorrow') }, 'מחר'),
    ];
  }
  const row = h('div', { class: `item${overdue(item) ? ' overdue' : ''}${ringing ? ' ringing' : ''}${done ? ' done' : ''}${actions ? ' with-actions' : ''}` },
    h('button', {
      type: 'button',
      class: 'check',
      'aria-label': done ? `פתח מחדש: ${item.title}` : `סגור: ${item.title}`,
      onclick: () => (done ? reopenItem(item.id) : closeItem(item.id)),
    }, h('i', null, icon('check'))),
    h('a', { class: 'item-body', href: `#/edit/${item.id}` },
      h('div', { class: 'item-title' }, item.title || '(ללא כותרת)'),
      h('div', { class: 'item-meta' },
        showTopic && topic ? h('span', { class: 'tag' }, `${topic.icon} ${topic.name}`) : null,
        statusTag(item),
        dueLabel(item),
        remindTag(item),
      ),
      item.nextStep ? h('div', { class: 'item-next' }, h('b', null, 'הצעד הבא: '), item.nextStep) : null,
      extra ? h('div', { class: 'item-extra' }, extra) : null,
    ),
  );
  if (actions) row.append(h('div', { class: 'item-actions' }, actions));
  return row;
}

function contactRow(item) {
  const e = item.extra || {};
  const tel = (e.phone || '').replace(/[^\d+]/g, '');
  return h('div', { class: 'contact' },
    h('a', { class: 'item-body', href: `#/edit/${item.id}` },
      h('div', { class: 'item-title' }, e.name || item.title || '(ללא שם)'),
      e.role ? h('div', { class: 'contact-role' }, e.role) : null,
      e.phone ? h('div', { class: 'contact-phone' }, e.phone) : null,
    ),
    tel ? h('a', { class: 'call-btn', href: `tel:${tel}`, 'aria-label': `חיוג אל ${e.name || item.title}` }, icon('phone'), 'חיוג') : null,
  );
}

function anyRow(item, opts) {
  return isContact(item) ? contactRow(item) : itemRow(item, opts);
}

function searchBox(value, placeholder, onInput) {
  return h('div', { class: 'search' },
    icon('search'),
    h('input', {
      type: 'search',
      value,
      placeholder,
      'aria-label': placeholder,
      autocomplete: 'off',
      enterkeyhint: 'search',
      oninput: (e) => onInput(e.target.value),
    }),
  );
}

function pageHeader(title, { backHref, action } = {}) {
  const back = h('button', {
    type: 'button',
    class: 'back-btn',
    'aria-label': 'חזרה',
    onclick: () => goBack(backHref || '#/'),
  }, icon('back'));
  return h('header', { class: 'page-header' }, back, h('h1', null, title), action || null);
}

function goBack(fallback = '#/') {
  if (state.navCount > 0) history.back();
  else location.hash = fallback;
}

// ---------- מסך הבית ----------
function renderHome() {
  const today = new Intl.DateTimeFormat('he-IL', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
  const content = h('div');

  const draw = () => {
    const q = state.homeQuery.trim();
    if (q) {
      const found = state.items.filter((i) => matches(i, q)).sort((a, b) => {
        const rank = (i) => (isContact(i) ? 1 : i.status === 'done' ? 2 : 0);
        return rank(a) - rank(b) || byDue(a, b);
      });
      setChildren(content, 
        h('h2', { class: 'section-title' }, 'תוצאות חיפוש', h('span', { class: 'count' }, found.length)),
        found.length
          ? h('div', { class: 'list' }, found.map((i) => anyRow(i, { showTopic: true })))
          : h('div', { class: 'empty' }, h('strong', null, 'לא נמצא כלום'), 'נסה מילה אחרת.'),
      );
      return;
    }

    const open = state.items.filter(isOpen).sort(byUrgency);
    const late = open.filter(overdue).length;
    const ringing = open.filter(reminding).length;
    const shown = state.homeExpanded ? open : open.slice(0, HOME_LIMIT);
    const openSection = [
      h('h2', { class: 'section-title' }, 'מה פתוח עכשיו',
        h('span', { class: 'count' }, open.length),
        late ? h('span', { class: 'count alert' }, `${late} באיחור`) : null,
        ringing ? h('span', { class: 'count remind' }, `🔔 ${ringing}`) : null,
      ),
    ];
    if (!open.length) {
      openSection.push(state.items.length
        ? h('div', { class: 'empty' }, h('strong', null, 'אין פריטים פתוחים'), 'הכול סגור. כל הכבוד.')
        : h('div', { class: 'empty' },
          h('strong', null, 'עוד אין כאן כלום'),
          'לחץ על המיקרופון הכחול למטה ואמור למשל:',
          h('span', { class: 'example' }, '"לקבוע תור לרופא שיניים ביום שלישי"'),
        ));
    } else {
      openSection.push(h('div', { class: 'list', id: 'open-list' }, shown.map((i) => itemRow(i, { showTopic: true }))));
      if (open.length > HOME_LIMIT) {
        openSection.push(h('button', {
          type: 'button',
          class: 'more-btn',
          onclick: () => { state.homeExpanded = !state.homeExpanded; draw(); },
        }, state.homeExpanded ? 'הצג פחות' : `הצג את כל ${open.length} הפריטים`));
      }
    }

    const cards = TOPICS.map((t) => {
      const mine = state.items.filter((i) => i.topic === t.id);
      let count;
      if (t.id === 'contacts') {
        count = mine.length ? [h('b', null, mine.length), mine.length === 1 ? ' איש קשר' : ' אנשי קשר'] : 'עוד אין אנשי קשר';
      } else {
        const openCount = mine.filter(isOpen).length;
        const lateCount = mine.filter(overdue).length;
        count = openCount
          ? [h('b', null, openCount), openCount === 1 ? ' פתוח' : ' פתוחים', lateCount ? h('span', { class: 'late' }, ` · ${lateCount} באיחור`) : null]
          : 'אין פתוחים';
      }
      return h('a', { class: `topic-card t-${t.id}`, href: `#/topic/${t.id}` },
        h('span', { class: 'topic-icon', 'aria-hidden': 'true' }, t.icon),
        h('span', { class: 'topic-name' }, t.name),
        h('span', { class: 'topic-count' }, count),
      );
    });

    setChildren(content, 
      ...openSection,
      h('h2', { class: 'section-title' }, 'נושאים'),
      h('div', { class: 'topics' }, cards),
    );
  };

  draw();
  mount(
    h('header', { class: 'app-header' },
      h('div', null, h('h1', null, 'עמיחי'), h('p', { class: 'sub' }, 'מרכז מעקב')),
      h('div', { class: 'today' }, today),
    ),
    searchBox(state.homeQuery, 'חיפוש בכל הנושאים', (v) => { state.homeQuery = v; draw(); }),
    content,
  );
}

// ---------- מסך נושא ----------
const FILTERS = [
  { id: 'open', name: 'פתוחים' },
  ...STATUSES,
  { id: 'all', name: 'הכול' },
];

function renderTopic(topicId) {
  const topic = topicById(topicId);
  if (!topic) return renderHome();
  const contacts = topicId === 'contacts';
  const content = h('div');
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'סינון לפי סטטוס' });

  const draw = () => {
    const filter = state.topicFilter[topicId] || 'open';
    const query = state.topicQuery[topicId] || '';
    let list = state.items.filter((i) => i.topic === topicId && matches(i, query));

    if (contacts) {
      list.sort((a, b) => (a.extra.name || a.title).localeCompare(b.extra.name || b.title, 'he'));
    } else {
      setChildren(chips, ...FILTERS.map((f) => h('button', {
        type: 'button',
        class: 'chip',
        'aria-pressed': String(filter === f.id),
        onclick: () => { state.topicFilter[topicId] = f.id; draw(); },
      }, f.name)));
      if (filter === 'open') list = list.filter(isOpen);
      else if (filter !== 'all') list = list.filter((i) => i.status === filter);
      list.sort((a, b) => {
        const doneA = a.status === 'done';
        const doneB = b.status === 'done';
        if (doneA !== doneB) return doneA ? 1 : -1;
        return doneA ? (b.closedAt || 0) - (a.closedAt || 0) : byDue(a, b);
      });
    }

    if (list.length) {
      setChildren(content, h('div', { class: 'list' }, list.map((i) => anyRow(i))));
    } else {
      const total = state.items.filter((i) => i.topic === topicId).length;
      setChildren(content, h('div', { class: 'empty' },
        h('strong', null, total ? 'אין פריטים שמתאימים לסינון' : (contacts ? 'עוד אין אנשי קשר' : 'עוד אין פריטים בנושא הזה')),
        total ? 'אפשר לשנות את הסינון או את החיפוש.' : 'אפשר להוסיף בדיבור (המיקרופון למטה) או בכפתור ה־+ למעלה.',
      ));
    }
  };

  draw();
  mount(
    pageHeader(`${topic.icon} ${topic.name}`, {
      action: h('a', { class: 'icon-btn primary', href: `#/new/${topicId}`, 'aria-label': `הוספת פריט ל${topic.name}` }, icon('plus')),
    }),
    searchBox(state.topicQuery[topicId] || '', contacts ? 'חיפוש איש קשר' : `חיפוש ב${topic.name}`, (v) => { state.topicQuery[topicId] = v; draw(); }),
    contacts ? h('div', { class: 'spacer' }) : chips,
    content,
  );
}

// ---------- טופס הוספה / עריכה / אישור ----------
const FIELD_LABELS = { title: 'כותרת', details: 'פירוט', nextStep: 'הצעד הבא' };

function openForm({ item, isNew, voice }) {
  state.form = {
    draft: JSON.parse(JSON.stringify(item)),
    isNew,
    voice: voice || null,
    focusKey: 'details',
    errors: {},
  };
  renderForm();
}

function renderForm() {
  const f = state.form;
  const d = f.draft;
  const contact = d.topic === 'contacts';
  const set = (key) => (e) => { d[key] = e.target.value; };
  const setExtra = (key) => (e) => { d.extra[key] = e.target.value; };
  const focus = (key) => () => { f.focusKey = key; };

  const textField = (key, label, { multiline = false, placeholder = '' } = {}) => h('div', { class: `field${f.errors[key] ? ' invalid' : ''}` },
    h('label', { for: `f-${key}` }, label),
    multiline
      ? h('textarea', { id: `f-${key}`, value: d[key], placeholder, oninput: set(key), onfocus: focus(key) })
      : h('input', { id: `f-${key}`, type: 'text', value: d[key], placeholder, autocomplete: 'off', oninput: set(key), onfocus: focus(key) }),
    f.errors[key] ? h('div', { class: 'error', role: 'alert' }, f.errors[key]) : null,
  );

  const extraField = (def) => h('div', { class: `field${f.errors[def.key] ? ' invalid' : ''}` },
    h('label', { for: `x-${def.key}` }, def.label),
    h('input', {
      id: `x-${def.key}`,
      type: def.type,
      value: d.extra[def.key] || '',
      placeholder: def.placeholder || '',
      autocomplete: 'off',
      inputmode: def.type === 'tel' ? 'tel' : null,
      oninput: setExtra(def.key),
      onfocus: def.type === 'text' ? focus(`extra.${def.key}`) : null,
    }),
    f.errors[def.key] ? h('div', { class: 'error', role: 'alert' }, f.errors[def.key]) : null,
  );

  const topicField = h('div', { class: `field${f.errors.topic ? ' invalid' : ''}` },
    h('div', { class: 'label', id: 'topic-label' }, 'נושא'),
    h('div', { class: 'choice-grid', role: 'group', 'aria-labelledby': 'topic-label' },
      TOPICS.map((t) => h('button', {
        type: 'button',
        class: 'choice',
        'aria-pressed': String(d.topic === t.id),
        onclick: () => { d.topic = t.id; delete f.errors.topic; renderForm(); },
      }, h('span', { 'aria-hidden': 'true' }, t.icon), t.name)),
    ),
    f.voice && f.voice.topicReason && f.voice.topic === d.topic
      ? h('div', { class: 'hint detected' }, `הוצע לפי "${f.voice.topicReason}"`)
      : null,
    f.voice && !f.voice.topic && !d.topic ? h('div', { class: 'hint' }, 'לא זיהיתי נושא. בחר אחד.') : null,
    f.errors.topic ? h('div', { class: 'error', role: 'alert' }, f.errors.topic) : null,
  );

  const today = startOfDay();
  const quick = (label, iso) => h('button', {
    type: 'button',
    class: 'chip',
    onclick: () => { d.dueDate = iso; renderForm(); },
  }, label);
  const dueField = h('div', { class: 'field' },
    h('label', { for: 'f-due' }, 'תאריך יעד'),
    h('input', { id: 'f-due', type: 'date', value: d.dueDate, oninput: set('dueDate') }),
    f.voice && f.voice.datePhrase && f.voice.dueDate === d.dueDate
      ? h('div', { class: 'hint detected' }, `זוהה מתוך "${f.voice.datePhrase}" – ${formatDate(d.dueDate)}`)
      : d.dueDate ? h('div', { class: 'hint' }, formatDate(d.dueDate)) : null,
    h('div', { class: 'quick-row' },
      quick('היום', toISO(today)),
      quick('מחר', toISO(addDays(today, 1))),
      quick('בעוד שבוע', toISO(addDays(today, 7))),
      d.dueDate ? quick('בלי תאריך', '') : null,
    ),
  );

  const quickRemind = (label, value) => h('button', {
    type: 'button',
    class: 'chip',
    onclick: () => { d.remindAt = value; renderForm(); },
  }, label);
  const inHour = new Date(Date.now() + 3600000);
  const fromVoice = f.voice && f.voice.timePhrase && f.voice.remindAt === d.remindAt;
  const remindHint = h('div', { class: `hint${fromVoice ? ' detected' : ''}`, id: 'remind-hint' },
    fromVoice ? `זוהה מתוך "${f.voice.timePhrase}" – ${describeRemind(d.remindAt)}` : d.remindAt ? describeRemind(d.remindAt) : 'בלי תזכורת');
  const remindField = h('div', { class: 'field' },
    h('label', { for: 'f-remind' }, 'תזכורת – תאריך ושעה'),
    h('input', {
      id: 'f-remind',
      type: 'datetime-local',
      value: d.remindAt,
      // מעדכנים את הטקסט במקום, בלי לצייר את הטופס מחדש, כדי לא לסגור את בורר התאריך של הטלפון
      oninput: (e) => {
        d.remindAt = e.target.value.slice(0, 16);
        remindHint.className = 'hint';
        remindHint.textContent = d.remindAt ? describeRemind(d.remindAt) : 'בלי תזכורת';
      },
    }),
    remindHint,
    h('div', { class: 'quick-row' },
      quickRemind('בעוד שעה', toRemind(inHour, inHour.getHours(), inHour.getMinutes())),
      quickRemind('מחר ב־9:00', toRemind(addDays(today, 1), 9, 0)),
      d.dueDate ? quickRemind('בתאריך היעד ב־9:00', `${d.dueDate}T09:00`) : null,
      d.remindAt ? quickRemind('בלי תזכורת', '') : null,
    ),
    h('div', { class: 'hint' }, 'התזכורת מופיעה בראש המסך כשהאפליקציה פתוחה. היא לא קופצת כשהאפליקציה סגורה.'),
  );

  const statusField = h('div', { class: 'field' },
    h('div', { class: 'label', id: 'status-label' }, 'סטטוס'),
    h('div', { class: 'choice-grid', role: 'group', 'aria-labelledby': 'status-label' },
      STATUSES.map((s) => h('button', {
        type: 'button',
        class: 'choice',
        'aria-pressed': String(d.status === s.id),
        onclick: () => { d.status = s.id; renderForm(); },
      }, s.name)),
    ),
  );

  const extras = EXTRA_FIELDS[d.topic] || [];
  const topic = topicById(d.topic);
  const fields = [topicField];
  if (contact) {
    fields.push(...extras.map(extraField), textField('details', 'הערות', { multiline: true }));
  } else {
    fields.push(
      textField('title', 'כותרת', { placeholder: 'מה צריך לקרות?' }),
      textField('details', 'פירוט', { multiline: true }),
      textField('nextStep', 'הצעד הבא', { placeholder: 'מה הדבר הבא שצריך לעשות?' }),
      dueField,
      remindField,
      statusField,
    );
    if (extras.length) {
      fields.push(h('div', { class: 'fieldset' }, h('h2', null, `פרטים נוספים – ${topic.name}`), extras.map(extraField)));
    }
  }

  if (!f.isNew) {
    fields.push(h('div', { class: 'meta-line' }, `נוצר: ${formatDateTime(d.createdAt)} · עודכן: ${formatDateTime(d.updatedAt)}`));
  }

  const banner = f.voice
    ? h('div', { class: 'voice-banner' },
      h('div', { class: 'label' }, 'זה מה ששמעתי'),
      h('div', { class: 'heard' }, f.voice.transcript),
      h('div', { class: 'check-note' }, 'בדוק ותקן מה שצריך, ואז שמור.'),
    )
    : null;

  const title = f.voice ? 'אישור לפני שמירה' : f.isNew ? (contact ? 'איש קשר חדש' : 'פריט חדש') : 'עריכה';

  mount(
    pageHeader(title, { backHref: d.topic ? `#/topic/${d.topic}` : '#/' }),
    banner,
    h('form', { class: 'form', novalidate: true, onsubmit: (e) => { e.preventDefault(); submitForm(); } },
      fields,
      h('div', { class: 'form-actions' },
        h('button', { type: 'submit', class: 'btn primary', id: 'save-btn' }, 'שמירה'),
        f.isNew
          ? h('button', { type: 'button', class: 'btn', onclick: () => goBack() }, 'ביטול')
          : h('button', { type: 'button', class: 'btn danger', onclick: deleteCurrent }, 'מחיקה'),
      ),
    ),
  );
}

async function submitForm() {
  const f = state.form;
  const d = f.draft;
  f.errors = {};
  for (const key of ['title', 'details', 'nextStep']) d[key] = (d[key] || '').trim();
  for (const key of Object.keys(d.extra)) d.extra[key] = (d.extra[key] || '').trim();

  if (!d.topic) f.errors.topic = 'צריך לבחור נושא';
  if (d.topic === 'contacts') {
    if (d.extra.phone) d.extra.phone = formatPhone(d.extra.phone) || d.extra.phone;
    if (!d.extra.name && !d.extra.role) f.errors.name = 'צריך שם או תפקיד';
    d.title = d.extra.name || d.extra.role || '';
    d.dueDate = '';
    d.remindAt = '';
    d.nextStep = '';
    d.status = 'new';
  } else if (!d.title) {
    f.errors.title = 'צריך כותרת';
  }

  if (Object.keys(f.errors).length) {
    renderForm();
    const bad = view.querySelector('.field.invalid');
    if (bad) bad.scrollIntoView({ block: 'center' });
    return;
  }

  // שומרים רק את השדות הנוספים ששייכים לנושא שנבחר
  const allowed = (EXTRA_FIELDS[d.topic] || []).map((x) => x.key);
  d.extra = Object.fromEntries(Object.entries(d.extra).filter(([k, v]) => allowed.includes(k) && v));

  const before = getItem(d.id);
  if (d.status === 'done' && (!before || before.status !== 'done')) d.closedAt = Date.now();
  if (d.status !== 'done') d.closedAt = null;

  try {
    await saveItem(d);
  } catch (err) {
    toast('השמירה נכשלה. נסה שוב.');
    return;
  }
  state.form = null;
  state.voiceDraft = null;
  toast('נשמר');
  goBack(`#/topic/${d.topic}`);
}

async function deleteCurrent() {
  const d = state.form.draft;
  const ok = await confirmDialog({
    title: 'למחוק את הפריט?',
    body: `"${d.title || 'ללא כותרת'}" יימחק מהמכשיר. אי אפשר לבטל.`,
    okText: 'מחיקה',
    danger: true,
  });
  if (!ok) return;
  state.items = state.items.filter((i) => i.id !== d.id);
  await store.remove(d.id);
  updateBadge();
  state.form = null;
  toast('הפריט נמחק');
  goBack(`#/topic/${d.topic}`);
}

function renderNew(topicId) {
  const voice = state.voiceDraft;
  if (voice) {
    const item = blankItem(voice.topic);
    item.title = voice.title;
    item.details = voice.details;
    item.nextStep = voice.nextStep;
    item.dueDate = voice.dueDate;
    item.remindAt = voice.remindAt || '';
    item.extra = { ...voice.extra };
    state.voiceDraft = null;
    openForm({ item, isNew: true, voice });
    return;
  }
  openForm({ item: blankItem(topicById(topicId) ? topicId : ''), isNew: true });
}

function renderEdit(id) {
  const item = getItem(id);
  if (!item) {
    location.replace('#/');
    return;
  }
  openForm({ item, isNew: false });
}

// ---------- סקירה שבועית ----------
function renderReview() {
  const open = state.items.filter(isOpen);
  const ringing = open.filter(reminding).sort((a, b) => (a.remindAt < b.remindAt ? -1 : 1));
  const late = open.filter(overdue).sort(byDue);
  const old = open.filter((i) => stale(i) && !overdue(i)).sort((a, b) => a.updatedAt - b.updatedAt);
  const weekAgo = Date.now() - 7 * 86400000;
  const closedThisWeek = state.items.filter((i) => i.status === 'done' && i.closedAt && i.closedAt >= weekAgo).length;

  const postpone = async (item) => {
    item.dueDate = toISO(addDays(startOfDay(), 7));
    await saveItem(item);
    render();
    toast(`נדחה ל${formatDate(item.dueDate)}`);
  };
  const stillRelevant = async (item) => {
    await saveItem(item);
    render();
    toast('סומן כעדיין רלוונטי');
  };

  const lastBackup = store.getLastBackupAt();
  const backupDue = state.items.length > 0 && (!lastBackup || daysSince(lastBackup) >= STALE_DAYS);

  mount(
    h('header', { class: 'app-header' },
      h('div', null, h('h1', null, 'סקירה שבועית'), h('p', { class: 'sub' }, 'מה דורש תשומת לב')),
    ),
    h('div', { class: 'summary-row' },
      h('div', { class: 'stat' }, h('b', null, open.length), h('span', null, 'פתוחים')),
      h('div', { class: `stat${late.length ? ' alert' : ''}` }, h('b', null, late.length), h('span', null, 'עבר תאריכם')),
      h('div', { class: 'stat good' }, h('b', null, closedThisWeek), h('span', null, 'נסגרו השבוע')),
    ),

    ringing.length ? [
      h('h2', { class: 'section-title' }, 'תזכורות שהגיע זמנן', h('span', { class: 'count remind' }, ringing.length)),
      h('div', { class: 'list', id: 'reminder-list' }, ringing.map((i) => itemRow(i, { showTopic: true }))),
    ] : null,

    !late.length && !old.length && !ringing.length
      ? h('div', { class: 'panel good', id: 'all-good' },
        h('strong', null, 'הכול במעקב'),
        open.length ? 'אין פריטים באיחור ואין פריטים שנשכחו.' : 'אין כרגע פריטים פתוחים.')
      : null,

    late.length ? [
      h('h2', { class: 'section-title' }, 'עבר תאריכם', h('span', { class: 'count alert' }, late.length)),
      h('div', { class: 'list', id: 'overdue-list' }, late.map((i) => itemRow(i, {
        showTopic: true,
        actions: [
          h('button', { type: 'button', class: 'mini-btn', onclick: () => postpone(i) }, 'דחה בשבוע'),
          h('a', { class: 'mini-btn', href: `#/edit/${i.id}` }, 'עדכון'),
        ],
      }))),
    ] : null,

    old.length ? [
      h('h2', { class: 'section-title' }, 'לא עודכנו יותר משבועיים', h('span', { class: 'count' }, old.length)),
      h('div', { class: 'list', id: 'stale-list' }, old.map((i) => {
        const row = itemRow(i, {
          showTopic: true,
          actions: [
            h('button', { type: 'button', class: 'mini-btn', onclick: () => stillRelevant(i) }, 'עדיין רלוונטי'),
            h('a', { class: 'mini-btn', href: `#/edit/${i.id}` }, 'עדכון'),
          ],
        });
        row.querySelector('.item-body').append(h('div', { class: 'item-extra' }, `עודכן לפני ${daysSince(i.updatedAt)} ימים`));
        return row;
      })),
    ] : null,

    backupDue ? h('div', { class: 'panel warn', id: 'backup-reminder' },
      h('h2', null, 'כדאי לגבות'),
      h('p', null, lastBackup ? `הגיבוי האחרון היה לפני ${daysSince(lastBackup)} ימים.` : 'עוד לא נשמר קובץ גיבוי. הנתונים קיימים רק במכשיר הזה.'),
      h('a', { class: 'btn block', href: '#/settings' }, 'למסך הגיבוי'),
    ) : null,
  );
}

// ---------- גיבוי, שחזור והגדרות ----------
async function exportBackup() {
  const payload = {
    app: 'amichai-tracker',
    version: 1,
    exportedAt: new Date().toISOString(),
    items: state.items,
  };
  const name = `amichai-backup-${todayISO()}.json`;
  const json = JSON.stringify(payload, null, 2);
  const done = () => {
    store.setLastBackupAt(Date.now());
    toast('קובץ הגיבוי נשמר');
    if (currentRoute().name === 'settings') render();
  };

  // באייפון: גיליון השיתוף מאפשר "שמירה בקבצים"
  try {
    const file = new File([json], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: 'גיבוי – עמיחי' });
      done();
      return;
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return; // המשתמש סגר את גיליון השיתוף
  }

  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  done();
}

async function importBackup(file) {
  let items;
  let exportedAt = '';
  try {
    const data = JSON.parse(await file.text());
    const raw = Array.isArray(data) ? data : data.items;
    if (!Array.isArray(raw)) throw new Error('bad format');
    if (!Array.isArray(data) && data.app !== 'amichai-tracker') throw new Error('bad app');
    items = raw.map(sanitizeItem).filter(Boolean);
    if (raw.length && !items.length) throw new Error('no valid items');
    exportedAt = data.exportedAt ? formatDateTime(Date.parse(data.exportedAt)) : '';
  } catch (_) {
    toast('הקובץ הזה אינו קובץ גיבוי תקין');
    return;
  }

  const ok = await confirmDialog({
    title: 'לשחזר מהקובץ?',
    body: `בקובץ יש ${items.length} פריטים${exportedAt ? ` (גיבוי מ־${exportedAt})` : ''}. השחזור יחליף את ${state.items.length} הפריטים שנמצאים עכשיו במכשיר.`,
    okText: 'שחזור',
    danger: state.items.length > 0,
  });
  if (!ok) return;

  const seen = new Set();
  items = items.filter((i) => (seen.has(i.id) ? false : seen.add(i.id)));
  await store.replaceAll(items);
  state.items = items;
  updateBadge();
  render();
  toast(`שוחזרו ${items.length} פריטים`);
}

async function wipeAll() {
  const ok = await confirmDialog({
    title: 'למחוק את כל הנתונים?',
    body: `כל ${state.items.length} הפריטים יימחקו מהמכשיר. בלי קובץ גיבוי אי אפשר לשחזר אותם.`,
    okText: 'מחיקת הכול',
    danger: true,
  });
  if (!ok) return;
  await store.replaceAll([]);
  state.items = [];
  updateBadge();
  render();
  toast('כל הנתונים נמחקו');
}

function renderSettings() {
  const lastBackup = store.getLastBackupAt();
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

  mount(
    h('header', { class: 'app-header' },
      h('div', null, h('h1', null, 'גיבוי והגדרות'), h('p', { class: 'sub' }, `${state.items.length} פריטים שמורים במכשיר`)),
    ),

    h('section', { class: 'panel' },
      h('h2', null, 'גיבוי לקובץ'),
      h('p', null, 'שומר את כל הפריטים לקובץ אחד. כדאי לשמור אותו במקום שרק אתה מגיע אליו.'),
      h('p', { class: 'status-line', id: 'last-backup' }, lastBackup ? `גיבוי אחרון: ${formatDateTime(lastBackup)}` : 'עוד לא נשמר גיבוי'),
      h('button', { type: 'button', class: 'btn primary block', id: 'export-btn', onclick: exportBackup }, 'שמירת קובץ גיבוי'),
    ),

    h('section', { class: 'panel' },
      h('h2', null, 'שחזור מקובץ'),
      h('p', null, 'טוען קובץ גיבוי ומחליף את מה שנמצא עכשיו במכשיר. תתבקש לאשר לפני ההחלפה.'),
      h('label', { class: 'btn block file-btn' }, 'בחירת קובץ גיבוי',
        h('input', {
          type: 'file',
          id: 'import-input',
          accept: '.json,application/json',
          onchange: (e) => {
            const file = e.target.files[0];
            e.target.value = '';
            if (file) importBackup(file);
          },
        }),
      ),
    ),

    h('section', { class: 'panel' },
      h('h2', null, 'פרטיות'),
      h('p', null, 'כל המידע נשמר רק במכשיר הזה. אין שרת, אין חשבון, והאפליקציה לא שולחת שום דבר החוצה.'),
      h('p', null, 'יוצא מן הכלל אחד: כשאתה מכתיב בדיבור, הדפדפן שולח את ההקלטה לאפל או לגוגל כדי לתמלל אותה. מי שלא רוצה בכך יכול להקליד.'),
      h('p', null, 'מחיקת נתוני הגלישה של הדפדפן מוחקת גם את הפריטים, ולכן חשוב לגבות.'),
    ),

    standalone ? null : h('section', { class: 'panel' },
      h('h2', null, 'הוספה למסך הבית'),
      h('ol', null,
        h('li', null, 'פתח את האתר בספארי.'),
        h('li', null, 'לחץ על כפתור השיתוף (ריבוע עם חץ למעלה).'),
        h('li', null, 'בחר "הוסף למסך הבית".'),
      ),
      h('p', null, 'חשוב: האפליקציה שבמסך הבית שומרת נתונים בנפרד מספארי. כדאי להתקין קודם, ורק אז להתחיל להזין.'),
    ),

    h('section', { class: 'panel' },
      h('h2', null, 'מחיקת כל הנתונים'),
      h('p', null, 'מוחק את כל הפריטים מהמכשיר הזה.'),
      h('button', { type: 'button', class: 'btn danger block', id: 'wipe-btn', onclick: wipeAll, disabled: state.items.length === 0 ? true : null }, 'מחיקת כל הנתונים'),
    ),

    h('p', { class: 'meta-line' }, `גרסה ${APP_VERSION}`),
  );
}

// ---------- הזנה בדיבור ----------
function targetLabel(key) {
  if (key.startsWith('extra.')) {
    const f = state.form;
    const def = (EXTRA_FIELDS[f.draft.topic] || []).find((x) => `extra.${x.key}` === key);
    return def ? def.label : 'פירוט';
  }
  if (key === 'details' && state.form && state.form.draft.topic === 'contacts') return 'הערות';
  return FIELD_LABELS[key] || 'פירוט';
}

function onCaptured(text) {
  const f = state.form;
  const route = currentRoute().name;
  if (f && (route === 'new' || route === 'edit')) {
    // בתוך טופס פתוח: מוסיפים את הטקסט לשדה שבו עמדת
    const key = f.focusKey || 'details';
    const append = (old) => (old ? `${old} ${text}` : text);
    if (key.startsWith('extra.')) {
      const k = key.slice(6);
      f.draft.extra[k] = append(f.draft.extra[k] || '');
    } else {
      f.draft[key] = append(f.draft[key] || '');
    }
    renderForm();
    toast(`נוסף אל "${targetLabel(key)}"`);
    return;
  }
  const parsed = parseUtterance(text);
  if (!parsed) return;
  state.voiceDraft = parsed;
  location.hash = '#/new';
}

function openCapture() {
  if (overlayRoot.querySelector('.sheet')) return;
  const inForm = state.form && ['new', 'edit'].includes(currentRoute().name);
  const targetNote = inForm ? `הטקסט יתווסף אל "${targetLabel(state.form.focusKey || 'details')}"` : '';
  let session = null;

  const sheet = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'הזנה בדיבור' });
  const backdrop = h('div', { class: 'backdrop' }, sheet);

  const close = () => {
    if (session) session.cancel();
    session = null;
    backdrop.remove();
  };

  const finish = (text) => {
    const clean = (text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return showTyping('לא שמעתי כלום. אפשר לנסות שוב או להקליד.');
    close();
    onCaptured(clean);
  };

  function showTyping(message, initial = '') {
    if (session) session.cancel();
    session = null;
    const area = h('textarea', {
      id: 'capture-text',
      value: initial,
      placeholder: 'למשל: לקבוע תור לרופא שיניים ביום שלישי',
      'aria-label': 'מה צריך לקרות?',
      enterkeyhint: 'done',
    });
    setChildren(sheet, 
      h('div', { class: 'sheet-status' }, 'כתוב מה צריך לקרות'),
      targetNote ? h('div', { class: 'sheet-target' }, targetNote) : null,
      h('p', { class: 'sheet-msg', id: 'capture-msg' }, message),
      area,
      h('div', { class: 'sheet-actions' },
        h('button', { type: 'button', class: 'btn primary', id: 'capture-continue', onclick: () => {
          if (!area.value.trim()) return area.focus();
          finish(area.value);
        } }, 'המשך'),
        speechSupported() ? h('button', { type: 'button', class: 'btn', id: 'capture-retry', onclick: showListening }, 'נסה שוב בדיבור') : null,
        h('button', { type: 'button', class: 'btn ghost', onclick: close }, 'ביטול'),
      ),
    );
    area.focus();
  }

  function showListening() {
    const transcript = h('p', { class: 'transcript placeholder', id: 'live-transcript', 'aria-live': 'polite' },
      inForm ? 'דבר עכשיו…' : 'דבר עכשיו. למשל: "לקבוע תור לרופא שיניים ביום שלישי"');
    let current = '';
    setChildren(sheet, 
      h('div', { class: 'sheet-status' }, h('span', { class: 'pulse', 'aria-hidden': 'true' }), 'מקשיב…'),
      targetNote ? h('div', { class: 'sheet-target' }, targetNote) : null,
      transcript,
      h('div', { class: 'sheet-actions' },
        h('button', { type: 'button', class: 'btn primary', id: 'capture-done', onclick: () => session && session.stop() }, 'סיימתי'),
        h('button', { type: 'button', class: 'btn', id: 'capture-type', onclick: () => showTyping('אפשר להקליד, או להכתיב דרך המיקרופון שבמקלדת.', current) }, 'להקליד במקום'),
        h('button', { type: 'button', class: 'btn ghost', onclick: close }, 'ביטול'),
      ),
    );
    session = startDictation({
      onText: (text) => {
        current = text;
        transcript.textContent = text;
        transcript.classList.toggle('placeholder', !text);
      },
      onDone: (text) => finish(text),
      onError: (code) => showTyping(errorMessage(code)),
    });
  }

  overlayRoot.append(backdrop);
  if (speechSupported()) showListening();
  else showTyping('הדפדפן הזה לא תומך בזיהוי דיבור. אפשר להקליד, או להכתיב דרך המיקרופון שבמקלדת.');
}

// ---------- ניווט ----------
function currentRoute() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  return { name: parts[0] || 'home', arg: parts[1] || '' };
}

function render() {
  const route = currentRoute();
  if (route.name !== 'new' && route.name !== 'edit') state.form = null;

  switch (route.name) {
    case 'topic': renderTopic(route.arg); break;
    case 'new': renderNew(route.arg); break;
    case 'edit': renderEdit(route.arg); break;
    case 'review': renderReview(); break;
    case 'settings': renderSettings(); break;
    default: renderHome();
  }

  const navKey = { home: 'home', topic: 'home', review: 'review', new: 'new', edit: 'home', settings: 'settings' }[route.name] || 'home';
  const formOpen = route.name === 'new' || route.name === 'edit';
  view.classList.toggle('has-form', formOpen);
  document.body.classList.toggle('form-open', formOpen);
  for (const a of document.querySelectorAll('.nav-btn')) {
    if (a.dataset.nav === navKey) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  // "הוספה" מתוך מסך נושא פותחת פריט חדש באותו נושא
  document.querySelector('[data-nav="new"]').setAttribute('href', route.name === 'topic' && topicById(route.arg) ? `#/new/${route.arg}` : '#/new');
  updateBadge();
}

window.addEventListener('hashchange', () => {
  state.navCount += 1;
  overlayRoot.replaceChildren();
  render();
  window.scrollTo(0, 0);
});

// כשחוזרים לאפליקציה למחרת, התאריכים והאיחורים מתעדכנים
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (!state.form && !overlayRoot.firstChild) render();
  checkReminders();
});

// בזמן שהאפליקציה פתוחה: בודקים כל חצי דקה אם הגיע זמנה של תזכורת
let knownRinging = null;

function checkReminders() {
  const now = new Set(state.items.filter(reminding).map((i) => i.id));
  const fresh = knownRinging ? [...now].filter((id) => !knownRinging.has(id)) : [];
  knownRinging = now;
  updateBadge();
  if (!fresh.length) return;
  const item = getItem(fresh[0]);
  toast(`🔔 תזכורת: ${item.title}${fresh.length > 1 ? ` (ועוד ${fresh.length - 1})` : ''}`);
  if (!state.form && !overlayRoot.firstChild) render();
}

setInterval(checkReminders, 30000);

document.getElementById('mic-btn').addEventListener('click', openCapture);

async function init() {
  try {
    const raw = await store.getAll();
    state.items = raw.map(sanitizeItem).filter(Boolean);
  } catch (err) {
    view.replaceChildren(h('div', { class: 'fatal' },
      'לא ניתן לפתוח את האחסון במכשיר. ייתכן שהדפדפן במצב גלישה פרטית. נסה לפתוח בחלון רגיל.'));
    return;
  }
  render();
  checkReminders();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* האפליקציה עובדת גם בלי */ });
  }
}

init();
