// 写真を画面いっぱいに大きく見る係（2026-11-29 kimumitsu「写真を選ぶと拡大されるとよい」）。
//
//   ・左右にはらうと、その日のほかの写真へ
//   ・2回タップで2倍に（もう一度2回タップで戻る）。2倍のときは指でずらして見られる
//   ・下に「差し替え」「外す」「閉じる」。スマホの戻るボタンでも閉じる
//   ・動画は音つきでくり返し再生（2026-12-07）。動画のときは2回タップの拡大はしない

import { h } from './dom.ts';

export interface ViewerAction { label: string; quiet?: boolean; run: (index: number) => void }

export function openViewer(urls: string[], start: number, actions: ViewerAction[] = [], videos: boolean[] = []) {
  let i = start;
  let zoom = false;
  const img = h('img', { class: 'viewer-img', alt: '' }) as HTMLImageElement;
  const pane = h('div', { class: 'viewer-pane' }, img);
  const count = h('span', { class: 'viewer-count' });
  const close = () => { if (history.state?.viewer) history.back(); else teardown(); };
  const bar = h('div', { class: 'viewer-bar' },
    count,
    ...actions.map((a) => h('button', { class: a.quiet ? 'chip quiet' : 'chip', onclick: () => { const at = i; teardown(true); a.run(at); } }, a.label)),
    h('button', { class: 'chip', onclick: close }, '閉じる'));
  const root = h('div', { class: 'viewer', role: 'dialog', 'aria-modal': 'true', 'aria-label': '写真を大きく見る' }, pane, bar);

  let vid: HTMLVideoElement | null = null;
  const show = () => {
    vid?.pause(); vid?.remove(); vid = null;
    if (videos[i]) {
      img.hidden = true;
      img.removeAttribute('src');
      vid = h('video', { class: 'viewer-img viewer-video', src: urls[i], playsinline: true, autoplay: true, loop: true, controls: true }) as HTMLVideoElement;
      pane.append(vid);
    } else {
      img.hidden = false;
      img.src = urls[i];
    }
    zoom = false;
    root.classList.remove('zoom');
    count.textContent = urls.length > 1 ? `${i + 1} / ${urls.length}` : '';
  };

  // 2回タップで拡大・縮小
  let lastTap = 0;
  pane.addEventListener('click', (e) => {
    const now = Date.now();
    if (videos[i]) return;
    if (now - lastTap < 320) {
      zoom = !zoom;
      root.classList.toggle('zoom', zoom);
      if (zoom) {
        // タップしたところが真ん中に来るように
        const r = img.getBoundingClientRect();
        const fx = ((e as MouseEvent).clientX - r.left) / r.width, fy = ((e as MouseEvent).clientY - r.top) / r.height;
        requestAnimationFrame(() => { pane.scrollLeft = fx * pane.scrollWidth - pane.clientWidth / 2; pane.scrollTop = fy * pane.scrollHeight - pane.clientHeight / 2; });
      }
      lastTap = 0;
    } else {
      lastTap = now;
    }
  });

  // 左右にはらって、ほかの写真へ（拡大中は指でずらすのに使うので反応しない）
  let x0 = 0, y0 = 0, t0 = 0;
  pane.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = Date.now(); }, { passive: true });
  pane.addEventListener('touchend', (e) => {
    if (zoom || urls.length < 2) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
    if (Math.abs(dx) < 60 || Math.abs(dy) > Math.abs(dx) * 0.6 || Date.now() - t0 > 700) return;
    i = (i + (dx < 0 ? 1 : -1) + urls.length) % urls.length;
    show();
  }, { passive: true });

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowRight' && urls.length > 1) { i = (i + 1) % urls.length; show(); }
    if (e.key === 'ArrowLeft' && urls.length > 1) { i = (i - 1 + urls.length) % urls.length; show(); }
  };
  const onPop = () => teardown();
  let gone = false;
  function teardown(fromAction = false) {
    if (gone) return;
    gone = true;
    vid?.pause();
    root.remove();
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('popstate', onPop);
    document.body.classList.remove('viewer-open');
    // ボタンで閉じたときは、戻るボタン用に足した1段を取り除く
    if (fromAction && history.state?.viewer) history.back();
  }

  // スマホの「戻る」で閉じられるように、履歴に1段足しておく
  history.pushState({ viewer: true }, '');
  window.addEventListener('popstate', onPop);
  document.addEventListener('keydown', onKey);
  document.body.classList.add('viewer-open');
  document.body.append(root);
  show();
}
