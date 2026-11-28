// Google Cloud で登録した「わたしのきおく」の受付番号（クライアントID）。
// 住所のようなもので、公開されても困らない（ログインを許す住所は Google 側で https://kimumitsu1224.github.io に限ってある）。
// ※ クライアントシークレットはこのアプリでは使わない。ここにも書かない。
export const GOOGLE_CLIENT_ID = '';

/** Google にお願いする権限。今はドライブの隠し部屋だけ（カレンダー・Gmail・フォトは後で足す） */
export const SCOPES = ['https://www.googleapis.com/auth/drive.appdata'];
