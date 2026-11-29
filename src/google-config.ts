// Google Cloud で登録した「わたしのきおく」の受付番号（クライアントID）。
// 住所のようなもので、公開されても困らない（ログインを許す住所は Google 側で https://kimumitsu1224.github.io に限ってある）。
// ※ クライアントシークレットはこのアプリでは使わない。ここにも書かない。
export const GOOGLE_CLIENT_ID = '583569400344-oi0ad16c52maltss387k0kral9oco5fl.apps.googleusercontent.com';

/** Google にお願いする権限。どれも「見るだけ」か、このアプリ専用の場所だけ */
export const SCOPE = {
  /** ドライブの隠し部屋（同期） */
  drive: 'https://www.googleapis.com/auth/drive.appdata',
  /** カレンダーの予定を見る＋ToDoを予定として書き込む（2026-11-29 見るだけから広げた） */
  calendar: 'https://www.googleapis.com/auth/calendar.events',
  /** カレンダーの一覧（家族共有などほかのカレンダーも読むため、2026-11-29） */
  calendarList: 'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  /** メールの件名・日時など（本文は見えない） */
  gmail: 'https://www.googleapis.com/auth/gmail.metadata',
  /** フォトは、選んだ写真だけ */
  photos: 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly',
} as const;
export const SCOPES = Object.values(SCOPE);
