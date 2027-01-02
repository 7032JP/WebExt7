// t77.ts — LOADM 形式のバイト列 → テープのブロック列 → 半サイクル列 → .t77 (Node API 非依存)
//
// .t77: 識別子 16 文字の後ろに、16 ビット BE の語を並べる。語は半サイクル長 (bit15 = 極性) か、無音の目印 $0000。
// 最初の語は無音の目印にする (記録の前の無音)。ファイル間にも置ける (WAV 化で無音を挟む位置)。
// 形式とパラメータは 同じ作者の D77TOT77WAV (MIT) に合わせる。
//
// テープ上の並び:
//   リーダ ($FF × 255) → ヘッダブロック → [ギャップ ($FF × 40) → データブロック (255 B)]... → ギャップ → エンドブロック
//   → 後続リーダ ($FF × 64) → ($FF × 32)
//   ブロック = 同期 $01 $3C、種別、長さ、内容、チェックサム (種別以降の総和 & $FF)
//   ヘッダブロック: 種別 $00、長さ $14、ファイル名 8 文字 (空白詰め)、ファイル種別 $02 (機械語)、
//                   ASCII フラグ $00、テープファイルモード $00、予備 9 バイト
//   データブロック: 種別 $01、長さ $FF、内容 255 B (末尾は $00 詰め)
//   エンドブロック: 種別 $FF、長さ $00 ($01 $3C $FF $00 $FF)
// ASCII の BASIC ファイル (VS Code 拡張のインタプリタ実行): ヘッダはファイル種別 $00 (BASIC ソース)、
//   アスキーフラグ $FF、ファイルモード $FF。中身は行ごとに $0D $0A、終わりに $1A。
//   最後のデータブロックは残りの長さ、エンドブロックは機械語と同じ。長さの無いエンドブロックでは LOAD "",R が
//   終わらない
// 各バイトは UART 風 (スタート 0、データ 8 ビット LSB から、ストップ 1 × 2)、
// '1' = 半サイクル 50 tick、'0' = 半サイクル 26 tick。1 tick = 9 µs。

/** テープの並びのパラメータ (一か所にまとめる。WAV 側は wav.ts の WAV_DEFAULTS) */
export const TAPE = {
  /** '1' と '0' の半サイクル (tick) */
  ONE_TICKS: 50,
  ZERO_TICKS: 26,
  /** 半サイクルの上側を表すビット */
  UPPER: 0x8000,
  /** 記録の前、ブロックの間、記録の後ろに置く $FF の数。 */
  RUN_IN: 255,
  BETWEEN: 40,
  RUN_OUT: 96,
  /** 1 ブロックに入る中身の最大 */
  CHUNK: 255,
  /** ASCII ファイルの終わり */
  ASCII_EOF: 0x1a,
  /** ファイル間の無音の目印 */
  PAUSE: 0x0000,
  /** 1 tick の長さ (秒) */
  TICK_SECONDS: 9e-6,
} as const;

/** .t77 の識別子 (既存のテープイメージと読み書きの互換を保つための文字列) */
export const T77_ID = 'XM7 TAPE IMAGE 0';

/** テープ上のファイル名に正規化する (英数字のみ、大文字、8 文字まで。空なら PROGRAM) */
export function normalizeTapeName(name: string): string {
  const s = name.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  return s || 'PROGRAM';
}

/** 下位 8 ビットだけの和 */
export function sum8(bytes: Uint8Array): number {
  return bytes.reduce((acc, v) => (acc + v) & 0xff, 0);
}

/** テープ上のブロックの種別 */
export const BLOCK_TAG = { title: 0x00, body: 0x01, close: 0xff } as const;

/** テープ上のファイルの種類。値はタイトルのブロックの名前の後ろに書く 3 バイト (種別、アスキーフラグ、ファイルモード) */
export const RECORD_KIND = {
  machine: [0x02, 0x00, 0x00],
  asciiBasic: [0x00, 0xff, 0xff],
} as const;
export type RecordKind = keyof typeof RECORD_KIND;

/** ブロック 1 つを作る。種別によらず 同期 2・種別・長さ・中身・和 の並び */
export function tapeBlock(tag: number, content: Uint8Array = new Uint8Array(0)): Uint8Array {
  if (content.length > TAPE.CHUNK) throw new Error(`ブロックの中身が ${TAPE.CHUNK} バイトを超えている`);
  const b = new Uint8Array(content.length + 5);
  b.set([0x01, 0x3c, tag, content.length]);
  b.set(content, 4);
  b[b.length - 1] = sum8(b.subarray(2, -1));
  return b;
}

/**
 * 1 つの記録に入るブロックを順に作る。機械語は中身を CHUNK の倍数まで $00 で延ばしてから切る
 * (ASCII の BASIC は延ばさず、最後のブロックが短くなる)
 */
export function recordBlocks(payload: Uint8Array, name: string, kind: RecordKind = 'machine'): Uint8Array[] {
  const title = new Uint8Array(20);   // 名前 8、種類 3、予備 9
  const label = name.toUpperCase().slice(0, 8).padEnd(8);
  if (/[^\x00-\x7f]/.test(label)) throw new Error(`テープ上の名前に ASCII 以外の文字がある: ${name}`);
  title.set(new TextEncoder().encode(label));
  title.set(RECORD_KIND[kind], 8);

  const pieces = Math.ceil(payload.length / TAPE.CHUNK);
  const content = new Uint8Array(kind === 'machine' ? pieces * TAPE.CHUNK : payload.length);
  content.set(payload);
  return [
    tapeBlock(BLOCK_TAG.title, title),
    ...Array.from({ length: pieces }, (_, k) => tapeBlock(BLOCK_TAG.body, content.subarray(k * TAPE.CHUNK, (k + 1) * TAPE.CHUNK))),
    tapeBlock(BLOCK_TAG.close),
  ];
}

/** ブロックをテープの上に置いたバイト列。全体を $FF で埋めておき、ブロックの場所だけを書き換える */
export function layOnTape(blocks: readonly Uint8Array[], runOut: number = TAPE.RUN_OUT): Uint8Array {
  const starts: number[] = [];
  let at: number = TAPE.RUN_IN;
  for (const b of blocks) {
    starts.push(at);
    at += b.length + TAPE.BETWEEN;
  }
  const tape = new Uint8Array(at - TAPE.BETWEEN + runOut).fill(0xff);
  blocks.forEach((b, k) => tape.set(b, starts[k]));
  return tape;
}

/** 1 バイトが占める半サイクルの数 (11 ビット × 2) */
export const PULSES_PER_BYTE = 22;

/**
 * テープのバイト列 → 半サイクル列。1 バイトは、下から スタート (0)・データ 8 ビット・ストップ (1) 2 つ の
 * 11 ビットの数とみて、下の桁から 1 ビットずつ「上側、下側」の 2 つの半サイクルにする
 */
export function pulsesFromTape(tape: Uint8Array): Uint16Array {
  return Uint16Array.from({ length: tape.length * PULSES_PER_BYTE }, (_, k) => {
    const frame = 0x600 | ((tape[Math.floor(k / PULSES_PER_BYTE)] as number) << 1);
    const half = k % PULSES_PER_BYTE;
    const ticks = (frame >> (half >> 1)) & 1 ? TAPE.ONE_TICKS : TAPE.ZERO_TICKS;
    return half & 1 ? ticks : ticks | TAPE.UPPER;
  });
}

/** 記録 1 つ分の半サイクル列 */
export function recordPulses(payload: Uint8Array, name: string, kind: RecordKind = 'machine'): Uint16Array {
  return pulsesFromTape(layOnTape(recordBlocks(payload, name, kind)));
}

/** 半サイクル列 → .t77 のバイト列 (識別子、無音の目印、半サイクル列) */
export function halfcyclesToT77(hc: ArrayLike<number>): Uint8Array {
  const words = [TAPE.PAUSE, ...Array.from(hc)];
  const file = new Uint8Array(T77_ID.length + words.length * 2);
  file.set(new TextEncoder().encode(T77_ID));
  const view = new DataView(file.buffer, T77_ID.length);
  words.forEach((w, k) => view.setUint16(k * 2, w));
  return file;
}

/** LOADM 形式のバイト列 (payload) をテープ上の名前 name で .t77 にする */
export function buildT77(payload: Uint8Array, name: string): Uint8Array {
  return halfcyclesToT77(recordPulses(payload, name));
}

/** ASCII の BASIC にできない文字の位置 (行・桁は 1 始まり) */
export class AsciiBasicError extends Error {
  readonly line: number;
  readonly col: number;
  constructor(message: string, line: number, col: number) {
    super(message);
    this.name = 'AsciiBasicError';
    this.line = line;
    this.col = col;
  }
}

/**
 * BASIC のソース → ASCII の BASIC ファイルの中身。行ごとに $0D $0A、終わりに $1A。
 * 行末の空白と空行は落とし、タブは空白にする。$20〜$7E 以外の文字は AsciiBasicError
 */
export function asciiBasicPayload(source: string): Uint8Array {
  const bytes: number[] = [];
  const lines = source.split(/\r\n|\r|\n/);
  lines.forEach((raw, li) => {
    const line = raw.replace(/\t/g, ' ').replace(/\s+$/, '');
    if (line === '') return;
    for (let i = 0; i < line.length; i++) {
      const c = line.charCodeAt(i);
      if (c < 0x20 || c > 0x7e) throw new AsciiBasicError(`ASCII の BASIC に使えない文字 '${line[i]}' があります`, li + 1, i + 1);
      bytes.push(c);
    }
    bytes.push(0x0d, 0x0a);
  });
  bytes.push(TAPE.ASCII_EOF);
  return Uint8Array.from(bytes);
}

/** BASIC のソースをテープ上の名前 name の ASCII の BASIC ファイルとして .t77 にする */
export function buildAsciiBasicT77(source: string, name: string): Uint8Array {
  return halfcyclesToT77(recordPulses(asciiBasicPayload(source), normalizeTapeName(name), 'asciiBasic'));
}

/** .t77 のバイト列 → 半サイクル列。識別子か、最初の無音の目印が違えば Error */
export function parseT77(bytes: Uint8Array): Uint16Array {
  if (bytes.length < T77_ID.length + 2) throw new Error('.t77 が短すぎる');
  const view = new DataView(bytes.buffer, bytes.byteOffset + T77_ID.length, bytes.length - T77_ID.length);
  const id = new TextDecoder('latin1').decode(bytes.subarray(0, T77_ID.length));
  if (id !== T77_ID || view.getUint16(0) !== TAPE.PAUSE) throw new Error('.t77 のヘッダが違う');
  return Uint16Array.from({ length: (view.byteLength >> 1) - 1 }, (_, k) => view.getUint16((k + 1) * 2));
}

/** 半サイクル長 (tick) を mark / space に振り分ける境界 (中点) */
export const HALF_THRESHOLD = (TAPE.ONE_TICKS + TAPE.ZERO_TICKS) / 2;

export interface TapeBlock {
  /** 種別 ($00 ヘッダ / $01 データ / $FF エンド) */
  kind: number;
  /** 種別・長さを除いた内容 */
  body: Uint8Array;
  /** チェックサムが合っているか */
  ok: boolean;
}

/**
 * 半サイクル列 → UART 風フレームを外したバイト列。
 * 2 つの半サイクルで 1 ビット (長さが境界以上なら 1)。無音の目印 ($0000) は読み飛ばし、次の半サイクルから 2 つずつの組を取り直す。
 * スタートビット (0) を見つけたら 8 ビット + ストップ 2 ビットを読む。ストップが 1 でなければ 1 ビットずらして探し直す。
 */
export function decodeHalfcycles(hc: ArrayLike<number>): Uint8Array {
  const bits: number[] = [];
  for (let i = 0; i + 1 < hc.length; i += 2) {
    const d0 = (hc[i] as number) & 0x7fff;
    if (d0 === 0) { i -= 1; continue; }
    bits.push(d0 >= HALF_THRESHOLD ? 1 : 0);
  }
  const out: number[] = [];
  let i = 0;
  while (i + 11 <= bits.length) {
    if (bits[i] !== 0) { i++; continue; }
    if (bits[i + 9] !== 1 || bits[i + 10] !== 1) { i++; continue; }
    let b = 0;
    for (let k = 0; k < 8; k++) b |= (bits[i + 1 + k] as number) << k;
    out.push(b);
    i += 11;
  }
  return Uint8Array.from(out);
}

/** フレームを外したバイト列から同期 ($01 $3C) を探してブロックに切る */
export function extractBlocks(bytes: Uint8Array): TapeBlock[] {
  const blocks: TapeBlock[] = [];
  let i = 0;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0x01 || bytes[i + 1] !== 0x3c) { i++; continue; }
    const kind = bytes[i + 2] as number;
    let len: number;
    let bodyStart: number;
    // エンドブロックは長さ $00 のある形 ($FF $00) と無い形 ($FF の直後がチェックサム) の両方を受ける
    if (kind === 0xff) { len = 0; bodyStart = bytes[i + 3] === 0x00 ? i + 4 : i + 3; }
    else { len = bytes[i + 3] as number; bodyStart = i + 4; }
    if (bodyStart + len + 1 > bytes.length) break;
    const content = bytes.subarray(i + 2, bodyStart + len);
    const ok = sum8(content) === bytes[bodyStart + len];
    blocks.push({ kind, body: bytes.subarray(bodyStart, bodyStart + len), ok });
    i = bodyStart + len + 1;
  }
  return blocks;
}

export interface TapeReadback {
  name: string;
  /** データブロックを連結したもの (末尾の $00 詰めを含む) */
  payload: Uint8Array;
  blocks: number;
  badBlocks: number;
}

/** 半サイクル列からテープ上の最初のファイルを取り出す (名前とデータブロックの連結) */
export function readBackTape(hc: ArrayLike<number>): TapeReadback {
  const blocks = extractBlocks(decodeHalfcycles(hc));
  let name = '';
  const parts: Uint8Array[] = [];
  let count = 0;
  let bad = 0;
  let started = false;
  for (const b of blocks) {
    if (!b.ok) bad++;
    if (b.kind === 0x00) {
      if (started) break;
      started = true;
      name = String.fromCharCode(...b.body.subarray(0, 8)).trimEnd();
      count++;
    } else if (b.kind === 0x01) {
      parts.push(b.body);
      count++;
    } else if (b.kind === 0xff) {
      count++;
      break;
    }
  }
  let total = 0;
  for (const p of parts) total += p.length;
  const payload = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) { payload.set(p, pos); pos += p.length; }
  return { name, payload, blocks: count, badBlocks: bad };
}
