// iPhone の標準の写真の形（HEIC / HEIF）を読めるようにする係。2026-12-25 kimumitsu「iPhone標準の形式も読めるように。読みつつJPEGに変換して保存できれば汎用性上がる」
//
// Android や Mac の Chrome は HEIC をそのまま表示できない。そこで選んだ写真が HEIC なら、
// 端末の中で（どこにも送らずに）元の大きさのJPEGに変換してから、いつもの補正画面へ渡す。
// 変換の道具（libheif を WebAssembly にしたもの、約3MB）は HEIC を選んだときだけ読み込む。

const QUALITY = 0.95; // 補正したときの保存（photo.ts）と同じ高画質

/** HEIC / HEIF か（種類の名前・拡張子・ファイルの頭の印で見分ける） */
export async function looksHeic(file: Blob): Promise<boolean> {
  if (/^image\/hei[cf](-sequence)?$/i.test(file.type)) return true;
  const name = (file as File).name ?? '';
  if (/\.(heic|heif)$/i.test(name)) return true;
  if (file.type && file.type !== 'application/octet-stream') return false;
  // 種類が空のとき：先頭の「ftyp」の箱に書かれた銘柄を見る
  const head = new Uint8Array(await file.slice(0, 32).arrayBuffer());
  const txt = String.fromCharCode(...head);
  return txt.slice(4, 8) === 'ftyp' && /heic|heix|hevc|hevx|heim|heis|mif1|msf1/.test(txt.slice(8, 32));
}

/** HEIC なら元の大きさのJPEGに変換して返す。ほかの形はそのまま返す */
export async function toJpegIfHeic(file: Blob, onBusy?: (busy: boolean) => void): Promise<Blob> {
  if (!(await looksHeic(file))) return file;
  onBusy?.(true);
  try {
    const { heicTo } = await import('heic-to');
    const jpg = await heicTo({ blob: file, type: 'image/jpeg', quality: QUALITY });
    return jpg.type ? jpg : new Blob([jpg], { type: 'image/jpeg' });
  } finally {
    onBusy?.(false);
  }
}
