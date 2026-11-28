// 「仕事」タブ：プロジェクトごとに、名前と時期／関係した人／メモ／添付フォルダをまとめる。
// たとえると、1件ごとのクリアファイル。表紙に名前と時期、中に名刺とメモと資料。

import { type FileRec, type Project, LIMITS, formatPeriod, formatSize, newProject, sortProjects, uid } from './model.ts';
import * as store from './store.ts';
import { h } from './dom.ts';

const MAX_FILE = 100 * 1024 * 1024; // 1ファイル100MBまで

let projects: Project[] = [];
let openId: string | null = null;
let files: FileRec[] = []; // 開いている仕事の添付
let confirmDel: string | null = null; // 「本当に消す？」を出している対象
const urls = new Map<string, string>();
let rerender: () => void = () => {};

export async function loadWork(render: () => void) {
  rerender = render;
  projects = await store.allProjects();
  if (openId) files = await store.filesOf(openId);
}

export function workTitle(): { title: string; sub: string } {
  const p = current();
  return p ? { title: p.name || '名前のない仕事', sub: formatPeriod(p.start, p.end) || '時期は未記入' } : { title: '仕事', sub: `${projects.length}件` };
}

export function isWorkOpen() {
  return !!current();
}

const current = () => projects.find((p) => p.id === openId) ?? null;

// ---- 保存（文字入力は画面を描き直さずに、少し待ってから保存） ----
let timer: number | undefined;
function update(p: Project, redraw = true) {
  const next = { ...p, updatedAt: Date.now() };
  projects = projects.map((x) => (x.id === p.id ? next : x));
  if (redraw) rerender();
  clearTimeout(timer);
  timer = window.setTimeout(() => store.putProject(next), 300);
}
export function flushWork() {
  const p = current();
  if (timer !== undefined && p) { clearTimeout(timer); store.putProject(p); }
}

async function open(id: string | null) {
  flushWork();
  openId = id;
  confirmDel = null;
  files = id ? await store.filesOf(id) : [];
  rerender();
  window.scrollTo({ top: 0 });
}

async function create() {
  const p = newProject();
  projects = [...projects, p];
  await store.putProject(p);
  await open(p.id);
  requestAnimationFrame(() => document.getElementById('pj-name')?.focus());
}

// ---- 一覧 ----
export function workView(): Node[] {
  const p = current();
  return p ? detail(p) : list();
}

function list(): Node[] {
  const items = sortProjects(projects);
  return [
    h('button', { class: 'new-project', onclick: create }, h('span', { class: 'plus' }, '＋'), '新しい仕事'),
    items.length
      ? h('ul', { class: 'projects' }, ...items.map((p) =>
          h('li', {},
            h('button', { class: 'sec tone-sky project-card', onclick: () => open(p.id) },
              h('span', { class: 'pc-period' }, formatPeriod(p.start, p.end) || '時期は未記入'),
              h('span', { class: 'pc-name' }, p.name || '名前のない仕事'),
              h('span', { class: 'pc-meta' },
                h('span', {}, `人 ${p.people.length}`),
                h('span', {}, `ファイル ${p.fileIds.length}`),
                p.memo ? h('span', {}, 'メモあり') : null)))))
      : h('p', { class: 'empty center' }, '仕事ごとに、関わった人やメモ、できあがったファイルをまとめておけます。'),
  ];
}

// ---- 1件の中身 ----
function detail(p: Project): Node[] {
  const field = (id: string, label: string, el: HTMLElement) => h('label', { class: 'field', for: id }, h('span', { class: 'field-label' }, label), el);
  const nameIn = h('input', { id: 'pj-name', type: 'text', value: p.name, placeholder: '例：ドラマ〇〇 第3話 MA', maxlength: '60', autocomplete: 'off' }) as HTMLInputElement;
  nameIn.addEventListener('input', () => update({ ...current()!, name: nameIn.value }, false));
  nameIn.addEventListener('change', () => rerender());
  const dateIn = (id: string, key: 'start' | 'end') => {
    const el = h('input', { id, type: 'date', value: p[key] }) as HTMLInputElement;
    el.addEventListener('change', () => update({ ...current()!, [key]: el.value }));
    return el;
  };
  const memo = h('textarea', { id: 'pj-memo', rows: '6', placeholder: '得たこと、大変だったこと、次に活かすこと' }) as HTMLTextAreaElement;
  memo.value = p.memo;
  memo.addEventListener('input', () => update({ ...current()!, memo: memo.value }, false));

  return [
    h('button', { class: 'back', onclick: () => open(null) }, '‹ 仕事の一覧'),

    h('section', { class: 'sec tone-sky' },
      h('div', { class: 'sec-head' }, h('span', { class: 'sec-no' }, '1'), h('h2', {}, '仕事の名前と時期')),
      field('pj-name', '名前', nameIn),
      h('div', { class: 'period' },
        field('pj-start', 'いつから', dateIn('pj-start', 'start')),
        h('span', { class: 'period-dash', 'aria-hidden': 'true' }, '–'),
        field('pj-end', 'いつまで（空なら進行中）', dateIn('pj-end', 'end'))),
      h('p', { class: 'period-show' }, formatPeriod(p.start, p.end) || '　')),

    h('section', { class: 'sec tone-pink' },
      h('div', { class: 'sec-head' }, h('span', { class: 'sec-no' }, '2'), h('h2', {}, '関係した人'), h('span', { class: 'sec-hint' }, '名前と肩書き・部署')),
      p.people.length
        ? h('ul', { class: 'people' }, ...p.people.map((m) =>
            h('li', { class: 'person' },
              h('span', { class: 'p-name' }, m.name),
              h('span', { class: 'p-desc' }, m.role),
              h('button', { class: 'del', 'aria-label': `${m.name}を消す`, onclick: () => update({ ...p, people: p.people.filter((x) => x.id !== m.id) }) }, '×'))))
        : null,
      memberForm(p)),

    h('section', { class: 'sec tone-sun' },
      h('div', { class: 'sec-head' }, h('span', { class: 'sec-no' }, '3'), h('h2', {}, 'メモ'), h('span', { class: 'sec-hint' }, '自動で保存')),
      memo),

    h('section', { class: 'sec tone-aqua' },
      h('div', { class: 'sec-head' }, h('span', { class: 'sec-no' }, '4'), h('h2', {}, '添付フォルダ'), h('span', { class: 'sec-hint' }, `${files.length}件`)),
      folder(p)),

    confirmDel === p.id
      ? h('div', { class: 'danger-zone' },
          h('span', {}, '添付ファイルもまとめて消えます。'),
          h('button', { class: 'chip quiet', onclick: () => { confirmDel = null; rerender(); } }, 'やめる'),
          h('button', { class: 'chip danger', onclick: () => removeProject(p) }, '消す'))
      : h('button', { class: 'chip quiet delete-project', onclick: () => { confirmDel = p.id; rerender(); } }, 'この仕事を消す'),
  ];
}

function memberForm(p: Project) {
  const nameIn = h('input', { id: 'pm-name', type: 'text', placeholder: '名前', maxlength: '20', autocomplete: 'off' }) as HTMLInputElement;
  const roleIn = h('input', { id: 'pm-role', type: 'text', placeholder: '肩書き・部署', maxlength: String(LIMITS.descChars), autocomplete: 'off' }) as HTMLInputElement;
  return h('form', { class: 'member-form', onsubmit: (e: Event) => {
      e.preventDefault();
      const name = nameIn.value.trim();
      if (!name) { nameIn.focus(); return; }
      update({ ...p, people: [...p.people, { id: uid(), name, role: roleIn.value.trim() }] });
      requestAnimationFrame(() => document.getElementById('pm-name')?.focus());
    } },
    nameIn, roleIn, h('button', { type: 'submit', class: 'add-btn', 'aria-label': '追加' }, '＋'));
}

// ---- 添付フォルダ ----
function folder(p: Project) {
  const picker = h('input', { type: 'file', multiple: true, hidden: true }) as HTMLInputElement;
  picker.addEventListener('change', () => addFiles(p, [...(picker.files ?? [])]));
  const images = files.filter((f) => f.type.startsWith('image/'));
  const others = files.filter((f) => !f.type.startsWith('image/'));
  return h('div', { class: 'folder' },
    images.length
      ? h('div', { class: 'thumbs' }, ...images.map((f) => {
          const img = h('img', { alt: f.name, loading: 'lazy', src: url(f) });
          return h('div', { class: 'thumb' },
            h('button', { class: 'thumb-open', 'aria-label': `${f.name}を大きく見る`, onclick: () => viewImage(f) }, img),
            delFile(p, f, true));
        }))
      : null,
    others.length
      ? h('ul', { class: 'file-list' }, ...others.map((f) =>
          h('li', { class: 'file-row' },
            h('span', { class: 'file-ext', 'aria-hidden': 'true' }, ext(f.name)),
            h('button', { class: 'file-name', title: 'この端末に保存する', onclick: () => saveOut(f) }, f.name),
            h('span', { class: 'file-size' }, formatSize(f.size)),
            delFile(p, f, false))))
      : null,
    !files.length ? h('p', { class: 'empty' }, '写真やできあがったファイルを入れておけます。') : null,
    h('button', { class: 'add-files', onclick: () => picker.click() }, '＋ ファイルや写真を入れる'),
    picker);
}

function delFile(p: Project, f: FileRec, overlay: boolean) {
  if (confirmDel === f.id) {
    return h('span', { class: overlay ? 'confirm-del overlay' : 'confirm-del' },
      h('button', { class: 'chip danger', onclick: () => removeFile(p, f) }, '消す'),
      h('button', { class: 'chip quiet', onclick: () => { confirmDel = null; rerender(); } }, 'やめる'));
  }
  return h('button', { class: overlay ? 'del overlay' : 'del', 'aria-label': `${f.name}を消す`, onclick: () => { confirmDel = f.id; rerender(); } }, '×');
}

async function addFiles(p: Project, list: File[]) {
  const tooBig = list.filter((f) => f.size > MAX_FILE);
  const recs: FileRec[] = list.filter((f) => f.size <= MAX_FILE).map((f) => ({
    id: uid(), projectId: p.id, name: f.name, type: f.type || 'application/octet-stream', size: f.size, addedAt: Date.now(), blob: f,
  }));
  for (const r of recs) await store.putFile(r);
  files = [...files, ...recs];
  update({ ...current()!, fileIds: [...current()!.fileIds, ...recs.map((r) => r.id)] });
  if (tooBig.length) toast(`${tooBig.map((f) => f.name).join('、')} は100MBを超えるので入れられませんでした。`);
}

async function removeFile(p: Project, f: FileRec) {
  confirmDel = null;
  files = files.filter((x) => x.id !== f.id);
  const u = urls.get(f.id);
  if (u) { URL.revokeObjectURL(u); urls.delete(f.id); }
  update({ ...p, fileIds: p.fileIds.filter((id) => id !== f.id) });
  await store.deleteFile(f.id);
}

async function removeProject(p: Project) {
  for (const f of await store.filesOf(p.id)) await store.deleteFile(f.id);
  await store.deleteProject(p.id);
  projects = projects.filter((x) => x.id !== p.id);
  clearTimeout(timer);
  timer = undefined;
  await open(null);
}

const ext = (name: string) => (name.includes('.') ? name.split('.').pop()!.slice(0, 4).toUpperCase() : 'FILE');

function url(f: FileRec) {
  if (!urls.has(f.id)) urls.set(f.id, URL.createObjectURL(f.blob));
  return urls.get(f.id)!;
}

function viewImage(f: FileRec) {
  const close = () => { el.remove(); document.body.classList.remove('locked'); };
  const el = h('div', { class: 'viewer', role: 'dialog', 'aria-modal': 'true', 'aria-label': f.name, onclick: close },
    h('img', { src: url(f), alt: f.name }),
    h('div', { class: 'viewer-bar' },
      h('span', {}, f.name),
      h('button', { class: 'chip', onclick: (e: Event) => { e.stopPropagation(); saveOut(f); } }, '保存'),
      h('button', { class: 'chip', onclick: close }, '閉じる')));
  document.body.append(el);
  document.body.classList.add('locked');
}

/** ファイルを端末に書き出す（Claudeの画面の中では、その画面の保存機能を使う） */
async function saveOut(f: FileRec) {
  const claude = (window as unknown as { claude?: { use?: (n: string) => Promise<any> } }).claude;
  if (claude?.use) {
    try {
      const dl = await claude.use('downloads');
      if (dl) { await dl.save({ filename: f.name, data: f.blob }); return; }
    } catch {
      return;
    }
  }
  const a = h('a', { href: url(f), download: f.name }) as HTMLAnchorElement;
  a.click();
}

function toast(msg: string) {
  const el = h('div', { class: 'toast', role: 'alert' }, msg);
  document.body.append(el);
  setTimeout(() => el.remove(), 4000);
}

