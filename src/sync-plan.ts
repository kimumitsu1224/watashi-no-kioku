// 同期の「段取り」だけを決める係（ネットにも保存にも触らない純粋な計算）。
//
// たとえると、スマホの棚とドライブの棚を見比べて、
// 「これはドライブへ持っていく」「これはドライブから持って帰る」「これは捨てる」
// という作業メモを作るだけ。実際に運ぶのは sync.ts。
//
// 1件ずつ「鍵」（例 day:2026-11-28 / todo:abc / photo:xyz）と「版」（更新した時刻）で比べる。

export interface LocalRec { v: number }
export interface RemoteRec { v: number; id: string }

export type Action =
  | { do: 'upload'; key: string; remoteId?: string }
  | { do: 'download'; key: string; remoteId: string }
  | { do: 'deleteRemote'; key: string; remoteId: string }
  | { do: 'deleteLocal'; key: string };

export interface PlanInput {
  local: Map<string, LocalRec>;
  remote: Map<string, RemoteRec>;
  /** この端末で消したもの（鍵 → 消した時刻） */
  deleted: Map<string, number>;
  /** 前回の同期が終わったときにドライブにあった鍵 */
  knownRemote: Set<string>;
}

export function planSync({ local, remote, deleted, knownRemote }: PlanInput): Action[] {
  const out: Action[] = [];
  const keys = new Set([...local.keys(), ...remote.keys(), ...deleted.keys()]);
  for (const key of [...keys].sort()) {
    const l = local.get(key);
    const r = remote.get(key);
    if (l && r) {
      // 両方にある：新しいほうに合わせる
      if (l.v > r.v) out.push({ do: 'upload', key, remoteId: r.id });
      else if (r.v > l.v) out.push({ do: 'download', key, remoteId: r.id });
    } else if (l) {
      // この端末にだけある：前はドライブにあった → ほかの端末で消された。なかった → 新しく書いた
      if (knownRemote.has(key)) out.push({ do: 'deleteLocal', key });
      else out.push({ do: 'upload', key });
    } else if (r) {
      // ドライブにだけある：この端末で消した → ドライブからも消す。そうでない → 持って帰る
      if (deleted.has(key)) out.push({ do: 'deleteRemote', key, remoteId: r.id });
      else out.push({ do: 'download', key, remoteId: r.id });
    }
  }
  return out;
}
