// 日付をタップすると開くカレンダー。書いた日に印、星の日には★。タップでその日へ飛ぶ。
// 「★の日」に切り替えると、星を付けた日を多い順に一覧で振り返れる。

import { addMonths, monthGrid, heartDays, isEmpty, weekdayJa, type Day } from './model.ts';
import { h, clear } from './dom.ts';

/** ToDoの日付選び用：印や星は出さず、今日より前は選べない */
export function pickDate(opts: { current: string; today: string; onPick: (date: string) => void }) {
  openCalendar({ ...opts, days: [], simple: true });
}

export function openCalendar(opts: { current: string; today: string; days: Day[]; simple?: boolean; onPick: (date: string) => void }) {
  const written = new Set(opts.days.filter((d) => !isEmpty(d)).map((d) => d.date));
  const hearts = new Map(opts.days.filter((d) => d.hearts > 0).map((d) => [d.date, d.hearts]));
  let ym = opts.current.slice(0, 7);

  const title = h('h2', { class: 'cal-title', 'aria-live': 'polite' });
  const grid = h('div', { class: 'cal-grid', role: 'grid' });
  const count = h('p', { class: 'cal-count' });

  const paint = () => {
    const [y, m] = ym.split('-').map(Number);
    title.textContent = `${y}年${m}月`;
    clear(grid);
    '日月火水木金土'.split('').forEach((w, i) =>
      grid.append(h('span', { class: `cal-wd${i === 0 ? ' sun' : i === 6 ? ' sat' : ''}` }, w)));
    let n = 0;
    let hm = 0;
    for (const d of monthGrid(ym)) {
      if (!d) { grid.append(h('span', { class: 'cal-blank' })); continue; }
      const has = written.has(d);
      const hn = hearts.get(d) ?? 0;
      if (has) n++;
      if (hn) hm++;
      const past = !!opts.simple && d < opts.today;
      const cls = ['cal-day', has ? 'has' : '', hn ? 'hearted' : '', d === opts.today ? 'today' : '', d === opts.current ? (opts.simple ? 'chosen' : 'current') : '', !opts.simple && d > opts.today ? 'future' : '', past ? 'past' : ''].filter(Boolean).join(' ');
      grid.append(h('button', { class: cls, disabled: past, 'aria-label': `${Number(d.slice(8))}日${has ? '（日記あり）' : ''}${hn ? `星${hn}つ` : ''}`, onclick: () => { close(); opts.onPick(d); } },
        h('span', {}, String(Number(d.slice(8)))),
        hn ? h('span', { class: 'cal-hearts', 'aria-hidden': 'true' }, '★'.repeat(hn)) : null));
    }
    count.hidden = !!opts.simple;
    count.textContent = (n ? `この月は${n}日書いています` : 'この月はまだ書いていません') + (hm ? `・★の日は${hm}日` : '');
  };

  const list = h('ul', { class: 'cal-list' });
  const paintList = () => {
    clear(list);
    const hd = heartDays(opts.days);
    if (!hd.length) {
      list.append(h('li', { class: 'cal-count' }, 'まだ星の日はありません。よかった日は日付の横の★をタップ'));
      return;
    }
    for (const d of hd) {
      const [y, m, dd] = d.date.split('-').map(Number);
      const first = d.events[0]?.text ?? d.thoughts.split('\n')[0] ?? '';
      list.append(h('li', {},
        h('button', { class: 'cal-item', onclick: () => { close(); opts.onPick(d.date); } },
          h('span', { class: 'cal-item-date' }, `${y !== Number(opts.today.slice(0, 4)) ? `${y}年` : ''}${m}月${dd}日(${weekdayJa(d.date)})`),
          h('span', { class: 'cal-item-hearts' }, '★'.repeat(d.hearts)),
          h('span', { class: 'cal-item-text' }, first))));
    }
  };

  const monthPart = h('div', { class: 'cal-month' },
    h('div', { class: 'cal-head' },
      h('button', { class: 'nav-btn', 'aria-label': '前の月', onclick: () => { ym = addMonths(ym, -1); paint(); } }, '‹'),
      title,
      h('button', { class: 'nav-btn', 'aria-label': '次の月', onclick: () => { ym = addMonths(ym, 1); paint(); } }, '›')),
    grid,
    count);

  const monthBtn = h('button', { class: 'chip', 'aria-pressed': 'true', onclick: () => setMode('month') }, 'カレンダー');
  const heartBtn = h('button', { class: 'chip', 'aria-pressed': 'false', onclick: () => setMode('hearts') }, '★の日');
  const setMode = (m: 'month' | 'hearts') => {
    monthBtn.setAttribute('aria-pressed', String(m === 'month'));
    heartBtn.setAttribute('aria-pressed', String(m === 'hearts'));
    monthPart.hidden = m !== 'month';
    list.hidden = m !== 'hearts';
    if (m === 'hearts') paintList();
  };

  const close = () => { sheet.remove(); document.body.classList.remove('locked'); document.removeEventListener('keydown', onKey); };
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };

  const sheet = h('div', { class: 'cal-backdrop', onclick: (e: Event) => { if (e.target === sheet) close(); } },
    h('div', { class: 'cal-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': '日付を選ぶ' },
      opts.simple ? null : h('div', { class: 'cal-tabs' }, monthBtn, heartBtn),
      monthPart,
      list,
      h('div', { class: 'cal-foot' },
        h('button', { class: 'chip', onclick: () => { close(); opts.onPick(opts.today); } }, opts.simple ? '今日' : '今日へ'),
        h('button', { class: 'chip quiet', onclick: close }, '閉じる'))));

  paint();
  list.hidden = true;
  document.body.append(sheet);
  document.body.classList.add('locked');
  document.addEventListener('keydown', onKey);
}
