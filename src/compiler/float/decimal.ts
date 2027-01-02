// decimal.ts — 浮動小数 (単精度 4 B・倍精度 8 B) と 10 進の文字列の変換の参照モデル (Node API 非依存)
//
// 決め方: 細部は WebM7 上の 7T-BASIC 3.1 の出力の観察で決めた。
//
// 用途: コンパイラの定数の格納形 (parseNumber → fltToBytes)、ライブラリの num_* / con_print_num /
// con_using_num / str_str_num / str_val_num / data_read_num の正解表
// (仮数に空白のある 9 桁以上の単精度の綴りは、num_parse が M を丸めずに返すので、この表の対象外)。値はすべて BigInt で正確に扱う。
//
// 形式: 値 = (−1)^S × 0.1M₁M₂…(2 進) × 2^(E−128)。仮数は隠しビットを含めて単精度 24 ビット、
// 倍精度 56 ビット。E = 0 は値 0。
// 範囲 (7T-BASIC 3.1 と同じ): 単精度は 2^-127 未満、倍精度は 2^-128 未満の値を 0 にする (丸めた後に判定する。単精度は E = 1 を
// 使わない)。上限はどちらも E = 255 (約 1.7E38)。超えたら Overflow (6)。

export type Prec = 'sng' | 'dbl';

/** 仮数のビット数 (隠しビットを含む) */
export const MANT_BITS: Readonly<Record<Prec, number>> = { sng: 24, dbl: 56 };
/** 表示の有効桁 */
export const SIG_DIGITS: Readonly<Record<Prec, number>> = { sng: 6, dbl: 16 };
/** 0 でない値の指数 E の下限 (単精度 5.87E-39 は 0、5.88E-39 は 0 でない。倍精度 2.938D-39 は 0、2.939D-39 は 0 でない) */
export const MIN_EXP: Readonly<Record<Prec, number>> = { sng: 2, dbl: 1 };
/** 格納形の大きさ */
export const FLT_SIZE: Readonly<Record<Prec, number>> = { sng: 4, dbl: 8 };
export const FLT_BIAS = 128;

/** 浮動小数の値。exp = 0 なら 0 (neg は false、mant は 0n)。mant は隠しビットを含む MANT_BITS[prec] ビット */
export interface Flt {
  prec: Prec;
  neg: boolean;
  exp: number;
  mant: bigint;
}

/** 桁あふれ (Overflow、エラー 6) */
export class FltOverflow extends Error {
  constructor(msg = 'Overflow') {
    super(msg);
    this.name = 'FltOverflow';
  }
}

export function fltZero(prec: Prec): Flt {
  return { prec, neg: false, exp: 0, mant: 0n };
}

export function isZero(f: Flt): boolean {
  return f.exp === 0;
}

// ---------------------------------------------------------------------------
// 格納形
// ---------------------------------------------------------------------------

/** 格納形 (ビッグエンディアン。[E][S|M1][M2]…) へ */
export function fltToBytes(f: Flt): number[] {
  const n = FLT_SIZE[f.prec];
  const out = new Array<number>(n).fill(0);
  if (f.exp === 0) return out;
  out[0] = f.exp;
  let m = f.mant;
  for (let i = n - 1; i >= 1; i--) {
    out[i] = Number(m & 0xffn);
    m >>= 8n;
  }
  out[1] = ((out[1] as number) & 0x7f) | (f.neg ? 0x80 : 0);
  return out;
}

/** 格納形から (E = 0 なら他のバイトは無視して 0) */
export function fltFromBytes(bytes: ArrayLike<number>, prec: Prec): Flt {
  const n = FLT_SIZE[prec];
  const e = (bytes[0] as number) & 0xff;
  if (e === 0) return fltZero(prec);
  let m = 0n;
  for (let i = 1; i < n; i++) {
    let b = (bytes[i] as number) & 0xff;
    if (i === 1) b |= 0x80;
    m = (m << 8n) | BigInt(b);
  }
  return { prec, neg: (((bytes[1] as number) & 0x80) !== 0), exp: e, mant: m };
}

// ---------------------------------------------------------------------------
// 有理数との変換
// ---------------------------------------------------------------------------

/** 値 = num / den (どちらも 0 以上。den > 0) を最近接 (同点は 0 から遠い側) へ丸める */
export function fltFromRational(neg: boolean, num: bigint, den: bigint, prec: Prec): Flt {
  if (num < 0n || den <= 0n) throw new RangeError('fltFromRational: num >= 0, den > 0');
  if (num === 0n) return fltZero(prec);
  const bits = MANT_BITS[prec];
  // k: 2^(bits-1) <= num * 2^k / den < 2^bits
  let k = bits - (bitsNeeded(num) - bitsNeeded(den));
  for (;;) {
    const q = scaledFloor(num, den, k);
    if (q < 1n << BigInt(bits - 1)) { k++; continue; }
    if (q >= 1n << BigInt(bits)) { k--; continue; }
    break;
  }
  let numK = num, denK = den;
  if (k >= 0) numK <<= BigInt(k); else denK <<= BigInt(-k);
  let q = numK / denK;
  const r = numK - q * denK;
  if (2n * r >= denK) q++;
  if (q === 1n << BigInt(bits)) { q >>= 1n; k--; }
  const exp = FLT_BIAS + bits - k;
  if (exp > 255) throw new FltOverflow();
  if (exp < MIN_EXP[prec]) return fltZero(prec);
  return { prec, neg, exp, mant: q };
}

function scaledFloor(num: bigint, den: bigint, k: number): bigint {
  return k >= 0 ? (num << BigInt(k)) / den : num / (den << BigInt(-k));
}

function bitsNeeded(x: bigint): number {
  return x === 0n ? 0 : x.toString(2).length;
}

/** 絶対値を num / den で (num = 0 なら 0) */
export function fltToRational(f: Flt): { num: bigint; den: bigint } {
  if (f.exp === 0) return { num: 0n, den: 1n };
  const s = f.exp - FLT_BIAS - MANT_BITS[f.prec];
  return s >= 0 ? { num: f.mant << BigInt(s), den: 1n } : { num: f.mant, den: 1n << BigInt(-s) };
}

/** 精度を変える (倍精度 → 単精度は最近接へ丸める。単精度 → 倍精度は値を変えない) */
export function fltConvert(f: Flt, prec: Prec): Flt {
  if (f.prec === prec) return f;
  if (f.exp === 0) return fltZero(prec);
  const { num, den } = fltToRational(f);
  return fltFromRational(f.neg, num, den, prec);
}

/** 16 ビットの整数 (符号付き、または符号なし) から */
export function fltFromInt(v: number, prec: Prec = 'sng'): Flt {
  return fltFromRational(v < 0, BigInt(Math.abs(Math.trunc(v))), 1n, prec);
}

/** JavaScript の数 (倍精度 IEEE) から。単体テスト用の便宜 (正確に表せる値を渡すこと) */
export function fltFromNumber(x: number, prec: Prec): Flt {
  if (x === 0) return fltZero(prec);
  const neg = x < 0;
  let a = Math.abs(x);
  let den = 1n;
  while (!Number.isInteger(a)) { a *= 2; den *= 2n; }
  return fltFromRational(neg, BigInt(a), den, prec);
}

// ---------------------------------------------------------------------------
// 10 進の桁列 (num_to_digits の参照)
// ---------------------------------------------------------------------------

/** 値 ≈ 0.d₁d₂…dₙ × 10^exp10。digits は n 桁 (末尾の 0 を含む)。値 0 は digits = '0'×n、exp10 = 0 */
export interface Digits {
  neg: boolean;
  digits: string;
  exp10: number;
  zero: boolean;
}

/**
 * 表示の有効桁 (単精度 6 桁、倍精度 16 桁) の 10 進へ (num_to_digits の参照)。
 * 倍精度: 正確な値を最近接 (端数 0.5 は上へ) で 16 桁へ丸める。
 * 単精度: 7T-BASIC 3.1 と同じ手順 (正確な丸めとは境目の値で最下位が違うことがある):
 *   1. 絶対値 v (24 ビット) を 10 万以上にするのに要る ×10 の回数 s を求める
 *   2. 0 ≤ s ≤ 6 で v × 10^s が 100 万未満なら v × 10^s を正確に求める。s ≥ 7 なら ×10 を 1 回ずつ行い、その都度 24 ビットへ丸める
 *   3. 100 万以上なら ÷10 を 1 回ずつ行い、その都度 24 ビットへ丸める
 *   4. 2 で正確に求めた値は 7 桁へ丸めてから 6 桁へ丸める (どちらも端数 0.5 は上へ)。それ以外は整数へ丸める (端数 0.5 は上へ)。
 *      100 万になったら 10 万にして指数を 1 上げる
 * 例: `1234565` → `1.23457E+06`、`123456.5` → `123457`、`52614.25` → `52614.3`、`77834.046875` → `77834.1`、`.9702384E-22` → `9.70239E-23`
 */
export function toDigits(f: Flt, n: number = SIG_DIGITS[f.prec]): Digits {
  if (f.exp === 0) return { neg: false, digits: '0'.repeat(n), exp10: 0, zero: true };
  if (f.prec === 'sng' && n === 6) return toDigitsSng(f);
  return toDigitsExact(f, n);
}

/** 正確な値を有効 n 桁へ最近接 (端数 0.5 は上へ) で丸める */
export function toDigitsExact(f: Flt, n: number): Digits {
  if (f.exp === 0) return { neg: false, digits: '0'.repeat(n), exp10: 0, zero: true };
  const { num, den } = fltToRational(f);
  // p: 10^(p-1) <= v < 10^p
  let p = Math.floor((f.exp - FLT_BIAS) * Math.LOG10E * Math.LN2);
  for (;;) {
    if (cmpPow10(num, den, p - 1) < 0) { p--; continue; }
    if (cmpPow10(num, den, p) >= 0) { p++; continue; }
    break;
  }
  let r = roundHalfUpScaled(num, den, n - p);
  if (r === 10n ** BigInt(n)) { r = 10n ** BigInt(n - 1); p++; }
  return { neg: f.neg, digits: r.toString().padStart(n, '0'), exp10: p, zero: false };
}

function toDigitsSng(f: Flt): Digits {
  const r0 = fltToRational({ ...f, neg: false });
  let num = r0.num, den = r0.den;
  const LO = 100000n, HI = 1000000n;
  let s = 0;
  while (num * 10n ** BigInt(s) < LO * den) s++;
  let p = 0;
  const step = (up: boolean): void => {
    const g = up ? fltFromRational(false, num * 10n, den, 'sng') : fltFromRational(false, num, den * 10n, 'sng');
    ({ num, den } = fltToRational(g));
  };
  const oneShot = num * 10n ** BigInt(s) < HI * den && s <= 6;
  if (oneShot) { num *= 10n ** BigInt(s); p = s; }
  else if (s > 0) { while (num < LO * den) { step(true); p++; } }
  while (num >= HI * den) { step(false); p--; }
  // 正確に掛けた値は 7 桁へ丸めてから 6 桁へ丸める。それ以外は 6 桁へ直接丸める
  let iv = oneShot ? ((20n * num + den) / (2n * den) + 5n) / 10n : (2n * num + den) / (2n * den);
  let e10 = 6 - p;
  if (iv >= HI) { iv /= 10n; e10++; }
  return { neg: f.neg, digits: iv.toString(), exp10: e10, zero: false };
}

/** num/den と 10^e の比較 (−1／0／1) */
function cmpPow10(num: bigint, den: bigint, e: number): number {
  const l = e >= 0 ? num : num * 10n ** BigInt(-e);
  const r = e >= 0 ? den * 10n ** BigInt(e) : den;
  return l < r ? -1 : l > r ? 1 : 0;
}

/** round_half_up(num/den × 10^k) */
function roundHalfUpScaled(num: bigint, den: bigint, k: number): bigint {
  let a = num, b = den;
  if (k >= 0) a *= 10n ** BigInt(k); else b *= 10n ** BigInt(-k);
  return (2n * a + b) / (2n * b);
}

/** 桁列 (0〜9 の文字) を先頭から t 桁へ丸める (t + 1 桁目が 5 以上なら上へ)。桁が足りなければ 0 を補う。
 *  t = 0 のときは 1 桁目を見て '1' か ''、t < 0 のときは ''。戻り値は t 桁か、繰り上がって t + 1 桁 */
export function roundDigitString(d: string, t: number): string {
  if (t < 0) return '';
  const src = d.length > t ? d : d.padEnd(t + 1, '0');
  const up = (src.charCodeAt(t) - 48) >= 5;
  let head = src.slice(0, t);
  if (!up) return head;
  const a = head.split('');
  let i = a.length - 1;
  while (i >= 0 && a[i] === '9') { a[i] = '0'; i--; }
  if (i < 0) return '1' + a.join('');
  a[i] = String.fromCharCode((a[i] as string).charCodeAt(0) + 1);
  head = a.join('');
  return head;
}

// ---------------------------------------------------------------------------
// PRINT／STR$ の表示 (num_to_str の参照)
// ---------------------------------------------------------------------------

/**
 * 実数を PRINT の形式の文字列へ (先頭の符号桁 (正は空白、負は `-`) あり、末尾の空白なし。STR$ と同じ)。
 * 規則:
 *  - 有効桁 (単精度 6、倍精度 16) へ toDigits の手順で丸め、末尾の 0 を落とす (桁数 k)
 *  - 値 ≈ 0.d₁…d_k × 10^p。固定表示に要る桁数 (p > 0 なら max(p, k)、p ≤ 0 なら −p + k) が有効桁以下なら固定表示
 *    (整数部が 0 なら先頭の 0 を出さない: `.5`、`.0025`)。超えたら指数表示 d₁[.d₂…d_k] E|D 符号 2 桁
 *    (`1E+06`、`1.23E-05`、`1D+17`、`1.234567890123456D-02`)
 *  - 0 は単精度も倍精度も ` 0` (`PRINT 0#` → ` 0 `、`LEN(STR$(0#))` → 2)
 */
export function formatNumber(f: Flt): string {
  if (f.exp === 0) return ' 0';
  const n = SIG_DIGITS[f.prec];
  const d = toDigits(f, n);
  const sign = d.neg ? '-' : ' ';
  const digs = d.digits.replace(/0+$/, '');
  const k = digs.length;
  const p = d.exp10;
  const need = p > 0 ? Math.max(p, k) : k - p;
  if (need <= n) {
    if (p >= k) return sign + digs + '0'.repeat(p - k);
    if (p > 0) return sign + digs.slice(0, p) + '.' + digs.slice(p);
    return sign + '.' + '0'.repeat(-p) + digs;
  }
  const x = p - 1;
  const mant = digs.slice(0, 1) + (k > 1 ? '.' + digs.slice(1) : '');
  return sign + mant + (f.prec === 'dbl' ? 'D' : 'E') + (x < 0 ? '-' : '+') + String(Math.abs(x)).padStart(2, '0');
}

/** 16 ビットの整数を PRINT の形式で (con_print_int と同じ。末尾の空白なし) */
export function formatInt(v: number): string {
  return (v < 0 ? '-' : ' ') + String(Math.abs(v));
}

// ---------------------------------------------------------------------------
// PRINT USING の数値欄 (con_using_num の参照)
// ---------------------------------------------------------------------------

/** 数値欄の記述 (con_using_scan／con_using_num が読み取るもの) */
export interface NumField {
  /** 先頭の `+` */
  plus: boolean;
  /** `**` */
  star: boolean;
  /** `¥` を出す (`¥¥` か `**¥`) */
  yen: boolean;
  /** 小数点より前の `,` がある (固定表示で整数部を 3 桁ずつ区切る) */
  comma: boolean;
  /** 小数点より前の桁位置の数 (`+`、`**`、`¥¥`／`**¥` の `¥`、`#`、`,` の合計) */
  intPos: number;
  /** `.` がある */
  dot: boolean;
  /** 小数点より後の `#` の数 */
  frac: number;
  /** `^^^^` (指数表示) */
  expo: boolean;
  /** 末尾の符号 (`+`、`-`、なし '') */
  trail: '' | '+' | '-';
  /** 書式の中の欄の長さ (欄の次の位置 − 欄の先頭) */
  len: number;
}

const YEN = '\\'; // ¥ (文字コード $5C)

/** 欄の先頭か (con_using_scan の判定)。数値欄なら 4、文字列欄は 1 `!`／2 `& &`／3 `@`、ただの文字は 0 */
export function fieldKindAt(fmt: string, i: number): number {
  const c = fmt[i];
  const rest = fmt.length - i;
  if (c === '!') return 1;
  if (c === '@') return 3;
  if (c === '#') return 4;
  if (c === '&') {
    for (let j = i + 1; j < fmt.length; j++) {
      if (fmt[j] === '&') return 2;
      if (fmt[j] !== ' ') return 0;
    }
    return 0;
  }
  const pairAt = (j: number): boolean =>
    fmt.length - j >= 2 && (fmt[j] === '*' || fmt[j] === YEN) && fmt[j + 1] === fmt[j];
  const dotAt = (j: number): boolean => fmt.length - j >= 2 && fmt[j] === '.' && fmt[j + 1] === '#';
  if (c === '+') {
    if (rest < 2) return 0;
    if (fmt[i + 1] === '#' || pairAt(i + 1) || dotAt(i + 1)) return 4;
    return 0;
  }
  if (c === '.') return dotAt(i) ? 4 : 0;
  if (pairAt(i)) return 4;
  return 0;
}

/** 位置 i (数値欄の先頭) から欄を読む */
export function parseNumField(fmt: string, i: number): NumField {
  const at = (j: number): string => fmt[j] ?? '';
  const f: NumField = { plus: false, star: false, yen: false, comma: false, intPos: 0, dot: false, frac: 0, expo: false, trail: '', len: 0 };
  let j = i;
  if (at(j) === '+') { f.plus = true; f.intPos++; j++; }
  if (at(j) === '*' && at(j + 1) === '*') {
    f.star = true; f.intPos += 2; j += 2;
    if (at(j) === YEN) { f.yen = true; f.intPos++; j++; }
  } else if (at(j) === YEN && at(j + 1) === YEN) {
    f.yen = true; f.intPos += 2; j += 2;
  }
  for (;;) {
    const c = at(j);
    if (c === '#') { f.intPos++; j++; continue; }
    if (c === ',') { f.comma = true; f.intPos++; j++; continue; }
    break;
  }
  if (at(j) === '.') {
    f.dot = true; j++;
    while (at(j) === '#') { f.frac++; j++; }
  }
  if (at(j) === '^' && at(j + 1) === '^' && at(j + 2) === '^' && at(j + 3) === '^') { f.expo = true; j += 4; }
  if (!f.plus && (at(j) === '+' || at(j) === '-')) { f.trail = at(j) as '+' | '-'; j++; }
  f.len = j - i;
  return f;
}

/** 欄の幅 (末尾の符号は数えない) */
export function fieldWidth(f: NumField): number {
  return f.intPos + (f.dot ? 1 : 0) + f.frac + (f.expo ? 4 : 0);
}

/** PRINT USING の値: 整数 (16 ビット) か実数 */
export type UsingValue = { kind: 'int'; v: number } | { kind: 'flt'; f: Flt };

/**
 * 数値欄に値を当てた文字列 (欄の前後の文字は含まない)。規則:
 *  - 値を先に有効桁 (整数と単精度は 6、倍精度は 16) の 10 進へ丸め、その桁列を欄の桁へ丸め直す (2 度丸め)
 *  - 固定表示: 小数点以下 frac 桁へ丸める。整数部の桁 (先頭の 0 なし)、`,` は整数部を 3 桁ずつ区切る
 *  - 指数表示: 仮数の整数部の桁数 intd = 小数点より前の桁位置の数 − 1 (末尾の符号があれば −1 しない。先頭の `+` は
 *    桁位置に数えるので結局 −1)。仮数の桁数 T = intd + frac へ丸め、指数 = p − intd (値 ≈ 0.d₁… × 10^p)。
 *    丸めで桁が増えても正規化し直さない。値 0 は仮数の桁がすべて 0 で指数 +00。指数は E (整数・単精度)／
 *    D (倍精度) と符号と 2 桁。コンマは出さない
 *  - 組み立て: 符号 (先頭の `+` なら `+`／`-`、末尾の符号が無ければ負のときだけ `-`)、`¥`、整数部、`.`、小数部、指数。
 *    整数部が空のとき、桁が 1 つも無ければ必ず `0` を、桁があって幅に余りがあれば `0` を整数部に置く
 *  - 幅を超えたら先頭に `%`、収まれば左を空白 (`**` なら `*`) で埋める。最後に末尾の符号 (`+` は `+`／`-`、
 *    `-` は負なら `-`、正なら空白)
 *  - 負は丸めの結果が 0 でも負として扱う (`##.##` に −0.001 → `-0.00`)
 */
export function formatUsingNum(field: NumField, val: UsingValue): string {
  let flt: Flt;
  if (val.kind === 'int') flt = fltFromInt(val.v, 'sng');
  else flt = val.f;
  const prec = val.kind === 'int' ? 'sng' : flt.prec;
  const n = SIG_DIGITS[prec];
  const zero = flt.exp === 0;
  const neg = !zero && flt.neg;
  const d = zero ? null : toDigits(flt, n);
  let intPart = '';
  let fracPart = '';
  let expoStr = '';
  const lay = (r: string): void => {
    const ic = r.length - field.frac;
    if (ic >= 0) { intPart = r.slice(0, ic); fracPart = r.slice(ic); }
    else { intPart = ''; fracPart = '0'.repeat(-ic) + r; }
  };
  if (field.expo) {
    const intd = field.intPos - (field.trail ? 0 : 1);
    const t = intd + field.frac;
    let x = 0;
    if (d === null) {
      intPart = '';
      fracPart = '0'.repeat(field.frac);
    } else {
      x = d.exp10 - intd;
      lay(roundDigitString(d.digits, t));
    }
    expoStr = (prec === 'dbl' ? 'D' : 'E') + (x < 0 ? '-' : '+') + String(Math.abs(x)).padStart(2, '0');
  } else {
    if (d === null) {
      intPart = '';
      fracPart = '0'.repeat(field.frac);
    } else {
      const t = d.exp10 + field.frac;
      lay(t < 0 ? '' : roundDigitString(d.digits, t));
      if (field.comma) intPart = groupThousands(intPart);
    }
  }
  const w = fieldWidth(field);
  const sign = field.plus ? (neg ? '-' : '+') : field.trail ? '' : neg ? '-' : '';
  const head = sign + (field.yen ? YEN : '');
  const tail = (field.dot ? '.' : '') + fracPart + expoStr;
  let s = head + intPart + tail;
  if (intPart === '') {
    if (fracPart === '' || s.length < w) s = head + '0' + tail;
  }
  if (s.length > w) s = '%' + s;
  else s = (field.star ? '*' : ' ').repeat(w - s.length) + s;
  if (field.trail === '+') s += neg ? '-' : '+';
  else if (field.trail === '-') s += neg ? '-' : ' ';
  return s;
}

function groupThousands(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += ',';
    out += s[i];
  }
  return out;
}

/** PRINT USING の 1 文の出力の模擬 (改行は含まない)。値は文字列か数値。欄が無く値があれば Illegal Function Call */
export function printUsing(fmt: string, items: ReadonlyArray<string | UsingValue>): string {
  if (fmt.length === 0) throw new Error('Illegal Function Call');
  let pos = 0;
  let out = '';
  // con_using_scan: B = 0 (値を当てる欄を探す) / 1 (末尾で止まる)
  const scan = (stopAtEnd: boolean): number => {
    let wrapped = pos === 0;
    for (;;) {
      if (pos >= fmt.length) {
        if (stopAtEnd) return 0;
        if (wrapped) throw new Error('Illegal Function Call');
        wrapped = true;
        pos = 0;
        continue;
      }
      const k = fieldKindAt(fmt, pos);
      if (k !== 0) return k;
      if (fmt[pos] === '_' && pos + 1 < fmt.length) pos++;
      out += fmt[pos];
      pos++;
    }
  };
  for (const it of items) {
    const k = scan(false);
    if (typeof it === 'string') {
      if (k === 4) throw new Error('Type Mismatch');
      if (k === 1) { out += (it[0] ?? ' '); pos++; }
      else if (k === 3) { out += it; pos++; }
      else {
        let w = 2;
        let j = pos + 1;
        while (fmt[j] !== '&') { w++; j++; }
        out += it.slice(0, w).padEnd(w, ' ');
        pos += w;
      }
    } else {
      if (k !== 4) throw new Error('Type Mismatch');
      const f = parseNumField(fmt, pos);
      out += formatUsingNum(f, it);
      pos += f.len;
    }
  }
  scan(true);
  return out;
}

// ---------------------------------------------------------------------------
// 10 進 → 実数 (num_parse の参照。VAL、INPUT、READ、コンパイル時の定数)
// ---------------------------------------------------------------------------

/** 読み取りの結果 */
export interface ParseResult {
  /** 数として 1 文字以上読めた (符号だけ・`.` だけ・`&H` だけも「読めた」とする) */
  ok: boolean;
  /** 結果の型 (VAL の値の型) */
  type: Prec;
  /** 値 (type の精度へ丸め済み) */
  value: Flt;
  /** 読み終えた位置 (読めなかったときは開始位置) */
  end: number;
}

/**
 * 文字列の位置 start から数を 1 つ読む。字句:
 *   数   := `-` [`+`] 符号の後 | `+` 符号の後 | `&` 8 進・16 進 | 10 進
 *   符号の後 := 10 進 (`-` の直後の `&` だけは 8 進・16 進。`--5`、`+-5`、`++5`、`-+-5`、`- +5` は 0)
 *   10 進 := 桁* [`.` 桁*] [`E` [`+`|`-`] 桁*] か 桁* [`.` 桁*] [`D` [`+`|`-`] 桁*]、その後に [`#`|`!`|`%`]   (英字は大文字だけ)
 *   仮数と指数の桁の間と前の空白 (文字コード 32 だけ) は読み飛ばす (`1 2` → 12、`- 5` → −5、`1E- 2` → .01、` -5` は 0)。
 *   `E` は空白の後でも読むが、`D` と、指数の無いときの型宣言子は、仮数に空白があると読まない (`1 E2` → 100、`1 D2` → 1)。
 *   `E` と指数の符号の間の空白は読まない (`1E - 2` → 1)
 *   `&H` の後は 16 進の桁 (0〜9、A〜F の大文字)、`&` の後の 1 文字が `H` 以外ならその 1 文字を読み飛ばして 8 進の桁
 *   (`&O17`・`&X17` → 15、`&17` → 7)。65535 を超えたら Overflow
 * 型: 指数があれば `E` は単精度、`D` は倍精度。指数が無ければ `#` は倍精度、`!` は単精度、どちらも無ければ
 * 有効桁 (最初の 0 でない桁から、仮数の最後の桁か最初の空白まで) が 8 桁以上なら倍精度、それ以外は単精度。`&` の形は単精度。
 * 指数の値は桁あふれしない (`1E128`、`1E257`、`1E65536` は Overflow、`1E-129`、`1E-999` は 0)。
 * 値の丸め方は decimalToFlt のとおり (単精度は ×10／÷10 のたびに丸める)。上限を超えたら Overflow (FltOverflow を投げる)。
 */
export function parseNumber(s: string, start = 0): ParseResult {
  let i = start;
  let neg = false;
  if (s[i] === '-') {
    neg = true;
    i++;
    if (s[i] === '+') {
      i++;
      if (s[i] === '&') return { ok: true, type: 'sng', value: fltZero('sng'), end: i };
    }
  } else if (s[i] === '+') {
    i++;
    if (s[i] === '-' || s[i] === '+' || s[i] === '&') {
      return { ok: true, type: 'sng', value: fltZero('sng'), end: i };
    }
    const r = parseDecimal(s, i, neg);
    return { ...r, ok: true };
  }
  if (s[i] === '&') {
    i++;
    let v = 0;
    if (s[i] === 'H') {
      i++;
      for (;;) {
        const c = s[i] ?? '';
        const dv = c >= '0' && c <= '9' ? c.charCodeAt(0) - 48 : c >= 'A' && c <= 'F' ? c.charCodeAt(0) - 55 : -1;
        if (dv < 0) break;
        v = v * 16 + dv;
        if (v > 0xffff) throw new FltOverflow();
        i++;
      }
    } else {
      if (i < s.length) i++;
      for (;;) {
        const c = s[i] ?? '';
        if (!(c >= '0' && c <= '7')) break;
        v = v * 8 + (c.charCodeAt(0) - 48);
        if (v > 0xffff) throw new FltOverflow();
        i++;
      }
    }
    return { ok: true, type: 'sng', value: fltFromRational(neg && v !== 0, BigInt(v), 1n, 'sng'), end: i };
  }
  const startDigits = i;
  const r = parseDecimal(s, i, neg);
  const consumedSign = startDigits !== start;
  return { ...r, ok: r.ok || consumedSign };
}

function parseDecimal(s: string, start: number, neg: boolean): ParseResult {
  let i = start;
  const ds: number[] = [];   // 仮数の桁 (整数部と小数部を続けたもの)
  let intDigits = 0;         // そのうち整数部の桁数
  let sig = 0;               // 有効桁 (最初の 0 でない桁から。空白より後ろは数えない)
  let any = false;
  let spaced = false;        // 仮数に空白があった
  const isDigit = (c: string | undefined): boolean => c !== undefined && c >= '0' && c <= '9';
  const skipSp = (): void => { while (s[i] === ' ') { spaced = true; i++; } };
  const take = (): void => {
    const dv = (s[i] as string).charCodeAt(0) - 48;
    if (!spaced && (sig > 0 || dv !== 0)) sig++;
    ds.push(dv);
    i++;
  };
  skipSp();
  while (isDigit(s[i])) { take(); intDigits++; any = true; skipSp(); }
  if (s[i] === '.') {
    i++;
    any = true;
    skipSp();
    while (isDigit(s[i])) { take(); skipSp(); }
  }
  let type: Prec = sig >= 8 ? 'dbl' : 'sng';
  let e = 0;
  const c = s[i];
  if (any && (c === 'E' || (c === 'D' && !spaced))) {
    type = c === 'D' ? 'dbl' : 'sng';
    i++;
    let eneg = false;
    if (s[i] === '+') i++;
    else if (s[i] === '-') { eneg = true; i++; }
    while (s[i] === ' ') i++;
    while (isDigit(s[i])) {
      if (e < EXP_LIMIT) e = e * 10 + ((s[i] as string).charCodeAt(0) - 48);
      i++;
      while (s[i] === ' ') i++;
    }
    if (eneg) e = -e;
    if (s[i] === '#' || s[i] === '!' || s[i] === '%') i++;
  } else if (any && !spaced && (c === '#' || c === '!' || c === '%')) {
    if (c === '#') type = 'dbl';
    else if (c === '!') type = 'sng';
    i++;
  }
  if (!any) return { ok: false, type: 'sng', value: fltZero('sng'), end: start };
  return { ok: true, type, value: decimalToFlt(neg, ds, intDigits, e, type), end: i };
}

/** 指数部の桁を積むのをやめる値 (これ以上は結果が変わらない。num_parse と同じ) */
const EXP_LIMIT = 1000;

/** 仮数を積む上限 (単精度は 32 ビット、倍精度は 64 ビットに収まる間だけ桁を積む) */
const ACC_LIMIT: Readonly<Record<Prec, bigint>> = { sng: 1n << 32n, dbl: 1n << 64n };

/**
 * 桁の並びと指数から値を作る (num_parse の値の作り方):
 *  1. 仮数 M に桁を積む (M×10+桁 が上限未満の間。上限に達した後の整数部の桁は指数 +1、小数部の桁は捨てる)
 *  2. 指数 x = 指数部 + 整数部であふれた桁数 − 積んだ小数部の桁数。127 を超えたら Overflow、−128 未満なら 0
 *  3. 単精度: M (正確な値) に 10 を |x| 回掛けるか割り、1 回ごとに 24 ビットへ丸める (7T-BASIC 3.1 と同じ
 *     方式。正確な丸めとは最下位で 1〜数単位ずれることがある)。x = 0 なら M を 24 ビットへ丸める
 *     倍精度: M × 10^x を 56 ビットへ正しく丸める
 *  丸めは最近接 (同点は 0 から遠い側)。上限を超えたら Overflow
 */
export function decimalToFlt(neg: boolean, ds: ReadonlyArray<number>, intDigits: number, e: number, type: Prec): Flt {
  const limit = ACC_LIMIT[type];
  let m = 0n;
  let x = e;
  let full = false;
  for (let k = 0; k < ds.length; k++) {
    const d = BigInt(ds[k] as number);
    const isInt = k < intDigits;
    if (!full && m * 10n + d < limit) {
      m = m * 10n + d;
      if (!isInt) x--;
    } else {
      full = true;
      if (isInt) x++;
    }
  }
  if (m === 0n) return fltZero(type);
  if (x > 127) throw new FltOverflow();
  if (x < -128) return fltZero(type);
  if (type === 'dbl') {
    return x >= 0 ? fltFromRational(neg, m * 10n ** BigInt(x), 1n, 'dbl') : fltFromRational(neg, m, 10n ** BigInt(-x), 'dbl');
  }
  // 単精度: 1 回ごとに丸める
  let num = m;
  let den = 1n;
  let f: Flt = fltFromRational(false, num, den, 'sng');
  if (x !== 0) {
    for (let k = 0; k < Math.abs(x); k++) {
      f = x > 0 ? fltFromRational(false, num * 10n, den, 'sng') : fltFromRational(false, num, den * 10n, 'sng');
      if (f.exp === 0) break;
      ({ num, den } = fltToRational(f));
    }
  }
  return f.exp === 0 ? f : { ...f, neg };
}

/** VAL (str_val_num の参照)。読めなければ 0 (単精度) */
export function val(s: string): { type: Prec; value: Flt } {
  const r = parseNumber(s, 0);
  return { type: r.type, value: r.value };
}

/**
 * INPUT の数値項目 1 つ (num_parse_field の参照。区切りの規則は int_parse_field と同じ: 前後の空白を飛ばし、
 * 数の後は終端か `,`／`:` だけ)。読めなければ ok = false (呼び出し側が ?Redo From Start)。
 * READ (data_read_num) も同じ規則を項目全体に当てる (区切りが残れば Syntax Error)。
 * 結果の値は変数の型へ変換する前のもの (型 type の精度)。
 */
export function parseField(s: string, start = 0): { ok: boolean; type: Prec; value: Flt; end: number; sep: boolean } {
  let i = start;
  while (s[i] === ' ') i++;
  if (i >= s.length || s[i] === ',' || s[i] === ':') {
    return { ok: false, type: 'sng', value: fltZero('sng'), end: i, sep: false };
  }
  const r = parseNumber(s, i);
  if (!r.ok) return { ok: false, type: 'sng', value: fltZero('sng'), end: i, sep: false };
  // `&` の後の 1 文字を読み飛ばす形で終端に達したもの (`&` だけ) は読めないものとする (READ の `&` は Syntax Error)
  if (s[i] === '&' && r.end === i + 1) return { ok: false, type: 'sng', value: fltZero('sng'), end: i, sep: false };
  let j = r.end;
  while (s[j] === ' ') j++;
  if (j >= s.length) return { ok: true, type: r.type, value: r.value, end: j, sep: false };
  if (s[j] === ',' || s[j] === ':') return { ok: true, type: r.type, value: r.value, end: j + 1, sep: true };
  return { ok: false, type: 'sng', value: fltZero('sng'), end: j, sep: false };
}
