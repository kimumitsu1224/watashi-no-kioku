// 毎晩23時（日本時間）に「日記書こう！」を押し通知で送る。GitHub Actions（.github/workflows/remind.yml）から動く。
//
// NOTIFY_SETUP（GitHub の金庫に入れた文字）は、アプリの「23時の通知をオンにする」でコピーしたもの。
// 端末が2台以上なら、1行に1台分ずつ並べて貼る。
import webpush from 'web-push';

const setup = (process.env.NOTIFY_SETUP ?? '').trim();
if (!setup) {
  console.log('NOTIFY_SETUP が空なので、通知は送りません（アプリで通知をオンにして、GitHub の金庫に貼ってください）');
  process.exit(0);
}

// 目覚ましは少し早めにかけてあるので、23:00ちょうどまで待つ（もう過ぎていればすぐ送る）
if (process.env.WAIT_UNTIL === '23:00') {
  const now = new Date();
  const target = new Date(now);
  target.setUTCHours(14, 0, 0, 0); // 23:00 日本時間 = 14:00 UTC
  const ms = target.getTime() - now.getTime();
  if (ms > 0 && ms < 60 * 60_000) {
    console.log(`23:00 まで ${Math.round(ms / 1000)} 秒待ちます`);
    await new Promise((r) => setTimeout(r, ms));
  }
}

const payload = JSON.stringify({ title: '日記書こう！', body: '今日のこと、ひとことだけでも。', url: './#diary' });
let failed = 0;
const lines = setup.split('\n').map((l) => l.trim()).filter(Boolean);
for (const [i, line] of lines.entries()) {
  try {
    const s = JSON.parse(line);
    await webpush.sendNotification(s.subscription, payload, {
      TTL: 60 * 60,
      urgency: 'high',
      vapidDetails: { subject: 'https://kimumitsu1224.github.io/watashi-no-kioku/', publicKey: s.publicKey, privateKey: s.privateKey },
    });
    console.log(`${i + 1}台目に送りました`);
  } catch (e) {
    failed++;
    const gone = e.statusCode === 404 || e.statusCode === 410;
    console.log(`${i + 1}台目に送れませんでした：${gone ? '登録が切れています。アプリで「23時の通知をオンにする」をもう一度押して、金庫の文字を貼り直してください' : e.message}`);
  }
}
if (failed === lines.length) process.exit(1);
