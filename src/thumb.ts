// 日記の枠に出す小さな見本（サムネイル）。2026-12-19 kimumitsu「スワイプした時に動画のサムネイルの表示が遅れるのを快適にしたい」
//
// 元の写真・動画（オリジナル・フルHD・数百MB）をそのまま枠に出すと、日を送るたびに読み込み・絵の取り出しで待たされる。
// そこで長辺720pxの小さなJPEGを1回だけ作って、この端末（meta の thumb:ID、同期しない）にしまっておく。
// 枠にはまずこれを出し、動画はその上で後から動き出す。となりの日の分も先に用意しておく。

import * as store from './store.ts';

const SIDE = 720;
const urls = new Map<string, string>();
const making = new Map<string, Promise<string | null>>();
let queue: Promise<unknown> = Promise.resolve(); // 作るのは1つずつ（画面の動きを重くしないため）

/** すでに用意できていれば、すぐ返す（待たずに枠に出すため） */
export const thumbNow = (id: string) => urls.get(id) ?? null;

/** 見本の住所。なければ作る（しまってあればそれを読む） */
export function thumbUrl(id: string, video: boolean): Promise<string | null> {
  const ready = urls.get(id);
  if (ready) return Promise.resolve(ready);
  let p = making.get(id);
  if (!p) {
    p = (async () => {
      let b = await store.getMeta<Blob>(`thumb:${id}`);
      if (!b) {
        const job = queue.then(() => make(id, video));
        queue = job.catch(() => null);
        b = (await job.catch(() => null)) ?? undefined;
        if (b) await store.setMeta(`thumb:${id}`, b).catch(() => {});
      }
      if (!b) return null;
      const u = URL.createObjectURL(b);
      urls.set(id, u);
      return u;
    })().finally(() => making.delete(id));
    making.set(id, p);
  }
  return p;
}

/** となりの日の分などを先に用意しておく */
export function prefetchThumbs(refs: { id: string; video?: boolean }[]) {
  for (const r of refs) thumbUrl(r.id, !!r.video).catch(() => {});
}

async function make(id: string, video: boolean): Promise<Blob | null> {
  const src = await store.getPhoto(id);
  if (!src) return null;
  return video ? fromVideo(src) : fromImage(src);
}

function toJpeg(draw: CanvasImageSource, w: number, h: number): Promise<Blob | null> {
  const s = Math.min(1, SIDE / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * s));
  c.height = Math.max(1, Math.round(h * s));
  c.getContext('2d')!.drawImage(draw, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.82));
}

async function fromImage(src: Blob): Promise<Blob | null> {
  let bmp: ImageBitmap;
  try { bmp = await createImageBitmap(src, { imageOrientation: 'from-image' }); } catch { bmp = await createImageBitmap(src); }
  try { return await toJpeg(bmp, bmp.width, bmp.height); } finally { bmp.close(); }
}

/** 動画のはじめのほう（0.1秒あたり）の1コマを取り出す */
async function fromVideo(src: Blob): Promise<Blob | null> {
  const url = URL.createObjectURL(src);
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.src = url;
  try {
    await new Promise<void>((res, rej) => {
      const t = setTimeout(() => rej(new Error('timeout')), 15000);
      v.addEventListener('loadeddata', () => { v.currentTime = Math.min(0.1, (v.duration || 1) / 2); }, { once: true });
      v.addEventListener('seeked', () => { clearTimeout(t); res(); }, { once: true });
      v.addEventListener('error', () => { clearTimeout(t); rej(new Error('video')); }, { once: true });
    });
    return await toJpeg(v, v.videoWidth, v.videoHeight);
  } finally {
    v.removeAttribute('src');
    v.load();
    URL.revokeObjectURL(url);
  }
}
