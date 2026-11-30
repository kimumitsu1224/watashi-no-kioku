import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newMemo, newDrink, matchMemo, memoTags, memoEventsOn, memoTitle, isEmptyMemo, sortMemos, foldText, parseDrinkNotes, drinkHits } from '../src/model.ts';

const m = (kind: 'drink' | 'person' | 'idea', date: string, x = {}) => ({ ...newMemo(kind, date), ...x });
const dr = (x = {}) => ({ ...newDrink(), ...x });

test('検索はカタカナ/ひらがな・全角半角・大文字小文字を気にしない。中の1本の蔵元や県でも当たる', () => {
  const a = m('drink', '2026-11-30', { title: 'ダミー食堂', place: 'ＵＭＥ町', drinks: [dr({ name: 'ダミー正宗 純米', maker: 'ダミー酒造', origin: '高知', fav: true }), dr({ name: 'カリ山', origin: '秋田' })] });
  assert.ok(matchMemo(a, 'だみー'));
  assert.ok(matchMemo(a, 'ume'));
  assert.ok(matchMemo(a, '高知'));
  assert.ok(matchMemo(a, 'かり山 秋田'));
  assert.ok(matchMemo(a, '11/30'));
  assert.ok(matchMemo(a, '20261130'));
  assert.ok(matchMemo(a, '◎'));
  assert.ok(matchMemo(a, 'お酒'));
  assert.ok(matchMemo(a, '日本酒'));
  assert.ok(!matchMemo(a, 'ワイン'));
  assert.deepEqual([...drinkHits(a, '秋田')], [a.drinks[1].id]);
  assert.equal(foldText('ＡＢＣ　カナ'), 'abc かな');
});

test('タグは # でも ＃ でも拾い、重ならない', () => {
  assert.deepEqual(memoTags(m('idea', '2026-11-30', { body: '新しい音 #SE #フォーリー、#SE' })), ['SE', 'フォーリー']);
});

test('日記に読み出すのはその日のお酒と人だけ', () => {
  const list = [
    m('drink', '2026-11-30', { title: 'ダミー店', place: '中町', drinks: [dr({ name: 'A' }), dr({ name: 'B' })], createdAt: 1 }),
    m('person', '2026-11-30', { title: 'ダミー太郎', sub: '音響', createdAt: 2 }),
    m('idea', '2026-11-30', { body: 'アイデア' }),
    m('drink', '2026-11-29', { title: '前の日' }),
    m('drink', '2026-11-30', { title: '' }),
  ];
  assert.deepEqual(memoEventsOn(list, '2026-11-30').map((e) => e.text), ['🍶 ダミー店@中町 2本', '👤 ダミー太郎（音響）']);
});

test('アイデアは本文の1行目が見出し、空のメモは空とわかる', () => {
  assert.equal(memoTitle(m('idea', '2026-11-30', { body: '\n  ひらめき\n続き' })), 'ひらめき');
  assert.ok(isEmptyMemo(m('drink', '2026-11-30')));
  assert.ok(isEmptyMemo(m('drink', '2026-11-30', { drinks: [dr()] })));
  assert.ok(!isEmptyMemo(m('drink', '2026-11-30', { drinks: [dr({ fav: true })] })));
});

test('並びは新しい日付が上', () => {
  const list = [m('idea', '2026-11-01', { createdAt: 5 }), m('idea', '2026-11-30', { createdAt: 1 }), m('idea', '2026-11-30', { createdAt: 3 })];
  assert.deepEqual(sortMemos(list).map((x) => `${x.date}/${x.createdAt}`), ['2026-11-30/3', '2026-11-30/1', '2026-11-01/5']);
});

test('キープのお酒メモを取り込める（ダミー）', () => {
  const text = [
    '20241115　ダミー食堂@北町',
    '■ダミー鶴　特別純米　しぼりたて',
    '　ダミー酒造@高知',
    '　',
    '■カリ山　純米吟醸　山田錦　◎',
    '　カリ酒造@茨城',
    '　華やか　飲みやすい',
    '',
    '20241120 　ダミー亭@南町',
    '店はカウンターのみ',
    '■ダミー花　純米吟醸',
    '　瓶火入れ1回',
    '　ダミー関酒造@秋田',
    '　甘いコクあり',
  ].join('\n');
  const got = parseDrinkNotes(text, '焼酎', 100);
  assert.equal(got[0].sub, '焼酎');
  assert.equal(got.length, 2);
  assert.deepEqual([got[0].date, got[0].title, got[0].place], ['2024-11-15', 'ダミー食堂', '北町']);
  assert.deepEqual(got[0].drinks!.map((d) => [d.name, d.maker, d.origin, d.note, d.fav]), [
    ['ダミー鶴 特別純米 しぼりたて', 'ダミー酒造', '高知', '', false],
    ['カリ山 純米吟醸 山田錦', 'カリ酒造', '茨城', '華やか 飲みやすい', true],
  ]);
  assert.equal(got[1].body, '店はカウンターのみ');
  // 蔵元@県 の前にスペックが来たときは、スペックは感想欄、@の行はそのまま感想欄に残る
  assert.deepEqual(got[1].drinks!.map((d) => d.note), ['瓶火入れ1回\nダミー関酒造@秋田\n甘いコクあり']);
});
