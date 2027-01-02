// wav.ts — 半サイクル列 → 44.1 kHz 16 ビット モノラル PCM の WAV、および WAV → 半サイクル列 (往復自己検査用)
//
// 波形の作り方 (同じ作者の D77TOT77WAV (MIT) と同じ値を既定値にする):
//   - 無音 = 0、極性 1 の半サイクル = +振幅、極性 0 の半サイクル = −振幅
//   - tick → サンプルは rate × 9 µs (44.1 kHz で 0.3969 サンプル/tick)。端数は累積して次の
//     半サイクルへ繰り越し、累積誤差を出さない
//   - 極性が反転するたび (無音からの立ち上がりも) に先頭 3 サンプルをコサイン状のランプにする
//     (角を丸めて急な変化を避ける)
//   - 先頭・末尾 (ファイル間の目印 $0000 の位置も) に 5 秒の無音
// 容器は RIFF/WAVE、`fmt ` 16 バイト、`data`。
// 復号 (decodeWav) は符号で極性区間を切り、長さを tick に戻して mark / space に量子化する。

import { HALF_THRESHOLD, TAPE } from './t77.ts';

export interface WavOptions {
  /** 標本化周波数 (Hz) */
  sampleRate: number;
  /** 振幅 (フルスケール 32768 に対する比。既定は ±24000) */
  level: number;
  /** 先頭・ファイル間・末尾の無音 (秒) */
  silence: number;
  /** 極性を反転する (極性 1 = −振幅) */
  invert: boolean;
  /** 極性反転ごとのランプのサンプル数 (0 で矩形) */
  ramp: number;
}

/** 既定値 (パラメータは一か所にまとめる) */
export const WAV_DEFAULTS: Readonly<WavOptions> = {
  sampleRate: 44100,
  level: 24000 / 32768,
  silence: 5.0,
  invert: false,
  ramp: 3,
};

export const WAV_FULL_SCALE = 32768;

/** level → 振幅 (整数、32767 まで) */
export function amplitudeOf(level: number): number {
  return Math.max(1, Math.min(32767, Math.round(level * WAV_FULL_SCALE)));
}

/** 1 tick あたりのサンプル数 */
export function samplesPerTick(sampleRate: number): number {
  return sampleRate * TAPE.TICK_SECONDS;
}

/** WAV の中の、同じ高さが続く区間 */
export interface Span {
  /** 高さ (0 は無音) */
  height: number;
  /** 始まりの標本の番号 */
  from: number;
  /** 終わりの次の標本の番号 */
  to: number;
}

/**
 * 半サイクル列を、標本の番号で区切った区間の一覧にする。全体の長さは最後の区間の to で決まる。
 * 標本に満たない端数は次の半サイクルへ送る。無音の目印が続いても無音は 1 回
 */
export function spansOf(hc: ArrayLike<number>, opt: WavOptions): Span[] {
  const perTick = samplesPerTick(opt.sampleRate);
  const rest = Math.round(opt.silence * opt.sampleRate);
  const upper = amplitudeOf(opt.level) * (opt.invert ? -1 : 1);
  const spans: Span[] = [{ height: 0, from: 0, to: rest }];
  const last = (): Span => spans[spans.length - 1] as Span;
  let carry = 0;
  for (const pulse of Array.from(hc)) {
    const ticks = pulse & ~TAPE.UPPER;
    if (ticks === 0) {
      carry = 0;
      if (last().height !== 0) spans.push({ height: 0, from: last().to, to: last().to + rest });
      continue;
    }
    const exact = carry + ticks * perTick;
    const whole = Math.trunc(exact);
    carry = exact - whole;
    if (whole > 0) spans.push({ height: pulse & TAPE.UPPER ? upper : -upper, from: last().to, to: last().to + whole });
  }
  spans.push({ height: 0, from: last().to, to: last().to + rest });
  return spans;
}

/** 高さ a から b へ移る途中の値。steps 個のうち k 番目 (1 始まり)。余弦の半周期で滑らかにつなぐ */
export function easeHeight(a: number, b: number, k: number, steps: number): number {
  return Math.round(a + (b - a) * ((1 - Math.cos((Math.PI * k) / (steps + 1))) / 2)) || 0;
}

/** 半サイクル列 → PCM サンプル (Int16) */
export function halfcyclesToSamples(hc: ArrayLike<number>, options: Partial<WavOptions> = {}): Int16Array {
  const opt: WavOptions = { ...WAV_DEFAULTS, ...options };
  const spans = spansOf(hc, opt);
  const pcm = new Int16Array((spans[spans.length - 1] as Span).to);
  spans.forEach(({ height, from, to }, i) => {
    pcm.fill(height, from, to);
    // 音の区間の始まりだけ、前の高さからなだらかにつなぐ (区間がつなぎの長さ以下ならそのまま)
    if (height === 0 || to - from <= opt.ramp) return;
    const before = (spans[i - 1] as Span).height;
    for (let k = 1; k <= opt.ramp; k++) pcm[from + k - 1] = easeHeight(before, height, k, opt.ramp);
  });
  return pcm;
}

/** PCM サンプル → RIFF/WAVE (16 ビット モノラル) */
export function wrapWav(samples: Int16Array, sampleRate: number): Uint8Array {
  const dataBytes = samples.length * 2;
  const out = new Uint8Array(44 + dataBytes);
  const dv = new DataView(out.buffer);
  const ascii = (off: number, s: string): void => { for (let i = 0; i < s.length; i++) out[off + i] = s.charCodeAt(i); };
  ascii(0, 'RIFF');
  dv.setUint32(4, 36 + dataBytes, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);              // PCM
  dv.setUint16(22, 1, true);              // モノラル
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * 2, true); // バイトレート
  dv.setUint16(32, 2, true);              // ブロックアライン
  dv.setUint16(34, 16, true);             // ビット数
  ascii(36, 'data');
  dv.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i++) dv.setInt16(44 + i * 2, samples[i] as number, true);
  return out;
}

/** 半サイクル列 → WAV のバイト列 */
export function buildWav(hc: ArrayLike<number>, options: Partial<WavOptions> = {}): Uint8Array {
  const opt: WavOptions = { ...WAV_DEFAULTS, ...options };
  return wrapWav(halfcyclesToSamples(hc, opt), opt.sampleRate);
}

/** WAV の長さ (秒) */
export function wavSeconds(wav: Uint8Array): number {
  const p = parseWav(wav);
  return p.samples.length / p.sampleRate;
}

export interface ParsedWav {
  sampleRate: number;
  /** 先頭チャネルのサンプル (16 ビットの尺度) */
  samples: Int16Array;
}

/** RIFF/WAVE (PCM 8 ビット符号なし / 16 ビット符号付き、先頭チャネル) を読む */
export function parseWav(bytes: Uint8Array): ParsedWav {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (off: number): string => String.fromCharCode(bytes[off] as number, bytes[off + 1] as number, bytes[off + 2] as number, bytes[off + 3] as number);
  if (bytes.length < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('RIFF/WAVE ではない');
  let fmtOff = -1;
  let dataOff = -1;
  let dataLen = 0;
  let off = 12;
  while (off + 8 <= bytes.length) {
    const id = tag(off);
    const sz = dv.getUint32(off + 4, true);
    if (id === 'fmt ') fmtOff = off + 8;
    else if (id === 'data') { dataOff = off + 8; dataLen = sz; }
    off += 8 + sz + (sz & 1);
  }
  if (fmtOff < 0 || dataOff < 0) throw new Error('fmt / data チャンクが無い');
  const format = dv.getUint16(fmtOff, true);
  const channels = dv.getUint16(fmtOff + 2, true) || 1;
  const sampleRate = dv.getUint32(fmtOff + 4, true);
  const bits = dv.getUint16(fmtOff + 14, true);
  if (format !== 1) throw new Error(`PCM ではない (format=${format})`);
  if (bits !== 8 && bits !== 16) throw new Error(`${bits} ビットには対応していない`);
  const frameBytes = (bits >> 3) * channels;
  const frames = Math.floor(Math.min(dataLen, bytes.length - dataOff) / frameBytes);
  const samples = new Int16Array(frames);
  for (let f = 0; f < frames; f++) {
    const p = dataOff + f * frameBytes;
    samples[f] = bits === 8 ? ((bytes[p] as number) - 128) * 256 : dv.getInt16(p, true);
  }
  return { sampleRate, samples };
}

export interface DecodedWav {
  /** 量子化した半サイクル列 (mark / space、極性付き。内部の無音は $0000) */
  halfcycles: Uint16Array;
  /**
   * 量子化前の半サイクル長 (tick) と量子化後の差の最大値。無音の直前の半サイクルは除く
   * (ランプは次の半サイクルの先頭に置かれるので、無音の直前の半サイクルだけは 1 サンプル短く測れる)
   */
  maxTickError: number;
  /** 先頭の極性が負だった (生成時の --invert を検出した) */
  inverted: boolean;
  sampleRate: number;
}

/**
 * WAV → 半サイクル列。符号で極性区間を切り、区間長 (サンプル) を tick に戻して mark / space に量子化する。
 * |サンプル| がピークの 1/4 以下の区間は、mark 半サイクルの 3 倍より長ければ無音とみなす
 * (内部なら $0000 を挟み、先頭・末尾なら捨てる)。極性の復元は先頭の区間の符号を極性 1 とする。
 */
export function decodeWav(bytes: Uint8Array, options: { markHalf?: number; spaceHalf?: number; levels?: readonly number[]; exact?: boolean } = {}): DecodedWav {
  const { sampleRate, samples } = parseWav(bytes);
  const markHalf = options.markHalf ?? TAPE.ONE_TICKS;
  const spaceHalf = options.spaceHalf ?? TAPE.ZERO_TICKS;
  const spt = samplesPerTick(sampleRate);
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i] as number));
  const thr = Math.max(1, peak / 4);
  const silenceMin = Math.round(markHalf * 3 * spt);
  // 区間 (符号 +1 / −1 / 0 = 無音、長さ) に切る。0 に近いサンプル (ランプの中点) は次に符号が決まった区間へ
  // 付ける (ランプは半サイクルの先頭に置かれるので、こうすると各区間の長さが生成時のサンプル数と一致する)。
  // silenceMin 以上続けば無音区間にする
  const runs: { sign: number; len: number }[] = [];
  let sign = 0;
  let len = 0;
  let quiet = 0;
  const push = (): void => { if (len > 0) runs.push({ sign, len }); len = 0; };
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i] as number;
    const s = v > thr ? 1 : v < -thr ? -1 : 0;
    if (s === 0) {
      quiet++;
      if (quiet === silenceMin && sign !== 0) { push(); sign = 0; len = quiet; }
      else if (sign === 0) len++;
      continue;
    }
    if (s !== sign) { push(); sign = s; }
    len += (sign === s && quiet < silenceMin ? quiet : 0) + 1;
    quiet = 0;
  }
  push();
  // 先頭・末尾の無音は捨て、先頭の区間の符号を極性 1 とする
  while (runs.length > 0 && (runs[0] as { sign: number }).sign === 0) runs.shift();
  while (runs.length > 0 && (runs[runs.length - 1] as { sign: number }).sign === 0) runs.pop();
  const inverted = runs.length > 0 && (runs[0] as { sign: number }).sign < 0;
  const hc: number[] = [];
  let maxErr = 0;
  for (let k = 0; k < runs.length; k++) {
    const r = runs[k] as { sign: number; len: number };
    if (r.sign === 0) { hc.push(TAPE.PAUSE); continue; }
    const ticks = r.len / spt;
    // levels があれば最も近い長さへ量子化する (高速テープは 50・26・13 tick の 3 種類)
    // exact なら量子化しない (サンプルの刻みのずれを残す)
    const q = options.exact ? Math.max(1, Math.round(ticks)) : options.levels ? options.levels.reduce((x, y) => (Math.abs(y - ticks) < Math.abs(x - ticks) ? y : x)) : ticks >= HALF_THRESHOLD ? markHalf : spaceHalf;
    const beforeSilence = k + 1 >= runs.length || (runs[k + 1] as { sign: number }).sign === 0;
    if (!beforeSilence) maxErr = Math.max(maxErr, Math.abs(ticks - q));
    const pol = inverted ? r.sign < 0 : r.sign > 0;
    hc.push(pol ? q | TAPE.UPPER : q);
  }
  return { halfcycles: Uint16Array.from(hc), maxTickError: maxErr, inverted, sampleRate };
}
