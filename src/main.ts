declare const __BUILD__: string;
import './style.css';
import {
  type Day, type PhotoRef, type DueType, type Kind, type Person, type TodoItem, LIMITS, HINTS,
  addDays, attentionCount, calendarItems, tapHeart, normalizeDay, dayLabel, daysLeft, doneOn, emptyDay, groupTodos, isEmpty, setDone,
  streak, charCount, uid, weekdayJa, ymd,
} from './model.ts';
import * as store from './store.ts';
import { openPhotoEditor } from './editor-ui.ts';
import { exportBackup, importBackup } from './backup.ts';
import { h, clear } from './dom.ts';
import * as drive from './drive.ts';
import * as sync from './sync.ts';
import * as google from './google.ts';
import * as notify from './notify.ts';
import { openViewer } from './viewer.ts';
import { prefetchThumbs, thumbNow, thumbUrl } from './thumb.ts';
import { canMakeVideo, openVideoEditor, resumeVideo, type Clip } from './video-ui.ts';
import { SCOPES, SCOPE as SCOPES_BY } from './google-config.ts';
import { openCalendar, pickDate } from './calendar.ts';
import { flushWork, isWorkOpen, loadWork, workTitle, workView } from './work.ts';
import { flushMemo, loadMemo, memoEventsFor, memoHeader, memoView, openMemo } from './memo.ts';

type Tab = 'diary' | 'todo' | 'memo' | 'work';
const tabFromHash = (): Tab => (location.hash === '#todo' ? 'todo' : location.hash === '#work' ? 'work' : location.hash === '#memo' ? 'memo' : 'diary');

// ---- 状態 ----
let today = ymd(new Date());
let tab: Tab = tabFromHash();
let date = today;
let day: Day = emptyDay(date);
let saved = false;
let dates: string[] = [];
let cards: store.PersonCard[] = [];
let todos: TodoItem[] = [];
let showDone = false;
// ToDo入力欄の選択は、続けて何件も書けるように覚えておく
let newDue: DueType = 'on';
let newDate = today;
let newText = '';
const photoUrls = new Map<string, string>();
let shotsDate = ''; // ベストショットを最後に描いた日（日送りの直後かどうか）

const root = document.getElementById('app')!;

// ---- 日記の保存（入力のたびに少し待ってからまとめて保存） ----
let saveTimer: number | undefined;
function commit(next: Day) {
  day = { ...next, updatedAt: Date.now() };
  render();
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(persist, 350);
}
async function persist() {
  saveTimer = undefined;
  const d = day;
  // ×で消したカレンダーの予定の控えだけでも残す（ただし「書いた日」には数えない）
  if (isEmpty(d) && !d.hiddenCal?.length && !d.hidden?.length && !d.fixed && !d.events.length) {
    if (saved) { await store.deleteDay(d.date); saved = false; }
  } else {
    await store.putDay(d);
    saved = true;
  }
  dates = await writtenDates();
  // 保存のあとは「続けて◯日」の数字だけ書き換える（帯ごと作り直すと、押している最中の星が消えてしまう）
  const st = headerEl?.querySelector('.streak');
  if (tab === 'diary' && st) { const n = streak(dates, today); st.textContent = n > 0 ? `続けて ${n}日` : '今日から1日目'; }
}

// ---- ToDo の保存（1件ずつすぐ保存） ----
// ToDo を書いた・チェックした・消したときに合鍵が切れていたら、その操作をきっかけにログインし直して
// Googleカレンダーへすぐ伝える（ボタンを押した瞬間でないとブラウザがログインの窓を止めるため、ここで呼ぶ。2026-11-30）
function loginForTodo() {
  if (drive.isConfigured() && !drive.hasToken() && everSynced) runSync(true);
}
async function saveTodo(t: TodoItem) {
  loginForTodo();
  todos = todos.some((x) => x.id === t.id) ? todos.map((x) => (x.id === t.id ? t : x)) : [...todos, t];
  render();
  await store.putTodo(t);
}
async function removeTodo(id: string) {
  loginForTodo();
  todos = todos.filter((x) => x.id !== id);
  render();
  await store.deleteTodo(id);
}

// ---- 日付を開く ----
async function load(d: string, opt: { keepScroll?: boolean } = {}) {
  if (saveTimer !== undefined) { clearTimeout(saveTimer); await persist(); }
  date = d;
  editingThoughts = false;
  const existing = await store.getDay(d);
  saved = !!existing;
  day = existing ?? emptyDay(d);
  [dates, cards, todos] = await Promise.all([writtenDates(), store.allPeople(), store.allTodos()]);
  await loadWork(render);
  await loadMemo(render, memoHooks);
  render();
  if (!opt.keepScroll) window.scrollTo({ top: 0 });
  // となりの日の写真・動画の見本を先に用意しておく（日送りしたときすぐ出るように）
  setTimeout(() => {
    if (date !== d) return;
    prefetchThumbs(day.photos);
    for (const n of [-1, 1]) store.getDay(addDays(d, n)).then((x) => { if (x && date === d) prefetchThumbs(normalizeDay(x).photos); }).catch(() => {});
  }, 400);
}
/** 自分で何か書いた日（続けて◯日を数える用） */
const writtenDates = async () => (await store.allDays()).map(normalizeDay).filter((x) => !isEmpty(x)).map((x) => x.date);
const hash = (s: string) => [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) | 0, 7);

function switchTab(t: Tab) {
  if (tab === 'memo' && t !== 'memo') flushMemo();
  tab = t;
  flushWork();
  history.replaceState(history.state, '', `#${t}`);
  render();
  window.scrollTo({ top: 0 });
}

// メモタブから日記・ToDoへつなぐ
const memoHooks = {
  today: () => today,
  goDiary: (d: string) => { tab = 'diary'; history.replaceState(history.state, '', '#diary'); load(d); },
  addTodo: (text: string) => saveTodo({ id: uid(), text: text.slice(0, LIMITS.todoChars), dueType: 'on', date: today, done: false, createdAt: Date.now() }),
};

// ---- 画面 ----
let headerEl: HTMLElement;
function render() {
  const keepFocus = document.activeElement?.id;
  clear(root);
  headerEl = h('header', { class: 'top' });
  root.append(
    headerEl,
    tab === 'diary'
      ? swipeDays(h('main', { class: 'sheet' }, secPhotos(), secEvents(), secThoughts(), secPeople(), diaryFooter()))
      : tab === 'todo'
        ? todoScreen()
        : tab === 'memo'
          ? h('main', { class: 'sheet' }, ...memoView())
          : h('main', { class: 'sheet' }, ...workView()),
    tabBar(),
  );
  renderHeader();
  if (keepFocus) document.getElementById(keepFocus)?.focus();
}

function renderHeader() {
  if (!headerEl) return;
  clear(headerEl);
  if (tab === 'work') {
    const w = workTitle();
    headerEl.append(
      h('div', { class: 'brand' },
        h('span', { class: 'brand-name' }, 'わたしのきおく'),
        h('span', { class: 'streak' }, w.sub)),
      h('h1', { class: isWorkOpen() ? 'page-title small' : 'page-title' }, w.title));
    return;
  }
  if (tab === 'memo') {
    const m = memoHeader();
    headerEl.append(
      h('div', { class: 'brand' },
        h('span', { class: 'brand-name' }, 'わたしのきおく'),
        h('span', { class: 'streak' }, m.sub)),
      h('h1', { class: 'page-title' }, m.title));
    return;
  }
  if (tab === 'todo') {
    const n = attentionCount(todos, today);
    headerEl.append(
      h('div', { class: 'brand' },
        h('span', { class: 'brand-name' }, 'わたしのきおく'),
        h('span', { class: 'streak' }, n ? `今日まで ${n}件` : '今日の分はなし')),
      h('h1', { class: 'page-title' }, 'ToDo'));
    return;
  }
  const [y, m, d] = date.split('-').map(Number);
  const n = streak(dates, today);
  headerEl.append(
    h('div', { class: 'brand' },
      h('span', { class: 'brand-name' }, 'わたしのきおく'),
      h('span', { class: 'brand-right' },
        date !== today ? h('button', { class: 'chip', onclick: () => load(today) }, '今日へ') : null,
        h('span', { class: 'streak', title: '今日か昨日まで、毎日書いた日数' }, n > 0 ? `続けて ${n}日` : '今日から1日目'))),
    h('nav', { class: 'datenav' },
      h('button', { class: 'nav-btn', 'aria-label': '前の日', onclick: () => load(addDays(date, -1)) }, '‹'),
      h('button', { class: 'date-label', 'aria-label': 'カレンダーを開いて日付を選ぶ', onclick: showCalendar },
        // 日付の右にアプリのアイコン（2026-12-19 kimumitsu）
        h('span', { class: 'date-top' }, h('span', { class: 'date-main' }, `${m}月${d}日`), h('img', { class: 'date-icon', src: 'icon-art.svg', alt: '', 'aria-hidden': 'true' })),
        h('span', { class: 'date-sub' }, `${y} · ${weekdayJa(date)}曜日 ▾`)),
      starGroup(),
      h('button', { class: 'nav-btn', 'aria-label': '次の日', onclick: () => load(addDays(date, 1)) }, '›')));
}

// 星：押したらその場で色だけ変える（画面全体を作り直さないので、続けて押しても取りこぼさない）
function starGroup() {
  const group = h('div', { class: 'hearts', role: 'group' });
  // スマホによっては1回のタップが「指を離した」と「クリック」の2回分届く。
  // 同じ星に0.45秒以内に来た2回目は、同じタップの重複として捨てる。
  let last = { i: 0, t: 0 };
  const tap = (i: number) => {
    const now = Date.now();
    if (last.i === i && now - last.t < 450) return;
    last = { i, t: now };
    day = { ...day, hearts: tapHeart(day.hearts, i), updatedAt: Date.now() };
    paint();
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(persist, 350);
  };
  // 指で押したときは「離した瞬間」に反応する。ふつうの click は、指が少しずれたり
  // 押す時間が短いとスマホが「スクロールかも」と判断して捨ててしまうことがあるため。
  const stars = [1, 2, 3].map((i) => {
    const b = h('button', { type: 'button', class: 'heart', 'aria-label': `星${i}つ`,
      // click も受ける（キーボードや、指を離した合図が来ない端末のため）。重複は tap() が捨てる
      onclick: () => tap(i) }, '★');
    let start: { x: number; y: number; id: number } | null = null;
    b.addEventListener('pointerdown', (e) => { start = { x: e.clientX, y: e.clientY, id: e.pointerId }; });
    b.addEventListener('pointercancel', () => { start = null; });
    b.addEventListener('pointerup', (e) => {
      if (!start || start.id !== e.pointerId) return;
      const moved = Math.hypot(e.clientX - start.x, e.clientY - start.y);
      start = null;
      if (moved < 24) {
        e.preventDefault();
        tap(i);
      }
    });
    return b;
  });
  const paint = () => {
    stars.forEach((b, k) => { b.classList.toggle('on', k < day.hearts); b.setAttribute('aria-pressed', String(k < day.hearts)); });
    group.setAttribute('aria-label', `よかった日の星 ${day.hearts}つ`);
  };
  paint();
  group.append(...stars);
  return group;
}

async function showCalendar() {
  if (saveTimer !== undefined) { clearTimeout(saveTimer); await persist(); }
  const all = await store.allDays();
  openCalendar({ current: date, today, days: all.map(normalizeDay), onPick: load });
}

function tabBar() {
  const n = attentionCount(todos, today);
  const btn = (t: Tab, icon: string, label: string, badge?: number) =>
    h('button', { class: tab === t ? 'tab on' : 'tab', 'aria-current': tab === t ? 'page' : null, onclick: () => switchTab(t) },
      h('span', { class: 'tab-icon', 'aria-hidden': 'true' }, icon),
      h('span', {}, label),
      badge ? h('span', { class: 'badge', 'aria-label': `今日まで${badge}件` }, String(badge)) : null);
  return h('nav', { class: 'tabbar', 'aria-label': '画面の切り替え' },
    btn('diary', '✎', '日記'),
    btn('todo', '☑', 'ToDo', n),
    btn('memo', '✦', 'メモ'),
    btn('work', '▤', '仕事'));
}

function section(no: number, title: string, hint: string, tone: string, ...body: (Node | null)[]) {
  return h('section', { class: `sec tone-${tone}`, id: `sec-${no}` },
    h('div', { class: 'sec-head' },
      h('h2', {}, title),
      hint ? h('span', { class: 'sec-hint' }, hint) : null),
    ...body);
}

/**
 * 日記の画面を左右にスワイプして日を変える（左へはらう＝次の日、右へはらう＝前の日）。
 * 字を打っている欄・星の上から始めたときと、縦にスクロールしているときは反応しない。
 */
let swipeDir = 0;
function swipeDays(el: HTMLElement) {
  let x0 = 0, y0 = 0, t0 = 0, on = false;
  el.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    const tg = e.target as HTMLElement;
    // 字を打っている最中の欄の上では反応しない（文字を選ぶ動きとまぎれるため）
    // 画面の左右の端（EDGE px）から始めたものは日送りにしない。端はAndroidの「戻る」の場所で、
    // そこを払うとホームに戻ってしまうため、日送りは中央でだけ受け付ける（2026-12-08 kimumitsu 決定）
    const EDGE = 40;
    on = e.touches.length === 1 && t.clientX > EDGE && t.clientX < window.innerWidth - EDGE && !tg.closest('.heart, .ed-sheet') && !(tg.matches('input, textarea') && tg === document.activeElement);
    x0 = t.clientX; y0 = t.clientY; t0 = Date.now();
  }, { passive: true });
  el.addEventListener('touchend', (e) => {
    if (!on) return;
    on = false;
    const t = e.changedTouches[0];
    const dx = t.clientX - x0, dy = t.clientY - y0;
    if (Math.abs(dx) < 70 || Math.abs(dy) > Math.abs(dx) * 0.5 || Date.now() - t0 > 700) return;
    swipeDir = dx < 0 ? 1 : -1;
    load(addDays(date, swipeDir));
  }, { passive: true });
  if (swipeDir) { el.classList.add(swipeDir > 0 ? 'slide-next' : 'slide-prev'); swipeDir = 0; }
  return el;
}

/** 1行入力して Enter / ＋ で足す小さなフォーム */
function adder(placeholder: string, max: number, onAdd: (text: string) => void, id: string) {
  const input = h('input', { id, type: 'text', placeholder, maxlength: String(max), enterkeyhint: 'done', autocomplete: 'off' }) as HTMLInputElement;
  return h('form', { class: 'adder', onsubmit: (e: Event) => { e.preventDefault(); const v = input.value.trim(); if (v) onAdd(v); } },
    input, h('button', { type: 'submit', class: 'add-btn', 'aria-label': '追加' }, '＋'));
}

function delBtn(label: string, fn: () => void) {
  return h('button', { class: 'del', 'aria-label': `${label}を消す`, onclick: fn }, '×');
}

// ================= 日記 =================

// 1. 今日のできごと（ToDoで済んだもの＋手で書いたもの）
const SRC_TAG = { calendar: 'Calendar', mail: 'Mail' } as const;

function secEvents() {
  const fromTodo = doneOn(todos, date);
  // ToDo・メモから来た行も×で見えなくできる（日記にだけ効く。ToDo・メモ自体は消えない。2026-12-14 kimumitsu「任意のものだけ表示」）
  const hid = new Set(day.hidden ?? []);
  const hideRow = (key: string) => commit({ ...day, hidden: [...(day.hidden ?? []), key] });
  // 確定したら×は出さない（2026-12-14 kimumitsu「見た目シンプルに」）
  const del = (label: string, fn: () => void) => (day.fixed ? null : delBtn(label, fn));
  // 並び：自分で書いたもの（とメールから入れたもの）→ ToDo → メモ → カレンダー（2026-11-30 kimumitsu「書き込んだものを上に」）
  const items = [
    ...day.events.filter((e) => e.src !== 'calendar').map((e) =>
      h('li', { class: 'event' },
        h('span', { class: 'event-mark', 'aria-hidden': 'true' }, '・'),
        h('span', { class: 'event-text' }, e.text),
        e.src === 'mail' ? h('span', { class: 'from-todo' }, SRC_TAG.mail) : null,
        del(e.text, () => commit({ ...day, events: day.events.filter((x) => x.id !== e.id) })))),
    ...fromTodo.filter((t) => !hid.has(`todo:${t.id}`)).map((t) =>
      h('li', { class: 'event todo-done' },
        h('span', { class: 'event-mark', 'aria-hidden': 'true' }, '✓'),
        h('span', { class: 'event-text' }, t.text),
        h('span', { class: 'from-todo', title: 'ToDoでチェックを外すと消えます' }, 'ToDo'),
        del(t.text, () => hideRow(`todo:${t.id}`)))),
    ...memoEventsFor(date).filter((e) => !hid.has(`memo:${e.id}`)).map((e) =>
      h('li', { class: 'event from-memo' },
        h('span', { class: 'event-mark', 'aria-hidden': 'true' }, '・'),
        h('button', { class: 'event-text event-link', onclick: () => { switchTab('memo'); openMemo(e.id); } }, e.text),
        h('span', { class: 'from-todo', title: 'メモで消すと消えます' }, 'Memo'),
        del(e.text, () => hideRow(`memo:${e.id}`)))),
  ];
  const list = h('ul', { class: 'events' }, ...items);
  const cal = h('div', { id: 'cal-events' });
  fillCal(cal, list);
  const suggest = h('div', { id: 'suggest', class: 'suggest', hidden: true });
  if (!day.fixed) fillSuggest(suggest);
  const sec = section(1, '今日のできごと', '', 'sky',
    list,
    cal,
    suggest,
    adder('できごとを1行で', LIMITS.eventChars, (text) =>
      commit({ ...day, events: [...day.events, { id: uid(), text, src: 'manual' }] }), 'add-event'));
  // 見出しを長押し（0.5秒）すると確定を解いて、カレンダーも読み直す（2026-12-14 kimumitsu）
  const head = sec.querySelector<HTMLElement>('.sec-head')!;
  head.classList.add('long-press');
  onLongPress(head, () => {
    google.forgetSuggestions(date);
    commit({ ...day, fixed: undefined });
  });
  return sec;
}

/** 長押し（0.5秒、指がほとんど動かないとき）で fn。0.5秒たったらブルッと知らせ、指を離した瞬間に動く */
function onLongPress(el: HTMLElement, fn: () => void) {
  let timer = 0, armed = false, x0 = 0, y0 = 0;
  const stop = () => { clearTimeout(timer); timer = 0; armed = false; el.classList.remove('pressing', 'armed'); };
  el.addEventListener('pointerdown', (e) => {
    x0 = e.clientX; y0 = e.clientY;
    el.classList.add('pressing');
    timer = window.setTimeout(() => { timer = 0; armed = true; el.classList.add('armed'); navigator.vibrate?.(15); }, 500);
  });
  el.addEventListener('pointermove', (e) => { if ((timer || armed) && Math.hypot(e.clientX - x0, e.clientY - y0) > 10) stop(); });
  el.addEventListener('pointerup', () => { const go = armed; stop(); if (go) { window.getSelection()?.removeAllRanges(); setTimeout(fn, 0); } });
  el.addEventListener('pointercancel', stop);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  el.addEventListener('selectstart', (e) => e.preventDefault());
  el.addEventListener('dblclick', fn); // パソコンではダブルクリックでも
}

// カレンダーの予定は最初から全部出す。いらないものは×で見えなくし、「読み直す」で戻せる（2026-11-30 kimumitsu）
// 読んだ予定はこの端末に控えておき、ログインが切れていても出す
const CAL_KEY = 'kioku-cal';
function calMemo(): Record<string, string[]> {
  try { return JSON.parse(localStorage.getItem(CAL_KEY) ?? '{}') ?? {}; } catch { return {}; }
}
function keepCal(d: string, texts: string[]) {
  try {
    const all = calMemo();
    all[d] = texts;
    // 古い日の控えは120日分まで
    const keys = Object.keys(all).sort();
    for (const k of keys.slice(0, Math.max(0, keys.length - 120))) delete all[k];
    localStorage.setItem(CAL_KEY, JSON.stringify(all));
  } catch { /* 入らなくてもよい */ }
}

async function fillCal(box: HTMLElement, list: HTMLElement) {
  const forDate = date;
  const paint = (live: string[]) => {
    if (forDate !== date || !box.isConnected) return;
    clear(box);
    const texts = calendarItems(day, live);
    for (const old of list.querySelectorAll('.from-cal')) old.remove();
    for (const t of texts) {
      list.append(h('li', { class: 'event from-cal' },
        h('span', { class: 'event-mark', 'aria-hidden': 'true' }, '・'),
        h('span', { class: 'event-text' }, t),
        h('span', { class: 'from-todo' }, SRC_TAG.calendar),
        day.fixed ? null : delBtn(t, () => commit({ ...day, events: day.events.filter((e) => !(e.src === 'calendar' && e.text === t)), hiddenCal: [...(day.hiddenCal ?? []), t] }))));
    }
    // 確定前だけ「確定」ボタン（消したものがあれば「戻す」も）。確定したらボタンは消える（2026-12-14 kimumitsu）
    const nHidden = (day.hiddenCal?.length ?? 0) + (day.hidden?.length ?? 0);
    if (!day.fixed && (list.children.length || nHidden)) {
      box.append(h('div', { class: 'ev-actions' },
        nHidden ? h('button', { type: 'button', class: 'chip quiet cal-reload', onclick: () => commit({ ...day, hiddenCal: undefined, hidden: undefined }) }, `消した${nHidden}件を戻す`) : null,
        h('button', { type: 'button', class: 'chip ev-fix', onclick: () => commit({ ...day, fixed: true }) }, '確定')));
    }
  };
  // 画面に付いてから描く（ここで呼ぶとまだ画面に付いていないので何も出なかった）
  await Promise.resolve();
  paint(calMemo()[forDate] ?? []);
  if (!drive.hasToken()) return;
  const live = (await google.suggestionsFor(forDate)).filter((s) => s.src === 'calendar').map((s) => s.text);
  keepCal(forDate, live);
  paint(live);
}

// カレンダーの予定・送ったメールの件名を、タップで入れられる候補として出す（まだ入れていないものだけ）
async function fillSuggest(box: HTMLElement) {
  if (!drive.hasToken()) return;
  const forDate = date;
  const list = await google.suggestionsFor(forDate);
  if (forDate !== date || !box.isConnected) return;
  const have = new Set(day.events.map((e) => e.text));
  // カレンダーは上で全部出しているので、ここはメールの件名だけ（タップで入れる）
  const rest = list.filter((s) => s.src === 'mail' && !have.has(s.text));
  clear(box);
  box.hidden = !rest.length;
  for (const s of rest) {
    box.append(h('button', { class: 'chip suggest-chip', onclick: () =>
      commit({ ...day, events: [...day.events, { id: uid(), text: s.text, src: s.src }] }) },
      h('span', { class: 'suggest-plus', 'aria-hidden': 'true' }, '＋'),
      h('span', { class: 'suggest-text' }, s.text),
      h('span', { class: 'from-todo' }, SRC_TAG[s.src])));
  }
}
drive.onSignIn(() => {
  const b = document.getElementById('suggest'); if (b) fillSuggest(b);
  const c = document.getElementById('cal-events'); const l = c?.previousElementSibling as HTMLElement | null; if (c && l) fillCal(c, l);
  const u = document.getElementById('upcoming'); const nu = upcomingBox(); if (u && nu) u.replaceWith(nu);
});

// 2. 思うこと（その日に感じたことを自由に。打ったそばから保存）
// 書き終わったら枠をなくして全文を読みやすく出し、長押しで書き直す（2026-11-30 kimumitsu）。
// 書き終わり＝欄の外をタップ・キーボードを閉じる（欄から離れたとき）か、「完了」を押したとき。空の日は最初から入力欄。
let editingThoughts = false;
function secThoughts() {
  const sec = section(2, '思うこと', '', 'pink');
  const show = () => {
    for (const el of sec.querySelectorAll('#thoughts, .thoughts-view, .thoughts-bar')) el.remove();
    if (day.thoughts.trim() && !editingThoughts) sec.append(thoughtsView(sec, show));
    else sec.append(...thoughtsEditor(show));
  };
  show();
  return sec;
}

function thoughtsView(sec: HTMLElement, show: () => void) {
  const view = h('div', { class: 'thoughts-view', role: 'button', tabindex: '0', 'aria-label': '思うこと（長押しで書き直す）', title: '長押しで書き直す' }, day.thoughts);
  const edit = () => {
    editingThoughts = true;
    show();
    const t = sec.querySelector<HTMLTextAreaElement>('#thoughts');
    if (!t) return;
    const toEnd = () => t.setSelectionRange(t.value.length, t.value.length);
    t.focus();
    toEnd();
    // 長押しの名残りで文字が選ばれてしまう端末があるので、少しあとにもう一度カーソルを最後へ
    setTimeout(toEnd, 80);
    setTimeout(toEnd, 250);
  };
  // 長押し（0.5秒、指がほとんど動かないとき）で書き直す。スクロールの指とは区別する。
  // 0.5秒たったら色とブルッで知らせ、指を離した瞬間に入力欄へ（押したまま切り替えると、
  // 長押しが入力欄に伝わって文字の範囲選びになってしまうため。2026-11-30）
  let timer = 0, armed = false, x0 = 0, y0 = 0;
  const stop = () => { clearTimeout(timer); timer = 0; armed = false; view.classList.remove('pressing', 'armed'); };
  view.addEventListener('pointerdown', (e) => {
    x0 = e.clientX; y0 = e.clientY;
    view.classList.add('pressing');
    timer = window.setTimeout(() => { timer = 0; armed = true; view.classList.add('armed'); navigator.vibrate?.(15); }, 500);
  });
  view.addEventListener('pointermove', (e) => { if ((timer || armed) && Math.hypot(e.clientX - x0, e.clientY - y0) > 10) stop(); });
  view.addEventListener('pointerup', (e) => {
    const go = armed;
    stop();
    if (go) { e.preventDefault(); window.getSelection()?.removeAllRanges(); setTimeout(edit, 0); }
  });
  view.addEventListener('pointercancel', stop);
  view.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') stop(); });
  view.addEventListener('selectstart', (e) => e.preventDefault());
  view.addEventListener('contextmenu', (e) => e.preventDefault());
  view.addEventListener('dblclick', edit); // パソコンではダブルクリックでも
  view.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); edit(); } });
  return view;
}

function thoughtsEditor(show: () => void): HTMLElement[] {
  const input = h('textarea', { id: 'thoughts', rows: '4',
    placeholder: HINTS[Math.abs(hash(date)) % HINTS.length], 'aria-label': '思うこと' }) as HTMLTextAreaElement;
  input.value = day.thoughts;
  // 入力しているあいだだけ、文字数と「完了」をすみっこに出す
  const count = h('span', { class: 'char-count', 'aria-live': 'polite' });
  const done = h('button', { type: 'button', class: 'chip thoughts-done' }, '完了');
  const bar = h('div', { class: 'thoughts-bar', hidden: true }, count, done);
  const grow = () => { input.style.height = 'auto'; input.style.height = `${input.scrollHeight}px`; };
  const paintCount = () => { count.textContent = input.value ? `${charCount(input.value)}字` : ''; };
  input.addEventListener('input', () => {
    paintCount();
    grow();
    // 画面は作り直さず（打っている字が消えないように）、中身だけ覚えて少し後に保存
    day = { ...day, thoughts: input.value, updatedAt: Date.now() };
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(persist, 500);
  });
  input.addEventListener('focus', () => { editingThoughts = true; bar.hidden = false; paintCount(); });
  input.addEventListener('blur', () => {
    bar.hidden = true;
    editingThoughts = false;
    // 書き終わり：すぐ保存して、枠のない表示に切り替える
    if (saveTimer !== undefined) { clearTimeout(saveTimer); persist(); }
    if (input.value.trim()) setTimeout(show, 0);
  });
  done.addEventListener('pointerdown', (e) => e.preventDefault()); // 押した瞬間に欄から離れないように
  done.addEventListener('click', () => input.blur());
  requestAnimationFrame(grow);
  return [input, bar];
}

// 3. ベストショット
function secPhotos() {
  // 写真がまだない日は、大きな空き枠を出さず細い1行だけ（2026-12-03 kimumitsu「空欄が大きい」）
  if (!day.photos.length) {
    return section(3, 'ベストショット', '', 'sun',
      h('div', { class: 'shots-empty' },
        h('button', { class: 'shots-empty-btn', onclick: () => pickPhoto(0) }, canMakeVideo() ? '＋ 写真・動画を選ぶ' : '＋ 写真を選ぶ'),
        drive.isConfigured() ? h('button', { class: 'shots-empty-btn', onclick: () => pickGooglePhoto(0) }, 'Googleフォトから') : null),
      h('p', { id: 'photo-status', class: 'sync-status', 'aria-live': 'polite', hidden: true }));
  }
  const slots: Node[] = [];
  for (let i = 0; i < LIMITS.photos; i++) {
    const p = day.photos[i];
    if (p) {
      // 動画は音なしでくり返し小さく流しておき、▶の印を付ける（2026-12-07）
      // 枠にはまず小さな見本（thumb.ts）を出す。動画はその上で、日送りが落ち着いてから動き出す（2026-12-19 kimumitsu「スワイプで動画のサムネイルが遅れる」）
      const ready = thumbNow(p.id);
      const img = p.video
        ? h('video', { muted: true, loop: true, playsinline: true, preload: 'none', 'aria-label': `ベストショット${i + 1}（動画）` }) as HTMLVideoElement
        : h('img', { alt: `ベストショット${i + 1}`, decoding: 'async' }) as HTMLImageElement;
      if (p.video) {
        const v = img as HTMLVideoElement;
        v.muted = true;
        if (ready) v.poster = ready;
        else thumbUrl(p.id, true).then((u) => { if (u && !v.currentSrc) v.poster = u; });
        const shownDate = date;
        const wait = shotsDate === date ? 0 : 350; // 同じ日の描き直しならすぐ、日送りした直後は少し待つ
        setTimeout(() => {
          if (date !== shownDate || !v.isConnected) return; // もう別の日へ送られた
          photoUrl(p.id).then((u) => { if (u && v.isConnected) { v.src = u; v.play().catch(() => {}); } });
        }, wait);
      } else if (ready) {
        img.src = ready;
      } else {
        thumbUrl(p.id, false).then(async (u) => { img.src = u ?? (await photoUrl(p.id)) ?? ''; });
      }
      // 写真をタップすると画面いっぱいに大きく見る。差し替え・外すはその画面の下に（2026-11-29）
      slots.push(h('figure', { class: p.video ? 'shot is-video' : 'shot', onclick: () => viewPhotos(i) }, img,
        p.video ? h('span', { class: 'video-mark', 'aria-hidden': 'true' }, '▶') : null));
    } else if (i === day.photos.length) {
      slots.push(h('div', { class: 'shot empty-wrap' },
        h('button', { class: 'shot empty-shot', onclick: () => pickPhoto(i) },
          h('span', { class: 'plus' }, '＋'), h('span', {}, canMakeVideo() ? '写真・動画' : '写真を選ぶ')),
        drive.isConfigured() ? h('button', { class: 'chip gphoto', onclick: () => pickGooglePhoto(i) }, 'Googleフォトから') : null));
    } else {
      slots.push(h('div', { class: 'shot ghost', 'aria-hidden': 'true' }));
    }
  }
  shotsDate = date;
  return section(3, 'ベストショット', '', 'sun', h('div', { class: 'shots' }, ...slots),
    h('p', { id: 'photo-status', class: 'sync-status', 'aria-live': 'polite', hidden: true }));
}

async function photoUrl(id: string) {
  if (photoUrls.has(id)) return photoUrls.get(id)!;
  const b = await store.getPhoto(id);
  if (!b) return null;
  const u = URL.createObjectURL(b);
  photoUrls.set(id, u);
  return u;
}

/** 写真・動画をその日の枠に入れる。動画を裏で作っているあいだに別の日へ移っていても、選んだ日に入れる（2026-12-13） */
async function placeShot(forDate: string, slot: number, ref: PhotoRef, replace: boolean) {
  const target = forDate === date ? day : ((await store.getDay(forDate)) ?? emptyDay(forDate));
  const photos = [...target.photos];
  const i = replace ? slot : Math.min(slot, photos.length, LIMITS.photos - 1);
  const old = replace ? photos[i] : undefined;
  photos[i] = ref;
  const next = { ...target, photos: photos.filter(Boolean) };
  if (forDate === date) commit(next);
  else { await store.putDay({ ...next, updatedAt: Date.now() }); dates = await writtenDates(); }
  if (old && old.id !== ref.id) await store.deletePhoto(old.id);
}

// ---- 動画の作り直しの控え（2026-12-13 kimumitsu「閉じても、次開いた時に作業開始するのであればok」） ----
// 作り直しを始めるときに、元の動画・選んだ範囲・どの日のどの枠かをこの端末（meta の videoJob）に控える。
// できあがったら消す。アプリを終了して途中で止まったら、次に開いたときに裏で作り直して枠に入れる。
interface VideoJob { file: Blob; clip: Clip; forDate: string; slot: number; replace: boolean }
const saveVideoJob = (job: VideoJob) => store.setMeta('videoJob', job);
const clearVideoJob = () => store.setMeta('videoJob', null);
async function editVideo(file: Blob, forDate: string, slot: number, replace: boolean) {
  const blob = await openVideoEditor(file, (clip) => saveVideoJob({ file, clip, forDate, slot, replace }));
  if (!blob) await clearVideoJob(); // やめたときは控えも捨てる
  return blob;
}
async function finishVideo(blob: Blob, forDate: string, slot: number, replace: boolean) {
  const id = uid();
  await store.putPhoto(id, blob);
  await placeShot(forDate, slot, { id, video: true }, replace);
  await clearVideoJob();
}
async function resumeVideoJob() {
  const job = await store.getMeta<VideoJob | null>('videoJob');
  if (!job?.file) return;
  try {
    await finishVideo(await resumeVideo(job.file, job.clip), job.forDate, job.slot, job.replace);
  } catch (e) {
    await clearVideoJob();
    alertToast(`動画を作り直せませんでした：${(e as Error).message}`);
  }
}
function alertToast(msg: string) {
  const el = h('div', { class: 'toast', role: 'status' }, msg);
  document.body.append(el);
  setTimeout(() => el.remove(), 5000);
}

function pickPhoto(slot: number) {
  const input = h('input', { type: 'file', accept: canMakeVideo() ? 'image/*,.heic,.heif,video/*' : 'image/*,.heic,.heif' }) as HTMLInputElement;
  input.onchange = async () => {
    const f = input.files?.[0];
    if (!f) return;
    // 動画：使うところと明るさを選び、その部分だけを作り直して保存（2026-12-07 kimumitsu）
    const isVideo = f.type.startsWith('video/');
    const forDate = date;
    if (isVideo) {
      const blob = await editVideo(f, forDate, slot, true);
      if (blob) await finishVideo(blob, forDate, slot, true);
      return;
    }
    const blob = await openPhotoEditor(f);
    if (!blob) return;
    const id = uid();
    await store.putPhoto(id, blob);
    await placeShot(forDate, slot, { id }, true);
  };
  input.click();
}

async function viewPhotos(start: number) {
  const got = await Promise.all(day.photos.map(async (p) => ({ u: await photoUrl(p.id), v: !!p.video })));
  const ok = got.filter((x): x is { u: string; v: boolean } => !!x.u);
  const urls = ok.map((x) => x.u);
  if (!urls.length) return;
  openViewer(urls, Math.min(start, urls.length - 1), [
    { label: '差し替え', run: (i) => pickPhoto(i) },
    { label: '外す', quiet: true, run: (i) => removePhoto(i) },
  ], ok.map((x) => x.v));
}

function photoStatus(msg: string) {
  const el = document.getElementById('photo-status');
  if (el) { el.textContent = msg; el.hidden = !msg; }
}

let gphotoBusy = false;
async function pickGooglePhoto(slot: number) {
  if (gphotoBusy) return;
  if (!google.canPickPhotos()) {
    // まずログイン（窓が2つ続けて開くとブラウザに止められるので、選ぶのはもう一度押してから）
    try { await drive.signIn(); } catch (e) { photoStatus((e as Error).message); return; }
    photoStatus(google.canPickPhotos() ? 'ログインできました。もう一度「Googleフォトから」を押してください' : 'Googleフォトの許可がありません（ログインのときにチェックを入れてください）');
    return;
  }
  gphotoBusy = true;
  const win = window.open('', '_blank'); // 押した瞬間に窓だけ開けておく
  const forDate = date;
  try {
    photoStatus('Googleフォトを開いています…');
    const got = await google.pickFromGooglePhotos(win, photoStatus);
    if (win && !win.closed) win.close();
    photoStatus('');
    if (!got) return;
    // 受け取りのあいだも日記は書き続けられる。届いたとき、字を打っている最中や別の日・別のタブにいたら、
    // 下に「届きました」の札を出して、押したときに続きをする（2026-12-07 kimumitsu「手間を少しでも減らしたい」）
    const typing = document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement;
    if (forDate !== date || tab !== 'diary' || typing) {
      await new Promise<void>((res) => arrivedBar(got.type.startsWith('video/') ? '動画' : '写真', async () => {
        if (tab !== 'diary') switchTab('diary');
        if (forDate !== date) await load(forDate);
        res();
      }));
    }
    if (got.type.startsWith('video/')) {
      const blob = await editVideo(got, forDate, slot, false);
      if (blob) await finishVideo(blob, forDate, slot, false);
      return;
    }
    const blob = await openPhotoEditor(got);
    if (!blob) return;
    const id = uid();
    await store.putPhoto(id, blob);
    await placeShot(forDate, slot, { id }, false);
  } catch (e) {
    if (win && !win.closed) win.close();
    photoStatus((e as Error).message);
  } finally {
    gphotoBusy = false;
  }
}

/** Googleフォトから届いたことを知らせる札（押すまで残る） */
function arrivedBar(what: string, go: () => void) {
  document.querySelector('.arrived')?.remove();
  const el = h('div', { class: 'toast arrived', role: 'status' },
    h('span', {}, `Googleフォトの${what}が届きました`),
    h('button', { class: 'chip', onclick: () => { el.remove(); go(); } }, what === '動画' ? '範囲を選ぶ' : '補正する'));
  document.body.append(el);
}

async function removePhoto(slot: number) {
  const old = day.photos[slot];
  commit({ ...day, photos: day.photos.filter((_, i) => i !== slot) });
  if (old) await store.deletePhoto(old.id);
}

// 4. 誰と
function secPeople() {
  let kind: Kind = 'private';
  const nameIn = h('input', { id: 'p-name', type: 'text', placeholder: '名前', maxlength: '20', list: 'people-list', autocomplete: 'off' }) as HTMLInputElement;
  const descIn = h('input', { id: 'p-desc', type: 'text', placeholder: 'どんな人（ひとこと）', maxlength: String(LIMITS.descChars), autocomplete: 'off' }) as HTMLInputElement;
  const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': '仕事かプライベートか' });
  const paintSeg = () => {
    clear(seg);
    (['work', 'private'] as Kind[]).forEach((k) =>
      seg.append(h('button', { type: 'button', role: 'radio', 'aria-checked': String(kind === k), class: kind === k ? `on ${k}` : k, onclick: () => { kind = k; paintSeg(); } }, k === 'work' ? '仕事' : 'プライベート')));
  };
  paintSeg();
  nameIn.addEventListener('change', () => {
    const c = cards.find((x) => x.name === nameIn.value.trim());
    if (c) { if (!descIn.value) descIn.value = c.desc; kind = c.kind; paintSeg(); }
  });
  const add = async () => {
    const name = nameIn.value.trim();
    if (!name) { nameIn.focus(); return; }
    const p: Person = { id: uid(), name, desc: descIn.value.trim(), kind };
    commit({ ...day, people: [...day.people, p] });
    await store.putPersonCard({ name, desc: p.desc, kind, lastSeen: date });
    cards = await store.allPeople();
  };
  const flip = (p: Person) => commit({ ...day, people: day.people.map((x) => (x.id === p.id ? { ...x, kind: x.kind === 'work' ? 'private' : 'work' } : x)) });
  return section(4, '今日はだれと', '', 'aqua',
    day.people.length
      ? h('ul', { class: 'people' }, ...day.people.map((p) =>
          h('li', { class: 'person' },
            // 仕事/プライベートは札を付けず、名前の色で見分ける（仕事＝青、プライベート＝緑。2026-11-30 kimumitsu）。名前をタップで切り替え
            h('button', { class: `p-name ${p.kind}`, title: `${p.kind === 'work' ? '仕事' : 'プライベート'}（タップで切り替え）`, 'aria-label': `${p.name}（${p.kind === 'work' ? '仕事' : 'プライベート'}）`, onclick: () => flip(p) }, p.name),
            h('span', { class: 'p-desc' }, p.desc),
            delBtn(p.name, () => commit({ ...day, people: day.people.filter((x) => x.id !== p.id) })))))
      : null,
    h('form', { class: 'person-form', onsubmit: (e: Event) => { e.preventDefault(); add(); } },
      nameIn, descIn, h('div', { class: 'pf-row' }, seg, h('button', { type: 'submit', class: 'send' }, '追加'))),
    h('datalist', { id: 'people-list' }, ...cards.map((c) => h('option', { value: c.name }))));
}

function diaryFooter() {
  const status = h('p', { class: 'foot-status', role: 'status' });
  const fileIn = h('input', { type: 'file', accept: 'application/json,.json', hidden: true }) as HTMLInputElement;
  fileIn.onchange = async () => {
    const f = fileIn.files?.[0];
    if (!f) return;
    try {
      const n = await importBackup(f);
      status.textContent = `${n}日分を読み込みました。`;
      await load(date);
    } catch (e) {
      status.textContent = `読み込めませんでした：${(e as Error).message}`;
    }
  };
  const withVideos = h('input', { type: 'checkbox' }) as HTMLInputElement;
  // 説明文を先に（2行・中央）、そのあとに同期・通知・バックアップをまとめて一番下に（2026-11-29）
  return h('footer', { class: 'foot' },
    h('p', { class: 'foot-note' }, '入力は自動で保存されます。', h('br'),
      drive.isConfigured() ? 'Googleドライブとつなぐと、ほかの端末と同じ日記になります。' : '保存先はこの端末の中だけです。'),
    syncBox(),
    notifyBox(),
    h('div', { class: 'foot-actions' },
      h('button', { class: 'chip', onclick: async () => { status.textContent = await exportBackup(withVideos.checked); } }, 'バックアップを書き出す'),
      h('button', { class: 'chip quiet', onclick: () => fileIn.click() }, 'バックアップから戻す'),
      fileIn),
    h('label', { class: 'foot-check' }, withVideos, '動画も入れる（ファイルが大きくなります）'),
    status,
    h('p', { class: 'foot-ver' }, `版 ${__BUILD__}`));
}

// ---- 23時の「日記書こう！」通知 ----
function notifyBox() {
  if (!notify.supported()) return null;
  const msg = h('span', { class: 'sync-status', 'aria-live': 'polite' });
  const out = h('textarea', { class: 'notify-setup', readonly: true, rows: '3', hidden: true, 'aria-label': 'GitHubに貼る文字' }) as HTMLTextAreaElement;
  const btn = h('button', { class: 'chip' }, '23時の通知をオンにする') as HTMLButtonElement;
  const off = h('button', { class: 'chip quiet', hidden: true }, 'オフ') as HTMLButtonElement;
  notify.isOn().then((on) => { if (on) { btn.textContent = '通知の設定をコピー'; off.hidden = false; } });
  btn.onclick = async () => {
    try {
      const text = await notify.turnOn();
      out.value = text;
      out.hidden = false;
      btn.textContent = '通知の設定をコピー';
      off.hidden = false;
      try { await navigator.clipboard.writeText(text); msg.textContent = 'コピーしました。GitHubの NOTIFY_SETUP に貼ってください'; }
      catch { out.select(); msg.textContent = '下の文字をGitHubの NOTIFY_SETUP に貼ってください'; }
    } catch (e) { msg.textContent = (e as Error).message; }
  };
  off.onclick = async () => {
    await notify.turnOff();
    btn.textContent = '23時の通知をオンにする'; off.hidden = true; out.hidden = true;
    msg.textContent = 'この端末の通知をオフにしました';
  };
  return h('div', { class: 'sync-box' }, btn, off, msg, out);
}

// ---- Googleドライブとの同期 ----
// 合鍵（ログイン）は1時間もつ。そのあいだは書き換えるたびに少し待ってから自動でそろえる。
let syncMsg = '';
let syncTimer: number | undefined;

let reloginTried = false;
let everSynced = false;
store.getMeta<boolean>('everSynced').then((v) => { everSynced = !!v; if (v) drive.preload(); });
async function runSync(interactive: boolean) {
  try {
    // 合鍵がないとき、または前の合鍵に新しく足した権限（ToDo→カレンダーなど）が入っていないときは、
    // ボタンを押したときだけログインし直す（1回開いているあいだに1度だけ。チェックを外した人を何度も呼ばない）
    const needScopes = interactive && drive.hasToken() && !reloginTried && !SCOPES.every(drive.hasScope);
    if (!drive.hasToken() || needScopes) {
      if (!interactive) return;
      reloginTried = true;
      syncMsg = 'ログイン中…'; paintSync();
      await drive.signIn();
    }
    syncMsg = '同期中…'; paintSync();
    const r = await sync.syncNow();
    const t = new Date();
    syncMsg = `${t.getHours()}:${String(t.getMinutes()).padStart(2, '0')} に同期しました` + (r.up + r.down + r.removed ? `（送る${r.up}・受け取る${r.down}・消す${r.removed}）` : '');
    await store.setMeta('everSynced', true);
    everSynced = true;
    // ToDo を Google カレンダーにも伝える（失敗しても同期の結果はそのまま見せる）
    // 何が起きたかを同期のところに出す（黙って何もしないと、入らない理由がわからないため）
    if (!drive.hasScope(SCOPES_BY.calendar)) syncMsg += '（ToDoをカレンダーに入れるには、Googleの許可画面でカレンダーにチェックを）';
    else {
      try { const n = await google.pushTodosToCalendar(await store.allTodos()); if (n) syncMsg += `（ToDo ${n}件をカレンダーへ）`; }
      catch (e) { console.warn('ToDoをカレンダーに入れられませんでした', e); syncMsg += `（ToDoをカレンダーに入れられませんでした：${(e as Error).message}）`; }
    }
    // 受け取ったものがあれば画面を読み直す（字を打っている最中は邪魔しない）
    const typing = document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement;
    if (r.down + r.removed > 0 && !typing) await load(date, { keepScroll: true });
  } catch (e) {
    syncMsg = (e as Error).message;
  }
  paintSync();
}

function paintSync() {
  const el = document.getElementById('sync-status');
  if (el) el.textContent = syncMsg;
}

function syncBox() {
  if (!drive.isConfigured()) return null;
  return h('div', { class: 'sync-box' },
    h('button', { class: 'chip', onclick: () => runSync(true) }, drive.hasToken() ? 'いま同期する' : 'Googleドライブと同期'),
    h('span', { id: 'sync-status', class: 'sync-status', 'aria-live': 'polite' }, syncMsg));
}

// ログインの窓は「同期」ボタンを押したときだけ出す（勝手に出ると多すぎるので、2026-11-29 kimumitsu）。
// 合鍵が生きている1時間のあいだは、書き換えたとき・3分ごと・アプリに戻ってきたときに黙ってそろえる。
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && drive.hasToken()) runSync(false);
});
// 開いているあいだは3分ごとに、ほかの端末で書いたぶんを受け取る
window.setInterval(() => { if (document.visibilityState === 'visible' && drive.hasToken()) runSync(false); }, 3 * 60 * 1000);
if (drive.hasToken()) runSync(false);

store.onLocalChange(() => {
  if (!drive.hasToken()) return;
  clearTimeout(syncTimer);
  syncTimer = window.setTimeout(() => runSync(false), 4000);
});

// ================= ToDo =================

function todoAdder() {
  const text = h('input', { id: 'todo-text', type: 'text', placeholder: 'やることを短く', maxlength: String(LIMITS.todoChars), autocomplete: 'off', enterkeyhint: 'done' }) as HTMLInputElement;
  text.value = newText;
  text.addEventListener('input', () => { newText = text.value; });
  const seg = h('div', { class: 'seg due-seg', role: 'radiogroup', 'aria-label': 'やる日か期限か' },
    ...(['on', 'by'] as DueType[]).map((k) =>
      h('button', { type: 'button', role: 'radio', 'aria-checked': String(newDue === k), class: newDue === k ? `on due-${k}` : `due-${k}`, onclick: () => { newDue = k; render(); } },
        k === 'on' ? 'この日にやる' : 'この日までに')));
  const quick = (label: string, d: string) =>
    h('button', { type: 'button', class: newDate === d ? 'chip on' : 'chip quiet', onclick: () => { newDate = d; render(); } }, label);
  const add = () => {
    const v = text.value.trim();
    if (!v) { text.focus(); return; }
    newText = '';
    saveTodo({ id: uid(), text: v, dueType: newDue, date: newDate, done: false, createdAt: Date.now() });
    requestAnimationFrame(() => { const el = document.getElementById('todo-text') as HTMLInputElement | null; if (el) { el.value = ''; el.focus(); } });
  };
  // 順番：やること → いつ（今日・明日・明後日・日付）→ その日にやるか、その日までか
  const quickDays = [today, addDays(today, 1), addDays(today, 2)];
  const other = !quickDays.includes(newDate);
  return h('form', { class: 'sec tone-sky todo-form', onsubmit: (e: Event) => { e.preventDefault(); add(); } },
    h('div', { class: 'adder' }, text, h('button', { type: 'submit', class: 'add-btn', 'aria-label': '追加' }, '＋')),
    h('div', { class: 'when' },
      quick('今日', quickDays[0]), quick('明日', quickDays[1]), quick('明後日', quickDays[2]),
      h('button', { type: 'button', id: 'todo-date', class: other ? 'chip on date-pick' : 'chip quiet date-pick',
        onclick: () => pickDate({ current: newDate, today, onPick: (d) => { newDate = d; render(); } }) },
        other ? dayLabel(newDate, today) : '日付'),
      seg));
}

function todoRow(t: TodoItem, showDate: 'label' | 'left') {
  const left = daysLeft(t.date, today);
  const meta = showDate === 'label'
    ? dayLabel(t.date, today)
    : left < 0 ? `${-left}日すぎ` : left === 0 ? '今日まで' : `あと${left}日`;
  const urgent = t.date <= today && !t.done;
  return h('li', { class: `todo${t.done ? ' done' : ''}` },
    h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked: t.done, onchange: () => saveTodo(setDone(t, !t.done, today)) }),
      h('span', { class: 'box', 'aria-hidden': 'true' }),
      h('span', { class: 'todo-text' }, t.text)),
    h('span', { class: `due-tag due-${t.dueType}${urgent ? ' urgent' : ''}` }, t.done ? `${dayLabel(t.doneAt ?? t.date, today)}済み` : meta),
    delBtn(t.text, () => removeTodo(t.id)));
}

// ToDoを書きながら見られるように、Googleカレンダーの今日から1週間の予定（2026-11-30 kimumitsu）
// 前に読んだ予定をこの端末に控えておき、開いた瞬間はそれを出す（読み込みを待つあいだに
// 1列の画面が一瞬見えてしまうのを防ぐ。ログインが切れているあいだも最後に読んだ予定が見える）
const UP_KEY = 'kioku-upcoming';
function upcomingBox() {
  if (!drive.isConfigured()) return null;
  const body = h('div', { class: 'upcoming-body' });
  let saved: google.Upcoming[] | null = null;
  try { const j = JSON.parse(localStorage.getItem(UP_KEY) ?? 'null'); if (Array.isArray(j?.list)) saved = (j.list as google.Upcoming[]).filter((e) => e.date >= today && e.date < addDays(today, 7)); } catch { /* 控えなし */ }
  const box = h('section', { id: 'upcoming', class: 'sec tone-sky upcoming', hidden: !drive.hasToken() && !saved },
    h('div', { class: 'sec-head' }, h('h2', {}, 'これからの予定'), h('span', { class: 'sec-hint' }, '1週間')), body);
  const fill = (list: google.Upcoming[]) => {
    clear(body);
    if (!list.length) { body.append(h('p', { class: 'empty' }, '予定なし')); return; }
    let cur = '';
    let ul: HTMLElement | null = null;
    for (const e of list) {
      if (e.date !== cur) {
        cur = e.date;
        const [, m, d] = e.date.split('-').map(Number);
        const rel = e.date === today ? '今日' : e.date === addDays(today, 1) ? '明日' : '';
        body.append(h('p', { class: 'up-day' }, `${m}/${d}（${weekdayJa(e.date)}）`, rel ? h('span', { class: 'up-rel' }, rel) : null));
        ul = h('ul', { class: 'up-list' });
        body.append(ul);
      }
      const [, um, ud] = (e.until ?? '').split('-').map(Number);
      ul!.append(h('li', {}, h('span', { class: 'up-time' }, e.time), h('span', { class: 'up-title', style: e.color && /^#[0-9a-f]{3,8}$/i.test(e.color) ? `--cal:${e.color}` : null }, e.title, e.until ? h('span', { class: 'up-until' }, ` 〜${um}/${ud}`) : null)));
    }
  };
  if (saved) fill(saved);
  if (!drive.hasToken()) return box;
  const forToday = today;
  google.upcomingEvents(forToday).then((list) => {
    try { localStorage.setItem(UP_KEY, JSON.stringify({ at: Date.now(), list })); } catch { /* 入らなくてもよい */ }
    if (!box.isConnected || forToday !== today) return;
    box.hidden = false;
    fill(list);
  });
  return box;
}

// 左に1週間の予定、右にふだんのToDo（2026-11-30 kimumitsu「下に行って見えないのがおしい」）。済みは下に横いっぱい
function todoScreen() {
  const lists = todoLists();
  const done = lists.pop()!;
  const up = upcomingBox();
  return h('main', { class: 'sheet' }, todoAdder(),
    h('div', { class: 'todo-split' }, up, h('div', { class: 'todo-right' }, ...lists)),
    done);
}

function todoLists() {
  const g = groupTodos(todos, today);
  const block = (title: string, cls: string, note: string, items: TodoItem[], mode: 'label' | 'left') =>
    h('section', { class: `sec todo-block ${cls}` },
      h('div', { class: 'sec-head' }, h('h2', {}, title), h('span', { class: 'sec-hint' }, note)),
      items.length ? h('ul', { class: 'todos' }, ...items.map((t) => todoRow(t, mode))) : h('p', { class: 'empty' }, 'なし'));
  const out: Node[] = [];
  if (g.late.length) out.push(block('期限すぎ', 'tone-coral', '日にちを過ぎたもの', g.late, 'left'));
  out.push(block('この日にやる', 'tone-sky', '日付順', g.on, 'label'));
  out.push(block('この日までに', 'tone-pink', '期限の近い順', g.by, 'left'));
  out.push(h('section', { class: 'sec todo-block tone-aqua' },
    h('button', { class: 'sec-head toggle', 'aria-expanded': String(showDone), onclick: () => { showDone = !showDone; render(); } },
      h('h2', {}, `済み（${g.done.length}）`),
      h('span', { class: 'sec-hint' }, showDone ? 'たたむ' : '1週間分を見る')),
    showDone && g.done.length ? h('ul', { class: 'todos' }, ...g.done.map((t) => todoRow(t, 'label'))) : null,
    h('p', { class: 'soon' }, 'チェックした日の日記の「今日のできごと」に入ります。')));
  return out;
}

// ---- 起動 ----
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  const t = ymd(new Date());
  if (t !== today) {
    const wasToday = date === today;
    if (newDate < t) newDate = t;
    today = t;
    if (wasToday) load(t); else render();
  }
});
window.addEventListener('pagehide', () => { if (saveTimer !== undefined) persist(); flushWork(); flushMemo(); });
// 端からのスワイプ（Androidの「戻る」）でホームに戻らないように、履歴に「見張り」を積んでおく（2026-12-08 kimumitsu）。
// Chrome は「触った直後でないときに積んだ履歴」を戻るで飛ばす。だから触った瞬間（指を離す・タップ・キー入力）に、
// 減った分をまとめて GUARD_MAX 枚まで積み足す。続けて端を払っても、GUARD_MAX 回まではホームに戻らない。
// （1枚ずつ足す作りだと、日送りのスワイプを続けたときに足りなくなってホームに戻っていた、2026-12-08）
const GUARD_MAX = 20;
function topUpBackGuard() {
  if (history.state?.viewer) return;
  let n: number = history.state?.guard ? history.state.n ?? 1 : 0;
  while (n < GUARD_MAX) { n++; history.pushState({ guard: true, n }, ''); }
}
for (const ev of ['pointerup', 'click', 'keydown', 'touchend'] as const) window.addEventListener(ev, topUpBackGuard, { capture: true, passive: true });
window.addEventListener('popstate', () => {
  // 見張りの履歴には積んだときのタブ名（#diary など）が付いているので、戻ってもタブが変わらないよう今のタブに書き直す
  if (!history.state?.viewer) history.replaceState(history.state, '', `#${tab}`);
  // 触った直後（ブラウザが「人の操作」とみなす数秒のあいだ）なら、その場で積み足す
  if ((navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation?.isActive) topUpBackGuard();
});
window.addEventListener('hashchange', () => { const t = tabFromHash(); if (t !== tab) { if (tab === 'memo') flushMemo(); tab = t; render(); } });

if ('serviceWorker' in navigator && location.protocol === 'https:' && !location.hostname.endsWith('claude.ai') && !location.hostname.endsWith('claudeusercontent.com')) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
store.askPersist();
load(today).then(() => resumeVideoJob()).catch((e) => {
  root.textContent = `開けませんでした：${(e as Error).message}`;
});

// ---- 新しい版が公開されていたら、自動で入れ替える（2026-11-29） ----
// スマホのアプリは裏で開いたままになりがちで、公開しても古い画面のままになるため。
// アプリに戻ってきたとき、公開中の index.html を見て、プログラムの名前（ハッシュ）が変わっていたら読み直す。
async function checkNewVersion() {
  const mine = document.querySelector<HTMLScriptElement>('script[type=module][src*="assets/"]')?.src;
  if (!mine || !navigator.onLine) return;
  try {
    const html = await (await fetch(`./?v=${Date.now()}`, { cache: 'no-store' })).text();
    const latest = /assets\/index-[\w-]+\.js/.exec(html)?.[0];
    const typing = document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement;
    // 字を打っている最中・保存待ち・写真を見ている最中は入れ替えない（次に戻ってきたときにする）
    if (latest && !mine.endsWith(latest) && !typing && saveTimer === undefined && !document.querySelector('.viewer, .ed-sheet, .toast.making')) {
      // 同じ版へは1回だけ読み直す。公開直後は GitHub 側の配り所によって新旧が混ざり、読み直しが止まらなくなることがあるため（2026-12-08 起動しない件）
      if (sessionStorage.getItem('kioku-reloaded') === latest) return;
      sessionStorage.setItem('kioku-reloaded', latest);
      location.reload();
    }
  } catch { /* 電波がなければ次の機会に */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkNewVersion(); });
checkNewVersion();
