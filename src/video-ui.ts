// 動画をベストショットに入れる係（2026-12-07 kimumitsu「動画も貼りたい。明るさと使う箇所だけ選べれば」）。
//
// 「どこからどこまで」と「明るさ」を選んでもらい、その部分だけを小さな動画に作り直して保存する（本人が選んだ方式）。
// 作り直しのしくみ：選んだ部分を画面の裏で再生しながら、明るさをかけた絵と音を録画し直す。
//   だから選んだ長さ分時間がかかる（30秒なら30秒）。
// 2026-12-16 kimumitsu「ドライブを圧迫するけど動画10分まで。H.264ハイビジョン画質まで圧縮は可能」：
//   10分まで・長辺1920px（フルHD）・H.264（mp4）を第一に。範囲も明るさもいじらず、元がフルHD以下の mp4 なら作り直さずそのまま使う。

import { h } from './dom.ts';

export const MAX_CLIP = 600; // 1本10分まで
const LONG_SIDE = 1920; // フルHD（ハイビジョン）
const BITRATE = 8_000_000; // 1秒あたり約1MB（10分で約600MB）
const KEEP_MAX_BPS = 16_000_000; // そのまま使うのは、これ以下の重さの元動画だけ

export interface Clip { start: number; end: number; bright: number }
const brightFilter = (b: number) => (b ? `brightness(${(1 + b / 100).toFixed(2)})` : 'none');
const fmtLen = (t: number) => (t >= 60 ? `${Math.floor(t / 60)}分${String(Math.round(t % 60)).padStart(2, '0')}秒` : `${t.toFixed(1)}秒`);
const fmtT = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}.${Math.floor((t % 1) * 10)}`;

/** 録画できる入れ物の形（iPhone は mp4、Android は webm になることが多い） */
function recType(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const t of ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']) {
    if (MediaRecorder.isTypeSupported(t)) return t;
  }
  return null;
}
export const canMakeVideo = () => recType() !== null && 'captureStream' in HTMLCanvasElement.prototype;

/** 範囲と明るさを選んで、その部分だけの動画を作って返す（やめたら null） */
/**
 * onStart：作り直しを始める瞬間に呼ぶ（元の動画と選んだ範囲を端末に控えておき、途中でアプリを終了しても
 * 次に開いたときに続きから作れるようにするため。2026-12-13 kimumitsu「次開いた時に作業開始するのであればok」）
 */
export function openVideoEditor(file: Blob, onStart?: (clip: Clip) => Promise<unknown>): Promise<Blob | null> {
  const url = URL.createObjectURL(file);
  return new Promise((resolve) => {
    const video = h('video', { class: 'ed-video', src: url, playsinline: true, preload: 'auto' }) as HTMLVideoElement;
    video.muted = true;
    const clip: Clip = { start: 0, end: 0, bright: 0 };
    let busy = false;
    // 範囲も明るさもそのまま・フルHD以下の mp4 なら、作り直さず元の動画をそのまま使う（待ち時間なし・画質そのまま）
    const asIs = () => {
      const dur = video.duration || 0;
      return file.type === 'video/mp4' && dur > 0 && dur <= MAX_CLIP && clip.start === 0 && clip.end >= dur - 0.05 && clip.bright === 0
        && Math.max(video.videoWidth, video.videoHeight) <= LONG_SIDE && (file.size * 8) / dur <= KEEP_MAX_BPS;
    };
    const slider = (label: string, min: number, max: number, step: number, value: number, show: (v: number) => string, on: (v: number) => number) => {
      const input = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value), 'aria-label': label }) as HTMLInputElement;
      const out = h('output', {}, show(value));
      input.addEventListener('input', () => { const v = on(Number(input.value)); input.value = String(v); out.textContent = show(v); });
      return h('label', { class: 'ed-slider' }, h('span', {}, label), input, out);
    };
    const note = h('p', { class: 'ed-note' });
    const paintNote = () => { note.textContent = `使う長さ ${fmtLen(clip.end - clip.start)}（10分まで）${asIs() ? '・作り直さずそのまま使います' : ''}`; };
    const tools = h('div', { class: 'ed-tools' });
    video.addEventListener('loadedmetadata', () => {
      const dur = Math.max(0.5, video.duration || 0);
      clip.end = Math.min(dur, MAX_CLIP);
      tools.append(
        slider('はじめ', 0, dur, 0.1, 0, fmtT, (v) => {
          clip.start = Math.min(v, clip.end - 0.5);
          if (clip.end - clip.start > MAX_CLIP) clip.end = clip.start + MAX_CLIP;
          video.currentTime = clip.start; paintNote(); return clip.start;
        }),
        slider('おわり', 0, dur, 0.1, clip.end, fmtT, (v) => {
          clip.end = Math.min(Math.max(v, clip.start + 0.5), clip.start + MAX_CLIP);
          video.currentTime = Math.max(clip.start, clip.end - 1.5); paintNote(); return clip.end;
        }),
        slider('明るさ', -50, 50, 1, 0, (v) => (v > 0 ? `+${v}` : String(v)), (v) => { clip.bright = v; video.style.filter = brightFilter(v); paintNote(); return v; }),
        note);
      paintNote();
      video.play().catch(() => {});
    }, { once: true });
    // 選んだ範囲の中だけをくり返し見せる
    video.addEventListener('timeupdate', () => {
      if (!busy && clip.end && (video.currentTime >= clip.end - 0.05 || video.currentTime < clip.start - 0.3)) { video.currentTime = clip.start; video.play().catch(() => {}); }
    });
    video.addEventListener('ended', () => { if (!busy) { video.currentTime = clip.start; video.play().catch(() => {}); } });
    video.addEventListener('error', () => { note.textContent = 'この動画はこの端末で再生できない形式のようです。'; tools.append(note); }, { once: true });

    const finish = (r: Blob | null) => {
      video.pause();
      sheet.remove();
      document.body.classList.remove('locked');
      URL.revokeObjectURL(url);
      resolve(r);
    };
    const useBtn = h('button', { class: 'send' }, 'この動画を使う') as HTMLButtonElement;
    const cancelBtn = h('button', { class: 'chip' }, 'やめる') as HTMLButtonElement;
    cancelBtn.onclick = () => finish(null);
    useBtn.onclick = async () => {
      if (busy || !clip.end) return;
      if (asIs()) { finish(file); return; }
      busy = true;
      useBtn.disabled = true; cancelBtn.disabled = true;
      const bar = h('progress', { class: 'ed-progress', max: '100', value: '0' }) as HTMLProgressElement;
      // 「閉じる」：画面だけ隠して、作り直しは裏で続ける。できたら自動で日記に入る（2026-12-13 kimumitsu）
      const pill = h('div', { class: 'toast making', role: 'status' }, '動画を作っています… 0%');
      const bgBtn = h('button', { class: 'chip', onclick: () => {
        sheet.classList.add('ed-bg');
        document.body.classList.remove('locked');
        document.body.append(pill);
      } }, '閉じる（裏で作る）');
      tools.replaceChildren(h('p', { class: 'ed-note' }, '選んだところだけを作り直しています。動画の長さ分かかります。閉じても裏で作り続けます。'), bar, bgBtn);
      try {
        await onStart?.({ ...clip });
        const out = await remake(video, clip, (r) => { bar.value = Math.round(r * 100); pill.textContent = `動画を作っています… ${bar.value}%${left(clip, r)}`; });
        pill.remove();
        finish(out);
      } catch (e) {
        pill.remove();
        if (sheet.classList.contains('ed-bg')) { sheet.classList.remove('ed-bg'); document.body.classList.add('locked'); }
        busy = false; useBtn.disabled = false; cancelBtn.disabled = false;
        tools.replaceChildren(h('p', { class: 'ed-note' }, `作り直せませんでした：${(e as Error).message}`));
      }
    };
    const sheet = h('div', { class: 'ed-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': '動画の範囲と明るさ' },
      h('div', { class: 'ed-top' }, cancelBtn, h('span', { class: 'ed-title' }, '使うところと明るさ'), useBtn),
      h('div', { class: 'ed-stage' }, video),
      tools);
    document.body.append(sheet);
    document.body.classList.add('locked');
  });
}

/** 残り時間（1分以上あるときだけ「あと約n分」） */
const left = (clip: Clip, r: number) => {
  const sec = (clip.end - clip.start) * (1 - r);
  return sec >= 60 ? `（あと約${Math.ceil(sec / 60)}分）` : '';
};

/** 選んだ範囲を、明るさをかけて録画し直す */
async function remake(video: HTMLVideoElement, clip: Clip, onProgress: (r: number) => void): Promise<Blob> {
  const type = recType();
  if (!type || !('captureStream' in HTMLCanvasElement.prototype)) throw new Error('この端末のブラウザは動画の作り直しに対応していません');
  const scale = Math.min(1, LONG_SIDE / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round((video.videoWidth * scale) / 2) * 2;
  canvas.height = Math.round((video.videoHeight * scale) / 2) * 2;
  const ctx = canvas.getContext('2d')!;
  const stream = canvas.captureStream(30);
  // 音：動画の音を録画にだけ流す（スピーカーからは鳴らさない）
  let actx: AudioContext | null = null;
  try {
    actx = new AudioContext();
    const src = actx.createMediaElementSource(video);
    const dest = actx.createMediaStreamDestination();
    src.connect(dest);
    for (const t of dest.stream.getAudioTracks()) stream.addTrack(t);
    video.muted = false;
  } catch { /* 音なしで作る */ }

  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: BITRATE, audioBitsPerSecond: 96_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise<void>((res) => { rec.onstop = () => res(); });

  video.pause();
  video.loop = false;
  video.style.filter = 'none';
  video.currentTime = clip.start;
  await new Promise((r) => video.addEventListener('seeked', r, { once: true }));
  const filter = brightFilter(clip.bright);
  let raf = 0;
  const draw = () => {
    ctx.filter = filter;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    onProgress(Math.min(1, (video.currentTime - clip.start) / (clip.end - clip.start)));
    if (video.currentTime >= clip.end || video.ended) { stop(); return; }
    raf = requestAnimationFrame(draw);
  };
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(raf);
    video.pause();
    if (rec.state !== 'inactive') rec.stop();
  };
  // アプリを裏に回すと絵の描き写しが止まるので、そのあいだは録画も再生も一時停止し、戻ってきたら続きから
  const onVis = () => {
    if (stopped) return;
    if (document.hidden) { cancelAnimationFrame(raf); video.pause(); if (rec.state === 'recording') rec.pause(); }
    else { if (rec.state === 'paused') rec.resume(); video.play().then(() => { cancelAnimationFrame(raf); draw(); }).catch(() => {}); }
  };
  document.addEventListener('visibilitychange', onVis);
  rec.start(1000);
  await video.play();
  draw();
  video.addEventListener('ended', stop, { once: true });
  await done;
  document.removeEventListener('visibilitychange', onVis);
  video.muted = true;
  await actx?.close().catch(() => {});
  const blob = new Blob(chunks, { type: type.split(';')[0] });
  if (!blob.size) throw new Error('録画が空でした');
  return blob;
}

/**
 * アプリを終了して作り直しが途中で止まっていたものを、次に開いたときに裏で作り直す（画面は出さず、下に進み具合の札だけ）。
 * 音つきの再生はブラウザが「触ってから」でないと許さないことがあるので、そのときは札に「タップで再開」と出して待つ。
 */
export async function resumeVideo(file: Blob, clip: Clip): Promise<Blob> {
  const url = URL.createObjectURL(file);
  const box = h('div', { class: 'ed-sheet ed-bg', 'aria-hidden': 'true' });
  const video = h('video', { src: url, playsinline: true, preload: 'auto' }) as HTMLVideoElement;
  video.muted = true;
  box.append(video);
  document.body.append(box);
  const pill = h('div', { class: 'toast making', role: 'status' }, '動画の続きを作ります…');
  document.body.append(pill);
  try {
    await new Promise<void>((res, rej) => {
      video.addEventListener('loadedmetadata', () => res(), { once: true });
      video.addEventListener('error', () => rej(new Error('元の動画を読めませんでした')), { once: true });
    });
    // 音つきで再生できるか試す。止められたら、画面に触れるまで待つ
    video.muted = false;
    const ok = await video.play().then(() => true, () => false);
    video.pause();
    if (!ok) {
      pill.textContent = '動画の続きを作ります（画面をタップ）';
      await new Promise<void>((res) => window.addEventListener('pointerup', () => res(), { once: true, capture: true }));
    }
    pill.textContent = '動画を作っています… 0%';
    return await remake(video, clip, (r) => { pill.textContent = `動画を作っています… ${Math.round(r * 100)}%${left(clip, r)}`; });
  } finally {
    pill.remove();
    box.remove();
    URL.revokeObjectURL(url);
  }
}
