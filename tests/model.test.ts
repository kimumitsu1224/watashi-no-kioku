import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupTodos, setDone, doneOn, daysLeft, dayLabel, attentionCount, streak, addDays, normalizeDay } from '../src/model.ts';
import { adjustPixels, cropRect, initialEdit } from '../src/photo.ts';

const T = '2026-11-28';
const mk = (id: string, dueType: 'on' | 'by', date: string, extra = {}) => ({ id, text: id, dueType, date, done: false, createdAt: Number(id.replace(/\D/g, '')) || 0, ...extra });

test('ToDoは「にやる」「までに」「期限すぎ」「済み」に分かれる', () => {
  const items = [
    mk('a1', 'on', '2026-11-29'), mk('a2', 'on', T), mk('b1', 'by', '2026-12-05'),
    mk('c1', 'by', '2026-11-25'), mk('d1', 'on', '2026-11-20', { done: true, doneAt: '2026-11-27' }),
    mk('e1', 'on', '2026-11-01', { done: true, doneAt: '2026-11-10' }),
  ];
  const g = groupTodos(items, T);
  assert.deepEqual(g.on.map((t) => t.id), ['a2', 'a1']);
  assert.deepEqual(g.by.map((t) => t.id), ['b1']);
  assert.deepEqual(g.late.map((t) => t.id), ['c1']);
  assert.deepEqual(g.done.map((t) => t.id), ['d1']); // 1週間より前の済みは出さない
  assert.equal(attentionCount(items, T), 2); // 今日やる＋期限すぎ
});

test('チェックした日の日記にだけ出て、外すと消える', () => {
  let t = mk('x1', 'by', '2026-12-01');
  t = setDone(t, true, T);
  assert.equal(t.doneAt, T);
  assert.deepEqual(doneOn([t], T).map((x) => x.id), ['x1']);
  assert.deepEqual(doneOn([t], '2026-11-29'), []);
  t = setDone(t, false, T);
  assert.equal(t.doneAt, undefined);
  assert.deepEqual(doneOn([t], T), []);
});

test('残り日数と日付の呼び方', () => {
  assert.equal(daysLeft('2026-12-01', T), 3);
  assert.equal(daysLeft('2026-11-26', T), -2);
  assert.equal(dayLabel(T, T), '今日');
  assert.equal(dayLabel('2026-11-29', T), '明日');
  assert.equal(dayLabel('2026-12-01', T), '12月1日(火)');
});

test('前の試作版の日記（ToDo入り）を読み込める', () => {
  const d = normalizeDay({ date: T, events: [{ id: '1', text: 'ジム', src: 'todo' }, { id: '2', text: '会議', src: 'manual' }] } as never);
  assert.deepEqual(d.events.map((e) => e.text), ['会議']);
  assert.equal(d.thoughts, '');
  // 質問形式だったころの答えは、改行でつないで思うことに入る
  const old = normalizeDay({ date: T, talks: [{ id: 'a', q: '？', a: '楽しかった' }, { id: 'b', q: '？', a: '明日もがんばる' }] } as never);
  assert.equal(old.thoughts, '楽しかった\n明日もがんばる');
});

test('続けて◯日', () => {
  assert.equal(streak(['2026-11-26', '2026-11-27', T], T), 3);
  assert.equal(streak(['2026-11-26', '2026-11-27'], T), 2);
  assert.equal(streak(['2026-11-25'], T), 0);
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

test('切り抜きは画像からはみ出さない', () => {
  const r = cropRect(400, 300, { ...initialEdit(), aspect: '1:1', zoom: 2, cx: 1, cy: 0 });
  assert.deepEqual([r.w, r.h], [150, 150]);
  assert.equal(r.x + r.w, 400);
});

test('明るさとくっきり', () => {
  const px = new Uint8ClampedArray(3 * 3 * 4).fill(100);
  px[4 * 4] = 200;
  assert.equal(adjustPixels(px, 3, 3, 10, 0)[0], 122);
  assert.ok(adjustPixels(px, 3, 3, 0, 100)[4 * 4] > 200);
});

import { formatPeriod, sortProjects, formatSize } from '../src/model.ts';

test('仕事の時期は 20261010-1210 の形', () => {
  assert.equal(formatPeriod('2026-10-10', '2026-12-10'), '20261010-1210');
  assert.equal(formatPeriod('2026-11-01', '2027-02-15'), '20261101-20270215');
  assert.equal(formatPeriod('2026-10-10', ''), '20261010-');
  assert.equal(formatPeriod('', ''), '');
});

test('仕事は新しく始まった順', () => {
  const base = { people: [], memo: '', fileIds: [], end: '', updatedAt: 0 };
  const list = [
    { ...base, id: 'a', name: 'A', start: '2026-05-01', createdAt: 1 },
    { ...base, id: 'b', name: 'B', start: '2026-10-10', createdAt: 2 },
    { ...base, id: 'c', name: 'C', start: '', createdAt: 3 },
  ];
  assert.deepEqual(sortProjects(list).map((p) => p.id), ['b', 'a', 'c']);
  assert.equal(formatSize(2.5 * 1024 * 1024), '2.5 MB');
});

import { monthGrid, addMonths } from '../src/model.ts';

test('カレンダーのマス', () => {
  const g = monthGrid('2026-11'); // 2026年11月1日は日曜
  assert.equal(g[0], '2026-11-01');
  assert.equal(g.filter(Boolean).length, 30);
  assert.equal(g.length % 7, 0);
  assert.equal(monthGrid('2026-12')[2], '2026-12-01'); // 12月1日は火曜
  assert.equal(addMonths('2026-12', 1), '2027-01');
  assert.equal(addMonths('2026-01', -1), '2025-12');
});

test('星：押した数まで点く、端の星をもう一度押すとその1つだけ消える', async () => {
  const { tapHeart, heartDays, emptyDay, normalizeDay } = await import('../src/model.ts');
  assert.equal(tapHeart(0, 2), 2);
  assert.equal(tapHeart(2, 3), 3);
  assert.equal(tapHeart(3, 1), 1);
  assert.equal(tapHeart(2, 2), 1);
  assert.equal(tapHeart(1, 1), 0);
  const a = { ...emptyDay('2026-11-01'), hearts: 1 };
  const b = { ...emptyDay('2026-11-02'), hearts: 3 };
  const c = { ...emptyDay('2026-11-03'), hearts: 1 };
  const d = emptyDay('2026-11-04');
  assert.deepEqual(heartDays([a, b, c, d]).map((x) => x.date), ['2026-11-02', '2026-11-03', '2026-11-01']);
  assert.equal(normalizeDay({ date: '2026-11-05', hearts: 9 }).hearts, 3);
  assert.equal(normalizeDay({ date: '2026-11-05' }).hearts, 0);
});

test('できごとの札（Calendar・Mail）は読み込み直しても残る。知らない札は手書き扱い', () => {
  const d = normalizeDay({ date: '2026-11-06', events: [
    { id: '1', text: '打ち合わせ', src: 'calendar' }, { id: '2', text: '見積もりの件', src: 'mail' }, { id: '3', text: '散歩', src: 'xxx' },
  ] } as never);
  assert.deepEqual(d.events.map((e) => e.src), ['calendar', 'mail', 'manual']);
});

test('カレンダーの予定は全部出し、×で消したものは出さない。予定だけの日は「書いた日」に数えない', async () => {
  const { calendarItems, isEmpty, emptyDay } = await import('../src/model.ts');
  const d = { ...emptyDay('2026-11-30'), events: [{ id: 'a', text: '前に入れた予定', src: 'calendar' as const }], hiddenCal: ['いらない'] };
  assert.deepEqual(calendarItems(d, ['いらない', 'ダミー会議', '前に入れた予定']), ['前に入れた予定', 'ダミー会議']);
  assert.ok(isEmpty(d));
  assert.ok(!isEmpty({ ...d, events: [...d.events, { id: 'b', text: '手書き', src: 'manual' as const }] }));
});
