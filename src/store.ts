// 端末の中のデータベース（IndexedDB）に日記と写真をしまう係。
// たとえると、days が日記帳の本体、photos が写真用の別ポケット、people が名刺ホルダー、todos が別冊のToDo手帳、projects と files が仕事ファイルと添付フォルダ、memos がメモ帳（お酒・人・アイデア）。

import { type Day, type FileRec, type Kind, type Memo, type Project, type TodoItem, normalizeDay } from './model.ts';

const DB_NAME = 'tsuzuku-nikki'; // 名前は「わたしのきおく」に変えたが、保存場所の名前はそのまま（変えると今までのデータが見えなくなる）
const DB_VER = 5; // 5：メモ（memos）を追加 2026-11-30

export interface PersonCard {
  name: string;
  desc: string;
  kind: Kind;
  lastSeen: string;
  /** 同期で「どっちが新しいか」を比べるための更新時刻 */
  updatedAt?: number;
}

let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('days')) db.createObjectStore('days', { keyPath: 'date' });
        if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos');
        if (!db.objectStoreNames.contains('people')) db.createObjectStore('people', { keyPath: 'name' });
        if (!db.objectStoreNames.contains('todos')) db.createObjectStore('todos', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'id' }).createIndex('projectId', 'projectId');
        if (!db.objectStoreNames.contains('memos')) db.createObjectStore('memos', { keyPath: 'id' });
        // 同期用：この端末で消したものの控え（鍵 → 消した時刻）と、同期の覚え書き
        if (!db.objectStoreNames.contains('deleted')) db.createObjectStore('deleted');
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      };
      req.onsuccess = () => {
        const db = req.result;
        // 新しい版が保存場所を模様替えしたいと言ってきたら、こちらは手を離す（別のタブで止まらないように）
        db.onversionchange = () => { db.close(); dbp = null; };
        resolve(db);
      };
      req.onerror = () => { dbp = null; reject(req.error); };
      // 古い版が別のタブで開いたままだと、模様替えが待たされる
      req.onblocked = () => reject(new Error('「わたしのきおく」がほかのタブやウィンドウでも開いています。ほかを閉じてから、開き直してください。'));
    });
  }
  return dbp;
}

function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(store, mode);
        const req = fn(tx.objectStore(store));
        tx.oncomplete = () => resolve(req.result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      })
  );
}

export const getDay = (date: string) =>
  run<Day | undefined>('days', 'readonly', (s) => s.get(date)).then((d) => (d ? normalizeDay(d) : undefined));
export const putDay = (day: Day) => run('days', 'readwrite', (s) => s.put(day)).then(onChange);
export const deleteDay = (date: string) => run('days', 'readwrite', (s) => s.delete(date)).then(() => markDeleted(`day:${date}`));
export const allDates = () => run<IDBValidKey[]>('days', 'readonly', (s) => s.getAllKeys()).then((k) => k.map(String));
export const allDays = () => run<Day[]>('days', 'readonly', (s) => s.getAll());

export const allTodos = () => run<TodoItem[]>('todos', 'readonly', (s) => s.getAll());
/** 画面から書いたとき：更新時刻を付けて保存 */
export const putTodo = (t: TodoItem) => run('todos', 'readwrite', (s) => s.put({ ...t, updatedAt: Date.now() })).then(onChange);
export const deleteTodo = (id: string) => run('todos', 'readwrite', (s) => s.delete(id)).then(() => markDeleted(`todo:${id}`));

export const allProjects = () => run<Project[]>('projects', 'readonly', (s) => s.getAll());
export const putProject = (p: Project) => run('projects', 'readwrite', (s) => s.put(p)).then(onChange);
export const deleteProject = (id: string) => run('projects', 'readwrite', (s) => s.delete(id)).then(() => markDeleted(`project:${id}`));
export const putFile = (f: FileRec) => run('files', 'readwrite', (s) => s.put(f)).then(onChange);
export const deleteFile = (id: string) => run('files', 'readwrite', (s) => s.delete(id)).then(() => markDeleted(`file:${id}`));
export const getFile = (id: string) => run<FileRec | undefined>('files', 'readonly', (s) => s.get(id));
export const allFiles = () => run<FileRec[]>('files', 'readonly', (s) => s.getAll());
export const filesOf = (projectId: string) =>
  run<FileRec[]>('files', 'readonly', (s) => s.index('projectId').getAll(projectId));

export const allMemos = () => run<Memo[]>('memos', 'readonly', (s) => s.getAll());
export const putMemo = (m: Memo) => run('memos', 'readwrite', (s) => s.put(m)).then(onChange);
export const deleteMemo = (id: string) => run('memos', 'readwrite', (s) => s.delete(id)).then(() => markDeleted(`memo:${id}`));

export const getPhoto = (id: string) => run<Blob | undefined>('photos', 'readonly', (s) => s.get(id));
export const putPhoto = (id: string, blob: Blob) => run('photos', 'readwrite', (s) => s.put(blob, id)).then(onChange);
export const deletePhoto = (id: string) => run('photos', 'readwrite', (s) => s.delete(id)).then(() => markDeleted(`photo:${id}`))
  .then(() => run('meta', 'readwrite', (s) => s.delete(`thumb:${id}`)).catch(() => {})); // 枠用の見本（thumb.ts）も捨てる
export const allPhotoIds = () => run<IDBValidKey[]>('photos', 'readonly', (s) => s.getAllKeys()).then((k) => k.map(String));

export const allPeople = () => run<PersonCard[]>('people', 'readonly', (s) => s.getAll());
export const putPersonCard = (p: PersonCard) => run('people', 'readwrite', (s) => s.put({ ...p, updatedAt: Date.now() })).then(onChange);

// ---------- 同期のための道具（sync.ts が使う） ----------

/** 何か書き換わったら知らせてほしい人（同期の係）を登録しておく */
let changeListener: (() => void) | null = null;
export function onLocalChange(fn: () => void) { changeListener = fn; }
function onChange() { changeListener?.(); }

async function markDeleted(key: string) {
  await run('deleted', 'readwrite', (s) => s.put(Date.now(), key));
  onChange();
}
export async function allDeleted(): Promise<Map<string, number>> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const out = new Map<string, number>();
    const req = db.transaction('deleted').objectStore('deleted').openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (!c) return resolve(out);
      out.set(String(c.key), Number(c.value));
      c.continue();
    };
    req.onerror = () => reject(req.error);
  });
}
/** 同期で伝え終わった「消した控え」を捨てる（同期中に新しく消したものは残す） */
export async function forgetDeleted(keys: string[]) {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('deleted', 'readwrite');
    for (const k of keys) tx.objectStore('deleted').delete(k);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export const getMeta = <T>(key: string) => run<T | undefined>('meta', 'readonly', (s) => s.get(key));
export const setMeta = (key: string, value: unknown) => run('meta', 'readwrite', (s) => s.put(value, key));

/** ドライブから持って帰ったものを、そのままの形でしまう（更新時刻は書き換えない・知らせない） */
export const rawPut = {
  day: (d: Day) => run('days', 'readwrite', (s) => s.put(d)),
  todo: (t: TodoItem) => run('todos', 'readwrite', (s) => s.put(t)),
  person: (p: PersonCard) => run('people', 'readwrite', (s) => s.put(p)),
  photo: (id: string, blob: Blob) => run('photos', 'readwrite', (s) => s.put(blob, id)),
  project: (p: Project) => run('projects', 'readwrite', (s) => s.put(p)),
  file: (f: FileRec) => run('files', 'readwrite', (s) => s.put(f)),
  memo: (m: Memo) => run('memos', 'readwrite', (s) => s.put(m)),
};
/** ほかの端末で消されたものを消す（消した控えは残さない） */
export const rawDelete = {
  day: (date: string) => run('days', 'readwrite', (s) => s.delete(date)),
  todo: (id: string) => run('todos', 'readwrite', (s) => s.delete(id)),
  person: (name: string) => run('people', 'readwrite', (s) => s.delete(name)),
  photo: (id: string) => run('photos', 'readwrite', (s) => s.delete(id)),
  project: (id: string) => run('projects', 'readwrite', (s) => s.delete(id)),
  file: (id: string) => run('files', 'readwrite', (s) => s.delete(id)),
  memo: (id: string) => run('memos', 'readwrite', (s) => s.delete(id)),
};

/** ブラウザに「勝手に消さないで」と頼む（効くかは端末しだい） */
export async function askPersist(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}
