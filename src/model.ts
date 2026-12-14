// 日記とToDoの形、それぞれのルール（画面や保存から切り離した純粋な計算）。
// 日記は日記、ToDoはToDo。日記はToDoの「やった記録」だけを読み取る。

export type Kind = 'work' | 'private';

// ---------- ToDo ----------

/** on = その日にやる / by = その日までにやる */
export type DueType = 'on' | 'by';

export interface TodoItem {
  id: string;
  text: string;
  dueType: DueType;
  date: string; // YYYY-MM-DD
  done: boolean;
  /** チェックした日。日記の「できごと」はこれを読む */
  doneAt?: string;
  createdAt: number;
  /** 最後に書き換えた時刻（同期で新しいほうを選ぶため） */
  updatedAt?: number;
  /** 将来 Google ToDo リストなどとつなぐときの相手側の情報 */
  ext?: { source: 'google-tasks'; id: string };
}

export interface TodoGroups {
  /** 期限切れ（にやる・までに両方）。いちばん上に出す */
  late: TodoItem[];
  on: TodoItem[];
  by: TodoItem[];
  done: TodoItem[];
}

export function groupTodos(items: TodoItem[], today: string, doneDays = 7): TodoGroups {
  const open = items.filter((t) => !t.done).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
  const since = addDays(today, -doneDays);
  return {
    late: open.filter((t) => t.date < today),
    on: open.filter((t) => t.dueType === 'on' && t.date >= today),
    by: open.filter((t) => t.dueType === 'by' && t.date >= today),
    done: items
      .filter((t) => t.done && (t.doneAt ?? '') >= since)
      .sort((a, b) => (b.doneAt ?? '').localeCompare(a.doneAt ?? '') || b.createdAt - a.createdAt),
  };
}

export function setDone(t: TodoItem, done: boolean, today: string): TodoItem {
  return done ? { ...t, done: true, doneAt: today } : { ...t, done: false, doneAt: undefined };
}

/** 日記のその日に「やったこと」として出すToDo */
export function doneOn(items: TodoItem[], date: string): TodoItem[] {
  return items.filter((t) => t.done && t.doneAt === date).sort((a, b) => a.createdAt - b.createdAt);
}

/** 「今日」「明日」「12月1日(火)」のような呼び方 */
export function dayLabel(date: string, today: string): string {
  if (date === today) return '今日';
  if (date === addDays(today, 1)) return '明日';
  if (date === addDays(today, -1)) return '昨日';
  const [, m, d] = date.split('-').map(Number);
  return `${m}月${d}日(${weekdayJa(date)})`;
}

/** 「までに」の残り日数。0 = 今日まで、負 = 過ぎている */
export function daysLeft(date: string, today: string): number {
  const toN = (s: string) => {
    const [y, m, d] = s.split('-').map(Number);
    return Date.UTC(y, m - 1, d) / 864e5;
  };
  return toN(date) - toN(today);
}

/** タブに出す数：今日やる＋期限切れ＋今日が期限 */
export function attentionCount(items: TodoItem[], today: string): number {
  return items.filter((t) => !t.done && t.date <= today).length;
}

// ---------- 日記 ----------

export interface EventItem {
  id: string;
  text: string;
  /** どこから来たか：手書き／Googleカレンダー／Gmail（札は Calendar・Mail） */
  src: EventSrc;
}
export type EventSrc = 'manual' | 'calendar' | 'mail';
const SRCS: EventSrc[] = ['manual', 'calendar', 'mail'];

/** 前の試作版の「質問と答え」。今は読み込むときに thoughts へまとめるだけ */
export interface Talk {
  id: string;
  q: string;
  a: string;
}

export interface Person {
  id: string;
  name: string;
  desc: string;
  kind: Kind;
}

export interface PhotoRef {
  id: string;
  /** 動画のとき true（選んだ部分だけを作り直して保存したもの。2026-12-07） */
  video?: boolean;
}

export interface Day {
  date: string; // YYYY-MM-DD
  events: EventItem[];
  /** 思うこと：その日に感じたことを自由に（質問形式はやめた 2026-11-28） */
  thoughts: string;
  photos: PhotoRef[];
  people: Person[];
  /** よかった日のハート（0〜3） */
  hearts: number;
  /** カレンダーの予定のうち、×で見えなくしたもの（予定の名前）。2026-11-30 */
  hiddenCal?: string[];
  /** ToDo・メモから読み出した行のうち、×で見えなくしたもの（'todo:ID' / 'memo:ID'）。2026-12-14 */
  hidden?: string[];
  /** できごとを「確定」したか（確定すると×と確定ボタンが消える。見出しの長押しで戻る）。2026-12-14 */
  fixed?: boolean;
  updatedAt: number;
}

export const LIMITS = {
  eventChars: 40,
  descChars: 30,
  todoChars: 40,
  photos: 3,
} as const;

/** 思うことの欄が空のときだけ薄く出す、ゆるいヒント（日ごとに替わる） */
export const HINTS = [
  '今日はどんな一日だった？',
  '心に残ったことを、そのまま。',
  'いまの気持ちをひとこと。',
];

export function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

export function emptyDay(date: string): Day {
  return { date, events: [], thoughts: '', photos: [], people: [], hearts: 0, updatedAt: 0 };
}

/** 古い試作版のデータ（ToDo入り・質問と答え）を今の形にそろえる */
export function normalizeDay(raw: Partial<Day> & { date: string; talks?: Talk[] }): Day {
  return {
    date: raw.date,
    events: (raw.events ?? []).filter((e) => (e as { src?: string }).src !== 'todo').map((e) => ({ id: e.id, text: e.text, src: SRCS.includes(e.src) ? e.src : 'manual' })),
    thoughts: raw.thoughts ?? (raw.talks ?? []).map((t) => t.a).join('\n'),
    photos: raw.photos ?? [],
    people: raw.people ?? [],
    hearts: Math.max(0, Math.min(3, raw.hearts ?? 0)),
    hiddenCal: raw.hiddenCal?.length ? [...raw.hiddenCal] : undefined,
    hidden: raw.hidden?.length ? [...raw.hidden] : undefined,
    fixed: raw.fixed || undefined,
    updatedAt: raw.updatedAt ?? 0,
  };
}

/** 文字数（日本語も絵文字も1文字は1） */
export function charCount(text: string): number {
  return [...text].length;
}

/**
 * その日の「今日のできごと」に出すカレンダーの予定（2026-11-30 kimumitsu：選ぶのではなく全部出し、いらないものは×で消す）。
 * 前に候補から入れた予定（src=calendar）と、いまカレンダーにある予定を合わせ、×で消したものを除く。
 */
export function calendarItems(day: Day, live: string[]): string[] {
  const hidden = new Set(day.hiddenCal ?? []);
  const seen = new Set<string>();
  return [...day.events.filter((e) => e.src === 'calendar').map((e) => e.text), ...live]
    .filter((t) => !hidden.has(t) && !seen.has(t) && seen.add(t));
}

/** 自分で書いた中身があるか（カレンダーの予定や、×で消した控えだけの日は「書いた日」に数えない） */
export function isEmpty(day: Day): boolean {
  return day.hearts === 0 && day.events.every((e) => e.src === 'calendar') && day.thoughts.trim() === '' && day.photos.length === 0 && day.people.length === 0;
}

/** 端末のローカル時刻で YYYY-MM-DD */
export function ymd(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return ymd(new Date(y, m - 1, d + n));
}

/** 書いた日の一覧から「続けて◯日」を数える。今日か昨日まで続いていれば有効。 */
export function streak(dates: string[], today: string): number {
  const set = new Set(dates);
  let cur = set.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (set.has(cur)) {
    n++;
    cur = addDays(cur, -1);
  }
  return n;
}

export function weekdayJa(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return '日月火水木金土'[new Date(y, m - 1, d).getDay()];
}

// ---------- 仕事のプロジェクト ----------

export interface ProjectPerson {
  id: string;
  name: string;
  /** 肩書き・部署 */
  role: string;
}

export interface Project {
  id: string;
  name: string;
  start: string; // YYYY-MM-DD または ''
  end: string; // YYYY-MM-DD または ''（進行中）
  people: ProjectPerson[];
  memo: string;
  fileIds: string[];
  createdAt: number;
  updatedAt: number;
}

/** 添付フォルダの1ファイル（中身は blob） */
export interface FileRec {
  id: string;
  projectId: string;
  name: string;
  type: string;
  size: number;
  addedAt: number;
  blob: Blob;
}

export function newProject(): Project {
  const now = Date.now();
  return { id: uid(), name: '', start: '', end: '', people: [], memo: '', fileIds: [], createdAt: now, updatedAt: now };
}

/** 20261010-1210 のような書き方。年をまたぐときは終わりも年から書く。 */
export function formatPeriod(start: string, end: string): string {
  const c = (d: string) => d.replaceAll('-', '');
  if (!start && !end) return '';
  if (!start) return `-${c(end)}`;
  if (!end) return `${c(start)}-`;
  return start.slice(0, 4) === end.slice(0, 4) ? `${c(start)}-${c(end).slice(4)}` : `${c(start)}-${c(end)}`;
}

/** 新しく始まった仕事が上。時期が空のものは作った順で下に。 */
export function sortProjects(list: Project[]): Project[] {
  return [...list].sort((a, b) => (b.start || '').localeCompare(a.start || '') || b.createdAt - a.createdAt);
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** カレンダー1か月分のマス（日曜はじまり）。前後の月の空きマスは null。 */
export function monthGrid(ym: string): (string | null)[] {
  const [y, m] = ym.split('-').map(Number);
  const first = new Date(y, m - 1, 1).getDay();
  const days = new Date(y, m, 0).getDate();
  const cells: (string | null)[] = Array(first).fill(null);
  for (let d = 1; d <= days; d++) cells.push(`${ym}-${String(d).padStart(2, '0')}`);
  while (cells.length % 7) cells.push(null);
  return cells;
}

export function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** 星をタップしたとき：押した星まで点く。いちばん端の点いた星をもう一度押すと、その1つだけ消える。 */
export function tapHeart(current: number, n: number): number {
  return current === n ? n - 1 : n;
}

/** ハートの付いた日を、ハートの多い順・新しい順に */
export function heartDays(days: Day[]): Day[] {
  return days.filter((d) => d.hearts > 0).sort((a, b) => b.hearts - a.hearts || b.date.localeCompare(a.date));
}

// ================= メモ（2026-11-30 kimumitsu「Googleキープの代わりに自分仕様で」） =================
// 3種類：お酒の記録・出会った人・アイデア。
// お酒は本人のキープの書き方に合わせて「1回のお店（日付・店@地名）＝1件、その中に何本も」。
//   20241115　店の名前@地名
//   ■銘柄　特定名称　限定など　◎（お気に入り）
//   　蔵元@県
//   　感想やスペック

export type MemoKind = 'drink' | 'person' | 'idea';

/** お店で飲んだ1本 */
export interface Drink {
  id: string;
  /** 銘柄（特定名称・米・限定名なども全部ここに） */
  name: string;
  /** 蔵元 */
  maker: string;
  /** 県・産地 */
  origin: string;
  /** 感想・スペック（瓶火入れ1回など）。何行でも */
  note: string;
  /** ◎ お気に入り */
  fav: boolean;
}

export interface Memo {
  id: string;
  kind: MemoKind;
  /** その日（日記と結ぶ）YYYY-MM-DD */
  date: string;
  /** お酒＝店の名前／人＝名前／アイデア＝使わない（本文の1行目が見出し） */
  title: string;
  /** お酒＝種類（日本酒・焼酎・ウイスキーなど。キープでもノートを分けていた）／人＝肩書き・所属 */
  sub: string;
  /** お酒＝地名／人＝どこで会ったか */
  place: string;
  /** ひとこと・メモ・アイデア本文 */
  body: string;
  /** お酒：飲んだもの（何本でも） */
  drinks?: Drink[];
  photoId?: string;
  createdAt: number;
  updatedAt: number;
}

export const MEMO_KINDS: Record<MemoKind, { label: string; icon: string; tone: string }> = {
  drink: { label: 'お酒', icon: '🍶', tone: 'sun' },
  person: { label: '人', icon: '👤', tone: 'aqua' },
  idea: { label: 'アイデア', icon: '💡', tone: 'pink' },
};

/** お酒の種類（2026-11-30 kimumitsu「日本酒と焼酎、ウイスキーと分けてる」） */
export const DRINK_TYPES = ['日本酒', '焼酎', 'ウイスキー', 'ワイン', 'ビール', 'その他'];

export function newMemo(kind: MemoKind, date: string, drinkType = DRINK_TYPES[0]): Memo {
  const now = Date.now();
  return { id: uid(), kind, date, title: '', sub: kind === 'drink' ? drinkType : '', place: '', body: '', drinks: kind === 'drink' ? [] : undefined, createdAt: now, updatedAt: now };
}

export const newDrink = (): Drink => ({ id: uid(), name: '', maker: '', origin: '', note: '', fav: false });

/** 一覧や日記に出す見出し */
export function memoTitle(m: Memo): string {
  if (m.kind === 'idea') return m.body.trim().split('\n')[0].trim();
  if (m.kind === 'drink') return [m.title.trim(), m.place.trim()].filter(Boolean).join('@');
  return m.title.trim();
}

const drinkText = (d: Drink) => [d.name, d.maker, d.origin, d.note].join(' ');

export function isEmptyMemo(m: Memo): boolean {
  return !m.title.trim() && (m.kind === 'drink' || !m.sub.trim()) && !m.place.trim() && !m.body.trim() && !m.photoId && !(m.drinks ?? []).some((d) => drinkText(d).trim() || d.fav);
}

/** 「#ワイン」のようなタグを拾う（重ならないように） */
export function memoTags(m: Memo): string[] {
  const text = `${m.title} ${m.sub} ${m.place} ${m.body} ${(m.drinks ?? []).map(drinkText).join(' ')}`;
  return [...new Set([...text.matchAll(/[#＃]([^\s#＃、。,.!?！？]+)/g)].map((x) => x[1]))];
}

/** 探しやすくするため、全角半角・カタカナひらがな・大文字小文字の違いを無視する */
export function foldText(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

/** 検索：空白で区切った言葉が全部どこかに入っていれば当たり（日付 2026-11-30 / 11/30 / 20261130、「◎」でお気に入りも探せる） */
export function matchMemo(m: Memo, query: string): boolean {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const [, mo, d] = m.date.split('-').map(Number);
  const drinks = (m.drinks ?? []).map((x) => `${drinkText(x)}${x.fav ? ' ◎' : ''}`).join(' ');
  const hay = foldText([m.title, m.sub, m.place, m.body, drinks, m.date, m.date.replaceAll('-', ''), `${mo}/${d}`, MEMO_KINDS[m.kind].label].join(' '));
  return words.every((w) => hay.includes(w));
}

/** お酒の中で、検索に当たった1本（一覧で目立たせる用） */
export function drinkHits(m: Memo, query: string): Set<string> {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  if (!words.length) return new Set();
  return new Set((m.drinks ?? []).filter((d) => words.some((w) => foldText(`${drinkText(d)}${d.fav ? ' ◎' : ''}`).includes(w))).map((d) => d.id));
}

/** 新しい日付が上、同じ日なら新しく作ったものが上 */
export function sortMemos(list: Memo[]): Memo[] {
  return [...list].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
}

/** その日の日記の「今日のできごと」に読み出す行（お酒と人だけ。コピーはしない） */
export function memoEventsOn(list: Memo[], date: string): { id: string; text: string }[] {
  return sortMemos(list)
    .reverse()
    .filter((m) => m.date === date && m.kind !== 'idea' && memoTitle(m))
    .map((m) => {
      if (m.kind === 'person') return { id: m.id, text: `${MEMO_KINDS.person.icon} ${memoTitle(m)}${m.sub.trim() ? `（${m.sub.trim()}）` : ''}` };
      const n = (m.drinks ?? []).filter((d) => d.name.trim()).length;
      return { id: m.id, text: `${MEMO_KINDS.drink.icon} ${memoTitle(m)}${n ? ` ${n}本` : ''}` };
    });
}

/**
 * キープに書いていたお酒メモを取り込む。
 *   「8けたの日付 店@地名」で1件はじまり、「■」で1本はじまる。■の行の終わりの ◎ はお気に入り。
 *   ■の次の「@」を含む行は 蔵元@県、そのほかの行は感想・スペック。
 * 形に合わない行は、その件のひとこと（body）に残す（捨てない）。
 */
export function parseDrinkNotes(text: string, drinkType = DRINK_TYPES[0], now = Date.now()): Memo[] {
  const out: Memo[] = [];
  let cur: Memo | null = null;
  let drink: Drink | null = null;
  let k = 0;
  const clean = (s: string) => s.replace(/[　\s]+/g, ' ').trim();
  for (const raw of text.split(/\r?\n/)) {
    const line = clean(raw);
    if (!line) continue;
    const head = /^(\d{4})[./-]?(\d{2})[./-]?(\d{2})\s*(.*)$/.exec(line);
    if (head) {
      const [, y, mo, d, rest] = head;
      const at = rest.lastIndexOf('@');
      cur = { ...newMemo('drink', `${y}-${mo}-${d}`, drinkType), title: clean(at >= 0 ? rest.slice(0, at) : rest), place: at >= 0 ? clean(rest.slice(at + 1)) : '', createdAt: now + k, updatedAt: now + k };
      k++;
      drink = null;
      out.push(cur);
      continue;
    }
    if (!cur) continue;
    if (/^[■□◆◇●・]/.test(line)) {
      let name = clean(line.slice(1));
      const fav = /[◎]$/.test(name);
      if (fav) name = clean(name.replace(/[◎]$/, ''));
      drink = { ...newDrink(), name, fav };
      cur.drinks!.push(drink);
      continue;
    }
    if (drink) {
      if (!drink.maker && !drink.origin && !drink.note && line.includes('@')) {
        const at = line.lastIndexOf('@');
        drink.maker = clean(line.slice(0, at));
        drink.origin = clean(line.slice(at + 1));
      } else {
        drink.note = drink.note ? `${drink.note}\n${line}` : line;
      }
    } else {
      cur.body = cur.body ? `${cur.body}\n${line}` : line;
    }
  }
  return out;
}
