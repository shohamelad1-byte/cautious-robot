// זיהוי דיבור בעברית דרך הדפדפן (Web Speech API), עם תמלול חי.
// שים לב: התמלול עצמו מתבצע אצל ספק הדפדפן (אפל / גוגל), לא במכשיר.

const SILENCE_MS = 3500; // אחרי שקט כזה, כשכבר יש טקסט, ההקלטה מסתיימת לבד
const NO_START_MS = 8000;

function getCtor() {
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

export function speechSupported() {
  return !!getCtor();
}

// מאחד את התוצאות לטקסט אחד. חלק מהדפדפנים מחזירים תוצאות מצטברות
// (כל תוצאה כוללת את קודמותיה), ולכן מסננים כפילויות.
export function joinResults(results) {
  let text = '';
  for (let i = 0; i < results.length; i++) {
    const piece = (results[i][0] ? results[i][0].transcript : '').trim();
    if (!piece) continue;
    if (!text) text = piece;
    else if (piece.startsWith(text)) text = piece;
    else if (!text.endsWith(piece)) text += ' ' + piece;
  }
  return text.replace(/\s+/g, ' ').trim();
}

const ERROR_TEXT = {
  'not-allowed': 'אין הרשאה למיקרופון. אפשר לאשר אותה בהגדרות הדפדפן, או להקליד כאן.',
  'service-not-allowed': 'זיהוי הדיבור לא זמין כאן. אפשר להקליד, או להכתיב דרך המיקרופון שבמקלדת.',
  'audio-capture': 'לא נמצא מיקרופון. אפשר להקליד כאן.',
  network: 'זיהוי דיבור צריך חיבור לאינטרנט. אפשר להקליד כאן.',
  'language-not-supported': 'הדפדפן לא תומך בזיהוי דיבור בעברית. אפשר להקליד כאן.',
  'no-speech': 'לא שמעתי כלום. אפשר לנסות שוב או להקליד.',
  'no-start': 'המיקרופון לא התחיל להקשיב. אפשר לנסות שוב או להקליד.',
};

export function errorMessage(code) {
  return ERROR_TEXT[code] || 'זיהוי הדיבור נכשל. אפשר לנסות שוב או להקליד.';
}

// חייבים לקרוא ל-start() ישירות מתוך לחיצה של המשתמש (דרישה של ספארי).
// onText(text) – תמלול חי; onDone(text) – ההקלטה הסתיימה; onError(code, textSoFar).
export function startDictation({ onText, onDone, onError }) {
  const Ctor = getCtor();
  let rec;
  let text = '';
  let finished = false;
  let silenceTimer = null;
  let startTimer = null;

  const clearTimers = () => {
    clearTimeout(silenceTimer);
    clearTimeout(startTimer);
  };

  const finish = (errorCode) => {
    if (finished) return;
    finished = true;
    clearTimers();
    try {
      rec.onresult = rec.onerror = rec.onend = rec.onstart = null;
      rec.stop();
    } catch (_) {
      /* כבר נעצר */
    }
    if (errorCode && !text) onError(errorCode, text);
    else onDone(text);
  };

  try {
    rec = new Ctor();
    rec.lang = 'he-IL';
    rec.interimResults = true;
    rec.continuous = true;
    rec.maxAlternatives = 1;
  } catch (_) {
    onError('service-not-allowed', '');
    return { stop() {}, cancel() {} };
  }

  rec.onstart = () => clearTimeout(startTimer);

  rec.onresult = (event) => {
    clearTimeout(startTimer);
    const joined = joinResults(event.results);
    if (joined) text = joined;
    onText(text);
    clearTimeout(silenceTimer);
    if (text) silenceTimer = setTimeout(() => finish(), SILENCE_MS);
  };

  rec.onerror = (event) => {
    if (event.error === 'aborted') return;
    finish(event.error || 'unknown');
  };

  rec.onend = () => finish(text ? null : 'no-speech');

  try {
    rec.start();
    startTimer = setTimeout(() => finish('no-start'), NO_START_MS);
  } catch (_) {
    finished = true;
    onError('service-not-allowed', '');
  }

  return {
    // עצירה ידנית: נותנים לדפדפן רגע להחזיר את המילים האחרונות
    stop: () => {
      if (finished) return;
      clearTimers();
      try {
        rec.stop();
      } catch (_) {
        /* כבר נעצר */
      }
      setTimeout(() => finish(), 700);
    },
    cancel: () => {
      if (finished) return;
      finished = true;
      clearTimers();
      try {
        rec.onresult = rec.onerror = rec.onend = rec.onstart = null;
        rec.abort();
      } catch (_) {
        /* כבר נעצר */
      }
    },
  };
}
