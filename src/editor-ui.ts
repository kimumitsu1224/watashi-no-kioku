// 写真補正の画面。開くと全画面のシートが出て、「この写真を使う」で補正済みの写真を返す。

import { type Aspect, type EditState, Editor, initialEdit, isUntouched, keepsAsIs, loadSource } from './photo.ts';
import { h, clear } from './dom.ts';
import { toJpegIfHeic } from './heic.ts';

const heicNote = h('div', { class: 'toast making', role: 'status' }, 'iPhoneの写真をJPEGに変換しています…');

const ASPECTS: [Aspect, string][] = [['orig', 'そのまま'], ['1:1', '正方形'], ['4:3', '横 4:3'], ['3:4', '縦 3:4'], ['16:9', '横長']];

export async function openPhotoEditor(file: Blob): Promise<Blob | null> {
  // iPhone の写真（HEIC）は、まず端末の中でJPEGに変換する（2026-12-25 kimumitsu）
  try {
    file = await toJpegIfHeic(file, (busy) => {
      if (busy) document.body.append(heicNote);
      else heicNote.remove();
    });
  } catch {
    alertSheet('このiPhoneの写真（HEIC）は変換できませんでした。');
    return null;
  }
  let src: HTMLCanvasElement;
  try {
    src = await loadSource(file);
  } catch {
    alertSheet('この写真は読み込めませんでした。JPEG・PNG・HEIC（iPhone）の写真を選んでください。');
    return null;
  }
  const ed = new Editor(src);
  let st: EditState = initialEdit();

  return new Promise((resolve) => {
    const canvas = h('canvas', { class: 'ed-canvas', 'aria-label': 'ドラッグで位置を調整' }) as HTMLCanvasElement;
    let raf = 0;
    const draw = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const box = stage.getBoundingClientRect();
        ed.render(st, Math.max(320, Math.min(900, Math.round(Math.max(box.width, box.height) * devicePixelRatio))), canvas);
      });
    };

    // ドラッグで切り抜き位置を動かす
    let last: { x: number; y: number } | null = null;
    canvas.addEventListener('pointerdown', (e) => { last = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', (e) => {
      if (!last) return;
      const w = canvas.getBoundingClientRect().width;
      st = ed.pan(st, e.clientX - last.x, e.clientY - last.y, w);
      last = { x: e.clientX, y: e.clientY };
      draw();
    });
    const end = () => { last = null; };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);

    const stage = h('div', { class: 'ed-stage' }, canvas);

    const slider = (id: string, label: string, min: number, max: number, step: number, key: 'zoom' | 'bright' | 'sharp') => {
      const out = h('output', { for: id }, fmt(key, st[key]));
      const input = h('input', { id, type: 'range', min: String(min), max: String(max), step: String(step), value: String(st[key]) }) as HTMLInputElement;
      input.addEventListener('input', () => {
        st = { ...st, [key]: Number(input.value) };
        out.textContent = fmt(key, st[key]);
        draw();
      });
      return h('label', { class: 'ed-slider' }, h('span', {}, label), input, out);
    };

    const aspRow = h('div', { class: 'ed-aspects', role: 'radiogroup', 'aria-label': '切り抜きの形' });
    const paintAsp = () => {
      clear(aspRow);
      for (const [a, label] of ASPECTS) {
        aspRow.append(h('button', { type: 'button', role: 'radio', 'aria-checked': String(st.aspect === a), class: st.aspect === a ? 'chip on' : 'chip', onclick: () => { st = { ...st, aspect: a, cx: 0.5, cy: 0.5 }; paintAsp(); draw(); } }, label));
      }
    };
    paintAsp();

    const close = (v: Blob | null) => {
      sheet.remove();
      document.body.classList.remove('locked');
      window.removeEventListener('resize', draw);
      resolve(v);
    };
    const useBtn = h('button', { class: 'send', onclick: async () => {
      useBtn.setAttribute('disabled', '');
      useBtn.textContent = '保存中…';
      // 何も触っていなければ元の写真をそのまま使う（2026-12-16 kimumitsu「写真基本オリジナルデータで」）
      if (isUntouched(st) && keepsAsIs(file.type)) { close(file); return; }
      try { close(await ed.toBlob(st)); } catch { close(null); }
    } }, 'この写真を使う') as HTMLButtonElement;

    const sheet = h('div', { class: 'ed-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': '写真の補正' },
      h('div', { class: 'ed-top' },
        h('button', { class: 'chip quiet', onclick: () => close(null) }, 'やめる'),
        h('span', { class: 'ed-title' }, '写真を整える'),
        useBtn),
      stage,
      h('div', { class: 'ed-tools' },
        aspRow,
        h('div', { class: 'ed-row' },
          slider('ed-zoom', '拡大', 1, 3, 0.01, 'zoom'),
          h('button', { class: 'chip', onclick: () => { st = { ...st, rot: ((st.rot + 90) % 360) as EditState['rot'], cx: 0.5, cy: 0.5 }; draw(); } }, '↻ 回転')),
        slider('ed-bright', '明るさ', -50, 50, 1, 'bright'),
        slider('ed-sharp', 'くっきり', 0, 100, 1, 'sharp'),
        h('button', { class: 'chip quiet reset', onclick: () => { st = initialEdit(); paintAsp(); sheet.querySelectorAll<HTMLInputElement>('input[type=range]').forEach((i) => { const k = i.id.replace('ed-', ''); i.value = String(k === 'zoom' ? 1 : 0); i.dispatchEvent(new Event('input')); }); draw(); } }, '元に戻す')));

    document.body.append(sheet);
    document.body.classList.add('locked');
    window.addEventListener('resize', draw);
    draw();
  });
}

function fmt(key: 'zoom' | 'bright' | 'sharp', v: number) {
  if (key === 'zoom') return `${v.toFixed(1)}倍`;
  if (key === 'bright') return v > 0 ? `+${v}` : String(v);
  return String(v);
}

function alertSheet(msg: string) {
  const el = h('div', { class: 'toast', role: 'alert' }, msg);
  document.body.append(el);
  setTimeout(() => el.remove(), 4000);
}
