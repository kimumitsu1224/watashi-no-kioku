// 夜23時の「日記書こう！」の通知を受け取るための準備係。
//
//   GitHub（毎晩23時に目覚まし）──押し通知──▶ Google/Apple の配達所 ──▶ この端末の通知
//
// アプリは閉じているあいだ自分で鳴らせないので、GitHub に「電話」をかけてもらう。
// そのために要るのは2つ：
//   1. この端末の「宛先」（購読 subscription）… 配達所がどの端末に届けるか
//   2. 送り主の「判子」（VAPID の鍵）… 決まった送り主からだけ受け取るための印
// 判子はこの端末の中で作る（クロにも Claude のサーバーにも渡らない）。
// 宛先と判子をひとまとめにした文字を、kimumitsu が GitHub の金庫（Secrets の NOTIFY_SETUP）に貼る。

import * as store from './store.ts';

export const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

const b64url = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf instanceof Uint8Array ? buf : new Uint8Array(buf)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

interface Vapid { publicKey: string; privateKey: string }

/** 送り主の判子（鍵の組）。初めてなら作って、この端末にしまっておく */
async function vapid(): Promise<Vapid> {
  const saved = await store.getMeta<Vapid>('pushVapid');
  if (saved) return saved;
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKey = b64url(await crypto.subtle.exportKey('raw', pair.publicKey));
  const privateKey = (await crypto.subtle.exportKey('jwk', pair.privateKey)).d!;
  const v = { publicKey, privateKey };
  await store.setMeta('pushVapid', v);
  return v;
}

export async function isOn(): Promise<boolean> {
  if (!supported() || Notification.permission !== 'granted') return false;
  const reg = await navigator.serviceWorker.getRegistration();
  return !!(await reg?.pushManager.getSubscription());
}

/** 通知を許可してもらい、宛先を作って、GitHub に貼る文字を返す */
export async function turnOn(): Promise<string> {
  if (!supported()) throw new Error('この端末・ブラウザでは通知を使えません（iPhoneはホーム画面に追加してから）');
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('通知が許可されませんでした（端末の設定で、このアプリの通知をオンにしてください）');
  const reg = await navigator.serviceWorker.ready;
  const key = await vapid();
  let sub = await reg.pushManager.getSubscription();
  // 前に別の判子で作った宛先なら作り直す
  if (sub && sub.options.applicationServerKey && b64url(sub.options.applicationServerKey) !== key.publicKey) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64url(key.publicKey) });
  return JSON.stringify({ v: 1, ...key, subscription: sub.toJSON() });
}

export async function turnOff(): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration();
  await (await reg?.pushManager.getSubscription())?.unsubscribe();
}
