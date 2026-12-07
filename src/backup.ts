// まるごと1つのファイルに書き出す／戻す。アプリが消えても日記が残るように。

import * as store from './store.ts';
import type { Day, FileRec, Memo, Project, TodoItem } from './model.ts';

interface BackupFile {
  app: 'tsuzuku-nikki';
  version: 1;
  exportedAt: string;
  days: Day[];
  people: store.PersonCard[];
  todos?: TodoItem[];
  projects?: Project[];
  memos?: Memo[];
  files?: (Omit<FileRec, 'blob'> & { data: string })[];
  photos: Record<string, string>; // id -> data URL
}

const toDataUrl = (b: Blob) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });

/** includeVideos=false のときは動画を入れない（ファイルが大きくなりすぎるため。動画はドライブ同期には入る。2026-12-07） */
export async function exportBackup(includeVideos = false): Promise<string> {
  const [days, people, ids, todos, projects, fileRecs, memos] = await Promise.all([store.allDays(), store.allPeople(), store.allPhotoIds(), store.allTodos(), store.allProjects(), store.allFiles(), store.allMemos()]);
  const files = [];
  for (const { blob, ...meta } of fileRecs) files.push({ ...meta, data: await toDataUrl(blob) });
  const photos: Record<string, string> = {};
  let skipped = 0;
  for (const id of ids) {
    const b = await store.getPhoto(id);
    if (!b) continue;
    if (!includeVideos && b.type.startsWith('video/')) { skipped++; continue; }
    photos[id] = await toDataUrl(b);
  }
  const vNote = skipped ? `（動画${skipped}本は入れていません）` : '';
  const data: BackupFile = { app: 'tsuzuku-nikki', version: 1, exportedAt: new Date().toISOString(), days, people, todos, projects, memos, files, photos };
  const json = JSON.stringify(data);
  const name = `kioku-backup-${new Date().toISOString().slice(0, 10)}.json`;

  // Claudeの画面の中で試すときは、その画面の「保存」機能を使う
  const claude = (window as unknown as { claude?: { use?: (n: string) => Promise<any> } }).claude;
  if (claude?.use) {
    try {
      const dl = await claude.use('downloads');
      if (dl) {
        await dl.save({ filename: name, data: new Blob([json], { type: 'application/json' }) });
        return `日記${days.length}日分・仕事${projects.length}件・メモ${memos.length}件を書き出しました。${vNote}`;
      }
    } catch {
      return '書き出しが取り消されました。';
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return `日記${days.length}日分・仕事${projects.length}件・メモ${memos.length}件を書き出しました。${vNote}`;
}

function fromDataUrl(url: string): Blob {
  const [head, b64] = url.split(',');
  const type = /data:([^;,]+)/.exec(head)?.[1] ?? 'application/octet-stream';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

export async function importBackup(file: File): Promise<number> {
  const data = JSON.parse(await file.text()) as BackupFile;
  if (data.app !== 'tsuzuku-nikki' || !Array.isArray(data.days)) throw new Error('わたしのきおくのバックアップではありません');
  for (const [id, url] of Object.entries(data.photos ?? {})) {
    const blob = fromDataUrl(url);
    await store.putPhoto(id, blob);
  }
  for (const p of data.people ?? []) await store.putPersonCard(p);
  for (const t of data.todos ?? []) await store.putTodo(t);
  for (const p of data.projects ?? []) await store.putProject(p);
  for (const m of data.memos ?? []) await store.putMemo(m);
  for (const { data: url, ...meta } of data.files ?? []) await store.putFile({ ...meta, blob: fromDataUrl(url) });
  for (const d of data.days) await store.putDay(d);
  return data.days.length;
}
