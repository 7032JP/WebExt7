// pipeline.ts — .bas → LOADM 形式 .bin → .t77 / .wav (VS Code 拡張の Ctrl+F5 と保存)、
// .bas → ASCII の BASIC ファイルの .t77 (F5)。
//
// Node API と vscode API を使わない純粋部分。7tbcの `--asm 7tasm` 経路と同じ流れを
// メモリ上で行う: コンパイル (src/compiler) → 到達可能なライブラリルーチンを選ぶ (link/reach.ts) →
// 7T-ASM (src/asm) で組み立てとリンク → LOADM 形式 → テープのブロック列 (src/compiler/media)。
// ライブラリの asm は呼び手が「lib/ からの相対パス → 中身」の表で渡す (拡張は束ねたファイルに埋め込む)。

import { compile, CompileError, reachable, scanSection, type SectionInfo } from '../../../compiler/index.ts';
import { LinkError, assembleAndLink, toLoadBlocks, toMap } from '../../../asm/index.ts';
import { buildDebugInfo, type DebugInfo } from '../../../compiler/debuginfo.ts';
import { AsciiBasicError, buildAsciiBasicT77, halfcyclesToT77, normalizeTapeName, recordPulses } from '../../../compiler/media/t77.ts';
import { WAV_DEFAULTS, buildWav } from '../../../compiler/media/wav.ts';
import { assembleTapeLoader, fastHalfcyclesToT77, fastTapeHalfcycles } from '../../../compiler/media/fasttape.ts';

/** ライブラリのファイル表: キーは `core/entry.asm` や `ABI.inc` (src/lib/ からの相対パス、区切りは `/`) */
export type LibFiles = Readonly<Record<string, string>>;

/** ライブラリを置く仮想のディレクトリ (7T-ASM の include の探索に使う) */
const LIB_DIR = 'lib';
/** 生成した prog_main の仮想のパス */
const PROG_MAIN = 'prog_main.asm';

export interface Diagnostic {
  severity: 'error' | 'warning';
  /** ソースの行・桁 (1 始まり)。位置の無い誤り (リンクなど) は 0 */
  line: number;
  col: number;
  message: string;
}

export interface BuildOptions {
  /** ロード先 (7tbc の --org。既定 $2000) */
  org?: number;
  /** 表示用のソース名 (生成 asm のコメントと .dbg.json の source に入る) */
  sourceName?: string;
  /** デバッグ実行用: 7tbc --no-opt と同じ形でコンパイルし、.dbg.jsonをメモリ上に作る */
  debug?: boolean;
}

export interface BuildResult {
  ok: boolean;
  diagnostics: Diagnostic[];
  /** LOADM 形式 (成功時のみ) */
  bin: Uint8Array | null;
  /** 生成した prog_main の asm (コンパイルに成功したとき) */
  asm: string | null;
  /** デバッグ情報 (debug のときの成功時のみ) */
  dbg?: DebugInfo | null;
}

interface LibScan {
  sections: SectionInfo[];
  hasWkLine: boolean;
}

const scanCache = new WeakMap<object, LibScan>();

function scanLib(lib: LibFiles): LibScan {
  const hit = scanCache.get(lib);
  if (hit) return hit;
  const sections: SectionInfo[] = [];
  for (const rel of Object.keys(lib).sort()) {
    if (!rel.endsWith('.asm')) continue;
    const s = scanSection(lib[rel] as string, `${LIB_DIR}/${rel}`);
    if (s) sections.push(s);
  }
  const abi = lib['ABI.inc'];
  const r = { sections, hasWkLine: abi !== undefined && /^WK_LINE\s+equ/m.test(abi) };
  scanCache.set(lib, r);
  return r;
}

/** .bas のソースから LOADM 形式のバイナリを作る。7tbc の既定 (行番号の記録あり、int_smul16 があれば桁あふれ検出) と同じ */
export function buildBinary(source: string, lib: LibFiles, opts: BuildOptions = {}): BuildResult {
  const diagnostics: Diagnostic[] = [];
  const fail = (message: string, line = 0, col = 0): BuildResult => {
    diagnostics.push({ severity: 'error', line, col, message });
    return { ok: false, diagnostics, bin: null, asm: null };
  };
  const { sections, hasWkLine } = scanLib(lib);
  if (sections.length === 0) return fail('コンパイルに使う部品が見つかりません。拡張を入れ直してください');
  const checkedMul = sections.some((s) => s.name === 'int_smul16');
  const optimize = !opts.debug;

  let result;
  try {
    result = compile(source, { sourceName: opts.sourceName ?? 'program.bas', lineTracking: hasWkLine, sourceComments: true, checkedMul, optimize });
  } catch (e) {
    if (e instanceof CompileError) return fail(e.message, e.line, e.col);
    throw e;
  }
  for (const w of result.warnings) diagnostics.push({ severity: 'warning', line: w.pos.line, col: w.pos.col, message: w.message });

  const reach = reachable(result.imports, sections);
  if (reach.missing.length > 0) {
    diagnostics.push({ severity: 'error', line: 0, col: 0, message: `ライブラリに未実装のルーチンがあります: ${reach.missing.join(', ')}` });
    return { ok: false, diagnostics, bin: null, asm: result.asm };
  }
  const byName = new Map(sections.map((s) => [s.name, s.file]));
  const files = reach.order.map((n) => (n === 'prog_main' ? PROG_MAIN : (byName.get(n) as string)));
  const readFile = (path: string): string | null => {
    if (path === PROG_MAIN) return result.asm;
    if (path.startsWith(`${LIB_DIR}/`)) return lib[path.slice(LIB_DIR.length + 1)] ?? null;
    return null;
  };
  let linked;
  try {
    linked = assembleAndLink(files, { includeDirs: [LIB_DIR], readFile }, { org: opts.org ?? 0x2000, entry: 'core_entry' });
  } catch (e) {
    if (e instanceof LinkError) {
      for (const err of e.errors) diagnostics.push({ severity: 'error', line: 0, col: 0, message: `7T-ASM: ${err.format()}` });
      return { ok: false, diagnostics, bin: null, asm: result.asm };
    }
    throw e;
  }
  if (!opts.debug) return { ok: true, diagnostics, bin: toLoadBlocks(linked), asm: result.asm };
  const dbg = buildDebugInfo({
    source, sourceName: opts.sourceName ?? 'program.bas', srcLines: result.srcLines, analyzed: result.analyzed,
    mapText: toMap(linked), abiInc: lib['ABI.inc'] ?? '', lineTracking: hasWkLine, optimize,
  });
  return { ok: true, diagnostics, bin: toLoadBlocks(linked), asm: result.asm, dbg };
}

/** テープ上のファイル名 (英数字 8 文字まで、大文字) */
export function tapeName(programName: string): string {
  return normalizeTapeName(programName);
}

/** 高速テープの半サイクル列。第 1 段のソースはライブラリの表の boot/tapeload.asm */
function fastHalfcycles(bin: Uint8Array, name: string, lib: LibFiles): Uint16Array {
  const src = lib['boot/tapeload.asm'];
  if (src === undefined) throw new Error('ライブラリに boot/tapeload.asm がありません');
  return fastTapeHalfcycles(bin, normalizeTapeName(name), assembleTapeLoader(src));
}

/**
 * LOADM 形式 → .t77。
 * fastLib (ライブラリの表) を渡すと高速テープにする (--fast-tape と同じ)
 */
export function toT77(bin: Uint8Array, name: string, fastLib?: LibFiles): Uint8Array {
  if (fastLib) return fastHalfcyclesToT77(fastHalfcycles(bin, name, fastLib));
  return halfcyclesToT77(recordPulses(bin, normalizeTapeName(name)));
}

/** LOADM 形式 → .wav (パラメータは WAV_DEFAULTS)。fastLib は toT77 と同じ */
export function toWav(bin: Uint8Array, name: string, fastLib?: LibFiles): Uint8Array {
  return buildWav(fastLib ? fastHalfcycles(bin, name, fastLib) : recordPulses(bin, normalizeTapeName(name)), { ...WAV_DEFAULTS });
}

/**
 * .bas のソース → ASCII の BASIC ファイルの .t77 (インタプリタ実行)。
 * ASCII に無い文字があれば行・桁付きの誤り
 */
export function toAsciiBasicT77(source: string, name: string): { t77: Uint8Array | null; diagnostics: Diagnostic[] } {
  try {
    return { t77: buildAsciiBasicT77(source, name), diagnostics: [] };
  } catch (e) {
    if (e instanceof AsciiBasicError) return { t77: null, diagnostics: [{ severity: 'error', line: e.line, col: e.col, message: e.message }] };
    throw e;
  }
}
