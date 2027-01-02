// fasttape.ts — 高速テープ (--fast-tape) の組み立てと復号 (Node API 非依存)
//
// 第 1 段: src/lib/boot/tapeload.asm を 7tasm の API で組み、標準の形式の機械語ファイルにする (LOADM"",,R)
// 第 2 段: 第 1 段の直後に高速の波形で本体を続ける
//   パイロット (1 を約 1 s) → 同期 16 ビット (上位から) → [ロード先:2][長さ:2][データ][検査:2]…
//   → [実行アドレス:2][0:2][検査:2]
//   1 ビット = 1 周期。0 = 26 tick、1 = 52 tick (半サイクルはその半分)。バイトは LSB から、数値はビッグエンディアン。
//   検査は検査の前までの全バイトの 16 ビットの和。T77 と WAV の形式は変えない (任意の半サイクル長を表せる)。

import { Assembler, link, toRaw } from '../../asm/index.ts';
import { buildLoadm, loadmRange, parseLoadm, type LoadmFile } from './bin.ts';
import { TAPE, halfcyclesToT77, layOnTape, pulsesFromTape, recordBlocks } from './t77.ts';

export const FAST = {
  /** 0 の半サイクル (tick。1 周期 26 tick ≈ 4274 Hz) */
  ZERO_HALF: 13,
  /** 1 の半サイクル (tick。1 周期 52 tick ≈ 2137 Hz) */
  ONE_HALF: 26,
  /** パイロットの周期の数 (約 1 s) */
  PILOT_CYCLES: 2156,
  /** 同期の並び (tapeload.asm の SYNC_WORD と同じ) */
  SYNC: 0xa55a,
  /** 1 ブロックのデータの最大 */
  BLOCK_MAX: 256,
  /** 第 1 段のロード先 */
  LOADER_LOAD: 0x2000,
  /** 第 1 段の写し先 = 組み立てのアドレス (tapeload.asm の LOADER_BASE と同じ)。本体の上限でもある */
  LOADER_BASE: 0xf000,
  /** 第 1 段の大きさの目標 (LOADM のヘッダを含めて 2 ブロックに収まる) */
  LOADER_MAX: 500,
  /** 第 1 段のエンドブロックの後の標準の形式の $FF の数 */
  GAP_BYTES: 8,
} as const;

/** tapeload.asm を組み、第 1 段の生バイト列にする */
export function assembleTapeLoader(source: string, file = 'tapeload.asm'): Uint8Array {
  const asm = new Assembler({ includeDirs: [], readFile: (p) => (p === file ? source : null) });
  const mod = asm.assembleFile(file);
  const raw = toRaw(link([mod], { org: FAST.LOADER_BASE }));
  if (raw.length > FAST.LOADER_MAX) throw new Error(`第 1 段が ${FAST.LOADER_MAX} B を超える (${raw.length} B)`);
  return raw;
}

/** 第 2 段の並び (同期の後ろ) のバイト列 */
export function fastStream(file: LoadmFile): Uint8Array {
  const out: number[] = [];
  const block = (addr: number, data: ArrayLike<number>): void => {
    const start = out.length;
    out.push((addr >> 8) & 0xff, addr & 0xff, (data.length >> 8) & 0xff, data.length & 0xff);
    for (let i = 0; i < data.length; i++) out.push(data[i] as number);
    let sum = 0;
    for (let i = start; i < out.length; i++) sum = (sum + (out[i] as number)) & 0xffff;
    out.push((sum >> 8) & 0xff, sum & 0xff);
  };
  for (const s of file.segments) {
    for (let p = 0; p < s.data.length; p += FAST.BLOCK_MAX) {
      block(s.addr + p, s.data.subarray(p, p + FAST.BLOCK_MAX));
    }
  }
  block(file.exec, []);
  return Uint8Array.from(out);
}

function fastBit(bit: number, out: number[]): void {
  const dur = bit ? FAST.ONE_HALF : FAST.ZERO_HALF;
  out.push(dur | TAPE.UPPER, dur);
}

/** 第 1 段の記録の半サイクル。後ろの $FF は短くして、すぐ第 2 段へ続ける */
function loaderPulses(loader: Uint8Array, name: string): Uint16Array {
  const payload = buildLoadm({ segments: [{ addr: FAST.LOADER_LOAD, data: loader }], exec: FAST.LOADER_LOAD });
  return pulsesFromTape(layOnTape(recordBlocks(payload, name), FAST.GAP_BYTES));
}

/** LOADM 形式のイメージ → 高速テープの半サイクル列。loader は assembleTapeLoader の結果 */
export function fastTapeHalfcycles(bin: Uint8Array, name: string, loader: Uint8Array): Uint16Array {
  const file = parseLoadm(bin);
  const r = loadmRange(file);
  if (r.end >= FAST.LOADER_BASE) throw new Error(`イメージが第 1 段の写し先 ($${FAST.LOADER_BASE.toString(16).toUpperCase()}) に掛かる`);
  const hc: number[] = Array.from(loaderPulses(loader, name));
  for (let i = 0; i < FAST.PILOT_CYCLES; i++) fastBit(1, hc);
  for (let i = 15; i >= 0; i--) fastBit((FAST.SYNC >> i) & 1, hc);
  const stream = fastStream(file);
  for (let i = 0; i < stream.length; i++) {
    for (let b = 0; b < 8; b++) fastBit(((stream[i] as number) >> b) & 1, hc);
  }
  // モータが止まるまで波形が切れないように、終わりに 1 を少し足す
  for (let i = 0; i < 64; i++) fastBit(1, hc);
  return Uint16Array.from(hc);
}

/**
 * 高速テープの半サイクル列 → .t77。WebM7 の T77 の読み込みは半サイクルの出現数の上位 2 種類の短い方を
 * 標準の 26 tick とみなして時間の尺度を決めるので、0 の 13 tick が 26 tick か 50 tick より多いと
 * 全体が 2 倍に遅くなり LOADM が読めない。モータが止まった後の末尾に 26 tick と 50 tick を足して順位を保つ。
 * 再生されない部分なので読み取りには影響せず、WAV には足さない
 */
export function fastHalfcyclesToT77(hc: ArrayLike<number>): Uint8Array {
  const hist = new Map<number, number>();
  for (let i = 0; i < hc.length; i++) {
    const tick = (hc[i] as number) & 0x7fff;
    hist.set(tick, (hist.get(tick) ?? 0) + 1);
  }
  const keep: readonly number[] = [TAPE.ONE_TICKS, TAPE.ZERO_TICKS];
  let others = 0;
  for (const [tick, n] of hist) if (!keep.includes(tick)) others = Math.max(others, n);
  const tail: number[] = [];
  for (const tick of keep) {
    for (let n = hist.get(tick) ?? 0; n <= others; n++) tail.push(tail.length % 2 === 0 ? tick | TAPE.UPPER : tick);
  }
  const all = new Uint16Array(hc.length + tail.length);
  all.set(hc as ArrayLike<number>, 0);
  all.set(tail, hc.length);
  return halfcyclesToT77(all);
}

export interface FastTapeImage {
  file: LoadmFile;
  /** 検査の合わなかったブロックの数 */
  badBlocks: number;
}

/**
 * 半サイクル列 → 第 2 段の中身 (往復自己検査用)。ローダーと同じく周期で 0 と 1 を分ける。
 * 同期が無ければ null
 */
export function readFastTape(hc: ArrayLike<number>): FastTapeImage | null {
  const threshold = FAST.ZERO_HALF * 3;   // 1 周期の中点 (39 tick)
  const bits: number[] = [];
  let sync = 0;
  let synced = false;
  let i = 0;
  // 高速の部分は標準の形式 (周期 52 と 100 tick) の後ろにある。標準の形式の 0 の周期は高速の 1 と同じなので、
  // 高速の 0 (周期 26 tick) が続く同期より前の周期は読み捨てる
  for (; i + 1 < hc.length; i += 2) {
    const a = (hc[i] as number) & 0x7fff;
    const b = (hc[i + 1] as number) & 0x7fff;
    if (a === 0) { i -= 1; continue; }
    const bit = a + b >= threshold ? 1 : 0;
    if (!synced) {
      sync = ((sync << 1) | bit) & 0xffff;
      if (sync === FAST.SYNC) synced = true;
      continue;
    }
    bits.push(bit);
  }
  if (!synced) return null;
  const bytes: number[] = [];
  for (let p = 0; p + 8 <= bits.length; p += 8) {
    let v = 0;
    for (let k = 0; k < 8; k++) v |= (bits[p + k] as number) << k;
    bytes.push(v);
  }
  const segments: { addr: number; data: Uint8Array }[] = [];
  let badBlocks = 0;
  let exec = 0;
  let pos = 0;
  while (pos + 6 <= bytes.length) {
    const addr = ((bytes[pos] as number) << 8) | (bytes[pos + 1] as number);
    const len = ((bytes[pos + 2] as number) << 8) | (bytes[pos + 3] as number);
    if (pos + 4 + len + 2 > bytes.length) { badBlocks++; break; }
    let sum = 0;
    for (let k = pos; k < pos + 4 + len; k++) sum = (sum + (bytes[k] as number)) & 0xffff;
    const got = ((bytes[pos + 4 + len] as number) << 8) | (bytes[pos + 5 + len] as number);
    if (sum !== got) badBlocks++;
    if (len === 0) { exec = addr; break; }
    const last = segments[segments.length - 1];
    const data = Uint8Array.from(bytes.slice(pos + 4, pos + 4 + len));
    if (last && last.addr + last.data.length === addr) {
      const joined = new Uint8Array(last.data.length + len);
      joined.set(last.data, 0);
      joined.set(data, last.data.length);
      last.data = joined;
    } else {
      segments.push({ addr, data });
    }
    pos += 4 + len + 2;
  }
  return { file: { segments, exec }, badBlocks };
}
