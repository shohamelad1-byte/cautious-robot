import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseUtterance, extractDate, extractTime, suggestTopic, parseNum, formatPhone } from '../js/parse.js';

// יום חמישי, 3 בדצמבר 2026
const NOW = new Date(2026, 11, 3, 10, 0);
const date = (t) => {
  const r = extractDate(t, NOW);
  return r ? r.iso : null;
};
const topic = (t) => {
  const r = suggestTopic(t);
  return r ? r.topic : null;
};

test('תאריכים יחסיים', () => {
  assert.equal(date('להתקשר לרופא היום'), '2026-12-03');
  assert.equal(date('להתקשר למורה מחר'), '2026-12-04');
  assert.equal(date('פגישה מחרתיים'), '2026-12-05');
  assert.equal(date('לקבוע תור בעוד שבועיים'), '2026-12-17');
  assert.equal(date('לבדוק שוב בעוד שבוע'), '2026-12-10');
  assert.equal(date('עוד 3 ימים יש מבחן'), '2026-12-06');
  assert.equal(date('בעוד שלושה שבועות'), '2026-12-24');
  assert.equal(date('תוך חודש להחליט על חוג'), '2027-01-03');
  assert.equal(date('בעוד חודשיים'), '2027-02-03');
  assert.equal(date('בעוד יומיים'), '2026-12-05');
});

test('ימי השבוע', () => {
  assert.equal(date('ביום שלישי יש לו טיפול'), '2026-12-08');
  assert.equal(date('יום ראשון אסיפת הורים'), '2026-12-06');
  assert.equal(date('בשישי כדורגל'), '2026-12-04');
  assert.equal(date('ביום חמישי'), '2026-12-10'); // היום חמישי – הכוונה לשבוע הבא
  assert.equal(date("יום ג' קלינאית"), '2026-12-08');
  assert.equal(date('ביום שלישי הבא'), '2026-12-08');
  assert.equal(date('בשבוע הבא ביום רביעי'), '2026-12-09');
  assert.equal(date('ביום שני בשבוע הבא'), '2026-12-07');
  assert.equal(date('בשבוע הבא'), '2026-12-06');
  assert.equal(date('עד סוף השבוע'), '2026-12-04');
  assert.equal(date('עד סוף החודש'), '2026-12-31');
  assert.equal(date('בחודש הבא'), '2027-01-01');
});

test('תאריכים מפורשים', () => {
  assert.equal(date('ב-15 בינואר יש בדיקה'), '2027-01-15');
  assert.equal(date('15 לדצמבר'), '2026-12-15');
  assert.equal(date('בחמישה עשר בינואר'), '2027-01-15');
  assert.equal(date('עשרים ושלושה במרץ'), '2027-03-23');
  assert.equal(date('ה-1 בדצמבר 2027'), '2027-12-01');
  assert.equal(date('פגישה ב-20.12'), '2026-12-20');
  assert.equal(date('עד 5/1/27'), '2027-01-05');
  assert.equal(date('1.11'), '2027-11-01'); // כבר עבר השנה
  assert.equal(date('ב-10 לחודש'), '2026-12-10');
  assert.equal(date('ב-2 לחודש'), '2027-01-02');
});

test('בלי תאריך', () => {
  assert.equal(date('לדבר עם המחנכת על החברים בכיתה'), null);
  assert.equal(date('יום הולדת לחבר'), null);
  assert.equal(date('הטלפון של דנה 050-1234567'), null);
  assert.equal(date('השיעור בשעה 16:30'), null);
  assert.equal(date('31 בפברואר'), null);
});

test('מספרים במילים', () => {
  assert.equal(parseNum('שלושה'), 3);
  assert.equal(parseNum('חמישה עשר'), 15);
  assert.equal(parseNum('עשרים'), 20);
  assert.equal(parseNum('עשרים ואחד'), 21);
  assert.equal(parseNum('שלושים ואחת'), 31);
  assert.equal(parseNum('12'), 12);
});

test('הצעת נושא', () => {
  assert.equal(topic('לקבוע תור לרופא שיניים'), 'health');
  assert.equal(topic('חיסון בקופת חולים'), 'health');
  assert.equal(topic('טיפול שיניים'), 'health');
  assert.equal(topic('לתאם עם הקלינאית שיחת עדכון'), 'therapy');
  assert.equal(topic('טיפול רגשי אצל מיכל'), 'therapy');
  assert.equal(topic('המרפאה בעיסוק ביקשה שנתרגל'), 'therapy');
  assert.equal(topic('לדבר עם המחנכת על שיעורי הבית'), 'school');
  assert.equal(topic('אסיפת הורים בבית הספר'), 'school');
  assert.equal(topic('להירשם לחוג כדורגל'), 'activities');
  assert.equal(topic('קייטנה לחופש הגדול'), 'activities');
  assert.equal(topic('אני רוצה שיהיו לו יותר חברים'), 'wishes');
  assert.equal(topic('הלוואי שילמד לרכב לבד'), 'wishes');
  assert.equal(topic('הטלפון של דנה המחנכת 050-1234567'), 'contacts');
  assert.equal(topic('אני רוצה לקבוע תור לרופא עיניים'), 'health');
  assert.equal(topic('לקנות מתנה'), null);
});

test('משפט מלא', () => {
  const r = parseUtterance('לקבוע תור לרופא שיניים ביום שלישי', NOW);
  assert.equal(r.topic, 'health');
  assert.equal(r.dueDate, '2026-12-08');
  assert.equal(r.title, 'לקבוע תור לרופא שיניים');
  assert.equal(r.datePhrase, 'ביום שלישי');
  assert.equal(r.details, '');
});

test('התאריך יורד מהכותרת גם באמצע המשפט', () => {
  const r = parseUtterance('בעוד שבועיים לדבר עם המחנכת על החברים בכיתה', NOW);
  assert.equal(r.topic, 'school');
  assert.equal(r.dueDate, '2026-12-17');
  assert.equal(r.title, 'לדבר עם המחנכת על החברים בכיתה');
});

test('הצעד הבא', () => {
  const r = parseUtterance('להירשם לחוג שחייה עד סוף החודש, הצעד הבא להתקשר למאמן', NOW);
  assert.equal(r.topic, 'activities');
  assert.equal(r.dueDate, '2026-12-31');
  assert.equal(r.title, 'להירשם לחוג שחייה');
  assert.equal(r.nextStep, 'להתקשר למאמן');
});

test('פתיח "תזכיר לי" יורד', () => {
  const r = parseUtterance('תזכיר לי לקנות תרופה מחר', NOW);
  assert.equal(r.title, 'לקנות תרופה');
  assert.equal(r.dueDate, '2026-12-04');
});

test('משפט ארוך: כותרת מקוצרת והמלל המלא בפירוט', () => {
  const long = 'דיברתי עם הקלינאית והיא אמרה שכדאי לתרגל בבית כל יום עשר דקות את הצלילים שהוא מתקשה בהם ולחזור אליה בשבוע הבא';
  const r = parseUtterance(long, NOW);
  assert.equal(r.topic, 'therapy');
  assert.ok(r.title.length <= 61);
  assert.ok(r.title.endsWith('…'));
  assert.equal(r.details, long);
});

test('איש קשר', () => {
  const r = parseUtterance('הטלפון של דנה המחנכת 050 123 4567', NOW);
  assert.equal(r.topic, 'contacts');
  assert.equal(r.extra.phone, '050-1234567');
  assert.equal(r.extra.role, 'מחנכת');
  assert.equal(r.extra.name, 'דנה');
  assert.equal(r.title, 'דנה');
  assert.equal(r.dueDate, '');
});

test('טלפון', () => {
  assert.equal(formatPhone('+972 50 123 4567'), '050-1234567');
  assert.equal(formatPhone('03-6123456'), '03-6123456');
});

const time = (t) => {
  const r = extractTime(t, NOW);
  return r && !r.at ? `${String(r.hh).padStart(2, '0')}:${String(r.mm).padStart(2, '0')}` : null;
};

test('שעה', () => {
  assert.equal(time('השיעור בשעה 16:30'), '16:30');
  assert.equal(time('פגישה ב-8:15 בבוקר'), '08:15');
  assert.equal(time('להתקשר בשעה 4'), '16:00'); // בלי ציון חלק היום: אחר הצהריים
  assert.equal(time('בשעה ארבע וחצי'), '16:30');
  assert.equal(time('בשעה 8 בבוקר'), '08:00');
  assert.equal(time('בשבע בערב'), '19:00');
  assert.equal(time('בחמש וחצי'), '17:30');
  assert.equal(time('ב-9 בבוקר'), '09:00');
  assert.equal(time('בשעה אחת עשרה'), '11:00');
  assert.equal(time('ב-12:00'), '12:00');
  assert.equal(time('בשני בבוקר יש טיפול'), null); // יום שני, לא שעה
  assert.equal(time('ב-15 בינואר'), null);
  assert.equal(time('לדבר עם המחנכת'), null);
  assert.equal(time('25:00'), null);
});

test('תזכורת מתוך משפט', () => {
  let r = parseUtterance('לקבוע תור לרופא שיניים ביום שלישי בשעה 16:30', NOW);
  assert.equal(r.dueDate, '2026-12-08');
  assert.equal(r.remindAt, '2026-12-08T16:30');
  assert.equal(r.title, 'לקבוע תור לרופא שיניים');
  assert.equal(r.timePhrase, 'בשעה 16:30');

  r = parseUtterance('תזכיר לי מחר בשמונה בבוקר לקחת את הטופס לבית הספר', NOW);
  assert.equal(r.remindAt, '2026-12-04T08:00');
  assert.equal(r.title, 'לקחת את הטופס לבית הספר');

  // שעה בלי תאריך: היום אם עוד לא עברה (עכשיו 10:00), אחרת מחר
  r = parseUtterance('להתקשר לקלינאית בשעה 4', NOW);
  assert.equal(r.remindAt, '2026-12-03T16:00');
  assert.equal(r.dueDate, '');
  r = parseUtterance('להתקשר לקלינאית בשעה 9 בבוקר', NOW);
  assert.equal(r.remindAt, '2026-12-04T09:00');

  r = parseUtterance('בעוד שעה להתקשר למרפאה', NOW);
  assert.equal(r.remindAt, '2026-12-03T11:00');
  assert.equal(r.title, 'להתקשר למרפאה');
  r = parseUtterance('בעוד 20 דקות לצאת לחוג', NOW);
  assert.equal(r.remindAt, '2026-12-03T10:20');

  // בלי שעה אין תזכורת
  r = parseUtterance('לקבוע תור לרופא שיניים ביום שלישי', NOW);
  assert.equal(r.remindAt, '');
});

test('קלט ריק', () => {
  assert.equal(parseUtterance('   ', NOW), null);
});
