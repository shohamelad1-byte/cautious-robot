// בדיקה מקצה לקצה בדפדפן אמיתי (Chromium דרך Playwright), במסך בגודל טלפון.
// זיהוי הדיבור מדומה: הבדיקה מזרימה תמלול בעברית כאילו הגיע מהמיקרופון.
// הרצה: node tests/e2e.cjs [תיקיית צילומי מסך]

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium, devices } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const SHOTS = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'amichai-shots-'));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json',
};

function serve() {
  const server = http.createServer((req, res) => {
    let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

let passed = 0;
function ok(cond, name) {
  if (!cond) throw new Error(`נכשל: ${name}`);
  passed += 1;
  console.log(`  ✓ ${name}`);
}

// מחליף את זיהוי הדיבור של הדפדפן בגרסה מדומה שמזרימה את window.__speech
function mockSpeech() {
  class MockRecognition {
    start() {
      window.__rec = { lang: this.lang, interim: this.interimResults, starts: ((window.__rec && window.__rec.starts) || 0) + 1 };
      const steps = window.__speech || [];
      setTimeout(() => this.onstart && this.onstart(), 10);
      steps.forEach((step, i) => setTimeout(() => {
        if (step.error) {
          if (this.onerror) this.onerror({ error: step.error });
          return;
        }
        if (this.onresult) this.onresult({ results: step.map((t) => [{ transcript: t }]) });
      }, 200 * (i + 1)));
    }
    stop() { setTimeout(() => this.onend && this.onend(), 30); }
    abort() {}
  }
  window.SpeechRecognition = MockRecognition;
  window.webkitSpeechRecognition = MockRecognition;
}

function noSpeech() {
  Object.defineProperty(window, 'SpeechRecognition', { value: undefined, configurable: true });
  Object.defineProperty(window, 'webkitSpeechRecognition', { value: undefined, configurable: true });
}

async function newContext(browser, initScript) {
  const context = await browser.newContext({
    ...devices['iPhone 14'],
    defaultBrowserType: undefined,
    deviceScaleFactor: 2,
    locale: 'he-IL',
    timezoneId: 'Asia/Jerusalem',
    acceptDownloads: true,
  });
  await context.addInitScript(initScript);
  return context;
}

async function speak(page, steps) {
  await page.evaluate((s) => { window.__speech = s; }, steps);
  await page.click('#mic-btn');
}

(async () => {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  const context = await newContext(browser, mockSpeech);
  const page = await context.newPage();
  // יום חמישי 3.12.2026, 10:00
  await page.clock.setFixedTime(new Date('2026-12-03T10:00:00+02:00'));

  const requests = [];
  const errors = [];
  page.on('request', (r) => requests.push(r.url()));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  const shot = (name) => page.screenshot({ path: path.join(SHOTS, name) });

  try {
    console.log('מסך הבית');
    await page.goto(base);
    await page.waitForSelector('.app-header h1');
    ok((await page.title()) === 'עמיחי – מרכז מעקב', 'כותרת האפליקציה');
    ok((await page.getAttribute('html', 'dir')) === 'rtl' && (await page.getAttribute('html', 'lang')) === 'he', 'עברית מימין לשמאל');
    ok(await page.isVisible('text=עוד אין כאן כלום'), 'מצב ריק בפתיחה ראשונה');
    ok((await page.locator('.topic-card').count()) === 6, 'שישה כרטיסי נושא');
    ok(await page.isVisible('#mic-btn'), 'כפתור מיקרופון בתחתית');
    const micBox = await page.locator('#mic-btn').boundingBox();
    ok(micBox.width >= 80 && micBox.height >= 80, 'כפתור המיקרופון גדול (84 פיקסלים)');
    await shot('01-home-empty.png');

    console.log('הזנה בדיבור: תמלול חי, נושא ותאריך');
    await speak(page, [['לקבוע תור'], ['לקבוע תור לרופא שיניים'], ['לקבוע תור לרופא שיניים ביום שלישי']]);
    await page.waitForSelector('#live-transcript');
    ok(await page.isVisible('text=מקשיב…'), 'חלון ההקלטה נפתח');
    await page.waitForFunction(() => document.querySelector('#live-transcript').textContent === 'לקבוע תור');
    ok(true, 'תמלול חי: מילים ראשונות מופיעות תוך כדי דיבור');
    await page.waitForFunction(() => document.querySelector('#live-transcript').textContent === 'לקבוע תור לרופא שיניים ביום שלישי');
    ok(true, 'תמלול חי: המשפט המלא');
    const rec = await page.evaluate(() => window.__rec);
    ok(rec.lang === 'he-IL', 'שפת הזיהוי he-IL');
    ok(rec.interim === true, 'תוצאות ביניים מופעלות');
    await shot('02-listening.png');
    await page.click('#capture-done');
    await page.waitForSelector('.voice-banner');
    ok((await page.textContent('.page-header h1')) === 'אישור לפני שמירה', 'כרטיס אישור נפתח');
    ok((await page.textContent('.voice-banner .heard')) === 'לקבוע תור לרופא שיניים ביום שלישי', 'המלל המלא מוצג בכרטיס');
    ok((await page.textContent('.choice[aria-pressed="true"]')).includes('בריאות'), 'הוצע נושא: בריאות');
    ok((await page.inputValue('#f-title')) === 'לקבוע תור לרופא שיניים', 'כותרת בלי ביטוי התאריך');
    ok((await page.inputValue('#f-due')) === '2026-12-08', 'תאריך: יום שלישי הקרוב (8.12)');
    ok(await page.isVisible('text=זוהה מתוך "ביום שלישי"'), 'מוצג מאיפה זוהה התאריך');
    ok(await page.isVisible('#x-who'), 'שדות בריאות: אצל מי');
    await shot('03-confirm.png');
    await page.fill('#x-who', 'ד"ר לוי');
    await page.fill('#f-nextStep', 'להתקשר למרפאה');
    await page.click('#save-btn');
    await page.waitForSelector('#open-list .item');
    ok((await page.textContent('#open-list .item-title')) === 'לקבוע תור לרופא שיניים', 'הפריט נשמר ומופיע ב"מה פתוח עכשיו"');
    ok((await page.textContent('#open-list .item')).includes('להתקשר למרפאה'), 'הצעד הבא מוצג');

    console.log('הזנה בדיבור: סיום אוטומטי אחרי שקט');
    await speak(page, [['בעוד שבועיים לדבר עם המחנכת על החברים בכיתה']]);
    await page.waitForSelector('.voice-banner', { timeout: 8000 });
    ok((await page.textContent('.choice[aria-pressed="true"]')).includes('בית ספר'), 'הוצע נושא: בית ספר');
    ok((await page.inputValue('#f-due')) === '2026-12-17', 'תאריך: בעוד שבועיים (17.12)');
    ok((await page.inputValue('#f-title')) === 'לדבר עם המחנכת על החברים בכיתה', 'כותרת נקייה');
    // תיקון לפני שמירה
    await page.click('.choice:has-text("מחכה למישהו")');
    await page.click('#save-btn');
    await page.waitForSelector('#open-list .item');
    ok((await page.locator('#open-list .item').count()) === 2, 'שני פריטים פתוחים');

    console.log('הזנה בדיבור: איש קשר');
    await speak(page, [['הטלפון של דנה המחנכת 050 123 4567']]);
    await page.waitForSelector('.voice-banner', { timeout: 8000 });
    ok((await page.textContent('.choice[aria-pressed="true"]')).includes('אנשי קשר'), 'הוצע נושא: אנשי קשר');
    ok((await page.inputValue('#x-name')) === 'דנה', 'שם');
    ok((await page.inputValue('#x-role')) === 'מחנכת', 'תפקיד');
    ok((await page.inputValue('#x-phone')) === '050-1234567', 'טלפון');
    await page.click('#save-btn');
    await page.waitForSelector('#open-list');
    ok((await page.locator('#open-list .item').count()) === 2, 'איש קשר לא נספר כפריט פתוח');

    console.log('הוספה ידנית ושדות לפי נושא');
    await page.click('[data-nav="new"]');
    await page.waitForSelector('#f-title');
    await page.click('#save-btn');
    ok(await page.isVisible('text=צריך לבחור נושא'), 'שגיאה: חסר נושא');
    ok(await page.isVisible('text=צריך כותרת'), 'שגיאה: חסרה כותרת');
    await page.click('.choice:has-text("טיפולים")');
    for (const id of ['#x-who', '#x-dayTime', '#x-goal', '#x-nextUpdate']) ok(await page.isVisible(id), `שדה טיפולים ${id}`);
    await page.fill('#f-title', 'לתאם שיחת עדכון עם הקלינאית');
    await page.fill('#x-who', 'מיכל');
    await page.fill('#x-dayTime', 'יום ג׳ ב־16:30');
    await page.fill('#f-due', '2026-11-20');
    await shot('04-form-therapy.png');
    await page.click('#save-btn');
    await page.waitForSelector('#open-list .item.overdue');
    const first = page.locator('#open-list .item').first();
    ok((await first.getAttribute('class')).includes('overdue'), 'פריט שעבר תאריכו מודגש');
    ok((await first.textContent()).includes('לתאם שיחת עדכון'), 'ממוין לפי תאריך יעד: המאוחר ביותר ראשון');
    ok((await first.textContent()).includes('באיחור של 13 ימים'), 'מוצג כמה ימים באיחור');
    ok((await page.textContent('#review-badge')) === '1', 'תג על כפתור הסקירה');
    const counts = await page.locator('.topic-card').allTextContents();
    ok(counts[0].includes('1 פתוח') && counts[1].includes('1 פתוח') && counts[1].includes('באיחור') && counts[2].includes('1 פתוח'), 'מספר הפתוחים בכל כרטיס נושא');
    ok(counts[5].includes('1 איש קשר'), 'כרטיס אנשי קשר');
    await shot('05-home.png');

    console.log('רשימת נושא, סינון וסגירה בנגיעה');
    await page.click('.topic-card.t-health');
    await page.waitForSelector('.chips');
    ok((await page.textContent('.page-header h1')).includes('בריאות'), 'מסך נושא נפתח');
    ok((await page.locator('.list .item').count()) === 1, 'פריט אחד בבריאות');
    ok((await page.textContent('.list .item')).includes('אצל ד"ר לוי'), 'שדה "אצל מי" מוצג');
    await page.click('.list .item .check');
    await page.waitForSelector('.toast button'); // הודעת "נסגר" עם כפתור ביטול
    ok((await page.locator('.list .item').count()) === 0, 'נגיעה אחת סוגרת את הפריט');
    await page.click('.chip:has-text("נסגר")');
    ok((await page.locator('.list .item.done').count()) === 1, 'סינון "נסגר" מציג אותו');
    await page.click('.toast button');
    await page.waitForSelector('.list .item.done', { state: 'detached' });
    await page.click('.chip:has-text("פתוחים")');
    ok((await page.locator('.list .item').count()) === 1, 'ביטול מחזיר את הפריט');
    await page.click('.chip:has-text("בתהליך")');
    ok((await page.locator('.list .item').count()) === 0, 'סינון לפי סטטוס');
    await shot('06-topic.png');

    console.log('עריכה והוספת טקסט בדיבור לתוך טופס');
    await page.click('.chip:has-text("הכול")');
    await page.click('.list .item .item-body');
    await page.waitForSelector('#f-details');
    ok((await page.textContent('.page-header h1')) === 'עריכה', 'מסך עריכה');
    ok(await page.isVisible('text=נוצר: 3.12.2026'), 'תאריך יצירה מוצג');
    await page.click('#f-details');
    await speak(page, [['לבקש גם צילום']]);
    await page.waitForSelector('.toast:has-text("נוסף אל")', { timeout: 8000 });
    ok((await page.inputValue('#f-details')) === 'לבקש גם צילום', 'הדיבור נוסף לשדה הפירוט');
    await page.click('.choice:has-text("בתהליך")');
    await page.click('#save-btn');
    await page.waitForSelector('.chips');
    await page.click('.chip:has-text("בתהליך")');
    ok((await page.locator('.list .item').count()) === 1, 'הסטטוס עודכן');

    console.log('אנשי קשר');
    await page.goto(base + '#/topic/contacts');
    await page.waitForSelector('.contact');
    ok((await page.getAttribute('.call-btn', 'href')) === 'tel:0501234567', 'כפתור חיוג');
    await shot('07-contacts.png');

    console.log('חיפוש');
    await page.goto(base + '#/');
    await page.waitForSelector('.search input');
    await page.fill('.search input', 'מחנכת');
    await page.waitForSelector('text=תוצאות חיפוש');
    ok((await page.locator('.list > *').count()) === 2, 'חיפוש "מחנכת" מוצא פריט ואיש קשר');
    await page.fill('.search input', 'זזזז');
    ok(await page.isVisible('text=לא נמצא כלום'), 'חיפוש בלי תוצאות');
    await page.fill('.search input', '');

    console.log('גיבוי לקובץ');
    await page.click('[data-nav="settings"]');
    await page.waitForSelector('#export-btn');
    ok(await page.isVisible('text=עוד לא נשמר גיבוי'), 'מצב לפני גיבוי');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export-btn')]);
    ok(/^amichai-backup-2026-12-03\.json$/.test(download.suggestedFilename()), 'שם קובץ הגיבוי');
    const backupPath = path.join(SHOTS, 'backup.json');
    await download.saveAs(backupPath);
    const backup = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
    ok(backup.app === 'amichai-tracker' && backup.items.length === 4, 'בקובץ ארבעה פריטים');
    ok(backup.items.every((i) => i.createdAt && i.topic && 'status' in i), 'כל השדות בקובץ');
    await page.waitForSelector('text=גיבוי אחרון: 3.12.2026');
    ok(true, 'מועד הגיבוי האחרון נרשם');
    await shot('08-settings.png');

    console.log('שחזור מקובץ');
    await page.setInputFiles('#import-input', { name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
    await page.waitForSelector('text=אינו קובץ גיבוי תקין');
    ok(true, 'קובץ לא תקין נדחה');
    // מוסיפים לקובץ פריט ישן שלא עודכן 20 יום, כדי לבדוק את הסקירה השבועית
    const old = Date.parse('2026-11-13T09:00:00+02:00');
    backup.items.push({
      id: 'stale-1', topic: 'activities', title: 'לברר על חוג שחייה', details: '', nextStep: '', dueDate: '',
      status: 'waiting', extra: {}, createdAt: old, updatedAt: old, closedAt: null,
    });
    await page.setInputFiles('#import-input', { name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
    await page.waitForSelector('.dialog');
    ok((await page.textContent('.dialog')).includes('בקובץ יש 5 פריטים'), 'בקשת אישור לפני החלפה');
    await page.click('.dialog .btn.danger');
    await page.waitForSelector('text=שוחזרו 5 פריטים');
    ok(true, 'השחזור הושלם');

    console.log('סקירה שבועית');
    await page.click('[data-nav="review"]');
    await page.waitForSelector('#overdue-list');
    ok((await page.locator('#overdue-list .item').count()) === 1, 'פריט אחד שעבר תאריכו');
    ok((await page.locator('#stale-list .item').count()) === 1, 'פריט אחד שלא עודכן יותר משבועיים');
    ok((await page.textContent('#stale-list')).includes('עודכן לפני 20 ימים'), 'מוצג מתי עודכן לאחרונה');
    await shot('09-review.png');
    await page.click('#stale-list .mini-btn:has-text("עדיין רלוונטי")');
    await page.waitForSelector('#stale-list', { state: 'detached' });
    ok(true, '"עדיין רלוונטי" מוציא את הפריט מהרשימה');
    await page.click('#overdue-list .mini-btn:has-text("דחה בשבוע")');
    await page.waitForSelector('#all-good');
    ok(true, '"דחה בשבוע" מעדכן את התאריך, והסקירה נקייה');

    console.log('הנתונים נשמרים במכשיר');
    await page.reload();
    await page.waitForSelector('.summary-row');
    await page.goto(base + '#/');
    await page.waitForSelector('#open-list .item');
    ok((await page.locator('#open-list .item').count()) === 4, 'אחרי טעינה מחדש: ארבעה פריטים פתוחים');

    console.log('עבודה בלי חיבור');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await context.setOffline(true);
    await page.reload();
    await page.waitForSelector('#open-list .item');
    ok((await page.locator('#open-list .item').count()) === 4, 'האפליקציה נטענת ועובדת בלי רשת');
    await page.click('.topic-card.t-school');
    await page.waitForSelector('.list .item');
    ok(true, 'ניווט בלי רשת');
    await context.setOffline(false);

    console.log('פרטיות');
    const external = requests.filter((u) => !u.startsWith(base) && !u.startsWith('blob:') && !u.startsWith('data:'));
    ok(external.length === 0, `אין אף בקשת רשת מחוץ לאתר (${requests.length} בקשות נבדקו)`);
    ok(errors.length === 0, 'אין שגיאות בקונסול (כולל הפרות של מדיניות האבטחה)');

    console.log('שגיאת מיקרופון: מעבר לשדה טקסט');
    await page.goto(base + '#/');
    await page.waitForSelector('#mic-btn');
    await speak(page, [{ error: 'not-allowed' }]);
    await page.waitForSelector('#capture-text');
    ok((await page.textContent('#capture-msg')).includes('אין הרשאה למיקרופון'), 'הסבר ברור ושדה טקסט');
    ok(await page.isVisible('#capture-retry'), 'אפשר לנסות שוב בדיבור');
    await context.close();

    console.log('דפדפן בלי זיהוי דיבור');
    const ctx2 = await newContext(browser, noSpeech);
    const p2 = await ctx2.newPage();
    await p2.clock.setFixedTime(new Date('2026-12-03T10:00:00+02:00'));
    await p2.goto(base);
    await p2.waitForSelector('#mic-btn');
    await p2.click('#mic-btn');
    await p2.waitForSelector('#capture-text');
    ok((await p2.textContent('#capture-msg')).includes('לא תומך בזיהוי דיבור'), 'מוצג שדה טקסט רגיל');
    ok(await p2.evaluate(() => document.activeElement.id === 'capture-text'), 'השדה בפוקוס, מוכן להכתבה מהמקלדת');
    await p2.screenshot({ path: path.join(SHOTS, '10-text-fallback.png') });
    await p2.fill('#capture-text', 'חיסון בקופת חולים מחר');
    await p2.click('#capture-continue');
    await p2.waitForSelector('.voice-banner');
    ok((await p2.textContent('.choice[aria-pressed="true"]')).includes('בריאות'), 'גם טקסט מוקלד מקבל הצעת נושא');
    ok((await p2.inputValue('#f-due')) === '2026-12-04', 'וגם תאריך (מחר)');

    console.log('תזכורת עם תאריך ושעה');
    ok(await p2.isVisible('#f-remind'), 'שדה תזכורת (תאריך ושעה) בטופס');
    ok((await p2.getAttribute('#f-remind', 'type')) === 'datetime-local', 'השדה הוא בורר תאריך ושעה');
    ok((await p2.inputValue('#f-remind')) === '', 'בלי שעה במשפט אין תזכורת');
    await p2.click('.chip:has-text("מחר ב־9:00")');
    ok((await p2.inputValue('#f-remind')) === '2026-12-04T09:00', 'קיצור: מחר ב־9:00');
    await p2.click('.chip:has-text("בתאריך היעד ב־9:00")');
    ok((await p2.inputValue('#f-remind')) === '2026-12-04T09:00', 'קיצור: בתאריך היעד ב־9:00');
    await p2.fill('#f-remind', '2026-12-05T17:45');
    ok((await p2.textContent('#remind-hint')).includes('17:45'), 'הזנה ידנית של תאריך ושעה');
    await p2.click('#save-btn');
    await p2.waitForSelector('#open-list .item');
    ok((await p2.textContent('#open-list .item .tag.remind')).includes('17:45'), 'התזכורת מוצגת בשורת הפריט');
    await p2.screenshot({ path: path.join(SHOTS, '11-reminder-row.png') });

    // שעה שנאמרה או הוקלדה הופכת לתזכורת
    await p2.click('#mic-btn');
    await p2.fill('#capture-text', 'להתקשר לקלינאית ביום שלישי בשעה 16:30');
    await p2.click('#capture-continue');
    await p2.waitForSelector('.voice-banner');
    ok((await p2.inputValue('#f-remind')) === '2026-12-08T16:30', 'תזכורת מתוך "ביום שלישי בשעה 16:30"');
    ok((await p2.inputValue('#f-title')) === 'להתקשר לקלינאית', 'הכותרת בלי התאריך והשעה');
    ok((await p2.textContent('#remind-hint')).includes('זוהה מתוך "בשעה 16:30"'), 'מוצג מאיפה זוהתה השעה');
    await p2.evaluate(() => document.querySelector('label[for="f-due"]').scrollIntoView());
    await p2.screenshot({ path: path.join(SHOTS, '12-reminder-form.png') });
    await p2.click('#save-btn');
    await p2.waitForSelector('#open-list .item');

    // תזכורת שהגיע זמנה (עכשיו 10:00, התזכורת ל־09:30)
    await p2.click('[data-nav="new"]');
    await p2.waitForSelector('#f-title');
    await p2.click('.choice:has-text("בית ספר")');
    await p2.fill('#f-title', 'להחזיר טופס חתום');
    await p2.fill('#f-remind', '2026-12-03T09:30');
    await p2.click('#save-btn');
    await p2.waitForSelector('#open-list .item.ringing');
    const top = p2.locator('#open-list .item').first();
    ok((await top.textContent()).includes('להחזיר טופס חתום'), 'תזכורת שהגיע זמנה עולה לראש הרשימה');
    ok((await top.textContent()).includes('תזכורת: היום 09:30'), 'ומסומנת כתזכורת');
    ok((await p2.textContent('#review-badge')) === '1', 'ונספרת בתג הסקירה');
    await p2.screenshot({ path: path.join(SHOTS, '13-reminder-due.png') });
    await p2.click('[data-nav="review"]');
    await p2.waitForSelector('#reminder-list .item');
    ok((await p2.locator('#reminder-list .item').count()) === 1, 'מופיעה גם בסקירה השבועית');
    await p2.click('#reminder-list .mini-btn:text-is("מחר")');
    await p2.waitForSelector('#reminder-list', { state: 'detached' });
    ok(true, 'דחייה למחר מזיזה את התזכורת');
    // למחרת ב־09:31 התזכורת חוזרת, גם אחרי סגירה ופתיחה של האפליקציה
    await p2.clock.setFixedTime(new Date('2026-12-04T09:31:00+02:00'));
    await p2.goto(base);
    await p2.reload();
    await p2.waitForSelector('#open-list .item.ringing');
    ok((await p2.locator('#open-list .item.ringing').first().textContent()).includes('תזכורת: היום 09:30'), 'למחרת התזכורת מופיעה שוב');
    await p2.click('#open-list .item.ringing .mini-btn:has-text("ראיתי")');
    await p2.waitForFunction(() => ![...document.querySelectorAll('#open-list .item.ringing')].some((el) => el.textContent.includes('להחזיר טופס חתום')));
    ok(true, '"ראיתי" מסיר את התזכורת');
    await ctx2.close();

    console.log(`\nכל ${passed} הבדיקות עברו. צילומי מסך: ${SHOTS}`);
  } catch (err) {
    console.error('\n' + err.message);
    if (errors.length) console.error('שגיאות קונסול:', errors);
    try { await shot('failure.png'); } catch (_) { /* הדף כבר נסגר */ }
    process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
})();
