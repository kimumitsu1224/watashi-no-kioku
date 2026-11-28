// 端末の中のデータベース（IndexedDB）に日記と写真をしまう係。
// たとえると、days が日記帳の本体、photos が写真用の別ポケット、people が名刺ホルダー、todos が別冊のToDo手帳、projects と files が仕事ファイルと添付フォルダ。

import { type Day, type FileRec, type Kind, type Project, type TodoItem, normalizeDay } from './model.ts';

const DB_NAME = 'tsuzuku-nikki'; // 名前は「わたしのきおく」に変えたが、保存場所の名前はそのまま（変えると今までのデータが見えなくなる）
const DB_VER = 3;

export interface PersonCard {
  name: string;
  desc: string;
  kind: Kind;
  lastSeen: string;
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
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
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
export const putDay = (day: Day) => run('days', 'readwrite', (s) => s.put(day));
export const deleteDay = (date: string) => run('days', 'readwrite', (s) => s.delete(date));
export const allDates = () => run<IDBValidKey[]>('days', 'readonly', (s) => s.getAllKeys()).then((k) => k.map(String));
export const allDays = () => run<Day[]>('days', 'readonly', (s) => s.getAll());

export const allTodos = () => run<TodoItem[]>('todos', 'readonly', (s) => s.getAll());
export const putTodo = (t: TodoItem) => run('todos', 'readwrite', (s) => s.put(t));
export const deleteTodo = (id: string) => run('todos', 'readwrite', (s) => s.delete(id));

export const allProjects = () => run<Project[]>('projects', 'readonly', (s) => s.getAll());
export const putProject = (p: Project) => run('projects', 'readwrite', (s) => s.put(p));
export const deleteProject = (id: string) => run('projects', 'readwrite', (s) => s.delete(id));
export const putFile = (f: FileRec) => run('files', 'readwrite', (s) => s.put(f));
export const deleteFile = (id: string) => run('files', 'readwrite', (s) => s.delete(id));
export const allFiles = () => run<FileRec[]>('files', 'readonly', (s) => s.getAll());
export const filesOf = (projectId: string) =>
  run<FileRec[]>('files', 'readonly', (s) => s.index('projectId').getAll(projectId));

export const getPhoto = (id: string) => run<Blob | undefined>('photos', 'readonly', (s) => s.get(id));
export const putPhoto = (id: string, blob: Blob) => run('photos', 'readwrite', (s) => s.put(blob, id));
export const deletePhoto = (id: string) => run('photos', 'readwrite', (s) => s.delete(id));
export const allPhotoIds = () => run<IDBValidKey[]>('photos', 'readonly', (s) => s.getAllKeys()).then((k) => k.map(String));

export const allPeople = () => run<PersonCard[]>('people', 'readonly', (s) => s.getAll());
export const putPersonCard = (p: PersonCard) => run('people', 'readwrite', (s) => s.put(p));

/** ブラウザに「勝手に消さないで」と頼む（効くかは端末しだい） */
export async function askPersist(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}
