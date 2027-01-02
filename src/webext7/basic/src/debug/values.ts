// values.ts — 変数の読み解きと書き換え
//
// vscode API を使わない純粋部分。値の表示は PRINT と同じ桁数 (src/compiler/float/decimal.ts。前後の空白は付けない)。

import type { VarType } from '../../../../compiler/types/typecheck.ts';
import { fltFromBytes, fltToBytes, formatNumber, parseNumber, fltConvert } from '../../../../compiler/float/decimal.ts';

/** 格納の大きさ */
export function elemSize(t: VarType): number {
  return t === 'INT' ? 2 : t === 'SNG' ? 4 : t === 'DBL' ? 8 : 3;
}

/** 整数・実数の格納形 → 表示 */
export function formatValue(t: Exclude<VarType, 'STR'>, bytes: ArrayLike<number>): string {
  if (t === 'INT') {
    const v = (((bytes[0] as number) << 8) | (bytes[1] as number)) << 16 >> 16;
    return String(v);
  }
  return formatNumber(fltFromBytes(bytes, t === 'SNG' ? 'sng' : 'dbl')).trim() || '0';
}

/** 文字列の本体 → BASIC の書き方 (印字できない文字は CHR$(n)。例 "A"+CHR$(31)+" ") */
export function formatString(body: ArrayLike<number>): string {
  if (body.length === 0) return '""';
  const parts: string[] = [];
  let run = '';
  const flush = (): void => { if (run !== '') { parts.push(`"${run}"`); run = ''; } };
  for (let i = 0; i < body.length; i++) {
    const c = body[i] as number;
    if (c >= 0x20 && c <= 0x7e && c !== 0x22) run += String.fromCharCode(c);
    else if (c >= 0xa1 && c <= 0xdf) run += String.fromCharCode(0xff61 + (c - 0xa1));   // 半角カタカナ
    else { flush(); parts.push(`CHR$(${c})`); }
  }
  flush();
  return parts.join('+');
}

/** ディスクリプタ [len:1][ptr:2] */
export function descriptor(bytes: ArrayLike<number>): { len: number; ptr: number } {
  return { len: bytes[0] as number, ptr: ((bytes[1] as number) << 8) | (bytes[2] as number) };
}

/** 書き換えの文字列 (BASIC の数の綴り) → 格納形。読めなければ誤りの文 */
export function encodeValue(t: Exclude<VarType, 'STR'>, text: string): Uint8Array | string {
  const s = text.trim();
  if (t === 'INT') {
    if (!/^[-+]?\d+$/.test(s)) return '整数の値を書いてください';
    const v = Number(s);
    if (v < -32768 || v > 32767) return 'Overflow (整数は -32768〜32767)';
    return new Uint8Array([(v >> 8) & 0xff, v & 0xff]);
  }
  let r;
  try {
    r = parseNumber(s);
  } catch {
    return 'Overflow';
  }
  if (!r.ok || r.end !== s.length) return '数の値を書いてください';
  return new Uint8Array(fltToBytes(fltConvert(r.value, t === 'SNG' ? 'sng' : 'dbl')));
}

/** 配列の要素の並び (行優先) の通し番号 → 添字 */
export function indexOf(dims: readonly number[], n: number): number[] {
  const out: number[] = [];
  for (let d = dims.length - 1; d >= 0; d--) {
    const size = (dims[d] as number) + 1;
    out.unshift(n % size);
    n = Math.floor(n / size);
  }
  return out;
}

/** 添字 → 通し番号 (範囲外は -1) */
export function flatIndex(dims: readonly number[], idx: readonly number[]): number {
  if (idx.length !== dims.length) return -1;
  let n = 0;
  for (let d = 0; d < dims.length; d++) {
    const i = idx[d] as number;
    if (i < 0 || i > (dims[d] as number)) return -1;
    n = n * ((dims[d] as number) + 1) + i;
  }
  return n;
}

/** 配列のヘッダの大きさ ([dims:1][size:2]...) */
export function arrayHeaderSize(dims: readonly number[]): number {
  return 1 + 2 * dims.length;
}
