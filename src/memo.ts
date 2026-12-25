// 「メモ」タブ：Googleキープの代わりの、自分仕様のメモ帳（2026-11-30 kimumitsu）。
// キープの不満「探しにくい」「ほかとの連携が微妙」をなくすため：
//   ・上の検索欄で、お酒・人・アイデアをまとめて探せる（中の1本の蔵元や県でも当たる）
//   ・お酒と人は、その日の日記の「今日のできごと」に読み出す。日付から日記へ飛べる
//   ・アイデアは「ToDoにする」でToDoへ
// お酒は本人のキープの書き方どおり「1回のお店＝1件、その中に何本も」。種類（日本酒・焼酎…）で分けて見られる。

import {
  type Drink, type Memo, type MemoKind, DRINK_TYPES, MEMO_KINDS, drinkHits, isEmptyMemo, matchMemo, memoEventsOn,
  memoTags, memoTitle, newDrink, newMemo, parseDrinkNotes, sortMemos, uid,
} from './model.ts';
import * as store from './store.ts';
import { h, clear } from './dom.ts';
import { openPhotoEditor } from './editor-ui.ts';
import { openViewer } from './viewer.ts';

export interface MemoHooks {
  today: () => string;
  goDiary: (date: string) => void;
  addTodo: (text: string) => void;
}

let memos: Memo[] = [];
let openId: string | null = null;
let kindFilter: MemoKind | 'all' = 'all';
let typeFilter = ''; // お酒の種類で絞る（空＝全部）
let query = '';
let importing = false;
let confirmDel = false;
let rerender: () => void = () => {};
let hooks: MemoHooks;
const photoUrls = new Map<string, string>();

export async function loadMemo(render: () => void, hk: MemoHooks) {
  rerender = render;
  hooks = hk;
  memos = await store.allMemos();
}

/** 日記の「今日のできごと」に出す行（お酒と人） */
export const memoEventsFor = (date: string) => memoEventsOn(memos, date);

export function memoHeader(): { title: string; sub: string; small: boolean } {
  const m = current();
  if (m) return { title: `${MEMO_KINDS[m.kind].icon} ${MEMO_KINDS[m.kind].label}`, sub: m.kind === 'drink' ? m.sub : '', small: false };
  return { title: 'メモ', sub: `${memos.length}件`, small: false };
}

const current = () => memos.find((m) => m.id === openId) ?? null;

// ---- 保存（文字入力は画面を描き直さずに、少し待ってから保存） ----
let timer: number | undefined;
function update(m: Memo, redraw = true) {
  const next = { ...m, updatedAt: Date.now() };
  memos = memos.map((x) => (x.id === m.id ? next : x));
  if (redraw) rerender();
  clearTimeout(timer);
  timer = window.setTimeout(() => { timer = undefined; store.putMemo(next); }, 300);
}

/** 画面を離れるとき：書きかけを保存。何も書いていないメモは残さない */
export async function flushMemo() {
  const m = current();
  if (!m) return;
  clearTimeout(timer);
  timer = undefined;
  if (isEmptyMemo(m)) {
    memos = memos.filter((x) => x.id !== m.id);
    await store.deleteMemo(m.id);
  } else {
    await store.putMemo(m);
  }
}

export async function openMemo(id: string | null) {
  await flushMemo();
  openId = id;
  confirmDel = false;
  importing = false;
  rerender();
  window.scrollTo({ top: 0 });
}

async function create(kind: MemoKind) {
  const m = newMemo(kind, hooks.today(), typeFilter || DRINK_TYPES[0]);
  if (kind === 'drink') m.drinks = [newDrink()];
  memos = [...memos, m];
  await openMemo(m.id);
  requestAnimationFrame(() => document.getElementById(kind === 'idea' ? 'mm-body' : 'mm-title')?.focus());
}

// ================= 一覧 =================
export function memoView(): (Node | null)[] {
  const m = current();
  return m ? detail(m) : list();
}

function list(): (Node | null)[] {
  const q = h('input', { id: 'memo-q', type: 'search', placeholder: '探す（銘柄・蔵元・県・店・名前・#タグ…）', autocomplete: 'off', enterkeyhint: 'search', 'aria-label': 'メモを探す' }) as HTMLInputElement;
  q.value = query;
  const results = h('div', { class: 'memo-results' });
  q.addEventListener('input', () => { query = q.value; fillResults(results); });

  const kindChip = (k: MemoKind | 'all', label: string) =>
    h('button', { type: 'button', class: kindFilter === k ? 'chip on' : 'chip quiet', onclick: () => { kindFilter = k; typeFilter = ''; rerender(); } }, label);
  const typeChip = (t: string, label: string) =>
    h('button', { type: 'button', class: typeFilter === t ? 'chip on' : 'chip quiet', onclick: () => { typeFilter = t; rerender(); } }, label);
  const newBtn = (k: MemoKind) =>
    h('button', { type: 'button', class: `new-memo tone-${MEMO_KINDS[k].tone}`, onclick: () => create(k) }, `＋ ${MEMO_KINDS[k].icon} ${MEMO_KINDS[k].label}`);

  // よく使うタグ（タップでそのタグを探す）
  const count = new Map<string, number>();
  for (const m of memos) for (const t of memoTags(m)) count.set(t, (count.get(t) ?? 0) + 1);
  const tags = [...count].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([t]) => t);

  fillResults(results);
  return [
    h('section', { class: 'sec tone-sky memo-top' },
      h('div', { class: 'memo-search' }, q),
      h('div', { class: 'when' },
        kindChip('all', 'すべて'),
        ...(Object.keys(MEMO_KINDS) as MemoKind[]).map((k) => kindChip(k, `${MEMO_KINDS[k].icon} ${MEMO_KINDS[k].label}`))),
      kindFilter === 'drink'
        ? h('div', { class: 'when drink-types' }, typeChip('', '全部'), ...DRINK_TYPES.map((t) => typeChip(t, t)))
        : null,
      tags.length
        ? h('div', { class: 'memo-tags' }, ...tags.map((t) =>
            h('button', { type: 'button', class: 'tag', onclick: () => { query = `#${t}`; rerender(); } }, `#${t}`)))
        : null),
    h('div', { class: 'new-memos' }, newBtn('drink'), newBtn('person'), newBtn('idea')),
    kindFilter === 'drink' || kindFilter === 'all'
      ? h('button', { type: 'button', class: 'chip quiet import-btn', onclick: () => { importing = !importing; rerender(); } }, importing ? 'キープからの取り込みをやめる' : 'キープのお酒メモを取り込む')
      : null,
    importing ? importBox() : null,
    results,
  ];
}

function filtered(): Memo[] {
  return sortMemos(memos).filter((m) =>
    (kindFilter === 'all' || m.kind === kindFilter) &&
    (!typeFilter || (m.kind === 'drink' && m.sub === typeFilter)) &&
    matchMemo(m, query) &&
    // 作ったばかりで空のものは一覧に出さない
    !isEmptyMemo(m));
}

function fillResults(box: HTMLElement) {
  clear(box);
  const items = filtered();
  if (!items.length) {
    box.append(h('p', { class: 'empty center' }, memos.length ? '見つかりませんでした' : 'お酒の記録、出会った人、思いついたことを書いておけます。'));
    return;
  }
  if (query.trim()) box.append(h('p', { class: 'memo-count' }, `${items.length}件`));
  box.append(h('ul', { class: 'memo-list' }, ...items.map((m) => h('li', {}, card(m)))));
}

const showDate = (d: string) => d.replaceAll('-', '.');

function card(m: Memo) {
  const k = MEMO_KINDS[m.kind];
  const hits = drinkHits(m, query);
  const head = h('span', { class: 'mc-head' },
    h('span', { 'aria-hidden': 'true' }, k.icon),
    h('span', { class: 'mc-date' }, showDate(m.date)),
    m.kind === 'drink' && m.sub ? h('span', { class: 'mc-type' }, m.sub) : null,
    m.photoId ? h('span', { class: 'mc-photo', 'aria-label': '写真あり' }, '▣') : null);
  let body: Node | null = null;
  if (m.kind === 'drink') {
    const ds = (m.drinks ?? []).filter((d) => d.name.trim());
    body = ds.length
      ? h('span', { class: 'mc-drinks' }, ...ds.map((d) =>
          h('span', { class: `mc-drink${hits.has(d.id) ? ' hit' : ''}` },
            d.fav ? h('span', { class: 'fav' }, '◎') : null,
            d.name,
            d.origin ? h('span', { class: 'mc-origin' }, ` ${d.origin}`) : null)))
      : null;
  } else if (m.kind === 'person') {
    const line = [m.sub, m.place].filter((x) => x.trim()).join(' ・ ');
    body = line ? h('span', { class: 'mc-sub' }, line) : null;
  } else {
    const rest = m.body.trim().split('\n').slice(1).join(' ').trim();
    body = rest ? h('span', { class: 'mc-sub clamp' }, rest) : null;
  }
  return h('button', { class: `sec tone-${k.tone} memo-card`, onclick: () => openMemo(m.id) },
    head,
    h('span', { class: 'mc-title' }, memoTitle(m) || '（無題）'),
    body);
}

// ---- キープから取り込む ----
function importBox() {
  let type = typeFilter || DRINK_TYPES[0];
  const ta = h('textarea', { id: 'mm-import', rows: '8', placeholder: '20241115　店の名前@地名\n■銘柄　純米吟醸　◎\n　蔵元@県\n　感想…', 'aria-label': 'キープのメモを貼る' }) as HTMLTextAreaElement;
  const seg = h('div', { class: 'when' });
  const paint = () => { clear(seg); for (const t of DRINK_TYPES) seg.append(h('button', { type: 'button', class: t === type ? 'chip on' : 'chip quiet', onclick: () => { type = t; paint(); } }, t)); };
  paint();
  const note = h('p', { class: 'soon' }, 'キープのメモをまるごとコピーして貼ってください。「8けたの日付 店@地名」で1回分、「■」で1本と読み取ります。◎はお気に入りに。');
  const go = async () => {
    const got = parseDrinkNotes(ta.value, type);
    if (!got.length) { note.textContent = '読み取れませんでした。「20241115　店@地名」の行から始まっているか見てください。'; return; }
    for (const m of got) await store.putMemo(m);
    memos = [...memos, ...got];
    importing = false;
    kindFilter = 'drink';
    typeFilter = type;
    query = '';
    rerender();
    toast(`${type}の記録を${got.length}件（${got.reduce((n, m) => n + (m.drinks?.length ?? 0), 0)}本）取り込みました`);
  };
  return h('section', { class: 'sec tone-sun' },
    h('div', { class: 'sec-head' }, h('h2', {}, 'キープから取り込む')),
    h('span', { class: 'field-label' }, 'このメモの種類'), seg,
    ta, note,
    h('button', { type: 'button', class: 'send', onclick: go }, '取り込む'));
}

// ================= 1件の中身 =================
function detail(m: Memo): (Node | null)[] {
  const k = MEMO_KINDS[m.kind];
  const text = (id: string, key: 'title' | 'sub' | 'place', placeholder: string, max = 60) => {
    const el = h('input', { id, type: 'text', placeholder, maxlength: String(max), autocomplete: 'off' }) as HTMLInputElement;
    el.value = m[key];
    el.addEventListener('input', () => update({ ...current()!, [key]: el.value }, false));
    return el;
  };
  const field = (id: string, label: string, el: HTMLElement) => h('label', { class: 'field', for: id }, h('span', { class: 'field-label' }, label), el);
  const dateIn = h('input', { id: 'mm-date', type: 'date', value: m.date }) as HTMLInputElement;
  dateIn.addEventListener('change', () => { if (dateIn.value) update({ ...current()!, date: dateIn.value }); });
  const bodyIn = area('mm-body', m.body, m.kind === 'idea' ? '思いついたこと（1行目が見出しに。#タグも付けられます）' : m.kind === 'person' ? 'どんな人か、話したこと' : 'お店のこと、ひとこと', (v) => update({ ...current()!, body: v }, false), m.kind === 'idea' ? 8 : 3);

  const main: (Node | null)[] = [];
  if (m.kind === 'drink') {
    const typeSeg = h('div', { class: 'when' }, ...DRINK_TYPES.map((t) =>
      h('button', { type: 'button', class: m.sub === t ? 'chip on' : 'chip quiet', onclick: () => update({ ...current()!, sub: t }) }, t)));
    main.push(
      h('section', { class: `sec tone-${k.tone}` },
        typeSeg,
        h('div', { class: 'period' }, field('mm-date', '日付', dateIn)),
        h('div', { class: 'period' }, field('mm-title', '店', text('mm-title', 'title', '店の名前')), field('mm-place', '地名', text('mm-place', 'place', '例：中津', 30)))),
      ...(m.drinks ?? []).map((d, i) => drinkCard(m, d, i)),
      h('button', { type: 'button', class: 'add-files tone-sun', onclick: () => addDrink() }, '＋ 1本足す'),
      h('section', { class: 'sec tone-sky' }, h('span', { class: 'field-label' }, 'ひとこと'), bodyIn, photoBox(m)));
  } else if (m.kind === 'person') {
    main.push(h('section', { class: `sec tone-${k.tone}` },
      field('mm-title', '名前', text('mm-title', 'title', '名前', 30)),
      field('mm-sub', '肩書き・所属', text('mm-sub', 'sub', '例：〇〇社 音響部')),
      h('div', { class: 'period' }, field('mm-place', 'どこで会ったか', text('mm-place', 'place', '例：〇〇の打ち上げ')), field('mm-date', '日付', dateIn)),
      h('span', { class: 'field-label' }, 'メモ'), bodyIn,
      photoBox(m)));
  } else {
    main.push(h('section', { class: `sec tone-${k.tone}` },
      bodyIn,
      h('div', { class: 'period' }, field('mm-date', '日付', dateIn)),
      h('button', { type: 'button', class: 'chip', onclick: () => { const t = memoTitle(current()!); if (t) { hooks.addTodo(t); toast('今日のToDoに入れました'); } } }, '☑ ToDoにする'),
      photoBox(m)));
  }

  return [
    h('button', { class: 'back', onclick: () => openMemo(null) }, '‹ メモの一覧'),
    ...main,
    h('div', { class: 'memo-actions' },
      h('button', { type: 'button', class: 'chip', onclick: async () => { const d = current()!.date; await openMemo(null); hooks.goDiary(d); } }, `✎ ${showDate(m.date)} の日記へ`)),
    confirmDel
      ? h('div', { class: 'danger-zone' },
          h('span', {}, 'このメモを消します。'),
          h('button', { class: 'chip quiet', onclick: () => { confirmDel = false; rerender(); } }, 'やめる'),
          h('button', { class: 'chip danger', onclick: () => removeMemo(m) }, '消す'))
      : h('button', { class: 'chip quiet delete-project', onclick: () => { confirmDel = true; rerender(); } }, 'このメモを消す'),
  ];
}

function drinkCard(m: Memo, d: Drink, i: number) {
  const setD = (patch: Partial<Drink>, redraw = false) => {
    const cur = current()!;
    update({ ...cur, drinks: (cur.drinks ?? []).map((x) => (x.id === d.id ? { ...x, ...patch } : x)) }, redraw);
  };
  const inp = (key: 'name' | 'maker' | 'origin', placeholder: string, max: number) => {
    const el = h('input', { id: `dk-${key}-${i}`, type: 'text', placeholder, maxlength: String(max), autocomplete: 'off', class: `dk-${key}` }) as HTMLInputElement;
    el.value = d[key];
    el.addEventListener('input', () => setD({ [key]: el.value }));
    return el;
  };
  return h('section', { class: 'sec tone-sun drink' },
    h('div', { class: 'dk-row' },
      inp('name', '銘柄（純米吟醸・山田錦・しぼりたて…も）', 80),
      h('button', { type: 'button', class: d.fav ? 'fav-btn on' : 'fav-btn', 'aria-pressed': String(d.fav), 'aria-label': 'お気に入り', onclick: () => setD({ fav: !d.fav }, true) }, '◎'),
      h('button', { class: 'del', 'aria-label': `${d.name || 'この1本'}を消す`, onclick: () => { const cur = current()!; update({ ...cur, drinks: (cur.drinks ?? []).filter((x) => x.id !== d.id) }); } }, '×')),
    h('div', { class: 'dk-row' }, inp('maker', '蔵元', 40), h('span', { class: 'dk-at', 'aria-hidden': 'true' }, '@'), inp('origin', '県', 12)),
    area(`dk-note-${i}`, d.note, '味・スペック（瓶火入れ1回 など）', (v) => setD({ note: v }), 2));
}

function addDrink() {
  const cur = current()!;
  const n = (cur.drinks ?? []).length;
  update({ ...cur, drinks: [...(cur.drinks ?? []), newDrink()] });
  requestAnimationFrame(() => document.getElementById(`dk-name-${n}`)?.focus());
}

/** 打つと高さが伸びる欄 */
function area(id: string, value: string, placeholder: string, onInput: (v: string) => void, rows: number) {
  const el = h('textarea', { id, rows: String(rows), placeholder, class: 'memo-area' }) as HTMLTextAreaElement;
  el.value = value;
  const grow = () => { el.style.height = 'auto'; el.style.height = `${el.scrollHeight + 2}px`; };
  el.addEventListener('input', () => { onInput(el.value); grow(); });
  requestAnimationFrame(grow);
  return el;
}

// ---- 写真（1件に1枚） ----
function photoBox(m: Memo) {
  if (!m.photoId) return h('button', { type: 'button', class: 'chip quiet', onclick: () => pickPhoto() }, '＋ 写真');
  const img = h('img', { class: 'memo-photo', alt: '写真' }) as HTMLImageElement;
  photoUrl(m.photoId).then((u) => { if (u) img.src = u; });
  return h('button', { type: 'button', class: 'memo-photo-btn', 'aria-label': '写真を大きく見る', onclick: async () => {
    const u = await photoUrl(m.photoId!);
    if (u) openViewer([u], 0, [{ label: '差し替え', run: () => pickPhoto() }, { label: '外す', quiet: true, run: () => removePhoto() }]);
  } }, img);
}

async function photoUrl(id: string) {
  if (photoUrls.has(id)) return photoUrls.get(id)!;
  const b = await store.getPhoto(id);
  if (!b) return null;
  const u = URL.createObjectURL(b);
  photoUrls.set(id, u);
  return u;
}

function pickPhoto() {
  const input = h('input', { type: 'file', accept: 'image/*,.heic,.heif' }) as HTMLInputElement;
  input.onchange = async () => {
    const f = input.files?.[0];
    if (!f) return;
    const blob = await openPhotoEditor(f);
    if (!blob) return;
    const id = uid();
    await store.putPhoto(id, blob);
    const old = current()?.photoId;
    update({ ...current()!, photoId: id });
    if (old) await store.deletePhoto(old);
  };
  input.click();
}

async function removePhoto() {
  const old = current()?.photoId;
  update({ ...current()!, photoId: undefined });
  if (old) await store.deletePhoto(old);
}

async function removeMemo(m: Memo) {
  clearTimeout(timer);
  timer = undefined;
  memos = memos.filter((x) => x.id !== m.id);
  if (m.photoId) await store.deletePhoto(m.photoId);
  await store.deleteMemo(m.id);
  openId = null;
  confirmDel = false;
  rerender();
}

function toast(msg: string) {
  const el = h('div', { class: 'toast', role: 'status' }, msg);
  document.body.append(el);
  setTimeout(() => el.remove(), 3000);
}
