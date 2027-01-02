// debuginfo.ts — デバッグ情報 `<名前>.dbg.json` の組み立て
//
// Node API を使わない純粋部分。言語拡張 (src/webext7/basic/src/pipeline.ts) などが使う。
// 材料: 生成 asm の物理行のラベル (codegen の srcLines)、lwlink か 7T-ASM の map、
// 型付けの記号表 (Analyzed)、ABI.inc。

import type { Analyzed, VarType } from './types/typecheck.ts';
import type { SourceLineInfo } from './codegen/codegen.ts';

export const DEBUG_FORMAT = '7tbc-debug';
export const DEBUG_VERSION = 1;
/** Debug Adapter が読む DP のワーク */
export const DEBUG_WORK = ['WK_BSS', 'WK_ERR', 'WK_LINE', 'WK_ERL', 'WK_ONERR', 'WK_ERRFLAG', 'WK_DATALINE'] as const;

export interface DebugLine { srcLine: number; lineNo: number | null; addr: number; end: number }
export interface DebugLabel { name: string; srcLine: number; addr: number }
export interface DebugRoutine { name: string; addr: number; size: number }
export type DebugScalar =
  | { name: string; type: VarType; loc: 'dp'; addr: number }
  | { name: string; type: VarType; loc: 'bss'; off: number };
export interface DebugArray { name: string; type: VarType; off: number; dims: number[] }

export interface DebugInfo {
  format: typeof DEBUG_FORMAT;
  version: typeof DEBUG_VERSION;
  source: string;
  sourceSha1: string;
  org: number;
  entry: number;
  imageEnd: number;
  options: { lineTracking: boolean; optimize: boolean };
  lines: DebugLine[];
  labels: DebugLabel[];
  routines: DebugRoutine[];
  scalars: DebugScalar[];
  arrays: DebugArray[];
  data?: { addr: number };
  bssSize: number;
  work: Record<string, number>;
}

export interface DebugInfoInput {
  /** コンパイルしたソース (sourceSha1 の元) */
  source: string;
  /** `.bas` の名前 */
  sourceName: string;
  /** codegen の物理行の記録 (CodegenResult.srcLines) */
  srcLines: readonly SourceLineInfo[];
  analyzed: Analyzed;
  /** lwlink の map か 7T-ASM の map (src/asm の toMap) */
  mapText: string;
  /** ABI.inc の中身 (work と WK_VAR を読む) */
  abiInc: string;
  lineTracking: boolean;
  optimize: boolean;
}

export interface LinkMap {
  sections: { name: string; addr: number; size: number }[];
  symbols: Map<string, number>;
}

/** lwlink・7T-ASM の map の Section と Symbol の行を読む (両者は同じ書式) */
export function parseLinkMap(text: string): LinkMap {
  const sections: LinkMap['sections'] = [];
  const symbols = new Map<string, number>();
  for (const m of text.matchAll(/^Section:\s+(\S+)\s+\([^)]*\)\s+load at ([0-9A-Fa-f]+), length ([0-9A-Fa-f]+)/gm)) {
    sections.push({ name: m[1] as string, addr: Number.parseInt(m[2] as string, 16), size: Number.parseInt(m[3] as string, 16) });
  }
  for (const m of text.matchAll(/^Symbol:\s+(?:\\02)?(\S+)\s+\([^)]*\)\s+=\s+([0-9A-Fa-f]{4})/gm)) {
    symbols.set(m[1] as string, Number.parseInt(m[2] as string, 16));
  }
  return { sections, symbols };
}

/** ABI.inc の `名前 equ $xx` を読む */
function abiValue(abi: string, name: string): number | undefined {
  const m = new RegExp(`^${name}\\s+equ\\s+(\\$[0-9A-Fa-f]+|[0-9]+)`, 'm').exec(abi);
  if (!m) return undefined;
  const v = m[1] as string;
  return v.startsWith('$') ? Number.parseInt(v.slice(1), 16) : Number.parseInt(v, 10);
}

export function buildDebugInfo(input: DebugInfoInput): DebugInfo {
  const { sections, symbols } = parseLinkMap(input.mapText);
  const section = (name: string): { addr: number; size: number } => {
    const s = sections.find((x) => x.name === name);
    if (!s) throw new Error(`debuginfo: map にセクション ${name} がありません`);
    return s;
  };
  const symbol = (name: string): number => {
    const v = symbols.get(name);
    if (v === undefined) throw new Error(`debuginfo: map に記号 ${name} がありません`);
    return v;
  };
  const main = section('prog_main');
  const mainEnd = main.addr + main.size;

  // 物理行: sl_<物理行> のアドレス。end は次に出る行の addr (最後は prog_main の末尾)。addr < end の行だけを出す
  const placed = input.srcLines
    .filter((l) => l.stmtLabel !== null)
    .map((l) => ({ srcLine: l.srcLine, lineNo: l.lineNo, addr: symbol(l.stmtLabel as string) }))
    .sort((x, y) => x.srcLine - y.srcLine);
  const lines: DebugLine[] = [];
  placed.forEach((l, i) => {
    const end = i + 1 < placed.length ? (placed[i + 1] as { addr: number }).addr : mainEnd;
    if (l.addr < end) lines.push({ srcLine: l.srcLine, lineNo: l.lineNo, addr: l.addr, end });
  });
  const labels: DebugLabel[] = input.srcLines
    .filter((l) => l.label !== null)
    .map((l) => ({ name: l.label as string, srcLine: l.srcLine, addr: symbol(`lb_${l.label as string}`) }))
    .sort((x, y) => x.srcLine - y.srcLine);

  const wkVar = abiValue(input.abiInc, 'WK_VAR') ?? 0x40;
  const scalars: DebugScalar[] = [...input.analyzed.scalars.values()].map((s) => (s.loc.kind === 'dp'
    ? { name: s.name, type: s.type, loc: 'dp' as const, addr: wkVar + s.loc.off }
    : { name: s.name, type: s.type, loc: 'bss' as const, off: s.loc.off }));
  const arrays: DebugArray[] = [...input.analyzed.arrays.values()].map((a) => ({ name: a.name, type: a.type, off: a.bssOff, dims: a.sizes.map((n) => n - 1) }));

  const work: Record<string, number> = {};
  for (const w of DEBUG_WORK) {
    const v = abiValue(input.abiInc, w);
    if (v === undefined) throw new Error(`debuginfo: ABI.inc に ${w} がありません`);
    work[w] = v;
  }

  const info: DebugInfo = {
    format: DEBUG_FORMAT,
    version: DEBUG_VERSION,
    source: input.sourceName,
    sourceSha1: sha1Hex(input.source),
    org: section('core_entry').addr,
    entry: symbol('core_entry'),
    imageEnd: section('core_imgend').addr,
    options: { lineTracking: input.lineTracking, optimize: input.optimize },
    lines,
    labels,
    routines: sections.map((s) => ({ name: s.name, addr: s.addr, size: s.size })),
    scalars,
    arrays,
    bssSize: input.analyzed.bssSize,
    work,
  };
  if (input.analyzed.hasData) {
    const { bssSize, work: w, ...head } = info;
    return { ...head, data: { addr: symbol('prog_data') }, bssSize, work: w };
  }
  return info;
}

/** .dbg.json の本文 (2 桁の字下げ、末尾に改行) */
export function debugInfoJson(info: DebugInfo): string {
  return JSON.stringify(info, null, 2) + '\n';
}

// ---------------------------------------------------------------------------
// SHA-1 (ソースを UTF-8 にして計算し、16 進の小文字で返す)
// ---------------------------------------------------------------------------

export function sha1Hex(text: string): string {
  const msg = new TextEncoder().encode(text);
  const bitLen = msg.length * 8;
  const padded = new Uint8Array(((msg.length + 9 + 63) >> 6) << 6);
  padded.set(msg);
  padded[msg.length] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 8, Math.floor(bitLen / 0x100000000));
  dv.setUint32(padded.length - 4, bitLen >>> 0);
  const h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const w = new Uint32Array(80);
  const rol = (x: number, n: number): number => (x << n) | (x >>> (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 80; i++) w[i] = rol((w[i - 3] as number) ^ (w[i - 8] as number) ^ (w[i - 14] as number) ^ (w[i - 16] as number), 1);
    let [a, b, c, d, e] = h as [number, number, number, number, number];
    for (let i = 0; i < 80; i++) {
      const f = i < 20 ? (b & c) | (~b & d) : i < 40 ? b ^ c ^ d : i < 60 ? (b & c) | (b & d) | (c & d) : b ^ c ^ d;
      const k = i < 20 ? 0x5a827999 : i < 40 ? 0x6ed9eba1 : i < 60 ? 0x8f1bbcdc : 0xca62c1d6;
      const t = (rol(a, 5) + f + e + k + (w[i] as number)) >>> 0;
      e = d; d = c; c = rol(b, 30) >>> 0; b = a; a = t;
    }
    h[0] = ((h[0] as number) + a) >>> 0;
    h[1] = ((h[1] as number) + b) >>> 0;
    h[2] = ((h[2] as number) + c) >>> 0;
    h[3] = ((h[3] as number) + d) >>> 0;
    h[4] = ((h[4] as number) + e) >>> 0;
  }
  return h.map((x) => x.toString(16).padStart(8, '0')).join('');
}
