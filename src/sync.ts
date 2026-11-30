// スマホの中の日記と、ドライブの隠し部屋を同じにそろえる係。
//
//   スマホ ──（新しいほうを運ぶ）── ドライブの隠し部屋 ──（新しいほうを運ぶ）── PC
//
// 1件ごとに1ファイル（例 day:2026-11-28）。ファイルに「版」（更新した時刻）の付せんを貼っておき、
// sync-plan.ts の段取りどおりに運ぶ。
// 仕事タブ（プロジェクト・添付）も同期する（2026-11-28 kimumitsu が決定）。添付の名前などは description に入れる。

import * as store from './store.ts';
import * as drive from './drive.ts';
import { normalizeDay, type Day, type FileRec, type Memo, type Project, type TodoItem } from './model.ts';
import { planSync, type LocalRec, type RemoteRec } from './sync-plan.ts';

type Kind = 'day' | 'todo' | 'person' | 'photo' | 'project' | 'file' | 'memo';

const splitKey = (key: string): [Kind, string] => {
  const i = key.indexOf(':');
  return [key.slice(0, i) as Kind, key.slice(i + 1)];
};

async function collectLocal(): Promise<Map<string, LocalRec>> {
  const [days, todos, people, photoIds, projects, files, memos] = await Promise.all([store.allDays(), store.allTodos(), store.allPeople(), store.allPhotoIds(), store.allProjects(), store.allFiles(), store.allMemos()]);
  const m = new Map<string, LocalRec>();
  for (const d of days) m.set(`day:${d.date}`, { v: normalizeDay(d).updatedAt });
  for (const t of todos) m.set(`todo:${t.id}`, { v: t.updatedAt ?? t.createdAt });
  for (const p of people) m.set(`person:${p.name}`, { v: p.updatedAt ?? 0 });
  // 写真は一度保存したら中身が変わらない（差し替えは別の写真になる）ので、版は 1 で固定
  for (const id of photoIds) m.set(`photo:${id}`, { v: 1 });
  for (const p of projects) m.set(`project:${p.id}`, { v: p.updatedAt });
  // 添付も入れたら中身は変わらないので、入れた時刻を版にする
  for (const f of files) m.set(`file:${f.id}`, { v: f.addedAt });
  for (const x of memos) m.set(`memo:${x.id}`, { v: x.updatedAt });
  return m;
}

async function readLocal(key: string): Promise<Blob> {
  const [kind, id] = splitKey(key);
  const json = (x: unknown) => new Blob([JSON.stringify(x)], { type: 'application/json' });
  if (kind === 'day') return json(await store.getDay(id));
  if (kind === 'todo') return json((await store.allTodos()).find((t) => t.id === id));
  if (kind === 'person') return json((await store.allPeople()).find((p) => p.name === id));
  if (kind === 'project') return json((await store.allProjects()).find((p) => p.id === id));
  if (kind === 'memo') return json((await store.allMemos()).find((m) => m.id === id));
  if (kind === 'file') {
    const f = await store.getFile(id);
    if (!f) throw new Error(`添付が見つかりません: ${id}`);
    return f.blob;
  }
  const b = await store.getPhoto(id);
  if (!b) throw new Error(`写真が見つかりません: ${id}`);
  return b;
}

/** 添付の、中身以外の情報（名前・種類・どの仕事のものか） */
async function fileMeta(id: string): Promise<string> {
  const f = await store.getFile(id);
  if (!f) return '';
  const { blob: _b, ...meta } = f;
  return JSON.stringify(meta);
}

async function writeLocal(key: string, blob: Blob, remoteId: string) {
  const [kind, id] = splitKey(key);
  if (kind === 'photo') return store.rawPut.photo(id, blob);
  if (kind === 'file') {
    const meta = JSON.parse((await drive.getAppDescription(remoteId)) || '{}') as Omit<FileRec, 'blob'>;
    return store.rawPut.file({ ...meta, id, blob: blob.type ? blob : new Blob([blob], { type: meta.type }) });
  }
  const x = JSON.parse(await blob.text());
  if (kind === 'day') return store.rawPut.day(normalizeDay(x as Day));
  if (kind === 'todo') return store.rawPut.todo(x as TodoItem);
  if (kind === 'project') return store.rawPut.project(x as Project);
  if (kind === 'memo') return store.rawPut.memo(x as Memo);
  return store.rawPut.person(x as store.PersonCard);
}

function deleteLocal(key: string) {
  const [kind, id] = splitKey(key);
  return store.rawDelete[kind](id);
}

export interface SyncResult { up: number; down: number; removed: number }

let running: Promise<SyncResult> | null = null;

/** 1回そろえる。同時に2回は走らせない */
export function syncNow(): Promise<SyncResult> {
  running ??= doSync().finally(() => { running = null; });
  return running;
}

async function doSync(): Promise<SyncResult> {
  const files = await drive.listAppFiles();
  const remote = new Map<string, RemoteRec>();
  for (const f of files) {
    // 同じ鍵のファイルが2つあったら（電波が切れて二重に作られた等）、新しいほうを使い古いほうは消す
    const v = Number(f.appProperties?.v ?? 0);
    const prev = remote.get(f.name);
    if (prev && prev.v >= v) { await drive.deleteAppFile(f.id); continue; }
    if (prev) await drive.deleteAppFile(prev.id);
    remote.set(f.name, { v, id: f.id });
  }
  const [local, deleted, known] = await Promise.all([collectLocal(), store.allDeleted(), store.getMeta<string[]>('knownRemote')]);
  const actions = planSync({ local, remote, deleted, knownRemote: new Set(known ?? []) });

  const now = new Set(remote.keys());
  const res: SyncResult = { up: 0, down: 0, removed: 0 };
  for (const a of actions) {
    if (a.do === 'download') {
      await writeLocal(a.key, await drive.getAppFile(a.remoteId), a.remoteId);
      res.down++;
    } else if (a.do === 'upload') {
      const [kind, id] = splitKey(a.key);
      await drive.putAppFile(a.key, await readLocal(a.key), { v: String(local.get(a.key)!.v) }, a.remoteId, kind === 'file' ? await fileMeta(id) : undefined);
      now.add(a.key);
      res.up++;
    } else if (a.do === 'deleteRemote') {
      await drive.deleteAppFile(a.remoteId);
      now.delete(a.key);
      res.removed++;
    } else {
      await deleteLocal(a.key);
      res.removed++;
    }
  }
  await store.setMeta('knownRemote', [...now]);
  await store.setMeta('lastSyncAt', Date.now());
  await store.forgetDeleted([...deleted.keys()]);
  return res;
}
