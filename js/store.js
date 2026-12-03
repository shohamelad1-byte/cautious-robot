// אחסון מקומי בלבד: IndexedDB של הדפדפן. שום דבר לא נשלח מהמכשיר.

const DB_NAME = 'amichai-tracker';
const STORE = 'items';
const META_LAST_BACKUP = 'amichai.lastBackupAt';

let dbPromise = null;

function openDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore(STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('מסד הנתונים חסום על ידי לשונית אחרת'));
    });
  }
  return dbPromise;
}

async function tx(mode, work) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const result = work(t.objectStore(STORE));
    t.oncomplete = () => resolve(result && 'result' in result ? result.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('הפעולה בוטלה'));
  });
}

export function getAll() {
  return tx('readonly', (s) => s.getAll());
}

export function put(item) {
  return tx('readwrite', (s) => s.put(item));
}

export function remove(id) {
  return tx('readwrite', (s) => s.delete(id));
}

export function replaceAll(items) {
  return tx('readwrite', (s) => {
    s.clear();
    for (const item of items) s.put(item);
  });
}

export function getLastBackupAt() {
  const v = Number(localStorage.getItem(META_LAST_BACKUP));
  return Number.isFinite(v) && v > 0 ? v : null;
}

export function setLastBackupAt(ts) {
  localStorage.setItem(META_LAST_BACKUP, String(ts));
}

// מבקש מהדפדפן לא למחוק את הנתונים כשהמקום במכשיר מתמלא
export async function requestPersistence() {
  try {
    if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist();
  } catch (_) {
    /* לא נתמך */
  }
  return false;
}
