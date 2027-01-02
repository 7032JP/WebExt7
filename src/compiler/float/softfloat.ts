// softfloat.ts — 7T-BASIC 3.51 の浮動小数の参照モデル
//
// 単精度 4 B・倍精度 8 Bの四則・比較・丸め・整数との変換を BigInt で正確に表す。
// 規則は WebM7 上の 7T-BASIC 3.1 の出力を観察して決めた。
//
// 形式: 値 = (−1)^S × 0.1M₁M₂…(2 進) × 2^(E−128)。E = 0 は値 0。
//   単精度は仮数 24 ビット、倍精度は 56 ビット（いずれも小数点直後の 1 を含む）。
//
// 演算の規則:
//   - 作業域は「仮数 + 保護バイト 8 ビット」（単精度 32 ビット、倍精度 64 ビット）。加減算で指数の
//     小さい方を右へずらすとき、保護バイトより下へ出たビットは捨てる（粘着ビットは持たない）。
//   - 乗除算は正確な結果を正規化し、単精度は保護バイトまで取る（それより下は捨てる）。倍精度は
//     保護バイトの次の 1 ビットまで取り、保護バイトの位置で丸めてから仮数へ丸める（2 段の丸め）。
//   - 丸めは保護バイトの最上位ビットが 1 なら絶対値を 1 増やす（同点は 0 から遠い側）。
//   - 桁あふれ（E > 255）は Overflow（6）。桁落ちは 0（誤りにしない）。単精度で表せる最小の
//     指数は E = 2（2^-127）、倍精度は E = 1（2^-128）。
//   - 倍精度 → 単精度の丸めで E = 255 から繰り上がると 0 になる（誤りにしない。7T-BASIC 3.1 の動作）。

export type Prec = 'S' | 'D';

/** 展開形（FAC と同じ情報）。exp = 0 なら値は 0（sign・mant は 0）。mant は最上位ビットが 1。 */
export interface Flt {
  readonly prec: Prec;
  readonly sign: 0 | 1;
  readonly exp: number;
  readonly mant: bigint;
}

/** 実行時エラーと同じ番号を持つ例外（6 Overflow、5 Illegal Function Call、11 Division By Zero）。 */
export class FloatError extends Error {
  readonly code: number;
  constructor(code: number) {
    super(code === 6 ? 'Overflow' : code === 11 ? 'Division By Zero' : code === 5 ? 'Illegal Function Call' : `error ${code}`);
    this.code = code;
  }
}

export const ERR_ILLFUNC = 5;
export const ERR_OVERFLOW = 6;
export const ERR_DIV0 = 11;

export const BIAS = 128;
export const GUARD_BITS = 8;

/** 仮数のビット数（隠しビットを含む）。 */
export function mantBits(p: Prec): number {
  return p === 'S' ? 24 : 56;
}
/** 格納形の大きさ（バイト）。 */
export function byteWidth(p: Prec): number {
  return p === 'S' ? 4 : 8;
}
/** 0 にならない最小の指数。 */
export function minExp(p: Prec): number {
  return p === 'S' ? 2 : 1;
}

export function zero(p: Prec): Flt {
  return { prec: p, sign: 0, exp: 0, mant: 0n };
}
export function isZero(v: Flt): boolean {
  return v.exp === 0;
}

// ---------------------------------------------------------------------------
// 格納形 ⇔ 展開形
// ---------------------------------------------------------------------------

/** 格納形（[E][S|M1][M2]…、ビッグエンディアン）を作る。 */
export function pack(v: Flt): Uint8Array {
  const n = byteWidth(v.prec);
  const out = new Uint8Array(n);
  if (v.exp === 0) return out;
  out[0] = v.exp;
  let m = v.mant;
  for (let i = n - 1; i >= 1; i--) {
    out[i] = Number(m & 0xffn);
    m >>= 8n;
  }
  out[1] = (out[1]! & 0x7f) | (v.sign ? 0x80 : 0);
  return out;
}

/** 格納形を読む。E = 0 なら他のバイトは無視して 0。精度はバイト数（4／8）で決める。 */
export function unpack(bytes: ArrayLike<number>, p: Prec = bytes.length === 4 ? 'S' : 'D'): Flt {
  const n = byteWidth(p);
  const e = bytes[0]! & 0xff;
  if (e === 0) return zero(p);
  let m = 0n;
  for (let i = 1; i < n; i++) m = (m << 8n) | BigInt(i === 1 ? (bytes[i]! & 0x7f) | 0x80 : bytes[i]! & 0xff);
  return { prec: p, sign: bytes[1]! & 0x80 ? 1 : 0, exp: e, mant: m };
}

// ---------------------------------------------------------------------------
// 正規化と丸め（7T-BASIC 3.1 と同じ: 保護バイト 8 ビット、同点は 0 から遠い側）
// ---------------------------------------------------------------------------

/**
 * 作業値 w（値 = w / 2^(L+8) × 2^(exp−128)、L は仮数のビット数）を正規化して丸める。
 * 右へずらすときに落ちるビットは捨てる。左へずらすときは 0 を入れる。
 */
export function finish(p: Prec, sign: 0 | 1, exp: number, w: bigint): Flt {
  if (w === 0n) return zero(p);
  const L = BigInt(mantBits(p));
  const top = L + 8n;
  let e = exp;
  while (w >> top) {
    w >>= 1n;
    e++;
  }
  while (!(w >> (top - 1n))) {
    w <<= 1n;
    e--;
  }
  let m = w >> 8n;
  if (w & 0x80n) {
    m += 1n;
    if (m >> L) {
      m >>= 1n;
      e++;
    }
  }
  if (e > 255) throw new FloatError(ERR_OVERFLOW);
  if (e < minExp(p)) return zero(p);
  return { prec: p, sign, exp: e, mant: m };
}

/** 有理数を最近接へ丸める（同点は 0 から遠い側）。コンパイラの定数の格納形に使う。 */
export function fromRational(num: bigint, den: bigint, p: Prec): Flt {
  if (den === 0n) throw new FloatError(ERR_DIV0);
  if (den < 0n) {
    num = -num;
    den = -den;
  }
  if (num === 0n) return zero(p);
  const sign: 0 | 1 = num < 0n ? 1 : 0;
  if (num < 0n) num = -num;
  const L = mantBits(p);
  // 2^(k-1) <= num/den < 2^k となる k を求める
  let k = num.toString(2).length - den.toString(2).length;
  const ge = (kk: number): boolean => (kk - 1 >= 0 ? num >= den << BigInt(kk - 1) : num << BigInt(1 - kk) >= den);
  while (!ge(k)) k--;
  while (ge(k + 1)) k++;
  // 仮数 m = floor(num/den × 2^(L−k))、端数で丸める
  const sh = L - k;
  let n2 = num;
  let d2 = den;
  if (sh >= 0) n2 <<= BigInt(sh);
  else d2 <<= BigInt(-sh);
  let m = n2 / d2;
  const r = n2 - m * d2;
  let e = k + BIAS;
  if (2n * r >= d2) {
    m += 1n;
    if (m >> BigInt(L)) {
      m >>= 1n;
      e++;
    }
  }
  if (e > 255) throw new FloatError(ERR_OVERFLOW);
  if (e < minExp(p)) return zero(p);
  return { prec: p, sign, exp: e, mant: m };
}

/** 整数（任意の大きさ）を実数にする（丸めは fromRational と同じ）。 */
export function fromInt(n: number | bigint, p: Prec): Flt {
  return fromRational(BigInt(n), 1n, p);
}

/** 値を有理数 [分子, 分母] で返す（分母は 2 のべき）。 */
export function toRational(v: Flt): [bigint, bigint] {
  if (v.exp === 0) return [0n, 1n];
  const sh = v.exp - BIAS - mantBits(v.prec);
  let num = v.sign ? -v.mant : v.mant;
  let den = 1n;
  if (sh >= 0) num <<= BigInt(sh);
  else den <<= BigInt(-sh);
  return [num, den];
}

/** JavaScript の number へ（倍精度の 56 ビットは 53 ビットへ丸まる。表示・誤差の見積り用）。 */
export function toNumber(v: Flt): number {
  if (v.exp === 0) return 0;
  const x = Number(v.mant) * Math.pow(2, v.exp - BIAS - mantBits(v.prec));
  return v.sign ? -x : x;
}

/** JavaScript の number（正確な 2 進値）を丸めて実数にする。 */
export function fromNumber(x: number, p: Prec): Flt {
  if (!Number.isFinite(x)) throw new FloatError(ERR_OVERFLOW);
  if (x === 0) return zero(p);
  // x = m × 2^e（m は 53 ビットの整数）
  let e = 0;
  let m = Math.abs(x);
  while (m >= 2 ** 53) {
    m /= 2;
    e++;
  }
  while (!Number.isInteger(m)) {
    m *= 2;
    e--;
  }
  let num = BigInt(m);
  let den = 1n;
  if (e >= 0) num <<= BigInt(e);
  else den <<= BigInt(-e);
  return fromRational(x < 0 ? -num : num, den, p);
}

// ---------------------------------------------------------------------------
// 精度の変換
// ---------------------------------------------------------------------------

/** 単精度 → 倍精度（値を変えない）。 */
export function toDouble(v: Flt): Flt {
  if (v.prec === 'D') return v;
  if (v.exp === 0) return zero('D');
  return { prec: 'D', sign: v.sign, exp: v.exp, mant: v.mant << 32n };
}

/**
 * 倍精度 → 単精度（float_rnds、CSNG、単精度への代入）。24 ビットへ丸める。
 * 7T-BASIC 3.1 の動作: E = 255 で丸めの繰り上がりが起きると 0（誤りにしない）。E < 2 は 0。
 */
export function toSingle(v: Flt): Flt {
  if (v.prec === 'S') return v;
  if (v.exp === 0) return zero('S');
  let m = v.mant >> 32n;
  let e = v.exp;
  if ((v.mant >> 24n) & 0x80n) {
    m += 1n;
    if (m >> 24n) {
      m >>= 1n;
      e++;
    }
  }
  if (e > 255) return zero('S');
  if (e < minExp('S')) return zero('S');
  return { prec: 'S', sign: v.sign, exp: e, mant: m };
}

/** 指定の精度へ変換する（単精度へは丸め、倍精度へは値を変えない）。 */
export function convert(v: Flt, p: Prec): Flt {
  return p === 'S' ? toSingle(v) : toDouble(v);
}

// ---------------------------------------------------------------------------
// 四則・比較（同じ精度どうし）
// ---------------------------------------------------------------------------

function samePrec(a: Flt, b: Flt): Prec {
  if (a.prec !== b.prec) throw new Error('softfloat: 精度の違う被演算子');
  return a.prec;
}

export function neg(a: Flt): Flt {
  return a.exp === 0 ? a : { ...a, sign: a.sign ? 0 : 1 };
}
export function abs(a: Flt): Flt {
  return a.exp === 0 ? a : { ...a, sign: 0 };
}

/** a + b。指数の小さい方を右へずらし、保護バイトより下は捨てる。 */
export function add(a: Flt, b: Flt): Flt {
  const p = samePrec(a, b);
  if (a.exp === 0) return b;
  if (b.exp === 0) return a;
  // 絶対値の大きい方を a に
  if (a.exp < b.exp || (a.exp === b.exp && a.mant < b.mant)) [a, b] = [b, a];
  const width = mantBits(p) + GUARD_BITS;
  const d = a.exp - b.exp;
  const w1 = a.mant << 8n;
  const w2 = d < width ? (b.mant << 8n) >> BigInt(d) : 0n;
  const w = a.sign === b.sign ? w1 + w2 : w1 - w2;
  return finish(p, a.sign, a.exp, w);
}

/** a − b。 */
export function sub(a: Flt, b: Flt): Flt {
  return add(a, neg(b));
}

/**
 * a × b。正確な積を正規化し、単精度は保護バイトまで取って（下は捨てる）丸める。
 * 倍精度は保護バイトの次の 1 ビットまで取り、まず保護バイトの位置で丸めてから仮数へ丸める
 * （保護バイトが $7F で次のビットが 1 なら繰り上がる。7T-BASIC 3.1 の動作）。
 */
export function mul(a: Flt, b: Flt): Flt {
  const p = samePrec(a, b);
  if (a.exp === 0 || b.exp === 0) return zero(p);
  const L = BigInt(mantBits(p));
  let prod = a.mant * b.mant; // 値 = prod / 2^(2L) × 2^(e−128)
  let e = a.exp + b.exp - BIAS;
  if (!(prod >> (2n * L - 1n))) {
    prod <<= 1n;
    e--;
  }
  const sign: 0 | 1 = a.sign === b.sign ? 0 : 1;
  const w = p === 'S' ? prod >> (L - 8n) : ((prod >> (L - 9n)) + 1n) >> 1n; // 値 = w / 2^(L+8)
  return finish(p, sign, e, w);
}

/**
 * a ÷ b。商を正規化して単精度は保護バイトまで求め（下は捨てる）、丸める。倍精度は乗算と同じく
 * 保護バイトの次の 1 ビットまで求めて 2 段で丸める。b = 0 は Division By Zero。
 */
export function div(a: Flt, b: Flt): Flt {
  const p = samePrec(a, b);
  if (b.exp === 0) throw new FloatError(ERR_DIV0);
  if (a.exp === 0) return zero(p);
  const L = BigInt(mantBits(p));
  let e = a.exp - b.exp + BIAS;
  let den = b.mant;
  if (a.mant >= b.mant) {
    den <<= 1n; // 商を [1/2, 1) に収める
    e++;
  }
  const sign: 0 | 1 = a.sign === b.sign ? 0 : 1;
  const w =
    p === 'S' ? (a.mant << (L + 8n)) / den : (((a.mant << (L + 9n)) / den) + 1n) >> 1n; // 値 = w / 2^(L+8)
  return finish(p, sign, e, w);
}

/** 比較: a < b なら −1、等しければ 0、a > b なら 1。精度が違えば倍精度で比べる。 */
export function cmp(a: Flt, b: Flt): -1 | 0 | 1 {
  if (a.prec !== b.prec) {
    a = toDouble(a);
    b = toDouble(b);
  }
  const key = (v: Flt): [number, number, bigint] => (v.exp === 0 ? [0, 0, 0n] : [v.sign ? -1 : 1, v.exp, v.mant]);
  const [sa, ea, ma] = key(a);
  const [sb, eb, mb] = key(b);
  if (sa !== sb) return sa < sb ? -1 : 1;
  if (sa === 0) return 0;
  let c: -1 | 0 | 1 = ea !== eb ? (ea < eb ? -1 : 1) : ma !== mb ? (ma < mb ? -1 : 1) : 0;
  if (sa < 0) c = (c === 0 ? 0 : -c) as -1 | 0 | 1;
  return c;
}

// ---------------------------------------------------------------------------
// 整数との変換と INT／FIX／SGN
// ---------------------------------------------------------------------------

/** INT16（または符号なし 16 ビット）→ 実数。正確。 */
export function ldi(n: number, p: Prec = 'S'): Flt {
  return fromInt(n, p);
}

/** 整数部（0 方向へ切り捨て）を BigInt で返す。 */
function truncBig(v: Flt): bigint {
  const [num, den] = toRational(v);
  return num / den; // BigInt の除算は 0 方向
}

/**
 * CINT、整数への代入（float_cint）。倍精度はまず単精度へ丸める。
 * 最近接へ丸め、端数 0.5 は 0 から遠い側。ただし −0.5 ちょうどは 0（7T-BASIC 3.1 の動作）。
 * 結果が −32768〜32767 の外なら Overflow。
 */
export function cint(v: Flt): number {
  const s = toSingle(v);
  if (s.exp === 0) return 0;
  const [num, den] = toRational(s);
  const a = num < 0n ? -num : num;
  let q = a / den;
  const r = a - q * den;
  if (2n * r >= den) {
    if (!(num < 0n && q === 0n && 2n * r === den)) q += 1n;
  }
  const n = num < 0n ? -q : q;
  if (n < -32768n || n > 32767n) throw new FloatError(ERR_OVERFLOW);
  return Number(n);
}

/** 0 方向への切り捨てで INT16 へ（float_fixi）。範囲外は飽和させて saturated = true。 */
export function fixi(v: Flt): { value: number; saturated: boolean } {
  const t = truncBig(v);
  if (t > 32767n) return { value: 32767, saturated: true };
  if (t < -32768n) return { value: -32768, saturated: true };
  return { value: Number(t), saturated: false };
}

/**
 * 16 ビットのビット並びへ（float_cu16。HEX$／OCT$ の引数など）。倍精度はまず単精度へ丸める。
 * 0 方向へ切り捨て、絶対値が 65536 未満なら下位 16 ビット（−1 → $FFFF、−32769 → $7FFF）、
 * それ以外は Illegal Function Call（7T-BASIC 3.1 の動作）。
 */
export function cu16(v: Flt): number {
  const t = truncBig(toSingle(v));
  if (t <= -65536n || t >= 65536n) throw new FloatError(ERR_ILLFUNC);
  return Number(BigInt.asUintN(16, t));
}

/** INT（床関数）。単精度・倍精度とも正確（ライブラリの float_int と同じ）。 */
export function floor(v: Flt): Flt {
  if (v.exp === 0) return v;
  const [num, den] = toRational(v);
  let q = num / den;
  if (num < 0n && q * den !== num) q -= 1n;
  return fromInt(q, v.prec);
}

/** FIX（0 方向への切り捨て）。単精度・倍精度とも正確（ライブラリの float_fix と同じ）。 */
export function fix(v: Flt): Flt {
  if (v.exp === 0) return v;
  return fromInt(truncBig(v), v.prec);
}

/**
 * 7T-BASIC 3.1 の倍精度の INT／FIX: |v| < 0.5 のとき v をそのまま返す（INT(-.25#) → -.25、FIX(.25#) → .25）。
 * 単精度は floor／fix と同じ。ライブラリは FAC の精度を
 * 受け取らないため、この動作は持たない。比べるために置く。
 */
export function floor31(v: Flt): Flt {
  return v.prec === 'D' && v.exp !== 0 && v.exp < BIAS ? v : floor(v);
}
export function fix31(v: Flt): Flt {
  return v.prec === 'D' && v.exp !== 0 && v.exp < BIAS ? v : fix(v);
}

/** SGN → −1／0／1。 */
export function sgn(v: Flt): -1 | 0 | 1 {
  return v.exp === 0 ? 0 : v.sign ? -1 : 1;
}

// ---------------------------------------------------------------------------
// RND の系列（7T-BASIC 3.1 の出力に合わせた定義）
// ---------------------------------------------------------------------------

/** 状態の初期値（プログラムの開始時）。 */
export const RND_INIT = 0x37542af1;
/** RANDOMIZE n の状態の下位 16 ビット。 */
export const RND_RANDOMIZE_LOW = 0x2af1;

/** 32 ビットの xorshift（左 13、右 17、左 5）。 */
export function xorshift32(s: number): number {
  s = (s ^ (s << 13)) >>> 0;
  s = (s ^ (s >>> 17)) >>> 0;
  s = (s ^ (s << 5)) >>> 0;
  return s;
}

/** 状態 s を値 s / 2^32 の単精度にする（24 ビットへ最近接、同点は上へ）。 */
export function rndValue(s: number): Flt {
  return fromRational(BigInt(s >>> 0), 1n << 32n, 'S');
}

/** 負の引数の単精度の格納形 [E][S|M1][M2][M3] から状態を作る: [S|M1][M2][M3][E−1]。 */
export function rndSeedState(x: Flt): number {
  const b = pack(toSingle(x));
  return ((b[1]! << 24) | (b[2]! << 16) | (b[3]! << 8) | ((b[0]! - 1) & 0xff)) >>> 0;
}

/** RND の状態（WK_RNDST の 4 バイト）。 */
export class RndState {
  s: number = RND_INIT;
  /** RND(x)。x > 0 は次の値、x = 0 は直前の値、x < 0 は x で系列を初め直した最初の値。 */
  rnd(x: Flt = fromInt(1, 'S')): Flt {
    if (x.exp !== 0) {
      if (x.sign) this.s = rndSeedState(x);
      this.s = xorshift32(this.s);
    }
    return rndValue(this.s);
  }
  /** RANDOMIZE n（n は −32768〜32767 の整数）。 */
  randomize(n: number): void {
    this.s = xorshift32((((n & 0xffff) << 16) | RND_RANDOMIZE_LOW) >>> 0);
  }
}

// ---------------------------------------------------------------------------
// 補助
// ---------------------------------------------------------------------------

/** 16 進の格納形（照合の表示用）。 */
export function hex(v: Flt): string {
  return Array.from(pack(v), (x) => x.toString(16).padStart(2, '0')).join('');
}

/**
 * 10 進の文字列（有限小数）を正確な値から最近接へ 1 回だけ丸めて実数にする（`1.5E3`、`.1`、`-2D-5` 等。照合と試験の補助）。
 * 7T-BASIC 3.1 の単精度の読み取りは ×10／÷10 のたびに 24 ビットへ丸める独自の手順で、結果が違うことがある。
 * コンパイラの定数の格納形と VAL・INPUT・READ の正解には src/compiler/float/decimal.ts を使う。
 * 桁落ちの境界は finish と同じ（丸めた後の値が、単精度は 2^-127 未満、倍精度は 2^-128 未満なら 0）。
 */
export function parseDecimal(text: string, p: Prec): Flt {
  const t = text.trim().toUpperCase().replace(/[!#]$/, '');
  const m = /^([+-]?)(\d*)(?:\.(\d*))?(?:[ED]([+-]?\d+))?$/.exec(t);
  if (!m || (m[2] === '' && (m[3] ?? '') === '')) throw new Error(`softfloat: 数値の綴りではない: ${text}`);
  const digits = (m[2] ?? '') + (m[3] ?? '');
  const e10 = (m[4] ? parseInt(m[4], 10) : 0) - (m[3] ?? '').length;
  let num = BigInt(digits === '' ? '0' : digits);
  let den = 1n;
  if (e10 >= 0) num *= 10n ** BigInt(e10);
  else den = 10n ** BigInt(-e10);
  if (m[1] === '-') num = -num;
  return fromRational(num, den, p);
}
