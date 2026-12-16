// ベストショットの簡単補正：切り抜き・拡大・回転・明るさ・くっきり（シャープ）。
// 何も触らなければ元の写真そのまま。触ったときだけ、補正したコピー（JPEG・元の大きさ）を作って返す。

export type Aspect = 'orig' | '1:1' | '4:3' | '3:4' | '16:9';

export interface EditState {
  rot: 0 | 90 | 180 | 270;
  aspect: Aspect;
  zoom: number; // 1〜3
  cx: number; // 切り抜き中心（0〜1）
  cy: number;
  bright: number; // -50〜50
  sharp: number; // 0〜100
}

export const initialEdit = (): EditState => ({ rot: 0, aspect: 'orig', zoom: 1, cx: 0.5, cy: 0.5, bright: 0, sharp: 0 });

// 写真は基本オリジナルのまま（2026-12-16 kimumitsu「写真基本オリジナルデータで」）。
// 手を加えたときだけ作り直すが、そのときも縮めずに元の大きさで保存する。
// ただしスマホの描き板（canvas）は大きすぎると真っ白になるので、画素数だけ上限をつける（約1600万画素）。
const SOURCE_PIXELS = 16_000_000;
export const OUTPUT_MAX = 100_000; // 保存する写真の長辺（実質しばらない）
const JPEG_QUALITY = 0.95;

/** 何も手を加えていないか（そのときは元のファイルをそのまま保存する） */
export const isUntouched = (st: EditState) => st.rot === 0 && st.aspect === 'orig' && st.zoom === 1 && st.bright === 0 && st.sharp === 0;
/** ブラウザでそのまま表示できる写真の形（HEIC などは表示できないので作り直す） */
export const keepsAsIs = (type: string) => /^image\/(jpeg|png|webp|gif|avif)$/.test(type);

/** 明るさとくっきりを画素に直接かける（テストしやすいように単独の関数） */
export function adjustPixels(src: Uint8ClampedArray, w: number, h: number, bright: number, sharp: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src.length);
  const add = bright * 2.2;
  const a = (sharp / 100) * 0.9; // 周りとの差を強めるほどくっきり見える
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        let v = src[i + c];
        if (a > 0 && x > 0 && y > 0 && x < w - 1 && y < h - 1) {
          const n = src[i - 4 + c] + src[i + 4 + c] + src[i - w * 4 + c] + src[i + w * 4 + c];
          v = v * (1 + 4 * a) - n * a;
        }
        out[i + c] = v + add;
      }
      out[i + 3] = src[i + 3];
    }
  }
  return out;
}

export async function loadSource(file: Blob): Promise<HTMLCanvasElement> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    bmp = await createImageBitmap(file);
  }
  const s = Math.min(1, Math.sqrt(SOURCE_PIXELS / (bmp.width * bmp.height)));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * s);
  c.height = Math.round(bmp.height * s);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return c;
}

function rotated(src: HTMLCanvasElement, rot: EditState['rot']): HTMLCanvasElement {
  if (rot === 0) return src;
  const c = document.createElement('canvas');
  const swap = rot === 90 || rot === 270;
  c.width = swap ? src.height : src.width;
  c.height = swap ? src.width : src.height;
  const g = c.getContext('2d')!;
  g.translate(c.width / 2, c.height / 2);
  g.rotate((rot * Math.PI) / 180);
  g.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

const ratio = (a: Aspect, w: number, h: number) =>
  a === 'orig' ? w / h : a === '1:1' ? 1 : a === '4:3' ? 4 / 3 : a === '3:4' ? 3 / 4 : 16 / 9;

/** 切り抜く範囲（回転後の画像の座標）。中心ははみ出さないように寄せる。 */
export function cropRect(w: number, h: number, st: EditState) {
  const r = ratio(st.aspect, w, h);
  let cw = w / h > r ? h * r : w;
  let ch = w / h > r ? h : w / r;
  cw /= st.zoom;
  ch /= st.zoom;
  const cx = Math.min(Math.max(st.cx * w, cw / 2), w - cw / 2);
  const cy = Math.min(Math.max(st.cy * h, ch / 2), h - ch / 2);
  return { x: cx - cw / 2, y: cy - ch / 2, w: cw, h: ch };
}

export class Editor {
  private rot: HTMLCanvasElement;
  private rotKey = 0;
  private src: HTMLCanvasElement;
  constructor(src: HTMLCanvasElement) {
    this.src = src;
    this.rot = src;
  }

  private base(st: EditState) {
    if (this.rotKey !== st.rot) {
      this.rot = rotated(this.src, st.rot);
      this.rotKey = st.rot;
    }
    return this.rot;
  }

  /** 指定の長辺で描く。preview にも保存にも使う。 */
  render(st: EditState, maxSide: number, target?: HTMLCanvasElement): HTMLCanvasElement {
    const b = this.base(st);
    const cr = cropRect(b.width, b.height, st);
    const s = Math.min(1, maxSide / Math.max(cr.w, cr.h));
    const c = target ?? document.createElement('canvas');
    c.width = Math.max(1, Math.round(cr.w * s));
    c.height = Math.max(1, Math.round(cr.h * s));
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(b, cr.x, cr.y, cr.w, cr.h, 0, 0, c.width, c.height);
    if (st.bright !== 0 || st.sharp > 0) {
      const img = g.getImageData(0, 0, c.width, c.height);
      img.data.set(adjustPixels(img.data, c.width, c.height, st.bright, st.sharp));
      g.putImageData(img, 0, 0);
    }
    return c;
  }

  /** 画面上のドラッグ量（プレビューのピクセル）を、切り抜き中心の移動に直す */
  pan(st: EditState, dx: number, dy: number, previewW: number): EditState {
    const b = this.base(st);
    const cr = cropRect(b.width, b.height, st);
    const k = cr.w / previewW;
    const cx = (cr.x + cr.w / 2 - dx * k) / b.width;
    const cy = (cr.y + cr.h / 2 - dy * k) / b.height;
    return { ...st, cx: Math.min(1, Math.max(0, cx)), cy: Math.min(1, Math.max(0, cy)) };
  }

  toBlob(st: EditState): Promise<Blob> {
    const c = this.render(st, OUTPUT_MAX);
    return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('写真を保存できませんでした'))), 'image/jpeg', JPEG_QUALITY));
  }
}
