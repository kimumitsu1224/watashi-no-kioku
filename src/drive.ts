// Google にログインして、ドライブの「アプリ専用の隠し部屋」（appDataFolder）を読み書きする係。
//
// - ログインは Google の公式の部品（Google Identity Services）を使う。合鍵（アクセストークン）は1時間で切れる。
// - 隠し部屋は、このアプリからしか見えない場所。ドライブの一覧には出てこないし、ほかのアプリも覗けない。
// - 自前のサーバーは使わない。スマホから直接 Google とやりとりする。

import { GOOGLE_CLIENT_ID, SCOPES } from './google-config.ts';

declare global {
  interface Window {
    google?: {
      accounts: {
        oauth2: {
          initTokenClient(cfg: {
            client_id: string;
            scope: string;
            prompt?: string;
            callback: (r: { access_token?: string; expires_in?: number; scope?: string; error?: string }) => void;
            error_callback?: (e: { type: string }) => void;
          }): { requestAccessToken(o?: { prompt?: string }): void };
          revoke(token: string, done?: () => void): void;
        };
      };
    };
  }
}

export const isConfigured = () => GOOGLE_CLIENT_ID.endsWith('.apps.googleusercontent.com');

// 合鍵は、アプリを閉じて開き直しても期限（1時間）までは使えるよう、この端末にしまっておく。
// （開くたびにログインの窓が出るのを減らすため、2026-11-29）
type Token = { value: string; until: number; scope: string };
const TOKEN_KEY = 'kioku-google-token';
let token: Token | null = (() => {
  try {
    const t = JSON.parse(localStorage.getItem(TOKEN_KEY) ?? 'null') as Token | null;
    return t && t.until > Date.now() + 60_000 ? t : null;
  } catch { return null; }
})();
function keepToken(t: Token | null) {
  token = t;
  try { if (t) localStorage.setItem(TOKEN_KEY, JSON.stringify(t)); else localStorage.removeItem(TOKEN_KEY); } catch { /* しまえなくても動く */ }
}
export const hasToken = () => !!token && token.until > Date.now() + 60_000;
/** その権限（カレンダー・Gmail など）をもらえているか。ログイン画面でチェックを外されることもある */
export const hasScope = (s: string) => hasToken() && token!.scope.split(' ').includes(s);

let gisLoading: Promise<void> | null = null;
function loadGis(): Promise<void> {
  if (window.google?.accounts) return Promise.resolve();
  gisLoading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => { gisLoading = null; reject(new Error('Googleの部品を読み込めませんでした（電波を確認してください）')); };
    document.head.append(s);
  });
  return gisLoading;
}

/** Googleの部品を先に読んでおく（ボタンを押した瞬間にすぐログインの窓を出せるように） */
export const preload = () => { if (isConfigured()) loadGis().catch(() => {}); };

/** ログインして合鍵をもらう。ボタンを押したときに呼ぶ（勝手に窓を開けるとブラウザに止められるため） */
export async function signIn(): Promise<void> {
  if (!isConfigured()) throw new Error('Googleの登録がまだです');
  await loadGis();
  await new Promise<void>((resolve, reject) => {
    const client = window.google!.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: SCOPES.join(' '),
      callback: (r) => {
        if (r.error || !r.access_token) return reject(new Error(r.error ?? 'ログインできませんでした'));
        keepToken({ value: r.access_token, until: Date.now() + (r.expires_in ?? 3600) * 1000, scope: r.scope ?? SCOPES.join(' ') });
        for (const f of signInListeners) f();
        resolve();
      },
      error_callback: (e) => reject(new Error(e.type === 'popup_closed' ? 'ログインの画面が閉じられました' : 'ログインできませんでした')),
    });
    client.requestAccessToken({ prompt: '' });
  });
}

const signInListeners: (() => void)[] = [];
/** ログインできたときに知らせてほしい係（できごとの候補など）を登録する */
export const onSignIn = (f: () => void) => { signInListeners.push(f); };

export function signOut() {
  if (token) window.google?.accounts.oauth2.revoke(token.value);
  keepToken(null);
  try { localStorage.removeItem('kioku-upcoming'); } catch { /* なし */ }
}

export async function api(url: string, init: RequestInit = {}): Promise<Response> {
  if (!hasToken()) throw new Error('ログインの期限が切れました。もう一度「同期」を押してください');
  const res = await fetch(url, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token!.value}` } });
  if (res.status === 401) { keepToken(null); throw new Error('ログインの期限が切れました。もう一度「同期」を押してください'); }
  if (!res.ok) throw Object.assign(new Error(`Googleとのやりとりに失敗しました（${res.status}）`), { status: res.status, range: res.headers.get('Range') ?? '' });
  return res;
}

// ---------- ドライブの隠し部屋 ----------

export interface DriveFile { id: string; name: string; appProperties?: Record<string, string> }

const FILES = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';

export async function listAppFiles(): Promise<DriveFile[]> {
  const out: DriveFile[] = [];
  let pageToken = '';
  do {
    const q = new URLSearchParams({ spaces: 'appDataFolder', pageSize: '1000', fields: 'nextPageToken,files(id,name,appProperties)' });
    if (pageToken) q.set('pageToken', pageToken);
    const j = (await (await api(`${FILES}?${q}`)).json()) as { files: DriveFile[]; nextPageToken?: string };
    out.push(...j.files);
    pageToken = j.nextPageToken ?? '';
  } while (pageToken);
  return out;
}

/**
 * 中身と付せん（appProperties）を送る。id があれば上書き、なければ新しく作る。
 * description には添付ファイルの名前などを入れる（付せんは短い字しか入らないため）。
 * 4MBを超えるもの（仕事の添付など）は、分けて送れる「再開できる送り方」を使う。
 */
export async function putAppFile(name: string, body: Blob, props: Record<string, string>, id?: string, description?: string): Promise<string> {
  const meta: Record<string, unknown> = id ? { appProperties: props } : { name, parents: ['appDataFolder'], appProperties: props };
  if (description !== undefined) meta.description = description;
  if (body.size > 4 * 1024 * 1024) return putResumable(meta, body, id);
  const boundary = `kioku${Math.random().toString(36).slice(2)}`;
  const multipart = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`,
    `--${boundary}\r\nContent-Type: ${body.type || 'application/octet-stream'}\r\n\r\n`,
    body,
    `\r\n--${boundary}--`,
  ]);
  const url = id ? `${UPLOAD}/${id}?uploadType=multipart&fields=id` : `${UPLOAD}?uploadType=multipart&fields=id`;
  const res = await api(url, { method: id ? 'PATCH' : 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body: multipart });
  return ((await res.json()) as { id: string }).id;
}

async function putResumable(meta: Record<string, unknown>, body: Blob, id?: string): Promise<string> {
  const url = id ? `${UPLOAD}/${id}?uploadType=resumable&fields=id` : `${UPLOAD}?uploadType=resumable&fields=id`;
  const start = await api(url, {
    method: id ? 'PATCH' : 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': body.type || 'application/octet-stream', 'X-Upload-Content-Length': String(body.size) },
    body: JSON.stringify(meta),
  });
  const session = start.headers.get('Location');
  if (!session) throw new Error('大きいファイルを送る準備ができませんでした');
  // 大きい動画（10分で数百MB、2026-12-16）は16MBずつ小分けにして送る。途中で電波が切れても、その切れ目からやり直せる
  const CHUNK = 16 * 1024 * 1024;
  if (body.size <= CHUNK) {
    const res = await api(session, { method: 'PUT', headers: { 'Content-Type': body.type || 'application/octet-stream' }, body });
    return ((await res.json()) as { id: string }).id;
  }
  let pos = 0;
  let tries = 0;
  while (pos < body.size) {
    const end = Math.min(pos + CHUNK, body.size);
    try {
      const res = await api(session, { method: 'PUT', headers: { 'Content-Range': `bytes ${pos}-${end - 1}/${body.size}` }, body: body.slice(pos, end) });
      return ((await res.json()) as { id: string }).id; // 最後のひと塊が届いた
    } catch (e) {
      const st = (e as { status?: number }).status;
      if (st === 308) { pos = end; tries = 0; continue; } // 「ここまで受け取った、続きをどうぞ」
      if (st === 401 || ++tries > 3 || (st && st < 500)) throw e;
      // 通信が切れた・混んでいた：どこまで届いたか聞いてから続きを送る
      await new Promise((r) => setTimeout(r, 2000 * tries));
      pos = await uploadedSoFar(session, body.size);
    }
  }
  throw new Error('大きいファイルを送りきれませんでした');
}

/** 小分け送りで、ドライブがどこまで受け取ったか（Range: bytes=0-N の次の位置） */
async function uploadedSoFar(session: string, total: number): Promise<number> {
  try {
    await api(session, { method: 'PUT', headers: { 'Content-Range': `bytes */${total}` } });
    return total;
  } catch (e) {
    const err = e as { status?: number; range?: string };
    if (err.status !== 308) throw e;
    const m = /bytes=0-(\d+)/.exec(err.range ?? '');
    return m ? Number(m[1]) + 1 : 0;
  }
}

/** 添付ファイルの名前などのメモ（description）を読む */
export async function getAppDescription(id: string): Promise<string> {
  const j = (await (await api(`${FILES}/${id}?fields=description`)).json()) as { description?: string };
  return j.description ?? '';
}

export async function getAppFile(id: string): Promise<Blob> {
  return (await api(`${FILES}/${id}?alt=media`)).blob();
}

export async function deleteAppFile(id: string): Promise<void> {
  await api(`${FILES}/${id}`, { method: 'DELETE' });
}
