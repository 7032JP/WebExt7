// bin.ts — LOADM 形式 (F-BASIC の SAVEM が書く機械語ファイル) の読み書き (Node API 非依存)
//
// 並び:
//   $00  長さ (2 B BE)  ロード先 (2 B BE)  データ...   (セグメントは複数あってよい)
//   $FF  $0000          実行アドレス (2 B BE)
// lwlink --format=decb の出力がこの並びになる。
// 開始アドレス = 最初のセグメントのロード先、終了アドレス = 最後のセグメントの末尾。

export interface LoadmSegment {
  /** ロード先 */
  addr: number;
  data: Uint8Array;
}

export interface LoadmFile {
  segments: LoadmSegment[];
  /** 実行アドレス */
  exec: number;
}

const be16 = (b: Uint8Array, i: number): number => ((b[i] as number) << 8) | (b[i + 1] as number);

/** LOADM 形式を解析する。形式が崩れていれば Error を投げる */
export function parseLoadm(data: Uint8Array): LoadmFile {
  const segments: LoadmSegment[] = [];
  let exec: number | null = null;
  let pos = 0;
  while (pos < data.length) {
    const tag = data[pos] as number;
    if (tag === 0x00) {
      if (pos + 5 > data.length) throw new Error(`セグメントのヘッダが途中で切れている (pos=${pos})`);
      const length = be16(data, pos + 1);
      const addr = be16(data, pos + 3);
      const body = data.subarray(pos + 5, pos + 5 + length);
      if (body.length !== length) throw new Error(`セグメントが途中で切れている (pos=${pos})`);
      segments.push({ addr, data: body });
      pos += 5 + length;
    } else if (tag === 0xff) {
      if (pos + 5 > data.length) throw new Error(`終端レコードが途中で切れている (pos=${pos})`);
      exec = be16(data, pos + 3);
      pos += 5;
      break;
    } else {
      throw new Error(`不明なタグ $${tag.toString(16).toUpperCase().padStart(2, '0')} (pos=${pos})`);
    }
  }
  if (exec === null) throw new Error('終端 ($FF) が無い');
  if (segments.length === 0) throw new Error('セグメントが無い');
  return { segments, exec };
}

/** LOADM 形式に組み立てる */
export function buildLoadm(file: LoadmFile): Uint8Array {
  let size = 5;
  for (const s of file.segments) size += 5 + s.data.length;
  const out = new Uint8Array(size);
  let pos = 0;
  for (const s of file.segments) {
    out[pos++] = 0x00;
    out[pos++] = (s.data.length >> 8) & 0xff;
    out[pos++] = s.data.length & 0xff;
    out[pos++] = (s.addr >> 8) & 0xff;
    out[pos++] = s.addr & 0xff;
    out.set(s.data, pos);
    pos += s.data.length;
  }
  out[pos++] = 0xff;
  out[pos++] = 0x00;
  out[pos++] = 0x00;
  out[pos++] = (file.exec >> 8) & 0xff;
  out[pos++] = file.exec & 0xff;
  return out;
}

/**
 * ロード先を newAddr 起点に置き換える (差分を実行アドレスにも加える)。
 * イメージが PICであることを前提にした再配置。
 * 複数セグメントの .bin では使えない。
 */
export function relocateLoadm(file: LoadmFile, newAddr: number): LoadmFile {
  if (file.segments.length !== 1) throw new Error('--load は単一セグメントの .bin にしか使えない');
  const seg = file.segments[0] as LoadmSegment;
  const delta = (newAddr - seg.addr) & 0xffff;
  return { segments: [{ addr: newAddr & 0xffff, data: seg.data }], exec: (file.exec + delta) & 0xffff };
}

/** 開始・終了アドレスと総バイト数 */
export function loadmRange(file: LoadmFile): { start: number; end: number; total: number } {
  const first = file.segments[0] as LoadmSegment;
  const last = file.segments[file.segments.length - 1] as LoadmSegment;
  let total = 0;
  for (const s of file.segments) total += s.data.length;
  return { start: first.addr, end: (last.addr + last.data.length - 1) & 0xffff, total };
}

/** 16 進アドレスの表記 (0x2000 / $2000 / &H2000 / 2000) を数に直す。不正なら null */
export function parseAddress(s: string): number | null {
  const t = s.trim().replace(/^(0x|\$|&h)/i, '');
  if (!/^[0-9A-Fa-f]{1,4}$/.test(t)) return null;
  return Number.parseInt(t, 16);
}
