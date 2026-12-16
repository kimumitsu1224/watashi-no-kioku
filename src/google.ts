// Google カレンダー・Gmail・フォトから「その日のこと」を借りてくる係。
//
//   カレンダー … その日の予定のタイトル        → できごとの候補（札 Calendar）
//   Gmail      … その日に送ったメールの件名    → できごとの候補（札 Mail）
//   フォト     … Google の写真選び画面で選んだ1枚 → ベストショット
//
// どれも「見るだけ」。勝手に日記へは入れず、候補をタップしたものだけ入る。
// 合鍵（ログイン）は drive.ts と共通。

import { api, hasScope } from './drive.ts';
import { SCOPE } from './google-config.ts';
import { LIMITS, type TodoItem } from './model.ts';
import * as store from './store.ts';

export interface Suggestion { text: string; src: 'calendar' | 'mail' }

const cut = (s: string) => [...s.trim().replace(/\s+/g, ' ')].slice(0, LIMITS.eventChars).join('');

/** YYYY-MM-DD の 0時と翌日0時（この端末の時刻で） */
function dayRange(date: string): [Date, Date] {
  const [y, m, d] = date.split('-').map(Number);
  return [new Date(y, m - 1, d), new Date(y, m - 1, d + 1)];
}

// ---------- カレンダー ----------

const REMINDER = /日記(を)?書こう/;

type CalEvent = { summary?: string; status?: string; start?: { date?: string; dateTime?: string }; extendedProperties?: { private?: Record<string, string> } };

/** 読むカレンダー：自分の・家族共有・購読しているものなど、カレンダーの画面で表示にしているもの全部 */
// Googleカレンダーの予定の色（予定ごとに色を変えたとき colorId で来る。今の画面の色）
const EVENT_COLORS: Record<string, string> = {
  '1': '#7986cb', '2': '#33b679', '3': '#8e24aa', '4': '#e67c73', '5': '#f6bf26', '6': '#f4511e',
  '7': '#039be5', '8': '#616161', '9': '#3f51b5', '10': '#0b8043', '11': '#d50000',
};

/** 表示にしているカレンダーと、その色 */
async function calendars(): Promise<{ id: string; color?: string }[]> {
  if (!hasScope(SCOPE.calendarList)) return [{ id: 'primary' }];
  const j = (await (await api('https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=freeBusyReader&fields=items(id,selected,hidden,backgroundColor)')).json()) as
    { items?: { id: string; selected?: boolean; hidden?: boolean; backgroundColor?: string }[] };
  const list = (j.items ?? []).filter((c) => c.selected !== false && !c.hidden).map((c) => ({ id: c.id, color: c.backgroundColor }));
  return list.length ? list : [{ id: 'primary' }];
}

async function calendarIds(): Promise<string[]> {
  return (await calendars()).map((c) => c.id);
}

async function calendarTitles(date: string): Promise<string[]> {
  const [from, to] = dayRange(date);
  const q = new URLSearchParams({
    timeMin: from.toISOString(), timeMax: to.toISOString(),
    singleEvents: 'true', orderBy: 'startTime', maxResults: '50',
    fields: 'items(summary,status,start,extendedProperties)',
  });
  // カレンダーごとに読む。1つ読めなくても（共有をやめた等）ほかは出す
  const lists = await Promise.all((await calendarIds()).map((id) =>
    api(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(id)}/events?${q}`)
      .then((r) => r.json() as Promise<{ items?: CalEvent[] }>)
      .then((j) => j.items ?? [])
      .catch((e) => { console.warn('カレンダーを1つ読めませんでした', id, e); return [] as CalEvent[]; })));
  const startOf = (e: CalEvent) => e.start?.dateTime ?? e.start?.date ?? '';
  return lists.flat()
    .filter((e) => e.status !== 'cancelled' && e.summary?.trim())
    // 23時の「日記書こう！」の呼びかけ用の予定は、できごとではないので出さない
    .filter((e) => !REMINDER.test(e.summary!))
    // このアプリが入れたToDoの予定は、ToDoのほうから「できごと」に出るので候補にしない
    .filter((e) => !e.extendedProperties?.private?.kioku)
    // 終日の予定を先に、あとは時間の順（何日も続く予定は、どの日にも出す）
    .sort((a, b) => startOf(a).localeCompare(startOf(b)))
    .map((e) => cut(e.summary!));
}

// ---------- これからの予定（ToDoタブに1週間分、2026-11-30 kimumitsu） ----------

export interface Upcoming { date: string; time: string; title: string; until?: string; color?: string }

type CalEventFull = CalEvent & { end?: { date?: string; dateTime?: string }; colorId?: string };

const pad = (n: number) => String(n).padStart(2, '0');
const localYmd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const upcomingCache = new Map<string, { at: number; p: Promise<Upcoming[]> }>();

/** 今日から days 日分の予定（表示中のカレンダー全部）。このアプリが入れたToDoの予定と23時の呼びかけは除く */
export function upcomingEvents(today: string, days = 7): Promise<Upcoming[]> {
  const canCal = hasScope(SCOPE.calendar) || hasScope('https://www.googleapis.com/auth/calendar.events.readonly');
  if (!canCal) return Promise.resolve([]);
  const key = `${today}|${days}|${hasScope(SCOPE.calendarList)}`;
  const hit = upcomingCache.get(key);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.p;
  const p = loadUpcoming(today, days).catch((e) => { console.warn('これからの予定を読めませんでした', e); upcomingCache.delete(key); return [] as Upcoming[]; });
  upcomingCache.set(key, { at: Date.now(), p });
  return p;
}

async function loadUpcoming(today: string, days: number): Promise<Upcoming[]> {
  const [from] = dayRange(today);
  const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + days);
  const q = new URLSearchParams({
    timeMin: from.toISOString(), timeMax: to.toISOString(),
    singleEvents: 'true', orderBy: 'startTime', maxResults: '250',
    fields: 'items(summary,status,start,end,extendedProperties,colorId)',
  });
  // 色：予定に色が付いていればその色、なければカレンダーの色
  const lists = await Promise.all((await calendars()).map((c) =>
    api(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(c.id)}/events?${q}`)
      .then((r) => r.json() as Promise<{ items?: CalEventFull[] }>)
      .then((j) => (j.items ?? []).map((e) => ({ ...e, color: (e.colorId && EVENT_COLORS[e.colorId]) || c.color })))
      .catch(() => [] as (CalEventFull & { color?: string })[])));
  const seen = new Set<string>();
  const out: Upcoming[] = [];
  for (const e of lists.flat()) {
    if (e.status === 'cancelled' || !e.summary?.trim() || REMINDER.test(e.summary) || e.extendedProperties?.private?.kioku) continue;
    let item: Upcoming;
    if (e.start?.date) {
      // 終日：前から続いているものは今日の欄に。何日も続くものは「〜12/2」を添える
      const lastDay = e.end?.date ? addDaysYmd(e.end.date, -1) : e.start.date;
      item = { date: e.start.date < today ? today : e.start.date, time: '終日', title: cut(e.summary), until: lastDay > e.start.date ? lastDay : undefined, color: e.color };
    } else {
      const st = new Date(e.start?.dateTime ?? '');
      if (isNaN(st.getTime())) continue;
      const d = localYmd(st);
      item = { date: d < today ? today : d, time: d < today ? '続き' : `${pad(st.getHours())}:${pad(st.getMinutes())}`, title: cut(e.summary), color: e.color };
    }
    const k = `${item.date}|${item.time}|${item.title}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(item);
  }
  // 日付 → 終日・続き → 時刻の順
  const rank = (t: string) => (t === '終日' ? '0' : t === '続き' ? '1' : `2${t}`);
  return out.sort((a, b) => a.date.localeCompare(b.date) || rank(a.time).localeCompare(rank(b.time)));
}

function addDaysYmd(ymdStr: string, n: number) {
  const [y, m, d] = ymdStr.split('-').map(Number);
  return localYmd(new Date(y, m - 1, d + n));
}

// ---------- ToDo → カレンダー（2026-11-29 kimumitsu の決定） ----------
// ToDo はぜんぶ 10:30〜10:45 の予定として入れる（終日の予定は表示が大きくてうるさいため）。
//   この日にやる → その日の 10:30「やること」
//   この日までに → 締切日の 10:30「〆 やること」
//   チェックしたら「✓ やること」に変える。ToDo を消したら予定も消す。
// 予定の番号は ToDo の番号から決まった形で作る（kioku＋16進）。2台から同時に入れても1つにまとまる。
// どこまで伝えたかは、この端末の meta（calPushed：ToDo番号 → 伝えた中身）に控える。

const CAL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Tokyo';

export const todoEventId = (todoId: string) =>
  'kioku' + [...new TextEncoder().encode(todoId)].map((b) => b.toString(16).padStart(2, '0')).join('');

export function todoEventBody(t: TodoItem) {
  const title = `${t.done ? '✓ ' : ''}${t.dueType === 'by' ? '〆 ' : ''}${t.text}`;
  return {
    summary: title,
    description: 'わたしのきおく のToDo',
    start: { dateTime: `${t.date}T10:30:00`, timeZone: TZ },
    end: { dateTime: `${t.date}T10:45:00`, timeZone: TZ },
    status: 'confirmed',
    extendedProperties: { private: { kioku: 'todo', todoId: t.id } },
  };
}

let pushing: Promise<number> | null = null;
/** ToDo をカレンダーにそろえる。書き込みの権限がなければ何もしない。変えた件数を返す */
export function pushTodosToCalendar(todos: TodoItem[]): Promise<number> {
  if (!hasScope(SCOPE.calendar)) return Promise.resolve(0);
  pushing ??= doPush(todos).finally(() => { pushing = null; });
  return pushing;
}

async function doPush(todos: TodoItem[]): Promise<number> {
  const pushed = { ...((await store.getMeta<Record<string, string>>('calPushed')) ?? {}) };
  let n = 0;
  const save = () => store.setMeta('calPushed', pushed);
  try {
    for (const t of todos) {
      const body = todoEventBody(t);
      const sig = JSON.stringify([body.summary, t.date]);
      if (pushed[t.id] === sig) continue;
      // 前から済みだったToDo（カレンダーに入れる前のもの）は、いまさら入れない
      if (t.done && pushed[t.id] === undefined) continue;
      const id = todoEventId(t.id);
      try {
        await api(`${CAL}/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      } catch (e) {
        if ((e as { status?: number }).status !== 404) throw e;
        await api(CAL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...body }) });
      }
      pushed[t.id] = sig;
      n++;
    }
    // 消えたToDo（この端末で消した・ほかの端末で消されて同期で消えた）の予定を消す
    const alive = new Set(todos.map((t) => t.id));
    for (const id of Object.keys(pushed)) {
      if (alive.has(id)) continue;
      try { await api(`${CAL}/${todoEventId(id)}`, { method: 'DELETE' }); }
      catch (e) { if (![404, 410].includes((e as { status?: number }).status ?? 0)) throw e; }
      delete pushed[id];
      n++;
    }
  } finally {
    await save();
  }
  return n;
}

// ---------- Gmail（送ったメールの件名） ----------
// 件名だけ見られる権限（gmail.metadata）は、日付で検索できない決まりがある。
// なので「最近送ったメール」を新しい順に見て、その日のものを拾う。さかのぼれるのは2週間くらい。

const MAIL_LOOKBACK_DAYS = 14;
const mailCache = new Map<string, { at: number; subject: string }>(); // メールの番号 → 日時と件名

async function mailMeta(id: string) {
  const hit = mailCache.get(id);
  if (hit) return hit;
  const j = (await (await api(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=metadata&metadataHeaders=Subject&fields=internalDate,payload/headers`)).json()) as
    { internalDate?: string; payload?: { headers?: { name: string; value: string }[] } };
  const m = { at: Number(j.internalDate ?? 0), subject: j.payload?.headers?.find((x) => x.name.toLowerCase() === 'subject')?.value ?? '' };
  mailCache.set(id, m);
  return m;
}

async function sentSubjects(date: string): Promise<string[]> {
  const [from, to] = dayRange(date);
  if (Date.now() - from.getTime() > MAIL_LOOKBACK_DAYS * 86400_000) return [];
  const out: string[] = [];
  let pageToken = '';
  // 新しい順に20通ずつ見て、その日より前まで来たらやめる（最大100通）
  for (let page = 0; page < 5; page++) {
    const q = new URLSearchParams({ labelIds: 'SENT', maxResults: '20' });
    if (pageToken) q.set('pageToken', pageToken);
    const j = (await (await api(`https://gmail.googleapis.com/gmail/v1/users/me/messages?${q}`)).json()) as
      { messages?: { id: string }[]; nextPageToken?: string };
    const metas = await Promise.all((j.messages ?? []).map((m) => mailMeta(m.id)));
    for (const m of metas) {
      if (m.at >= from.getTime() && m.at < to.getTime() && m.subject.trim()) out.push(cut(m.subject.replace(/^((re|fw|fwd)\s*[:：]\s*)+/i, '')));
    }
    const oldest = Math.min(...metas.map((m) => m.at));
    if (!j.nextPageToken || !metas.length || oldest < from.getTime()) break;
    pageToken = j.nextPageToken;
  }
  return out.reverse(); // 朝から順に
}

// ---------- 候補をまとめる ----------

const cache = new Map<string, Promise<Suggestion[]>>();

/** その日の候補（カレンダー → メールの順、同じ文は1つに）。権限がないものは黙って飛ばす */
/** その日の候補を読み直す（日記の「カレンダーを読み直す」ボタン） */
export function forgetSuggestions(date: string) {
  for (const k of [...cache.keys()]) if (k.startsWith(`${date}|`)) cache.delete(k);
}

export function suggestionsFor(date: string): Promise<Suggestion[]> {
  const canCal = hasScope(SCOPE.calendar) || hasScope('https://www.googleapis.com/auth/calendar.events.readonly');
  const key = `${date}|${canCal}|${hasScope(SCOPE.calendarList)}|${hasScope(SCOPE.gmail)}`;
  let p = cache.get(key);
  if (!p) {
    const quiet = <T,>(x: Promise<T[]>, what: string) => x.catch((e) => { console.warn(`${what}を読めませんでした`, e); return [] as T[]; });
    p = Promise.all([
      canCal ? quiet(calendarTitles(date), 'カレンダー') : [],
      hasScope(SCOPE.gmail) ? quiet(sentSubjects(date), 'Gmail') : [],
    ]).then(([cal, mail]) => {
      const seen = new Set<string>();
      const all: Suggestion[] = [...cal.map((text) => ({ text, src: 'calendar' as const })), ...mail.map((text) => ({ text, src: 'mail' as const }))];
      return all.filter((s) => !seen.has(s.text) && seen.add(s.text));
    });
    cache.set(key, p);
    // 今日の分は予定やメールが増えるので、5分たったら読み直す
    setTimeout(() => cache.delete(key), 5 * 60_000);
  }
  return p;
}

// ---------- Google フォト（写真選び画面） ----------

const PICKER = 'https://photospicker.googleapis.com/v1';

/** 「1s」「5.5s」のような長さを ミリ秒に */
const dur = (s: string | undefined, def: number) => (s ? Math.round(parseFloat(s) * 1000) : def);

export const canPickPhotos = () => hasScope(SCOPE.photos);

/**
 * Google フォトの写真選び画面を開いて、選んだ1枚を受け取る。
 * win には、ボタンを押した瞬間に開いておいた空の窓を渡す（あとから開くとブラウザに止められるため）。
 * 選ばずに閉じたら null。
 */
export async function pickFromGooglePhotos(win: Window | null, onStatus: (msg: string) => void): Promise<Blob | null> {
  const s = (await (await api(`${PICKER}/sessions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pickingConfig: { maxItemCount: '1' } }),
  })).json()) as { id: string; pickerUri: string; pollingConfig?: { pollInterval?: string; timeoutIn?: string } };
  try {
    const uri = `${s.pickerUri}/autoclose`; // 選んだら自動で閉じる
    if (win && !win.closed) win.location.href = uri;
    else if (!window.open(uri, '_blank')) throw new Error('Googleフォトの画面を開けませんでした（ポップアップを許可してください）');
    onStatus('Googleフォトで写真か動画を1つ選んでください');
    const every = Math.max(1000, dur(s.pollingConfig?.pollInterval, 3000));
    const until = Date.now() + dur(s.pollingConfig?.timeoutIn, 10 * 60_000);
    let closedAt = 0;
    let picked = false;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, every));
      const st = (await (await api(`${PICKER}/sessions/${s.id}`)).json()) as { mediaItemsSet?: boolean };
      if (st.mediaItemsSet) { picked = true; break; }
      // 窓が閉じられて15秒たっても選ばれていなければ、やめたとみなす
      if (win?.closed) { closedAt ||= Date.now(); if (Date.now() - closedAt > 15_000) break; }
    }
    if (!picked) return null;
    onStatus('写真を受け取っています…');
    const items = (await (await api(`${PICKER}/mediaItems?sessionId=${encodeURIComponent(s.id)}&pageSize=1`)).json()) as
      { mediaItems?: { type?: string; mediaFile?: { baseUrl: string; mimeType?: string } }[] };
    const item = items.mediaItems?.find((m) => m.mediaFile);
    if (!item) return null;
    if (item.type === 'VIDEO') {
      // 動画もOK（2026-12-07）：元の動画をもらい、いつもの「使うところと明るさ」の画面へ
      // 受け取りながら、どこまで来たかを「◯%（◯MB）」で知らせる（2026-12-07 kimumitsu「待ち時間を減らしたい」）
      onStatus('動画を受け取っています…');
      const r = await api(`${item.mediaFile!.baseUrl}=dv`);
      const total = Number(r.headers.get('Content-Length')) || 0;
      let b: Blob;
      if (r.body) {
        const reader = r.body.getReader();
        const parts: BlobPart[] = [];
        let got = 0, last = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          parts.push(value);
          got += value.length;
          if (Date.now() - last > 300) {
            last = Date.now();
            const mb = (got / 1024 / 1024).toFixed(1);
            onStatus(total ? `動画を受け取っています… ${Math.floor((got / total) * 100)}%（${mb}MB）` : `動画を受け取っています… ${mb}MB`);
          }
        }
        b = new Blob(parts, { type: r.headers.get('Content-Type') || '' });
      } else {
        b = await r.blob();
      }
      return b.type.startsWith('video/') ? b : new Blob([b], { type: item.mediaFile!.mimeType || 'video/mp4' });
    }
    // 元の写真（オリジナル）でもらう（2026-12-16 kimumitsu「写真基本オリジナルデータで」）。
    // HEIC などブラウザで表示できない形のときだけ、Googleに元の大きさのJPEGにしてもらう。
    const mt = item.mediaFile!.mimeType || '';
    const ok = !mt || /^image\/(jpeg|png|webp|gif|avif)$/.test(mt);
    const ph = await (await api(`${item.mediaFile!.baseUrl}${ok ? '=d' : '=w16383-h16383'}`)).blob();
    return ph.type.startsWith('image/') ? ph : new Blob([ph], { type: ok && mt ? mt : 'image/jpeg' });
  } finally {
    api(`${PICKER}/sessions/${s.id}`, { method: 'DELETE' }).catch(() => {});
  }
}
