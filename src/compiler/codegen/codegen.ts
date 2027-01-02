// codegen.ts — AST → 6809 asm テキスト
//
// 生成の方針:
//   - 整数式は D をアキュムレータ、S スタックを退避先にする単純な方式。右辺が定数か DP 変数なら
//     `addd #imm` / `addd <v_X` のように直接オペランドにする。
//   - 非可換の二項演算 (- \ MOD 比較) は右辺を先に評価して積み、左辺を D に置いてから演算する。
//   - + - 単項 - の桁あふれは V フラグで検出して Overflow (エラー 6) にする。`*` は checkedMul のとき
//     int_smul16 (結果が 16 ビットに収まらなければ V=1) を呼んで同じく Overflow にする。
//   - 文字列式は X にディスクリプタのアドレスを置いて受け渡す。関数の結果と文字列定数は
//     WK_STRTMP の一時スロット (ライブラリが str_tmp_push で確保)。その文で一時を使ったら文の終わりに
//     str_tmp_reset を呼ぶ。文の途中で飛び出す分岐 (IF / WHILE / ON) の前にも呼ぶ (CC / D を保存して)。
//   - 分岐は飛び先が遠い可能性があるものはすべて長形式 (lbra / lbeq ...)。短形式は
//     直後の数命令を飛び越すときだけ。
//   - 生成 asm は lwasm と 7T-ASM の共通部分だけで書く (マクロ・条件アセンブル・高度な式は使わない)。
//   - 絶対アドレスは書かない。DP ワークは `<WK_x` / `<v_X`、BSS は `ldx <WK_BSS` + `off,x`。
//   - 文 (音・時間・グラフィックス・画面): 整数の引数は
//     D / X に置くか、書いた順に pshs d で積んで呼び、呼んだ後に leas で捨てる。省略は -1
//     (LINE の始点の省略は Y1 = $8000)。ON INTERVAL / ON TIME / ON KEY(n) GOSUB を使うプログラムは
//     行レベルの文 (IF の節の中は除く) の先頭で `tst <WK_EVENT` → `lbsr time_evpoll` (文の切れ目での割り込み)。

import { fail, type Pos } from '../errors.ts';
import type { AvWord, BinOp, DataItem, Expr, Line, PrintItem, Stmt, VarRef } from '../parser/ast.ts';
import { constRaw, constValue, isRealType, lineStmts, toInt16, typeSize, SNG_FUNCS, type Analyzed, type ArrayInfo, type FnDef, type ForInfo, type Scalar, type VarType } from '../types/typecheck.ts';
import * as SF from '../float/softfloat.ts';
import { fieldKindAt, parseNumField } from '../float/decimal.ts';

export interface CodegenOptions {
  /** WK_LINE に行番号を記録する (エラー表示用。要らない記録は最適化で省く) */
  lineTracking: boolean;
  /** 行番号・ラベル・物理行番号をコメントとして埋める */
  sourceComments: boolean;
  /** 生成 asm の先頭コメントに入れるソース名 */
  sourceName: string;
  /** `*` を int_smul16 (桁あふれを V で返す) で生成し Overflow を検出する。false なら int_mul16 (下位 16 ビットのみ) */
  checkedMul: boolean;
  /** 生成コードを縮める。false なら縮めない */
  optimize: boolean;
  /** 機種。fm77av なら prog_main の先頭で av_init を呼ぶ */
  target?: 'fm7' | 'fm77av';
}

export interface CodegenResult {
  asm: string;
  imports: string[];           // 使ったライブラリルーチン
  lineLabels: Map<number, string>;   // 行番号 → asm ラベル
  srcLines: SourceLineInfo[];  // 物理行ごとのラベル (.dbg.json)。ソースの順
}

/** 物理行の記録 (src/compiler/debuginfo.ts が .dbg.json の lines と labels を作る) */
export interface SourceLineInfo {
  srcLine: number;             // 物理行 (1 始まり)
  lineNo: number | null;
  label: string | null;        // `@名前` の名前 (asm は lb_名前)
  stmtLabel: string | null;    // 文を含む行の sl_<物理行>。REM だけの行・文の無い行は null
}

// エラー番号は ABI.inc の名前で書く
const ERR_OVERFLOW = 'ERR_OVERFLOW';
const ERR_SUBSCRIPT = 'ERR_SUBSCRIPT';
const ERR_ILLEGAL_FUNCTION_CALL = 'ERR_ILLFUNC';
const STRTMP_MAX = 16;                       // ABI.inc の STRTMP_MAX (一時スロット数)
const HEAP_DEFAULT = 2048;                   // 文字列ヒープの既定の大きさ

type CmpOp = '=' | '<>' | '<' | '>' | '<=' | '>=';
const CMP_OPS: readonly string[] = ['=', '<>', '<', '>', '<=', '>='];
/** 条件が真のときに飛ぶ長分岐 (l - r の符号付き比較) */
const BRANCH_TRUE: Record<CmpOp, string> = { '=': 'lbeq', '<>': 'lbne', '<': 'lblt', '>': 'lbgt', '<=': 'lble', '>=': 'lbge' };
const BRANCH_FALSE: Record<CmpOp, string> = { '=': 'lbne', '<>': 'lbeq', '<': 'lbge', '>': 'lble', '<=': 'lbgt', '>=': 'lblt' };
const BRANCH_TRUE_SHORT: Record<CmpOp, string> = { '=': 'beq', '<>': 'bne', '<': 'blt', '>': 'bgt', '<=': 'ble', '>=': 'bge' };
const BRANCH_FALSE_SHORT: Record<CmpOp, string> = { '=': 'bne', '<>': 'beq', '<': 'bge', '>': 'ble', '<=': 'bgt', '>=': 'blt' };
/** 比較の左右を入れ替えたときの演算子 (a < b ⇔ b > a) */
const CMP_MIRROR: Record<CmpOp, CmpOp> = { '=': '=', '<>': '<>', '<': '>', '>': '<', '<=': '>=', '>=': '<=' };

/** コードを出さない文 (文番号の記録も要らない) */
const NO_CODE_STMTS: readonly string[] = ['rem', 'deftype', 'dim', 'data'];

export class Codegen {
  private readonly a: Analyzed;
  private readonly opt: CodegenOptions;
  private readonly out: string[] = [];
  private readonly imports = new Set<string>();
  private readonly strings: { sym: string; bytes: number[] }[] = [];
  private readonly stringIndex = new Map<string, string>();
  private readonly lineLabels = new Map<number, string>();
  private readonly srcLines: SourceLineInfo[] = [];
  private labelSeq = 0;
  private needPrintLit = false;
  private needErrOverflow = false;
  private needErrSubscript = false;
  private needErrIfc = false;
  // 文字列の一時スロット。文 (または分岐の前) ごとに数え直す
  private tmpUsed = false;
  private tmpCount = 0;
  // 文の通し番号 (RESUME の再開表)。IF の節の中の文も番号を持つ
  private stmtSeq = 0;
  private readonly resumeSame: string[] = [];   // 番号 → RESUME の再開先 (行レベルの文の先頭)
  private topStmtLabel = '';                    // 生成中の行レベルの文のラベル
  private lineInProgress: number | null = null;        // 生成中の行の行番号
  // DEF FN: 展開中の定義 (間接の再帰の検出)
  private readonly expanding = new Set<FnDef>();
  // 定数の点の並びなど (fdb の表。定数領域)
  private readonly tables: { sym: string; words: number[]; note: string }[] = [];
  // 生成中の行の ELSE 節のラベル (IF.elseSeg の添字)
  private elseLabels: string[] = [];
  // 浮動小数: 定数の格納形 (k_n)、整数のあふれの昇格の S の退避 (BSS)、あふれの飛び先
  private readonly fconsts: { sym: string; bytes: number[] }[] = [];
  private readonly fconstIndex = new Map<string, string>();
  private extraBss = 0;
  private readonly extraBssSyms: { sym: string; off: number }[] = [];
  private ovTarget = 'rt_err_overflow';
  // 1 次元の配列の要素のアドレスを求める共通の下請け (配列ごと) と、使ったときだけ出す下請けの印
  private readonly arrayHelpers = new Map<string, ArrayInfo>();
  private needLocate2 = false;
  private needTmpLit = false;
  private needCatLit = false;
  private needScreen2 = false;

  constructor(analyzed: Analyzed, opt: CodegenOptions) {
    this.a = analyzed;
    this.opt = opt;
  }

  // ---- 出力の補助 ----
  private emit(op: string, operand = '', comment = ''): void {
    const body = operand ? `${op.padEnd(7)} ${operand}` : op;
    this.out.push(comment ? `                ${body.padEnd(31)} ; ${comment}` : `                ${body}`);
  }
  private label(name: string): void {
    this.out.push(name);
  }
  private comment(text: string): void {
    this.out.push(`; ${text}`);
  }
  private blank(): void {
    this.out.push('');
  }
  private newLabel(prefix: string): string {
    return `${prefix}${++this.labelSeq}`;
  }
  private use(routine: string): string {
    this.imports.add(routine);
    return routine;
  }
  private call(routine: string): void {
    this.emit('lbsr', this.use(routine));
  }

  // ---- 一時スロットの数え方 ----
  /** ライブラリが一時スロットを 1 つ使う (結果が「一時」のルーチン) */
  private noteTmp(pos: Pos): void {
    this.tmpUsed = true;
    this.tmpCount++;
    if (this.tmpCount > STRTMP_MAX) fail(`String Formula Too Complex (1 つの文で ${STRTMP_MAX} を超える文字列の途中結果)`, pos);
  }
  /** コンパイラ自身が一時スロットを確保する (X = スロット) */
  private pushTmp(pos: Pos): void {
    this.noteTmp(pos);
    this.call('str_tmp_push');
  }
  /** 一時を使っていたら解放する (文の終わり) */
  private resetTmp(): void {
    if (!this.tmpUsed) return;
    this.call('str_tmp_reset');
    this.tmpUsed = false;
    this.tmpCount = 0;
  }
  /** CC を保ったまま一時を解放する (条件分岐の前) */
  private resetTmpKeepCC(): void {
    if (!this.tmpUsed) return;
    this.emit('pshs', 'cc');
    this.resetTmp();
    this.emit('puls', 'cc');
  }
  /** D を保ったまま一時を解放する (ON 式 GOTO の前) */
  private resetTmpKeepD(): void {
    if (!this.tmpUsed) return;
    this.emit('pshs', 'd');
    this.resetTmp();
    this.emit('puls', 'd');
  }

  // ---- エラー名の表の後半 ----
  private usesNamesHiCache: boolean | null = null;
  /** ERROR 文の番号 (下位 8 ビット) が 50〜73 になり得るか。コンパイル時に決まらなければ真 */
  private errorMayBeHi(e: Expr): boolean {
    const c = this.argConst(e);
    if (c === null) return true;
    const n = c & 0xff;
    return n >= 50 && n <= 73;
  }
  /** プログラムに err_names_hi を呼ぶ ERROR 文があるか (ON ERROR GOTO 0 の生成を選ぶ) */
  private usesNamesHi(): boolean {
    if (this.usesNamesHiCache === null) {
      this.usesNamesHiCache = this.a.program.lines.some((line) =>
        lineStmts(line).some((st) => st.k === 'error' && this.errorMayBeHi(st.e)));
    }
    return this.usesNamesHiCache;
  }
  /**
   * ON ERROR GOTO 0。保留中のエラーが 50〜73 になり得るプログラムでは err_onerr_off と同じ処理を生成し、
   * 表示を err_names_hi に渡す (err_onerr_off → err_raise_at → err_raise と同じ記録と表示)
   */
  private genOnErrorOff(): void {
    if (!this.usesNamesHi()) { this.call('err_onerr_off'); return; }
    const skip = this.newLabel('oo');
    this.emit('clra');
    this.emit('clrb');
    this.emit('std', '<WK_ONERR', 'トラップ解除');
    this.emit('ldb', '<WK_ERRFLAG');
    this.emit('bitb', '#1');
    this.emit('beq', skip, 'エラー処理の中でなければ続ける');
    this.emit('ldx', '<WK_ERL', '保留中のエラーを発生行で表示して停止');
    this.emit('stx', '<WK_LINE');
    this.emit('lda', '<WK_ERR');
    this.call('err_names_hi');
    this.label(skip);
  }

  // ---- 入口 ----
  generate(): CodegenResult {
    this.header();
    this.prologue();
    for (const line of this.a.program.lines) this.genLine(line);
    // 最後の行の後に落ちたら END と同じ (ON ERROR GOTO を使うプログラムは err_end_check を通る)
    this.blank();
    this.comment('プログラムの終わり (END と同じ)');
    this.emit('lbra', this.use(this.a.needStmtS ? 'err_end_check' : 'core_end'));
    this.runtimeHelpers();
    this.dataArea();
    if (this.opt.optimize) this.peephole();
    return { asm: this.render(), imports: [...this.imports].sort(), lineLabels: this.lineLabels, srcLines: this.srcLines };
  }

  /**
   * 読み直しの省略。ラベル (物理行のラベル sl_ を除く) を挟まない隣り合う命令だけを見る:
   *   `std <v` → `ldd <v`: ldd を省く (D は同じ値、N・Z・V も同じ)
   *   `ldd`／`std` → `cmpd #0` → C を見ない分岐: cmpd を省く (N・Z は値で立ち、V は 0)
   *   `ldd <v` → `cmpd …` → 条件分岐 → `ldd <v` → `cmpd`／`addd`／`subd`: 2 つ目の ldd を省く (分岐で落ちた側も D は
   *   同じ値。続く命令が CC をすべて立て直す)
   */
  private peephole(): void {
    const parse = (line: string): { op: string; arg: string } | null => {
      if (!line.startsWith(' ')) return null;
      const body = line.replace(/;.*$/, '').trim();
      if (body === '') return null;
      const m = /^(\S+)\s*(.*)$/.exec(body);
      return m ? { op: (m[1] as string).toLowerCase(), arg: (m[2] as string).trim() } : null;
    };
    const noC = new Set(['beq', 'bne', 'blt', 'bge', 'bgt', 'ble', 'bmi', 'bpl', 'lbeq', 'lbne', 'lblt', 'lbge', 'lbgt', 'lble', 'lbmi', 'lbpl']);
    const condBr = new Set([...noC, 'bhi', 'bls', 'bhs', 'blo', 'bcc', 'bcs', 'bvc', 'bvs', 'lbhi', 'lbls', 'lbhs', 'lblo', 'lbcc', 'lbcs', 'lbvc', 'lbvs']);
    const out = this.out;
    const isInsn = (l: string): boolean => parse(l) !== null;
    // 物理行のラベル sl_ は飛び先にならないので数えない (付けても生成コードを変えない)
    const isLabel = (l: string): boolean => l !== '' && !l.startsWith(' ') && !l.startsWith(';') && !l.startsWith('sl_');
    /** i の次の命令の行番号 (ラベルに当たったら -1) */
    const nextInsn = (i: number): number => {
      for (let j = i + 1; j < out.length; j++) {
        const l = out[j] as string;
        if (isLabel(l)) return -1;
        if (isInsn(l)) return j;
      }
      return -1;
    };
    const drop = new Set<number>();
    for (let i = 0; i < out.length; i++) {
      if (drop.has(i)) continue;
      const a = parse(out[i] as string);
      if (!a) continue;
      const j = nextInsn(i);
      if (j < 0) continue;
      const b = parse(out[j] as string) as { op: string; arg: string };
      if (a.op === 'std' && a.arg.startsWith('<') && b.op === 'ldd' && b.arg === a.arg) { drop.add(j); continue; }
      if ((a.op === 'ldd' || a.op === 'std') && b.op === 'cmpd' && b.arg === '#0') {
        const k = nextInsn(j);
        const c = k < 0 ? null : parse(out[k] as string);
        if (c && noC.has(c.op)) { drop.add(j); continue; }
      }
      if (a.op === 'ldd' && a.arg.startsWith('<') && b.op === 'cmpd') {
        const k = nextInsn(j);
        const c = k < 0 ? null : parse(out[k] as string);
        const m = c && condBr.has(c.op) ? nextInsn(k) : -1;
        const d = m < 0 ? null : parse(out[m] as string);
        const n = m < 0 ? -1 : nextInsn(m);
        const e = n < 0 ? null : parse(out[n] as string);
        if (d && d.op === 'ldd' && d.arg === a.arg && e && (e.op === 'cmpd' || e.op === 'addd' || e.op === 'subd')) drop.add(m);
      }
    }
    if (drop.size === 0) return;
    const kept = out.filter((_, i) => !drop.has(i));
    out.length = 0;
    out.push(...kept);
  }

  private render(): string {
    // 先頭 (ヘッダ) に import を差し込む
    const head: string[] = [];
    head.push(`; ${this.opt.sourceName} — 7T-BASIC のコンパイラ 7tbc が生成した 6809 asm。手で編集しない`);
    head.push('; 位置独立。変数は DP と BSS に置く');
    head.push('');
    head.push('                include "ABI.inc"');
    head.push('');
    head.push('                section prog_main');
    head.push('                export  prog_main');
    head.push('                export  prog_bss_size');
    head.push('                export  prog_heap_size');
    for (const r of [...this.imports].sort()) head.push(`                import  ${r}`);
    head.push('');
    return [...head, ...this.out].join('\n') + '\n';
  }

  private header(): void {
    const scalars = [...this.a.scalars.values()];
    this.comment('数値変数の DP 割り当て');
    for (const s of scalars) {
      if (s.loc.kind === 'dp') this.out.push(`${s.sym.padEnd(15)} equ     WK_VAR+${s.loc.off}`);
    }
    const bssInts = scalars.filter((s) => s.loc.kind === 'bss' && s.type !== 'STR');
    if (bssInts.length > 0) {
      this.comment('DP にあふれた数値スカラ変数 (BSS 先頭からのオフセット)');
      for (const s of bssInts) this.out.push(`${s.sym.padEnd(15)} equ     ${s.loc.off}`);
    }
    const strs = scalars.filter((s) => s.type === 'STR');
    if (strs.length > 0) {
      this.comment('文字列スカラ変数のディスクリプタ [len:1][ptr:2] (BSS 先頭からのオフセット)');
      for (const s of strs) this.out.push(`${s.sym.padEnd(15)} equ     ${s.loc.off}`.padEnd(47) + ` ; ${s.name}`);
    }
    if (this.a.arrays.size > 0) {
      this.comment('配列 (BSS 先頭からのオフセット。ヘッダ [dims:1][size:2]... に要素が続く)');
      for (const ar of this.a.arrays.values()) {
        this.out.push(`${ar.sym.padEnd(15)} equ     ${ar.bssOff}`.padEnd(47) + ` ; ${ar.name}(${ar.sizes.map((n) => n - 1).join(',')}) 要素 ${ar.elemBytes} B`);
      }
    }
    const hidden: Scalar[] = [];
    for (const def of this.a.fnDefList) for (const p of def.params) hidden.push(p.hidden);
    const seen = new Set<string>();
    const fnVars = hidden.filter((h) => { if (seen.has(h.sym)) return false; seen.add(h.sym); return true; });
    if (fnVars.length > 0) {
      this.comment('DEF FN の仮引数 (隠し変数。BSS 先頭からのオフセット)');
      for (const h of fnVars) this.out.push(`${h.sym.padEnd(15)} equ     ${h.loc.off}`.padEnd(47) + ` ; ${h.name}`);
    }
    if (this.a.fnByKey.size > 0) {
      this.comment('DEF FN の印 (実行した定義の番号。0 は未定義。BSS 先頭からのオフセット)');
      for (const defs of this.a.fnByKey.values()) {
        const h = (defs[0] as FnDef).flag;
        this.out.push(`${h.sym.padEnd(15)} equ     ${h.loc.off}`.padEnd(47) + ` ; ${h.name}`);
      }
    }
    const forSlots = [...this.a.fors.values()].filter((f) => f.limOff !== null || f.stepOff !== null);
    if (forSlots.length > 0) {
      this.comment('FOR の終値・増分の置き場 (BSS 先頭からのオフセット)');
      for (const f of forSlots) {
        if (f.limOff !== null) this.out.push(`${`f${f.id}_lim`.padEnd(15)} equ     ${f.limOff}`);
        if (f.stepOff !== null) this.out.push(`${`f${f.id}_step`.padEnd(15)} equ     ${f.stepOff}`);
      }
    }
    this.blank();
  }

  private prologue(): void {
    this.label('prog_main');
    if (this.opt.target === 'fm77av') this.call('av_init');
    // 音・時間の群の初期化 (タイマー IRQ の掛け金と許可)
    if (this.a.usesSnd) this.call('snd_init');
    if (this.a.usesTime) this.call('time_init');
    if (this.a.dpSlotsUsed > 0) {
      // 未代入の変数は 0。BSS は core_entry がゼロにするが DP の変数域は触らないので消す
      this.comment('DP の数値変数域を 0 に');
      this.emit('ldx', '#WK_VAR');
      this.emit('ldb', `#${this.a.dpSlotsUsed * 2}`);
      this.label('pz_loop');
      this.emit('clr', ',x+');
      this.emit('decb');
      this.emit('bne', 'pz_loop');
    }
    if (this.a.arrays.size > 0) {
      this.comment('配列ヘッダの初期化 (BSS は core_entry がゼロ初期化済み)');
      this.emit('ldx', '<WK_BSS');
      for (const ar of this.a.arrays.values()) {
        this.emit('lda', `#${ar.sizes.length}`);
        this.emit('sta', `${ar.sym},x`);
        for (let d = 0; d < ar.sizes.length; d++) {
          this.emit('ldd', `#${ar.sizes[d]}`);
          this.emit('std', `${ar.sym}+${1 + 2 * d},x`);
        }
      }
    }
    if (this.a.hasData) {
      this.emit('leax', 'prog_data,pcr', 'READ の読み出し位置を DATA ストリームの先頭に');
      this.emit('stx', '<WK_DATAPTR');
    }
  }

  // ---- 行 ----
  private genLine(line: Line): void {
    this.blank();
    if (this.opt.sourceComments) this.comment(`${line.lineNo ?? ''} ${line.label ? '@' + line.label + ':' : ''}`.trim() + ' ' + line.pos.line + ' 行目');
    // 物理行のラベル (デバッガのブレークポイント。ラベルだけなので機械語は変わらない)
    const hasStmt = [...line.stmts, ...line.elseSegs.flat()].some((s) => s.k !== 'rem');
    const stmtLabel = hasStmt ? `sl_${line.pos.line}` : null;
    this.srcLines.push({ srcLine: line.pos.line, lineNo: line.lineNo, label: line.label, stmtLabel });
    if (stmtLabel !== null) this.label(stmtLabel);
    if (line.lineNo !== null) {
      const lab = `l_${line.lineNo}`;
      this.lineLabels.set(line.lineNo, lab);
      this.label(lab);
    }
    if (line.label !== null) this.label(`lb_${line.label}`);
    // ON ERROR GOTO の飛び先: エラーが起きた文の途中結果 (一時スロット) を捨ててから始める
    const isErrTarget = (line.lineNo !== null && this.a.onErrorTargets.has(String(line.lineNo)))
      || (line.label !== null && this.a.onErrorTargets.has('@' + line.label));
    if (isErrTarget && this.a.usesStrings) this.call('str_tmp_reset');
    const executable = [...line.stmts, ...line.elseSegs.flat()].some((s) => !NO_CODE_STMTS.includes(s.k));
    const elseId = line.elseSegs.length > 0 ? ++this.labelSeq : 0;
    this.elseLabels = line.elseSegs.map((_, k) => `el${elseId}_${k}`);
    this.lineInProgress = line.lineNo;
    // 誤りを起こさない文だけの行は WK_LINE を書かない (読むのは err_raise だけ)
    const track = this.opt.lineTracking && !(this.opt.optimize && this.lineCannotError(line));
    let first = true;
    for (const s of line.stmts) {
      const noCode = NO_CODE_STMTS.includes(s.k);
      // 文の切れ目での割り込み: 割込みルーチンが WK_LINE・WK_STMTS を書き換えるので、
      // 文の記録より前に置き、行番号は各文で記録し直す
      if (!noCode && this.a.needEventPoll) this.emitEventPoll();
      // 行レベルの文の先頭: 文番号のラベル → 行番号 → S → 文番号
      const n = !noCode && this.a.needStmtIndex ? this.beginStmtRecord(null) : -1;
      // 行番号の記録: 行の先頭。RESUME を使うプログラムは 2 つ目以降の文にも置く (戻ったとき行番号を戻すため)
      if (track && line.lineNo !== null && executable && (first || n >= 0 || (!noCode && this.a.needEventPoll))) this.emitLineNo(line.lineNo);
      first = false;
      if (!noCode) this.emitStmtRecord(n);
      this.genStmt(s);
      if (n >= 0) this.label(`stn_${n}`);
    }
    // ELSE 節 (7T-BASIC 3.1 と同じく、実行が ELSE に達したら行の終わりへ。偽の IF は IF より後ろで最初の ELSE の節へ)
    if (line.elseSegs.length > 0) {
      const end = `el${elseId}_end`;
      line.elseSegs.forEach((seg, k) => {
        this.emit('lbra', end, 'ELSE に達したら行の終わりへ');
        this.label(this.elseLabels[k] as string);
        for (const s of seg) this.genNestedStmt(s);
      });
      this.label(end);
    }
    this.elseLabels = [];
    this.lineInProgress = null;
  }

  /**
   * 行のどの文も実行時の誤りを起こさないか (WK_LINE の記録を省けるか)。ON ERROR・RESUME・割り込みを使うプログラムでは
   * 常に偽 (RESUME・割り込みでは行番号を文ごとに、ON ERROR だけなら行の先頭で必ず記録する)
   */
  private lineCannotError(line: Line): boolean {
    if (this.a.needStmtIndex || this.a.needStmtS || this.a.needEventPoll) return false;
    return [...line.stmts, ...line.elseSegs.flat()].every((st) => this.stmtCannotError(st));
  }
  private stmtCannotError(st: Stmt): boolean {
    switch (st.k) {
      case 'goto': case 'gosub': return !st.junk;
      case 'rem': case 'deftype': case 'dim': case 'data':
      case 'end': case 'stop':
        return true;
      case 'return': return st.target === null;
      case 'let': {
        if (st.target.args) return false;
        const tt = this.scalarOf(st.target).type;
        if (tt === 'INT') return this.pureIntExpr(st.e);
        return tt === 'STR' && st.e.k === 'str';       // 文字列の定数は str_lit (ヒープを使わない)
      }
      case 'if':
        return (this.pureIntExpr(st.cond) || this.pureCond(st.cond)) && st.then.every((t) => this.stmtCannotError(t));
      default:
        return false;
    }
  }
  /** 誤りも副作用も起こさない整数の式 (定数、スカラ整数変数、その論理演算と純粋な比較) */
  private pureIntExpr(e: Expr): boolean {
    if (this.typeOfE(e) !== 'INT') return false;
    if (constValue(e) !== null) return true;
    switch (e.k) {
      case 'var': return e.ref.args === null;
      case 'not': return this.pureIntExpr(e.e);
      case 'bin':
        if (CMP_OPS.includes(e.op)) return this.pureOperand(e.l) && this.pureOperand(e.r);
        if (e.op === 'AND' || e.op === 'OR' || e.op === 'XOR' || e.op === 'EQV' || e.op === 'IMP') return this.pureIntExpr(e.l) && this.pureIntExpr(e.r);
        return false;
      default: return false;
    }
  }

  /** 保留中の割り込みがあれば割込みルーチンへ GOSUB する */
  private emitEventPoll(): void {
    const skip = this.newLabel('ev');
    this.emit('tst', '<WK_EVENT', '割り込みの保留 (文の切れ目)');
    this.emit('beq', skip);
    this.call('time_evpoll');
    this.label(skip);
  }

  private emitLineNo(lineNo: number): void {
    this.emit('ldd', `#${lineNo}`);
    this.emit('std', '<WK_LINE', '実行中の行番号 (err_raise が使う)');
  }

  /**
   * 文の記録: `sts <WK_STMTS` (ON ERROR GOTO を使うとき) と文番号 (RESUME を使うとき)。
   * エラー処理の中 (WK_ERRFLAG bit0) では更新しない: 処理ルーチン自身の文が上書きすると
   * RESUME の戻り先と巻き戻す S が失われるため (処理中のエラーは捕捉されない)
   */
  private emitStmtRecord(n: number): void {
    if (!this.a.needStmtS && n < 0) return;
    const skip = this.newLabel('sk');
    this.emit('tst', '<WK_ERRFLAG', 'エラー処理の中は記録を保つ');
    this.emit('bne', skip);
    if (this.a.needStmtS) this.emit('sts', '<WK_STMTS', '文の先頭の S (err_raise が巻き戻す)');
    if (n >= 0) {
      this.emit('ldd', `#${n}`);
      this.emit('std', '<WK_STMT', '文の通し番号 (RESUME の再開表)');
    }
    this.label(skip);
  }

  /**
   * 文番号の記録の始まり: ラベル st_n を置き、RESUME の再開先 (行レベルの文の先頭) を表に登録する。
   * top が null なら行レベルの文 (自分が再開先)、そうでなければ IF の節の中の文 (親の先頭が再開先)
   */
  private beginStmtRecord(top: string | null): number {
    const n = this.stmtSeq++;
    const lab = `st_${n}`;
    this.label(lab);
    if (top === null) this.topStmtLabel = lab;
    this.resumeSame.push(top ?? lab);
    return n;
  }

  /** IF の節の中の文: 文番号は持つ (RESUME NEXT は次の文へ)、RESUME は親の IF の先頭へ */
  private genNestedStmt(s: Stmt): void {
    const n = !NO_CODE_STMTS.includes(s.k) && this.a.needStmtIndex ? this.beginStmtRecord(this.topStmtLabel) : -1;
    if (n >= 0) {
      if (this.opt.lineTracking && this.lineInProgress !== null) this.emitLineNo(this.lineInProgress);
      this.emitStmtRecord(n);
    }
    this.genStmt(s);
    if (n >= 0) this.label(`stn_${n}`);
  }

  // ---- 文 ----
  private genStmt(s: Stmt): void {
    this.genStmtBody(s);
    this.resetTmp();
  }

  private genStmtBody(s: Stmt): void {
    switch (s.k) {
      case 'rem':
      case 'deftype':
      case 'dim':
      case 'data':
        return;
      case 'deffn': {
        // 実行した定義の番号を印に置く。定義済みなら Duplicate Definition で、前の定義が残る
        const def = this.a.fnStmts.get(s) as FnDef;
        const ok = `fnd${++this.labelSeq}`;
        this.emit('ldx', '<WK_BSS');
        this.emit('tst', `${def.flag.sym},x`);
        this.emit('beq', ok);
        this.emit('lda', '#ERR_DUPDEF');
        this.call('err_raise');
        this.label(ok);
        this.emit('lda', `#${def.index}`);
        this.emit('sta', `${def.flag.sym},x`);
        return;
      }
      case 'let': return this.genLet(s.target, s.e);
      case 'print':
        if (s.using) this.genPrintUsing(s.using, s.items); else this.genPrint(s.items);
        if (s.quote) { this.emit('lda', '#ERR_SYNTAX', "PRINT の後の '"); this.call('err_raise'); }
        return;
      case 'input': return this.genInput(s.prompt, s.promptSep, s.vars);
      case 'lineinput':
        if (s.prompt !== null) this.genPrintLit(s.prompt);
        this.genVarAddr(s.v);
        this.call('str_line_input');
        return;
      case 'if': return this.genIf(s.cond, s.then, s.elseSeg === null ? null : this.elseLabels[s.elseSeg] as string);
      case 'goto':
      case 'gosub':
        if (s.junk && !this.a.targets.has(s.target)) { this.emit('lda', '#ERR_LINE'); this.call('err_raise'); return; }
        this.emit(s.k === 'goto' ? 'lbra' : 'lbsr', this.targetLabel(s.target, s.pos));
        // RETURN で戻ると余分な字句を読んで誤りになる
        if (s.junk && s.k === 'gosub') this.genNestedStmt({ k: 'rterr', err: 'ERR_SYNTAX', what: 'GOSUB の後の余分な字句', pos: s.pos });
        return;
      case 'return':
        if (s.target === null) { this.emit('rts'); return; }
        // RETURN 行番号: 戻り先の枠を捨てて指定の行へ (割込みルーチンの枠なら実行中も落とす)
        this.emit('leax', `${this.targetLabel(s.target, s.pos)},pcr`);
        this.call('time_retline');
        return;
      case 'for': return this.genFor(s);
      case 'next': return this.genNext(s);
      case 'on':
        // 余分な字句のある形で飛び先の行が無いときは、並びを読めないものとして Syntax Error
        if (!s.junk || s.targets.every((t) => this.a.targets.has(t))) this.genOn(s.e, s.kind, s.targets, s.pos);
        if (s.junk) { this.emit('lda', '#ERR_SYNTAX', '飛び先の並びの後の余分な字句'); this.call('err_raise'); }
        return;
      case 'onerror':
        if (s.target === null) { this.genOnErrorOff(); return; }
        this.emit('leax', `${this.targetLabel(s.target, s.pos)},pcr`);
        this.call('err_onerr_set');
        return;
      case 'error':
        this.genExpr(s.e);
        this.emit('tfr', 'b,a', 'エラー番号');
        this.call(this.errorMayBeHi(s.e) ? 'err_names_hi' : 'err_raise');
        return;
      case 'resume': return this.genResume(s);
      case 'read': return this.genRead(s.vars);
      case 'restore':
        if (s.target === null) this.emit('leax', 'prog_data,pcr');
        else this.emit('leax', `${dataLabel(s.target)},pcr`);
        this.call('data_restore');
        return;
      case 'midset': return this.genMidSet(s);
      case 'swap': return this.genSwap(s.a, s.b);
      case 'end':
      case 'stop':
        this.emit('lbra', this.use('core_end'));
        return;
      case 'cls':
        this.call('con_cls');
        return;
      case 'while': {
        // WHILE 〜 WEND: 入口で判定し、偽なら本体を実行しない
        const w = this.a.whiles.get(s);
        if (!w) throw new Error('WHILE の情報がありません');
        this.label(`w${w.id}_top`);
        const kc = this.constCond(s.cond, []);
        if (kc === false) this.emit('lbra', `w${w.id}_end`);
        else if (kc === null) this.genCondJump(s.cond, false, `w${w.id}_end`);
        return;
      }
      case 'wend': {
        const w = this.a.wends.get(s);
        if (!w) throw new Error('WEND の情報がありません');
        this.emit('lbra', `w${w.id}_top`);
        this.label(`w${w.id}_end`);
        return;
      }
      case 'clear': {
        // CLEAR [n][,m]。誤りの判定を先に済ませ、誤りなら何も消さない。
        // FOR・GOSUB・WHILE の入れ子、READ の読み位置、ERR・ERL は消さない
        const strs = this.a.usesStrings;
        if (s.size || s.top) {
          const cn = s.size ? this.argConst(s.size) : null;
          if (cn !== null && (cn < -32768 || cn > 32767)) { this.emit('lda', '#ERR_OVERFLOW'); this.emit('lbra', this.use('err_raise')); return; }
          if (cn !== null && cn < 0) { this.jumpIfc('lbra'); return; }
          if (s.size) {
            this.genIntArg(s.size);
            if (cn === null) { this.emit('tsta'); this.jumpIfc('lbmi'); }
            this.emit('pshs', 'd', '文字領域の大きさ');
          }
          if (s.top) {
            const cm = this.argConst(s.top);
            if (cm !== null) {
              if (cm < -65535 || cm > 65535) { this.jumpIfc('lbra'); return; }
              this.loadImm(cm & 0xFFFF);
            } else if (this.isReal(s.top)) {
              this.genReal(s.top);
              this.call('float_cu16');
            } else this.genExpr(s.top);
          } else this.loadImm(0x7FFF);
          const bad = this.newLabel('cm');
          const ok = `${bad}_ok`;
          this.emit('cmpd', '#$8000', '上限のアドレスは $8000 より下');
          this.emit('bhs', bad);
          if (s.size) this.emit('subd', ',s', '上限 − 文字領域');
          this.emit('cmpd', '#$0800');
          this.emit('blt', bad);
          if (s.size && cn === null && strs) {
            this.emit('ldd', ',s');
            this.emit('cmpd', 'prog_heap_size,pcr', '取っておいたヒープに収まる');
            this.emit('bls', ok);
          } else this.emit('bra', ok);
          this.label(bad);
          this.emit('lda', '#ERR_MEMORY');
          this.emit('lbra', this.use('err_raise'));
          this.label(ok);
          if (s.size) {
            this.emit('puls', 'd');
            if (strs) { this.emit('addd', '<WK_HEAP'); this.emit('std', '<WK_HEAPEND'); }
          }
        } else if (s.bare && strs) {
          this.loadImm(HEAP_DEFAULT);
          this.emit('addd', '<WK_HEAP', '引数の無い CLEAR は文字領域を既定に戻す');
          this.emit('std', '<WK_HEAPEND');
        }
        if (strs) {
          this.emit('ldx', '<WK_HEAP', '文字列をすべて手放す');
          this.emit('stx', '<WK_HEAPTOP');
          this.emit('clr', '<WK_STRSP');
        }
        if (this.a.dpSlotsUsed > 0) {
          const l = this.newLabel('cz');
          this.emit('ldx', '#WK_VAR');
          this.emit('ldb', `#${this.a.dpSlotsUsed * 2}`);
          this.label(l);
          this.emit('clr', ',x+');
          this.emit('decb');
          this.emit('bne', l);
        }
        // BSS は配列のヘッダと FOR の終値・増分を残して 0 にする (7T-BASIC 3.1 の FOR の入れ子は CLEAR の後も生きている)
        const keep: [number, number][] = [];
        for (const ar of this.a.arrays.values()) keep.push([ar.bssOff, ar.bssOff + ar.headerBytes]);
        for (const f of this.a.fors.values()) {
          const n = f.v.type === 'INT' ? 2 : f.v.type === 'DBL' ? 8 : 4;
          if (f.limOff !== null) keep.push([f.limOff, f.limOff + n]);
          if (f.stepOff !== null) keep.push([f.stepOff, f.stepOff + n]);
        }
        keep.sort((p, q) => p[0] - q[0]);
        let at = 0;
        for (const [from, to] of [...keep, [this.a.bssSize, this.a.bssSize] as [number, number]]) {
          if (from > at) {
            const l = this.newLabel('cz');
            this.emit('ldx', '<WK_BSS');
            if (at > 0) this.emit('leax', `${at},x`);
            this.emit('ldd', `#${from - at}`);
            this.label(l);
            this.emit('clr', ',x+');
            this.emit('subd', '#1');
            this.emit('bne', l);
          }
          at = Math.max(at, to);
        }
        this.emit('clra', '', 'ON ERROR GOTO とエラー処理の中の印を消す');
        this.emit('clrb');
        this.emit('std', '<WK_ONERR');
        this.emit('clr', '<WK_ERRFLAG');
        return;
      }
      case 'randomize': {
        // RANDOMIZE [n]。n を省くと種を問い合わせる (INPUT と同じ打ち直し)
        if (s.e) { this.genExpr(s.e); this.call('float_randomize'); return; }
        const top = this.newLabel('rz');
        this.label(top);
        this.genPrintLit('Random Number Seed (-32768 to 32767)? ');
        this.call('key_input_line');
        this.call('int_parse_field');
        const ok = `${top}_ok`;
        this.emit('beq', ok);
        this.emit('tsta');
        this.emit('beq', `${top}_redo`);
        this.call('err_raise');
        this.label(`${top}_redo`);
        this.call('err_redo');
        this.emit('lbra', top);
        this.label(ok);
        this.call('float_randomize');
        return;
      }
      case 'rterr':
        // 7T-BASIC 3.1 が実行時に誤りとする綴り。その文を実行したときに同じ番号の誤り
        this.emit('lda', `#${s.err}`, `${s.what}`);
        this.call('err_raise');
        return;
      case 'beep':
      case 'sound':
      case 'play':
      case 'timeset':
      case 'dateset':
      case 'alarm':
      case 'interval':
      case 'evctl':
      case 'onevent':
      case 'locate':
      case 'width':
      case 'console':
      case 'color':
      case 'palette':
      case 'av':
      case 'screen':
      case 'keydef':
      case 'keylist':
      case 'poke':
      case 'pset':
      case 'line':
      case 'connect':
      case 'circle':
      case 'paint':
      case 'symbol':
      case 'gcursor':
      case 'getat':
      case 'putat':
        this.genN3Stmt(s);
        return;
      default: {
        const never: never = s;
        throw new Error(`unknown stmt ${String(never)}`);
      }
    }
  }

  private targetLabel(target: string, pos: Pos): string {
    const lab = this.a.targets.get(target);
    if (!lab) fail(`Undefined Line Number (${target})`, pos);
    return lab;
  }

  private isStr(e: Expr): boolean {
    return this.a.exprTypes.get(e) === 'STR';
  }
  private scalarOf(ref: VarRef): Scalar {
    const s = this.a.refScalar.get(ref);
    if (!s) throw new Error(`変数 ${ref.name}${ref.suffix} が解決されていません`);
    return s;
  }
  private arrayOf(ref: VarRef): ArrayInfo {
    const a = this.a.refArray.get(ref);
    if (!a) throw new Error(`配列 ${ref.name}${ref.suffix} が解決されていません`);
    return a;
  }

  private genLet(target: VarRef, e: Expr): void {
    if (this.isStr(e)) {
      // 文字列の代入: 定数は str_lit で共有、それ以外は str_assign
      if (e.k === 'str') {
        this.genVarAddr(target);
        this.emit('tfr', 'x,y');
        this.emit('leax', `${this.internString(e.value)},pcr`);
        this.call('str_lit');
        return;
      }
      this.genStrExpr(e);
      if (target.args && this.constElemRef(target) === null) {
        this.emit('pshs', 'x');
        this.genArrayAddr(this.arrayOf(target), target.args);
        this.emit('puls', 'y');
      } else if (target.args) {
        this.emit('tfr', 'x,y');
        this.genArrayAddr(this.arrayOf(target), target.args);   // 定数の添字: X だけを書く
      } else {
        this.emit('tfr', 'x,y');
        this.genVarAddr(target);
      }
      this.call('str_assign');
      return;
    }
    const tt = target.args ? this.arrayOf(target).type : this.scalarOf(target).type;
    if (isRealType(tt)) {
      // 実数の変数へ: 右辺を評価して格納する (倍精度の右辺を単精度の変数へ入れるときは float_sts が丸める)
      this.genRealAs(e, tt === 'DBL' ? 'DBL' : (this.typeOfE(e) === 'DBL' ? 'DBL' : 'SNG'));
      this.genStoreFac(target);
      return;
    }
    if (target.args) {
      const ar = this.arrayOf(target);
      this.genExpr(e);
      const ce = this.constElemRef(target);
      if (ce !== null) { this.emit('ldx', '<WK_BSS'); this.emit('std', `${ce},x`); return; }
      this.emit('pshs', 'd');
      this.genArrayAddr(ar, target.args);
      this.emit('puls', 'd');
      this.emit('std', ',x');
    } else {
      const sc = this.scalarOf(target);
      this.genExpr(e);
      this.storeScalar(sc);
    }
  }

  private storeScalar(sc: Scalar): void {
    if (sc.loc.kind === 'dp') this.emit('std', `<${sc.sym}`);
    else { this.emit('ldx', '<WK_BSS'); this.emit('std', `${sc.sym},x`); }
  }
  private loadScalar(sc: Scalar): void {
    if (sc.loc.kind === 'dp') this.emit('ldd', `<${sc.sym}`);
    else { this.emit('ldx', '<WK_BSS'); this.emit('ldd', `${sc.sym},x`); }
  }

  /** 変数 (スカラまたは配列要素) のアドレスを X に求める。文字列ならディスクリプタのアドレス。D を壊す */
  private genVarAddr(ref: VarRef): void {
    if (ref.args) {
      this.genArrayAddr(this.arrayOf(ref), ref.args);
      return;
    }
    const sc = this.scalarOf(ref);
    if (sc.loc.kind === 'dp') throw new Error(`DP 変数 ${sc.name} のアドレスは取らない (値で扱う)`);
    this.emit('ldx', '<WK_BSS');
    this.emit('leax', `${sc.sym},x`);
  }

  /** 整数変数 (スカラまたは配列要素) へ D を格納する。配列は D を退避して添字を計算する */
  private genIntStore(ref: VarRef): void {
    const ce = this.constElemRef(ref);
    if (ce !== null) { this.emit('ldx', '<WK_BSS'); this.emit('std', `${ce},x`); return; }
    if (ref.args) {
      this.emit('pshs', 'd');
      this.genArrayAddr(this.arrayOf(ref), ref.args);
      this.emit('puls', 'd');
      this.emit('std', ',x');
    } else {
      this.storeScalar(this.scalarOf(ref));
    }
  }

  /**
   * 添字がすべて整数の定数なら要素の BSS 先頭からのオフセットの式 (範囲外は 'oob')。そうでなければ null。
   * --no-opt では常に null
   */
  private constElem(ar: ArrayInfo, args: Expr[]): string | 'oob' | null {
    if (!this.opt.optimize) return null;
    const cs = args.map((a) => (this.typeOfE(a) === 'INT' ? constValue(a) : null));
    if (cs.some((c) => c === null)) return null;
    for (let d = 0; d < cs.length; d++) {
      const c = cs[d] as number;
      if (c < 0 || c >= (ar.sizes[d] as number)) return 'oob';
    }
    const idx = cs.length === 1 ? (cs[0] as number) : (cs[0] as number) * (ar.sizes[1] as number) + (cs[1] as number);
    return `${ar.sym}+${ar.headerBytes + idx * ar.elemBytes}`;
  }
  /** 配列要素の参照が定数の添字 (範囲内) ならそのオフセットの式 */
  private constElemRef(ref: VarRef): string | null {
    if (!ref.args) return null;
    const ce = this.constElem(this.arrayOf(ref), ref.args);
    return ce === 'oob' ? null : ce;
  }

  /** 配列要素のアドレスを X に求める (添字の範囲検査付き)。D を壊す */
  private genArrayAddr(ar: ArrayInfo, args: Expr[]): void {
    this.needErrSubscript = true;
    const ce = this.constElem(ar, args);
    if (ce === 'oob') { this.emit('lbra', 'rt_err_subscript', '定数の添字が範囲外'); return; }
    if (ce !== null) {
      this.emit('ldx', '<WK_BSS');
      this.emit('leax', `${ce},x`, '定数の添字');
      return;
    }
    const n = ar.sizes.length;
    if (n === 1 && this.opt.optimize) {
      // 添字の検査とアドレスの計算は配列ごとの下請けで (rt_ax_<配列>。runtimeHelpers が置く)
      this.genExpr(args[0] as Expr);
      this.arrayHelpers.set(ar.sym, ar);
      this.emit('lbsr', `rt_ax_${ar.sym}`, `${ar.name}() の要素のアドレス`);
      return;
    }
    if (n === 1) {
      this.genExpr(args[0] as Expr);
      this.emit('cmpd', `#${ar.sizes[0]}`);
      this.emit('lbhs', 'rt_err_subscript');
    } else {
      // idx = i * size2 + j
      this.genExpr(args[0] as Expr);
      this.emit('cmpd', `#${ar.sizes[0]}`);
      this.emit('lbhs', 'rt_err_subscript');
      this.emit('ldx', `#${ar.sizes[1]}`);
      this.call('int_mul16');
      this.emit('pshs', 'd');
      this.genExpr(args[1] as Expr);
      this.emit('cmpd', `#${ar.sizes[1]}`);
      this.emit('lbhs', 'rt_err_subscript');
      this.emit('addd', ',s++');
    }
    this.genElemAddr(ar);
  }

  /** D = 要素の通し番号 → X = 要素のアドレス */
  private genElemAddr(ar: ArrayInfo): void {
    if (ar.elemBytes === 3) {
      this.emit('pshs', 'd');
      this.emit('lslb');
      this.emit('rola');
      this.emit('addd', ',s++', '要素 3 バイト (ディスクリプタ)');
    } else if (ar.elemBytes === 4 || ar.elemBytes === 8) {
      const n = ar.elemBytes === 4 ? 2 : 3;
      for (let i = 0; i < n; i++) { this.emit('lslb'); this.emit('rola'); }
      this.comment(`要素 ${ar.elemBytes} バイト (${ar.elemBytes === 4 ? '単' : '倍'}精度)`);
    } else {
      this.emit('lslb');
      this.emit('rola', '', '要素 2 バイト');
    }
    this.emit('addd', `#${ar.sym}+${ar.headerBytes}`);
    this.emit('ldx', '<WK_BSS');
    this.emit('leax', 'd,x');
  }

  // ---- PRINT ----
  private genPrint(items: PrintItem[]): void {
    let last: PrintItem['k'] | null = null;
    for (const it of items) {
      switch (it.k) {
        case 'expr':
          if (it.e.k === 'str') {
            this.genPrintLit(it.e.value);
          } else if (this.isStr(it.e)) {
            this.genStrExpr(it.e);
            this.call('con_print');
          } else if (this.isValCall(it.e)) {
            // VAL の値は読んだ綴りの精度で表示する
            this.genValRaw(it.e);
            this.emit('tfr', 'a,b', '0 単精度 / 1 倍精度');
            this.call('con_print_num');
          } else if (this.isReal(it.e) || this.intMayOverflow(it.e)) {
            this.genReal(it.e);
            this.emit('ldb', `#${this.typeOfE(it.e) === 'DBL' ? 1 : 0}`, '0 単精度 / 1 倍精度');
            this.call('con_print_num');
          } else {
            this.genExpr(it.e);
            this.call('con_print_int');
          }
          break;
        case 'tab': {
          // con_print_tab の B は 8 ビット。n が 255 を超え得るときは n MOD 40 (画面幅) を渡す
          // (con_print_tab 自身も 40 で割った余りにするので結果は同じ)
          this.genExpr(it.e);
          const c = constValue(it.e);
          if (c === null || c > 255) {
            const ok = this.newLabel('tab');
            this.emit('cmpd', '#255');
            this.emit('bls', ok);
            this.emit('ldx', '#40');
            this.call('int_udiv16');
            this.emit('tfr', 'x,d', '余り');
            this.label(ok);
          }
          this.call('con_print_tab');
          break;
        }
        case 'spc':
          this.genExpr(it.e);
          this.call('con_print_spc');
          break;
        case 'zone':
          this.call('con_print_zone');
          break;
        case 'semi':
          break;
        default: {
          const never: never = it;
          throw new Error(`unknown item ${String(never)}`);
        }
      }
      last = it.k;
    }
    if (last !== 'semi' && last !== 'zone') this.call('con_newline');
  }

  /** PRINT USING: 文字列欄・整数欄・実数の数値欄 */
  private genPrintUsing(fmt: Expr, items: PrintItem[]): void {
    // 書式が定数で数値欄がすべて整数だけで閉じるなら整数の項目は con_using_i16
    const intRoutine = this.opt.optimize && fmt.k === 'str' && usingIntOnly(fmt.value) ? 'con_using_i16' : 'con_using_int';
    this.genStrExpr(fmt);
    this.call('con_using_begin');
    let last: PrintItem['k'] | null = null;
    for (const it of items) {
      if (it.k === 'expr') {
        if (this.isStr(it.e)) { this.genStrExpr(it.e); this.call('con_using_str'); }
        else if (this.isReal(it.e) || this.intMayOverflow(it.e)) {
          // 実数の数値欄 (con_using_num。B = 1 単精度 / 2 倍精度)
          this.genReal(it.e);
          this.emit('ldb', `#${this.typeOfE(it.e) === 'DBL' ? 2 : 1}`);
          this.call('con_using_num');
        }
        else { this.genExpr(it.e); this.call(intRoutine); }
      }
      last = it.k;
    }
    this.emit('ldb', `#${last === 'semi' || last === 'zone' ? 1 : 0}`, '0 = 改行する');
    this.call('con_using_end');
  }

  private genPrintLit(text: string): void {
    if (text.length === 0) return;
    const sym = this.internString(text);
    this.needPrintLit = true;
    this.emit('leax', `${sym},pcr`);
    this.emit('lbsr', 'rt_print_lit');
  }

  private internString(text: string): string {
    const bytes = encodeString(text);
    const key = bytes.join(',');
    const found = this.stringIndex.get(key);
    if (found) return found;
    const sym = `s_${this.strings.length + 1}`;
    this.strings.push({ sym, bytes });
    this.stringIndex.set(key, sym);
    return sym;
  }

  // ---- INPUT ----
  private genInput(prompt: string | null, promptSep: ';' | ',' | null, vars: VarRef[]): void {
    const id = ++this.labelSeq;
    const top = `in${id}`;
    const done = `in${id}_done`;
    const retryLabel = `in${id}_redo`;
    const isStrVar = (v: VarRef): boolean => (v.args ? this.arrayOf(v).type : this.scalarOf(v).type) === 'STR';
    const anyStr = vars.some(isStrVar);
    this.label(top);
    // プロンプト: 省略 → "? "、`;` → プロンプト + "? "、`,` → プロンプトのみ
    let text = prompt ?? '';
    if (promptSep !== ',') text += '? ';
    this.genPrintLit(text);
    this.call('key_input_line');
    // 項目をすべて読んでから格納する (Redo のときは変数を書き換えない)。
    // int_parse_field / num_parse_field / str_parse_field: 成功 Z=1 (C=1 項目が続く / C=0 終わり)、失敗 Z=0 (A=0 形式の誤り / A=エラー番号)
    // 文字列の項目は一時スロット (str_tmp_push) に切り出し、スロットのアドレスを先に積む
    const last = vars.length - 1;
    const stacked: number[] = [];       // 項目 i の読み取りに失敗したときにスタックに積まれているバイト数
    const typeOfVar = (v: VarRef): VarType => (v.args ? this.arrayOf(v).type : this.scalarOf(v).type);
    let bytes = 0;
    vars.forEach((v, i) => {
      const vt = typeOfVar(v);
      if (vt === 'STR') {
        this.emit('pshs', 'x', '読取り位置');
        this.pushTmp(v.pos);
        this.emit('tfr', 'x,y');
        this.emit('puls', 'x');
        this.emit('pshs', 'y', '置き先の一時スロット');
        stacked.push(bytes + 2);
        this.call('str_parse_field');
      } else {
        stacked.push(bytes);
        this.call(isRealType(vt) ? 'num_parse_field' : 'int_parse_field');
      }
      this.emit('lbne', `${top}_fail_${i}`);
      this.emit(i === last ? 'lbcs' : 'lbcc', `${retryLabel}_${i}`, i === last ? '項目が多い' : '項目が足りない');
      if (vt === 'INT') this.emit('pshs', 'd');
      else if (isRealType(vt)) {
        // FAC を変数の精度で積む (読取り位置 X は Y に退避。float_st? は X, Y を保存)
        this.emit('tfr', 'x,y');
        this.pushFac(vt);
        this.emit('tfr', 'y,x');
      }
      bytes += typeSize(vt === 'STR' ? 'INT' : vt);
    });
    for (let i = vars.length - 1; i >= 0; i--) {
      const v = vars[i] as VarRef;
      if (isStrVar(v)) {
        this.emit('puls', 'y');
        if (v.args) {
          this.emit('pshs', 'y');
          this.genArrayAddr(this.arrayOf(v), v.args);
          this.emit('puls', 'y');
        } else {
          this.genVarAddr(v);
        }
        this.call('str_assign');
      } else if (isRealType(typeOfVar(v))) {
        this.popFac(typeOfVar(v));
        this.genStoreFac(v);
      } else {
        this.emit('puls', 'd');
        if (v.args) {
          const ar = this.arrayOf(v);
          this.emit('pshs', 'd');
          this.genArrayAddr(ar, v.args);
          this.emit('puls', 'd');
          this.emit('std', ',x');
        } else {
          this.storeScalar(this.scalarOf(v));
        }
      }
    }
    this.emit('lbra', done);
    for (let i = vars.length - 1; i >= 0; i--) {
      this.label(`${top}_fail_${i}`);
      this.emit('tsta', '', '0 = 形式の誤り (打ち直し)、他 = エラー番号');
      this.emit('beq', `${retryLabel}_${i}`);
      this.call('err_raise');
      this.label(`${retryLabel}_${i}`);
      const n = stacked[i] as number;
      if (n > 0) this.emit('leas', `${n},s`, '積んだ項目を捨てる');
      if (i > 0) this.emit('lbra', retryLabel);
    }
    this.label(retryLabel);
    if (anyStr) this.call('str_tmp_reset');
    this.call('err_redo');
    this.emit('lbra', top);
    this.label(done);
  }

  // ---- READ ----
  private genRead(vars: VarRef[]): void {
    for (const v of vars) {
      const type = v.args ? this.arrayOf(v).type : this.scalarOf(v).type;
      if (type === 'STR') {
        this.genVarAddr(v);
        this.call('data_read_str');
      } else if (isRealType(type)) {
        this.call('data_read_num');
        this.genStoreFac(v);
      } else {
        this.call('data_read_int');
        this.genIntStore(v);
      }
    }
  }

  // ---- RESUME ----
  private genResume(s: Extract<Stmt, { k: 'resume' }>): void {
    this.call('err_resume_check');
    if (s.mode === 'line') {
      this.emit('lbra', this.targetLabel(s.target as string, s.pos));
      return;
    }
    this.emit('ldd', '<WK_STMT', 'エラーが起きた文の番号');
    this.emit('lslb');
    this.emit('rola');
    this.emit('leax', `${s.mode === 'next' ? 'prog_stmtn_tbl' : 'prog_stmt_tbl'},pcr`, s.mode === 'next' ? '次の文の表' : 'その文の先頭の表');
    this.emit('ldd', 'd,x', 'prog_main からのオフセット');
    this.emit('leax', 'prog_main,pcr');
    this.emit('jmp', 'd,x');
  }

  // ---- MID$ 文 ----
  private genMidSet(s: Extract<Stmt, { k: 'midset' }>): void {
    // str_mid_set: X = 左辺変数、D = 開始、Y = 右辺、2,s = 長さ (省略は 255)
    if (s.n) this.genExpr(s.n); else this.emit('ldd', '#255');
    this.emit('pshs', 'd', '長さ');
    this.genStrExpr(s.e);
    this.emit('pshs', 'x');
    this.genExpr(s.m);
    this.emit('pshs', 'd');
    this.genVarAddr(s.v);
    this.emit('puls', 'd');
    this.emit('puls', 'y');
    this.call('str_mid_set');
    this.emit('leas', '2,s');
  }

  // ---- SWAP ----
  private genSwap(a: VarRef, b: VarRef): void {
    const type = a.args ? this.arrayOf(a).type : this.scalarOf(a).type;
    if (type === 'STR') {
      // str_swap: X, Y = ディスクリプタ (記述子の交換と back の修正)
      this.genVarAddr(a);
      this.emit('pshs', 'x');
      this.genVarAddr(b);
      this.emit('tfr', 'x,y');
      this.emit('puls', 'x');
      this.call('str_swap');
      return;
    }
    if (isRealType(type)) {
      // 実数: 格納形のバイトを入れ換える (4 B / 8 B)
      const addr = (r: VarRef): void => { if (r.args) this.genArrayAddr(this.arrayOf(r), r.args); else this.genScalarAddr(this.scalarOf(r)); };
      addr(a);
      this.emit('pshs', 'x');
      addr(b);
      this.emit('tfr', 'x,y');
      this.emit('puls', 'x');
      const loop = this.newLabel('sw');
      this.emit('ldb', `#${typeSize(type)}`);
      this.emit('pshs', 'b');
      this.label(loop);
      this.emit('lda', ',x');
      this.emit('ldb', ',y');
      this.emit('stb', ',x+');
      this.emit('sta', ',y+');
      this.emit('dec', ',s');
      this.emit('bne', loop);
      this.emit('leas', '1,s');
      return;
    }
    // 整数: a を積み、b を a へ、積んだ値を b へ
    const refExpr = (r: VarRef): Expr => ({ k: 'var', ref: r, pos: r.pos });
    this.genExpr(refExpr(a));
    this.emit('pshs', 'd');
    this.genExpr(refExpr(b));
    this.genIntStore(a);
    this.emit('puls', 'd');
    this.genIntStore(b);
  }

  // ---- IF ----
  /**
   * IF。偽のときは elseLab (IF より後ろで最初の ELSE の節) へ、無ければ THEN 節の後
   * (= 行の終わりか次の ELSE の手前)。ELSE 節そのものは genLine が行の後ろに置く
   */
  private genIf(cond: Expr, thenStmts: Stmt[], elseLab: string | null): void {
    const id = ++this.labelSeq;
    const endLab = `if${id}_end`;
    // 定数の条件: 判定を出さない。偽なら THEN の節を出さない
    const kc = this.constCond(cond, thenStmts);
    if (kc !== null) {
      if (kc) { for (const s of thenStmts) this.genNestedStmt(s); }
      else if (elseLab) this.emit('lbra', elseLab);
      this.label(endLab);
      return;
    }
    // THEN 行番号 だけの形は条件分岐で直接飛ぶ
    if (thenStmts.length === 1 && thenStmts[0]?.k === 'goto' && !thenStmts[0].junk) {
      const g = thenStmts[0] as { k: 'goto'; target: string; pos: Pos };
      this.genCondJump(cond, true, this.targetLabel(g.target, g.pos));
      if (elseLab) this.emit('lbra', elseLab);
      return;
    }
    this.genCondJump(cond, false, elseLab ?? endLab);
    for (const s of thenStmts) this.genNestedStmt(s);
    this.label(endLab);
  }

  /**
   * 定数の条件の真偽。整数の定数でなければ null。RESUME を使うプログラムと、節の中に
   * FOR・NEXT・WHILE・WEND・DEF FN があるときも null (畳まない)。optimize のときだけ
   */
  private constCond(cond: Expr, body: Stmt[]): boolean | null {
    if (!this.opt.optimize || this.a.needStmtIndex || this.typeOfE(cond) !== 'INT') return null;
    const c = constValue(cond);
    if (c === null) return null;
    const bad = (ss: Stmt[]): boolean => ss.some((t) => ['for', 'next', 'while', 'wend', 'deffn'].includes(t.k) || (t.k === 'if' && bad(t.then)));
    if (bad(body)) return null;
    return c !== 0;
  }

  /** 条件式を評価し、whenTrue のとおりに label へ分岐する (near が真の比較は短分岐、それ以外は長分岐)。分岐の前に一時スロットを解放する */
  private genCondJump(cond: Expr, whenTrue: boolean, label: string, near = false): void {
    if (cond.k === 'bin' && CMP_OPS.includes(cond.op)) {
      const op = this.genCompareFlags(cond.l, cond.r) ? CMP_MIRROR[cond.op as CmpOp] : cond.op as CmpOp;
      this.resetTmpKeepCC();
      this.emit(near ? (whenTrue ? BRANCH_TRUE_SHORT[op] : BRANCH_FALSE_SHORT[op]) : (whenTrue ? BRANCH_TRUE[op] : BRANCH_FALSE[op]), label);
      return;
    }
    // AND / OR の両辺が比較なら値を作らずに分岐をつなぐ。評価を省き得る後の辺は純粋な比較だけ
    if (this.opt.optimize && cond.k === 'bin' && (cond.op === 'AND' || cond.op === 'OR') && this.isCond(cond.l) && this.isCond(cond.r)) {
      const lp = this.pureCond(cond.l);
      const rp = this.pureCond(cond.r);
      if (lp || rp) {
        // 純粋でない辺があればそれを先に (必ず評価する)。両方純粋なら書いた順
        const [first, second] = rp ? [cond.l, cond.r] : [cond.r, cond.l];
        if ((cond.op === 'AND') !== whenTrue) {
          // AND の偽で飛ぶ / OR の真で飛ぶ: どちらの辺でも同じ飛び先
          this.genCondJump(first, whenTrue, label);
          this.genCondJump(second, whenTrue, label);
        } else {
          const skip = this.newLabel('cj');
          const firstIsCmp = first.k === 'bin' && CMP_OPS.includes(first.op);
          this.genCondJump(first, !whenTrue, skip, firstIsCmp);
          this.genCondJump(second, whenTrue, label);
          this.label(skip);
        }
        return;
      }
    }
    // NOT の反転は被演算子が比較 (−1 / 0) のときだけ正しい (NOT 2 は −3 で真)
    if (cond.k === 'not' && (this.opt.optimize ? this.isCond(cond.e) : cond.e.k === 'bin' && CMP_OPS.includes(cond.e.op))) {
      this.genCondJump(cond.e, !whenTrue, label);
      return;
    }
    if (this.isReal(cond)) {
      // 実数の条件は 0 でなければ真 (0.4 も真)
      this.genReal(cond);
      this.emit('tst', '<FAC_EXP', '実数の 0 は指数 0');
      this.resetTmpKeepCC();
      this.emit(whenTrue ? 'lbne' : 'lbeq', label);
      return;
    }
    this.genExpr(cond);
    this.resetTmpKeepD();
    this.emit('cmpd', '#0');
    this.emit(whenTrue ? 'lbne' : 'lbeq', label);
  }

  /**
   * CC に l - r の結果を残す (符号付き比較)。文字列は str_cmp の D (-1/0/1) を cmpd #0 で CC にする。
   * 戻り値 true は左右を入れ替えた (CC は r - l。呼び出し側は CMP_MIRROR の演算子で分岐する)
   */
  private genCompareFlags(l: Expr, r: Expr): boolean {
    if (this.isStr(l)) {
      this.genStrExpr(l);
      this.emit('pshs', 'x');
      this.genStrExpr(r);
      this.emit('tfr', 'x,y');
      this.emit('puls', 'x');
      this.call('str_cmp');
      this.emit('cmpd', '#0', '辞書順比較の結果 -1/0/1');
      return false;
    }
    // 数値は高い方の型で比べる (整数どうしは D)
    const ct = this.isReal(l) || this.isReal(r) ? (this.typeOfE(l) === 'DBL' || this.typeOfE(r) === 'DBL' ? 'DBL' : 'SNG') : 'INT';
    if (ct !== 'INT') { this.genRealCompare(l, r, ct); return false; }
    const simple = this.simpleOperand(r);
    if (simple !== null) {
      this.genExpr(l);
      this.emit('cmpd', simple);
      return false;
    }
    // 左辺だけが直接オペランドなら右辺を先に評価して入れ替える (左辺の読み出しは誤りも副作用も無い)
    const simpleL = this.opt.optimize ? this.simpleOperand(l) : null;
    if (simpleL !== null) {
      this.genExpr(r);
      this.emit('cmpd', simpleL);
      return true;
    }
    this.genExpr(r);
    this.emit('pshs', 'd');
    this.genExpr(l);
    this.emit('cmpd', ',s++');
    return false;
  }

  /** 値がいつも −1 か 0 の条件 (比較と、その AND / OR / NOT) */
  private isCond(e: Expr): boolean {
    if (e.k === 'bin') {
      if (CMP_OPS.includes(e.op)) return true;
      if (e.op === 'AND' || e.op === 'OR') return this.isCond(e.l) && this.isCond(e.r);
      return false;
    }
    if (e.k === 'not') return this.isCond(e.e);
    return false;
  }
  /** 評価が誤りも副作用も起こさない条件 (定数かスカラ変数どうしの比較と、その AND / OR / NOT) */
  private pureCond(e: Expr): boolean {
    if (e.k === 'bin') {
      if (CMP_OPS.includes(e.op)) return this.pureOperand(e.l) && this.pureOperand(e.r);
      if (e.op === 'AND' || e.op === 'OR') return this.pureCond(e.l) && this.pureCond(e.r);
      return false;
    }
    if (e.k === 'not') return this.pureCond(e.e);
    return false;
  }
  /** 定数 (整数・実数・文字列) かスカラ変数 */
  private pureOperand(e: Expr): boolean {
    if (e.k === 'str') return true;
    if (e.k === 'var') return e.ref.args === null;
    if (this.typeOfE(e) === 'INT') return constValue(e) !== null;
    return this.a.realConst.has(e);
  }

  // ---- FOR 変数常駐 ----
  /** 整数の FOR ごとの判定 (NEXT の桁あふれ検査を省けるか、制御変数を U に置けるか)。optimize のときだけ作る */
  private loopPlanCache: Map<ForInfo, { noOv: boolean; uRes: boolean }> | null = null;
  /** U に置いた制御変数のループ (FOR で作り、NEXT で閉じる) */
  private uLoop: { f: ForInfo; forAt: number; start: number } | null = null;

  private loopPlan(f: ForInfo): { noOv: boolean; uRes: boolean } {
    if (this.loopPlanCache === null) this.loopPlanCache = this.buildLoopPlans();
    return this.loopPlanCache.get(f) ?? { noOv: false, uRes: false };
  }

  /**
   * 整数の FOR の判定。行の上で FOR と対応する NEXT がどちらも行レベルの文で、
   * 本体 (FOR の後から NEXT の前まで) について:
   *   noOv: プログラムに ON ERROR と割り込みが無い、本体に GOSUB・ON 式 GOSUB・WHILE・WEND・制御変数への代入が無い、
   *         本体の中の FOR・NEXT は本体の中で対になる、本体の 2 行目以降の行がどの飛び先にもならない、初期値・終値・増分が
   *         整数の定数で max(初期値, 終値) ＋ 増分 ≦ 32767 (負の増分は min(初期値, 終値) ＋ 増分 ≧ −32768)。
   *         このとき NEXT の時点の制御変数は初期値か「終値を超えない値 ＋ 増分」なので、加算はあふれない
   *   uRes: noOv に加えて、本体に FOR・NEXT・GOTO・ON 式 GOTO・RETURN・END・STOP・RESUME が無く (本体から出る道は
   *         NEXT を抜けるか実行時の誤りだけ)、制御変数が DP にある
   */
  private buildLoopPlans(): Map<ForInfo, { noOv: boolean; uRes: boolean }> {
    const plans = new Map<ForInfo, { noOv: boolean; uRes: boolean }>();
    if (!this.opt.optimize || this.a.needStmtS || this.a.needStmtIndex || this.a.needEventPoll) return plans;
    const lines = this.a.program.lines;
    // 飛び先になる行 (GOTO・GOSUB・IF の THEN 行番号・ON・RETURN 行番号・RESUME 行番号・ON ERROR・割り込み・RESTORE)
    const targets = new Set<string>();
    const walkAll = (stmts: Stmt[], fn: (s: Stmt) => void): void => {
      for (const s of stmts) { fn(s); if (s.k === 'if') walkAll(s.then, fn); }
    };
    for (const line of lines) {
      for (const s of lineStmts(line)) {
        switch (s.k) {
          case 'goto': case 'gosub': case 'onevent': targets.add(s.target); break;
          case 'return': case 'onerror': case 'resume': case 'restore': if (s.target !== null) targets.add(s.target); break;
          case 'on': for (const t of s.targets) targets.add(t); break;
          default: break;
        }
      }
    }
    const isTarget = (line: Line): boolean =>
      (line.lineNo !== null && targets.has(String(line.lineNo))) || (line.label !== null && targets.has('@' + line.label));
    // FOR / NEXT の行レベルの位置
    const pos = new Map<Stmt, [number, number]>();
    lines.forEach((line, li) => line.stmts.forEach((s, si) => pos.set(s, [li, si])));
    const nextOf = new Map<ForInfo, Stmt>();
    for (const [st, fs] of this.a.nexts) for (const f of fs) nextOf.set(f, st);
    const forStmtOf = new Map<ForInfo, Stmt>();
    for (const [st, f] of this.a.fors) forStmtOf.set(f, st);
    for (const [forSt, f] of this.a.fors) {
      if (forSt.k !== 'for' || f.v.type !== 'INT') continue;
      const nextSt = nextOf.get(f);
      const pf = pos.get(forSt);
      const pn = nextSt ? pos.get(nextSt) : undefined;
      if (!nextSt || !pf || !pn) continue;
      const [lf, sf] = pf;
      const [ln, sn] = pn;
      if (ln < lf || (ln === lf && sn <= sf)) continue;
      // 本体の文 (IF の節の中も含む)
      const body: Stmt[] = [];
      const lineF = lines[lf] as Line;
      if (lf === ln) {
        walkAll(lineF.stmts.slice(sf + 1, sn), (s) => body.push(s));
      } else {
        walkAll(lineF.stmts.slice(sf + 1), (s) => body.push(s));
        for (const seg of lineF.elseSegs) walkAll(seg, (s) => body.push(s));
        let ok = true;
        for (let li = lf + 1; li <= ln; li++) {
          const line = lines[li] as Line;
          if (isTarget(line)) { ok = false; break; }
          if (li < ln) { for (const s of lineStmts(line)) body.push(s); }
          else walkAll(line.stmts.slice(0, sn), (s) => body.push(s));
        }
        if (!ok) continue;
      }
      const bodySet = new Set(body);
      const isV = (r: VarRef): boolean => r.args === null && this.a.refScalar.get(r) === f.v;
      let noOv = true;
      let uOk = f.v.loc.kind === 'dp';
      for (const s of body) {
        switch (s.k) {
          case 'gosub': case 'while': case 'wend': noOv = false; break;
          case 'clear': noOv = false; uOk = false; break;
          case 'on': if (s.kind === 'gosub') noOv = false; else uOk = false; break;
          case 'let': if (isV(s.target)) noOv = false; break;
          case 'input': case 'read': if (s.vars.some(isV)) noOv = false; break;
          case 'swap': if (isV(s.a) || isV(s.b)) noOv = false; break;
          case 'gcursor': if (s.pairs.some(([a, b]) => isV(a) || isV(b))) noOv = false; break;
          case 'for': {
            uOk = false;
            const inner = this.a.fors.get(s);
            const innerNext = inner ? nextOf.get(inner) : undefined;
            if (isV(s.v) || !innerNext || !bodySet.has(innerNext)) noOv = false;
            break;
          }
          case 'next': {
            uOk = false;
            for (const g of this.a.nexts.get(s) ?? []) { const gs = forStmtOf.get(g); if (!gs || !bodySet.has(gs)) noOv = false; }
            break;
          }
          case 'goto': case 'return': case 'end': case 'stop': case 'resume': uOk = false; break;
          default: break;
        }
      }
      const from = this.typeOfE(forSt.from) === 'INT' ? constValue(forSt.from) : null;
      const st = f.stepConst;
      const to = f.toConst;
      if (from === null || st === null || to === null || st === 0) noOv = false;
      else if (st > 0 ? Math.max(from, to) + st > 32767 : Math.min(from, to) + st < -32768) noOv = false;
      plans.set(f, { noOv, uRes: noOv && uOk });
    }
    return plans;
  }

  /**
   * U に置いた制御変数のループを閉じる: 本体の生成コードの制御変数の参照がすべて「後ろに条件分岐が続かない
   * `ldd <v`」なら `tfr u,d` に置き換えて真を返す。それ以外の参照があれば FOR の `tfr d,u` を `std <v` に戻して偽を返す
   * (そのループは常駐させない)
   */
  private closeULoop(f: ForInfo): boolean {
    const u = this.uLoop;
    this.uLoop = null;
    if (!u || u.f !== f) return false;
    const sym = f.v.sym;
    const ref = new RegExp(`(^|[^A-Za-z0-9_])${sym}($|[^A-Za-z0-9_])`);
    const parse = (l: string): { op: string; arg: string } | null => {
      if (!l.startsWith(' ')) return null;
      const body = l.replace(/;.*$/, '').trim();
      if (body === '') return null;
      const m = /^(\S+)\s*(.*)$/.exec(body);
      return m ? { op: (m[1] as string).toLowerCase(), arg: (m[2] as string).trim() } : null;
    };
    const repl: number[] = [];
    let ok = true;
    for (let i = u.start; i < this.out.length && ok; i++) {
      const line = this.out[i] as string;
      if (!ref.test(line.replace(/;.*$/, ''))) continue;
      const p = parse(line);
      if (!p || p.op !== 'ldd' || p.arg !== `<${sym}`) { ok = false; break; }
      // 後ろの命令が CC を見る分岐なら置き換えない (tfr は CC を立てない)
      let j = i + 1;
      while (j < this.out.length && parse(this.out[j] as string) === null && /^( |sl_)/.test(this.out[j] as string)) j++;
      const nx = j < this.out.length ? parse(this.out[j] as string) : null;
      if (nx && /^l?b(eq|ne|lt|ge|gt|le|mi|pl|hi|ls|hs|lo|cc|cs|vc|vs)$/.test(nx.op)) { ok = false; break; }
      repl.push(i);
    }
    if (!ok) {
      this.out[u.forAt] = `                std     <${sym}`;
      return false;
    }
    for (const i of repl) this.out[i] = '                tfr     u,d                     ; 制御変数 (U に常駐)';
    return true;
  }

  // ---- FOR / NEXT (本体は少なくとも 1 回実行し、判定は NEXT で行う) ----
  private genFor(s: Extract<Stmt, { k: 'for' }>): void {
    const f = this.a.fors.get(s);
    if (!f) throw new Error('FOR の情報がありません');
    if (isRealType(f.v.type)) {
      // 実数の制御変数: 終値・増分を制御変数の精度で BSS へ (定数なら定数領域)
      const t = f.v.type;
      const st = `float_st${this.sfx(t)}`;
      if (f.limOff !== null) { this.genRealAs(s.to, t); this.emit('ldx', '<WK_BSS'); this.emit('leax', `f${f.id}_lim,x`); this.call(st); }
      if (f.stepOff !== null && s.step) { this.genRealAs(s.step, t); this.emit('ldx', '<WK_BSS'); this.emit('leax', `f${f.id}_step,x`); this.call(st); }
      this.genRealAs(s.from, t);
      this.genScalarAddr(f.v);
      this.call(st);
      this.resetTmp();
      this.label(`f${f.id}_body`);
      return;
    }
    if (f.limOff !== null) {
      this.genExpr(s.to);
      this.emit('ldx', '<WK_BSS');
      this.emit('std', `f${f.id}_lim,x`);
    }
    if (f.stepOff !== null && s.step) {
      this.genExpr(s.step);
      this.emit('ldx', '<WK_BSS');
      this.emit('std', `f${f.id}_step,x`);
    }
    this.genExpr(s.from);
    if (this.loopPlan(f).uRes) {
      // 制御変数を U に置く。本体に置き換えられない参照があれば NEXT で std に戻す
      this.uLoop = { f, forAt: this.out.length, start: 0 };
      this.emit('tfr', 'd,u', '制御変数を U に置く');
      this.resetTmp();
      this.label(`f${f.id}_body`);
      this.uLoop.start = this.out.length;
      return;
    }
    this.storeScalar(f.v);
    this.resetTmp();
    this.label(`f${f.id}_body`);
  }

  private genNext(s: Extract<Stmt, { k: 'next' }>): void {
    const fors = this.a.nexts.get(s);
    if (!fors) throw new Error('NEXT の情報がありません');
    for (const f of fors) {
      const v = f.v;
      if (isRealType(v.type)) { this.genRealNext(f); continue; }
      const plan = this.loopPlan(f);
      if (plan.uRes && this.closeULoop(f)) {
        // U に置いた制御変数: 桁あふれしない (noOv) ので leau で足し、抜けるときに書き戻す
        const step = f.stepConst as number;
        this.emit('leau', `${step},u`);
        this.emit('cmpu', `#${f.toConst}`);
        this.emit(step > 0 ? 'lble' : 'lbge', `f${f.id}_body`);
        this.emit('stu', `<${v.sym}`, '制御変数を書き戻す');
        continue;
      }
      const needX = v.loc.kind === 'bss' || f.limOff !== null || f.stepOff !== null;
      if (needX) this.emit('ldx', '<WK_BSS');
      this.emit('ldd', v.loc.kind === 'dp' ? `<${v.sym}` : `${v.sym},x`);
      if (f.stepConst !== null) this.emit('addd', `#${f.stepConst}`);
      else this.emit('addd', `f${f.id}_step,x`);
      if (!plan.noOv) {
        this.needErrOverflow = true;
        this.emit('lbvs', 'rt_err_overflow');
      }
      this.emit('std', v.loc.kind === 'dp' ? `<${v.sym}` : `${v.sym},x`);
      const lim = f.limOff !== null ? `f${f.id}_lim,x` : `#${f.toConst}`;
      if (f.stepConst !== null) {
        this.emit('cmpd', lim);
        // STEP 0 は正の増分と同じ判定 (変数が終値を超えていれば抜ける)
        this.emit(f.stepConst >= 0 ? 'lble' : 'lbge', `f${f.id}_body`);
      } else {
        const neg = `f${f.id}_neg`;
        const done = `f${f.id}_done`;
        this.emit('tst', `f${f.id}_step,x`, '増分の符号');
        this.emit('bmi', neg);
        this.emit('cmpd', lim);
        this.emit('lble', `f${f.id}_body`);
        this.emit('bra', done);
        this.label(neg);
        this.emit('cmpd', lim);
        this.emit('lbge', `f${f.id}_body`);
        this.label(done);
      }
    }
  }

  /** 実数の制御変数の NEXT: 変数 ← 変数 ＋ 増分 (変数の精度)、終値と比べる (正の増分は 変数 ≦ 終値 で続ける) */
  private genRealNext(f: NonNullable<ReturnType<Analyzed['fors']['get']>>): void {
    const t = f.v.type;
    const sx = this.sfx(t);
    const body = `f${f.id}_body`;
    this.genScalarAddr(f.v);
    this.call(`float_ld${sx}`);
    if (f.stepReal) this.emit('leax', `${this.fconst(f.stepReal)},pcr`);
    else { this.emit('ldx', '<WK_BSS'); this.emit('leax', `f${f.id}_step,x`); }
    this.call(`float_add${sx}`);
    this.genScalarAddr(f.v);
    this.call(`float_st${sx}`);
    if (f.toReal) this.emit('leax', `${this.fconst(f.toReal)},pcr`);
    else { this.emit('ldx', '<WK_BSS'); this.emit('leax', `f${f.id}_lim,x`); }
    this.call(`float_cmp${sx}`);
    this.emit('cmpd', '#0', '終値 − 変数 の符号');
    if (f.stepReal) {
      const sg = SF.sgn(f.stepReal);
      this.emit(sg >= 0 ? 'lbge' : 'lble', body);   // STEP 0 は正の増分と同じ判定
      return;
    }
    const neg = `f${f.id}_neg`;
    const done = `f${f.id}_done`;
    this.emit('pshs', 'cc');
    this.emit('ldx', '<WK_BSS');
    this.emit('tst', `f${f.id}_step+1,x`, '増分の符号 (格納形の 2 バイト目の最上位ビット)');
    this.emit('bmi', neg);
    this.emit('puls', 'cc');
    this.emit('lbge', body);
    this.emit('bra', done);
    this.label(neg);
    this.emit('puls', 'cc');
    this.emit('lble', body);
    this.label(done);
  }

  // ---- ON 式 GOTO / GOSUB (0 と個数超過は次の文へ、負は Illegal Function Call) ----
  private genOn(e: Expr, kind: 'goto' | 'gosub', targets: string[], pos: Pos): void {
    const id = ++this.labelSeq;
    const end = `on${id}_end`;
    this.genExpr(e);
    this.resetTmpKeepD();
    this.needErrIfc = true;
    this.emit('cmpd', '#0');
    this.emit('lblt', 'rt_err_ifc');
    targets.forEach((t, i) => {
      const lab = this.targetLabel(t, pos);
      const skip = `on${id}_${i + 1}`;
      this.emit('cmpd', `#${i + 1}`);
      this.emit('bne', skip);
      if (kind === 'goto') {
        this.emit('lbra', lab);
      } else {
        this.emit('lbsr', lab);
        this.emit('lbra', end);
      }
      this.label(skip);
    });
    this.label(end);
  }

  // ---- 整数式 ----
  /** 右辺にそのまま書けるオペランド (`#imm` / `<v_X`)。無ければ null */
  private simpleOperand(e: Expr): string | null {
    const c = constValue(e);
    if (c !== null) return `#${c}`;
    if (e.k === 'var' && e.ref.args === null) {
      const sc = this.a.refScalar.get(e.ref);
      if (sc && sc.loc.kind === 'dp') return `<${sc.sym}`;
    }
    return null;
  }

  /** 整数の式で直接オペランドにできるもの (実数の被演算子は float_cint が要るので除く) */
  private intSimple(e: Expr): string | null {
    return this.typeOfE(e) === 'INT' ? this.simpleOperand(e) : null;
  }
  /** DP のスカラ整数変数の上位・下位バイトのオペランド (`<v_X` / `<v_X+1`)。無ければ null */
  private dpOperand(e: Expr): { hi: string; lo: string } | null {
    if (e.k !== 'var' || e.ref.args !== null) return null;
    const sc = this.a.refScalar.get(e.ref);
    if (!sc || sc.loc.kind !== 'dp' || sc.type !== 'INT') return null;
    return { hi: `<${sc.sym}`, lo: `<${sc.sym}+1` };
  }
  /** 整数の定数の上位・下位バイトの即値。無ければ null */
  private constOperand(e: Expr): { hi: string; lo: string } | null {
    const c = constValue(e);
    if (c === null) return null;
    const u = c & 0xFFFF;
    return { hi: `#${(u >> 8) & 0xFF}`, lo: `#${u & 0xFF}` };
  }

  /** 整数式を評価して D に置く。X を壊す。S は呼び出し前後で同じ */
  genExpr(e: Expr): void {
    // 実数の式は FAC で計算して最近接で整数化 (float_cint。範囲外は 6。整数の場所)
    if (this.isReal(e)) {
      const k = this.a.realConst.get(e);
      if (k) {
        let v: number | null = null;
        try { v = SF.cint(k); } catch { v = null; }
        if (v === null) { this.needErrOverflow = true; this.emit('lbra', 'rt_err_overflow', '整数化で桁あふれ'); return; }
        this.loadImm(v);
        return;
      }
      this.genReal(e);
      this.call('float_cint');
      return;
    }
    const c = constValue(e);
    if (c !== null) {
      if (c === 0) { this.emit('clra'); this.emit('clrb'); }
      else this.emit('ldd', `#${c}`);
      return;
    }
    switch (e.k) {
      case 'num':
        fail('Overflow (整数定数は -32768〜32767)', e.pos);
        break;
      case 'str':
        fail('Type Mismatch (数値式が必要です)', e.pos);
        break;
      case 'var':
        if (e.ref.args) {
          const ce = this.constElemRef(e.ref);
          if (ce !== null) { this.emit('ldx', '<WK_BSS'); this.emit('ldd', `${ce},x`); return; }
          this.genArrayAddr(this.arrayOf(e.ref), e.ref.args);
          this.emit('ldd', ',x');
        } else {
          this.loadScalar(this.scalarOf(e.ref));
        }
        return;
      case 'neg':
        this.genExpr(e.e);
        this.emit('coma');
        this.emit('comb');
        this.emit('addd', '#1', '2 の補数');
        this.needErrOverflow = true;
        this.emit('lbvs', this.ovTarget);
        return;
      case 'not':
        this.genExpr(e.e);
        this.emit('coma');
        this.emit('comb');
        return;
      case 'bin':
        this.genBin(e.op, e.l, e.r, e.pos);
        return;
      case 'call':
        this.genIntCall(e);
        return;
      case 'fn':
        this.genFn(e);
        return;
      default: {
        const never: never = e;
        throw new Error(`unknown expr ${String(never)}`);
      }
    }
  }

  /** 整数を返す組込関数 */
  private genIntCall(e: Extract<Expr, { k: 'call' }>): void {
    const arg = (i: number): Expr => e.args[i] as Expr;
    switch (e.name) {
      case 'LEN': {
        const v = this.strConst(arg(0));
        if (v !== null) { this.loadImm(encodeString(v).length); return; }
        this.genStrExpr(arg(0)); this.call('str_len'); return;
      }
      case 'ASC': {
        const v = this.strConst(arg(0));
        if (v !== null && v !== '') { this.loadImm(encodeString(v)[0] as number); return; }
        this.genStrExpr(arg(0)); this.call('str_asc'); return;
      }
      // 整数の結果の数値関数。ABS / INT / FIX は整数の引数のときだけここへ来る
      case 'ABS': {
        const ok = this.newLabel('abs');
        this.genExpr(arg(0));
        this.emit('tsta');
        this.emit('bpl', ok);
        this.emit('coma');
        this.emit('comb');
        this.emit('addd', '#1');
        this.needErrOverflow = true;
        this.emit('lbvs', 'rt_err_overflow');
        this.label(ok);
        return;
      }
      case 'INT': case 'FIX': this.genExpr(arg(0)); return;
      case 'CINT': this.genExpr(arg(0)); return;
      case 'SGN': {
        if (this.isReal(arg(0))) { this.genReal(arg(0)); this.call('float_sgn'); return; }
        const done = this.newLabel('sgn');
        this.genExpr(arg(0));
        this.emit('cmpd', '#0');
        this.emit('beq', done);
        this.emit('blt', `${done}_n`);
        this.emit('ldd', '#1');
        this.emit('bra', done);
        this.label(`${done}_n`);
        this.emit('ldd', '#-1');
        this.label(done);
        return;
      }
      case 'INSTR': {
        // str_instr: X = 対象、Y = 探す文字列、D = 開始位置 (省略は 1)
        const off = e.args.length === 3 ? 1 : 0;
        if (off === 1) this.genExpr(arg(0)); else this.emit('ldd', '#1');
        this.emit('pshs', 'd');
        this.genStrExpr(arg(off));
        this.emit('pshs', 'x');
        this.genStrExpr(arg(off + 1));
        this.emit('tfr', 'x,y');
        this.emit('puls', 'x');
        this.emit('puls', 'd');
        this.call('str_instr');
        return;
      }
      case 'ERR': this.emit('ldb', '<WK_ERR'); this.emit('clra'); return;
      case 'ERL': this.emit('ldd', '<WK_ERL'); return;
      case 'POINT':
        this.genNot320();
        this.genDX(arg(0), arg(1));
        this.call('gfx_point');
        return;
      case 'STICK': this.genIntArg(arg(0)); this.call('av_stick'); return;
      case 'STRIG': this.genDX(arg(0), arg(1)); this.call('av_strig'); return;
      case 'SCREEN':
        if (this.opt.optimize && e.args[2] === undefined) {
          this.genDX(arg(0), arg(1));
          this.needScreen2 = true;
          this.emit('lbsr', 'rt_screen2');
          return;
        }
        this.pushArg(e.args[2] ?? null);
        this.genDX(arg(0), arg(1));
        this.call('con_screen_fn');
        this.emit('leas', '2,s');
        return;
      case 'POS': this.emit('ldb', '<WK_COL', 'POS: 表示桁'); this.emit('clra'); return;
      case 'CSRLIN': this.emit('ldb', '<WK_ROW', 'CSRLIN: 表示行'); this.emit('clra'); return;
      case 'PEEK':
        this.genAddr(arg(0));
        this.emit('ldb', ',x', 'PEEK (RAM モード移行後のメインメモリ)');
        this.emit('clra');
        return;
      default:
        fail(`${e.name} はコンパイラではまだ使えません`, e.pos);
    }
  }

  /** DEF FN の呼び出し。実行した定義を印で調べ、その定義をインライン展開する。未定義は Undefined User Function */
  private genFn(e: Extract<Expr, { k: 'fn' }>): void {
    if (e.badArgs) { this.emit('lda', '#ERR_SYNTAX', '引数の数が定義と違う'); this.call('err_raise'); return; }
    const defs = this.a.fnByKey.get(this.a.fnKeys.get(e) as string);
    const undef = (): void => { this.emit('lda', '#ERR_USERFN'); this.call('err_raise'); };
    if (!defs) { undef(); return; }
    const id = ++this.labelSeq;
    const flag = (defs[0] as FnDef).flag.sym;
    this.emit('ldx', '<WK_BSS');
    if (defs.length === 1) {
      this.emit('tst', `${flag},x`);
      this.emit('bne', `fnc${id}_1`);
      undef();
      this.label(`fnc${id}_1`);
      this.genFnBody(e, defs[0] as FnDef);
      return;
    }
    this.emit('lda', `${flag},x`);
    for (const d of defs) { this.emit('cmpa', `#${d.index}`); this.emit('lbeq', `fnc${id}_${d.index}`); }
    undef();
    for (const d of defs) {
      this.label(`fnc${id}_${d.index}`);
      this.genFnBody(e, d);
      if (d !== defs[defs.length - 1]) this.emit('lbra', `fnc${id}_e`);
    }
    this.label(`fnc${id}_e`);
  }

  /** 実引数をすべて評価して積んでから隠し変数へ写し、本体を評価する */
  private genFnBody(e: Extract<Expr, { k: 'fn' }>, def: FnDef): void {
    if (def.params.length !== e.args.length) {   // 実行した定義と引数の数が違えば Syntax Error
      this.emit('lda', '#ERR_SYNTAX');
      this.call('err_raise');
      return;
    }
    if (this.expanding.has(def)) {   // 自分自身に戻る呼び出しは実行すると Out Of Memory
      this.emit('lda', '#ERR_MEMORY');
      this.call('err_raise');
      return;
    }
    e.args.forEach((arg, i) => {
      const p = def.params[i] as FnDef['params'][number];
      if (p.hidden.type === 'STR') { this.genStrExpr(arg); this.emit('pshs', 'x'); }
      else if (isRealType(p.hidden.type)) { this.genRealAs(arg, p.hidden.type); this.pushFac(p.hidden.type); }
      else { this.genExpr(arg); this.emit('pshs', 'd'); }
    });
    for (let i = def.params.length - 1; i >= 0; i--) {
      const p = def.params[i] as FnDef['params'][number];
      if (p.hidden.type === 'STR') {
        this.emit('puls', 'y');
        this.emit('ldx', '<WK_BSS');
        this.emit('leax', `${p.hidden.sym},x`);
        this.call('str_assign');
      } else if (isRealType(p.hidden.type)) {
        this.popFac(p.hidden.type);
        this.genScalarAddr(p.hidden);
        this.call(p.hidden.type === 'DBL' ? 'float_std' : 'float_sts');
      } else {
        this.emit('puls', 'd');
        this.storeScalar(p.hidden);
      }
    }
    this.expanding.add(def);
    if (def.type === 'STR') this.genStrExpr(def.body);
    else if (isRealType(def.type)) this.genRealAs(def.body, def.type);
    else this.genExpr(def.body);
    this.expanding.delete(def);
  }

  private genBin(op: BinOp, l: Expr, r: Expr, pos: Pos): void {
    switch (op) {
      case '+':
      case '-': {
        const comb = this.sameSignChain(op, l, r);
        if (comb !== null) {
          // 同符号の整数定数の結合: X+a+b → X+(a+b)
          this.genExpr(comb.x);
          this.emit('addd', `#${comb.c}`);
          this.needErrOverflow = true;
          this.emit('lbvs', this.ovTarget);
          return;
        }
        const simple = this.simpleOperand(r);
        const simpleL = this.opt.optimize && op === '+' ? this.simpleOperand(l) : null;
        if (simple !== null) {
          this.genExpr(l);
          this.emit(op === '+' ? 'addd' : 'subd', simple);
        } else if (simpleL !== null) {
          // 可換: 右辺を先に評価して左辺をオペランドに
          this.genExpr(r);
          this.emit('addd', simpleL);
        } else {
          this.genExpr(r);
          this.emit('pshs', 'd');
          this.genExpr(l);
          this.emit(op === '+' ? 'addd' : 'subd', ',s++');
        }
        this.needErrOverflow = true;
        this.emit('lbvs', this.ovTarget);
        return;
      }
      case '*': {
        const sh = this.pow2Operand(l, r);
        if (sh !== null) {
          // *2^k のシフト。ROLA の V はその 1 段の桁あふれ
          this.genExpr(sh.x);
          for (let i = 0; i < sh.k; i++) {
            this.emit('aslb');
            this.emit('rola');
            if (this.opt.checkedMul) { this.needErrOverflow = true; this.emit('lbvs', this.ovTarget); }
          }
          return;
        }
        if (this.opt.checkedMul) {
          this.genBinCall(l, r, 'int_smul16');
          this.needErrOverflow = true;
          this.emit('lbvs', this.ovTarget);
        } else {
          this.genBinCall(l, r, 'int_mul16');
        }
        return;
      }
      case '\\':
        this.genBinCall(l, r, 'int_sdiv16');
        return;
      case 'MOD':
        this.genBinCall(l, r, 'int_smod16');
        return;
      case 'AND':
      case 'OR':
      case 'XOR':
      case 'EQV':
      case 'IMP': {
        const c = constValue(r);
        const ops: Record<string, [string, string]> = { AND: ['anda', 'andb'], OR: ['ora', 'orb'], XOR: ['eora', 'eorb'], EQV: ['eora', 'eorb'], IMP: ['ora', 'orb'] };
        const [opA, opB] = ops[op] as [string, string];
        const dpR = this.opt.optimize ? this.dpOperand(r) : null;
        const dpL = this.opt.optimize && op !== 'IMP' && c === null && dpR === null ? this.dpOperand(l) ?? this.constOperand(l) : null;
        if (c !== null && op !== 'IMP') {
          this.genExpr(l);
          const u = c & 0xFFFF;
          this.emit(opA, `#${(u >> 8) & 0xFF}`);
          this.emit(opB, `#${u & 0xFF}`);
        } else if (dpR !== null) {
          // 右辺が DP のスカラ変数なら積まずにオペランドに
          this.genExpr(l);
          if (op === 'IMP') { this.emit('coma'); this.emit('comb'); }
          this.emit(opA, dpR.hi);
          this.emit(opB, dpR.lo);
        } else if (dpL !== null) {
          // 可換: 右辺を先に評価して左辺をオペランドに
          this.genExpr(r);
          this.emit(opA, dpL.hi);
          this.emit(opB, dpL.lo);
        } else {
          this.genExpr(r);
          this.emit('pshs', 'd');
          this.genExpr(l);
          if (op === 'IMP') { this.emit('coma'); this.emit('comb'); }   // NOT l OR r
          this.emit(opA, ',s');
          this.emit(opB, '1,s');
          this.emit('leas', '2,s');
        }
        if (op === 'EQV') { this.emit('coma'); this.emit('comb'); }      // NOT (l XOR r)
        return;
      }
      case '=': case '<>': case '<': case '>': case '<=': case '>=': {
        // 真 = -1、偽 = 0。文字列も genCompareFlags が CC にする
        const t = this.newLabel('cmp');
        const done = `${t}_end`;
        const cop = this.genCompareFlags(l, r) ? CMP_MIRROR[op as CmpOp] : op as CmpOp;
        this.emit(BRANCH_TRUE_SHORT[cop], `${t}_t`);
        this.emit('clra');
        this.emit('clrb');
        this.emit('bra', done);
        this.label(`${t}_t`);
        this.emit('ldd', '#-1');
        this.label(done);
        return;
      }
      case '/':
      case '^':
        // 結果は実数なので実数の式の側で生成し、ここには来ない
        throw new Error(`genBin: 整数の式に '${op}' が来た`);
      default: {
        const never: never = op;
        throw new Error(`unknown op ${String(never)}`);
      }
    }
  }

  /** 整数の X*2^k・2^k*X (k は 1〜3、checkedMul が偽なら 1〜7)。optimize のときだけ */
  private pow2Operand(l: Expr, r: Expr): { x: Expr; k: number } | null {
    if (!this.opt.optimize || this.typeOfE(l) !== 'INT' || this.typeOfE(r) !== 'INT') return null;
    const kmax = this.opt.checkedMul ? 3 : 7;
    const k = (c: number | null): number => {
      if (c === null || c < 2) return 0;
      for (let i = 1; i <= kmax; i++) if (c === 1 << i) return i;
      return 0;
    };
    const kr = k(constValue(r));
    if (kr > 0) return { x: l, k: kr };
    const kl = k(constValue(l));
    if (kl > 0) return { x: r, k: kl };
    return null;
  }
  /**
   * 同符号の整数定数の結合: X ± a ± b … (左結合の木) を X + c にする。足す定数 (− は符号を反転) がすべて同じ符号で、
   * 和の絶対値が 32767 以下のときだけ。optimize のときだけ
   */
  private sameSignChain(op: '+' | '-', l: Expr, r: Expr): { x: Expr; c: number } | null {
    if (!this.opt.optimize) return null;
    const cs: number[] = [];
    const term = (o: string, e: Expr): boolean => {
      if (this.typeOfE(e) !== 'INT') return false;
      const v = constValue(e);
      if (v === null || v === 0 || v === -32768) return false;
      cs.push(o === '+' ? v : -v);
      return true;
    };
    if (!term(op, r)) return null;
    let x = l;
    while (x.k === 'bin' && (x.op === '+' || x.op === '-') && this.typeOfE(x) === 'INT' && constValue(x) === null && term(x.op, x.r)) x = x.l;
    if (cs.length < 2 || this.typeOfE(x) !== 'INT') return null;
    const pos = cs[0] as number > 0;
    if (!cs.every((c) => (c > 0) === pos)) return null;
    const sum = cs.reduce((a, b) => a + b, 0);
    if (Math.abs(sum) > 32767) return null;
    return { x, c: sum };
  }

  /** D = l、X = r でライブラリを呼ぶ (int_smul16 / int_mul16 / int_sdiv16 / int_smod16) */
  private genBinCall(l: Expr, r: Expr, routine: string): void {
    const c = constValue(r);
    const simpleR = this.opt.optimize ? this.intSimple(r) : null;
    // 積は可換 (int_smul16 の V も被演算子の順に依らない)。左辺だけが直接オペランドなら入れ替える
    const simpleL = this.opt.optimize && simpleR === null && (routine === 'int_smul16' || routine === 'int_mul16') ? this.intSimple(l) : null;
    if (c !== null) {
      this.genExpr(l);
      this.emit('ldx', `#${c}`);
    } else if (simpleR !== null) {
      this.genExpr(l);
      this.emit('ldx', simpleR);
    } else if (simpleL !== null) {
      this.genExpr(r);
      this.emit('ldx', simpleL);
    } else {
      this.genExpr(r);
      this.emit('pshs', 'd');
      this.genExpr(l);
      this.emit('puls', 'x');
    }
    this.call(routine);
  }

  /**
   * 定数の文字列。文字列の定数、その連結、CHR$・SPACE$・STRING$ の定数の引数のもの。
   * 実行時に誤りになる引数 (範囲外、255 を超える長さ) と、文字コード 128 以上を作るもの (定数の綴りに戻せない) は null
   */
  private strConst(e: Expr): string | null {
    if (!this.opt.optimize) return null;
    const intArg = (x: Expr | undefined): number | null => (x && this.typeOfE(x) === 'INT' ? constValue(x) : null);
    switch (e.k) {
      case 'str': return e.value;
      case 'bin': {
        if (e.op !== '+') return null;
        const a = this.strConst(e.l);
        const b = a === null ? null : this.strConst(e.r);
        if (a === null || b === null) return null;
        return encodeString(a + b).length <= 255 ? a + b : null;
      }
      case 'call': {
        const n = intArg(e.args[0]);
        if (n === null || n < 0 || n > 255) return null;
        if (e.name === 'CHR$') return n < 0x80 ? String.fromCharCode(n) : null;
        if (e.name === 'SPACE$') return ' '.repeat(n);
        if (e.name === 'STRING$') {
          const a1 = e.args[1];
          if (!a1) return null;
          if (this.isStr(a1)) {
            const t = this.strConst(a1);
            if (t === null || t === '') return null;
            const ch = String.fromCodePoint(t.codePointAt(0) as number);
            return ch.repeat(n);
          }
          const c = intArg(a1);
          return c !== null && c >= 0 && c < 0x80 ? String.fromCharCode(c).repeat(n) : null;
        }
        return null;
      }
      default: return null;
    }
  }

  // ---- 文字列式 ----
  /** 文字列式を評価して X にディスクリプタのアドレスを置く。D, Y を壊す。S は呼び出し前後で同じ */
  genStrExpr(e: Expr): void {
    if (e.k !== 'str') {
      const v = this.strConst(e);
      if (v !== null) { this.genStrExpr({ k: 'str', value: v, pos: e.pos }); return; }
    }
    switch (e.k) {
      case 'str':
        // 定数: 一時スロットを取り、本体を共有するディスクリプタにする (ヒープは使わない)
        if (this.opt.optimize) {
          this.noteTmp(e.pos);
          this.emit('leax', `${this.internString(e.value)},pcr`);
          this.needTmpLit = true;
          this.emit('lbsr', 'rt_tmp_lit');
          return;
        }
        this.pushTmp(e.pos);
        this.emit('tfr', 'x,y');
        this.emit('leax', `${this.internString(e.value)},pcr`);
        this.call('str_lit');
        return;
      case 'var':
        this.genVarAddr(e.ref);
        return;
      case 'bin':
        if (e.op !== '+') fail('Type Mismatch (文字列式に使えるのは + と比較です)', e.pos);
        this.genStrExpr(e.l);
        if (this.opt.optimize && e.r.k === 'str') {
          // 右辺が定数: 一時スロットへの変換と連結を下請けで
          this.noteTmp(e.r.pos);
          this.emit('leay', `${this.internString(e.r.value)},pcr`);
          this.noteTmp(e.pos);
          this.needTmpLit = true;
          this.needCatLit = true;
          this.emit('lbsr', 'rt_cat_lit');
          return;
        }
        if (this.opt.optimize && e.r.k === 'var' && e.r.ref.args === null) {
          // 右辺がスカラ変数: ディスクリプタのアドレスを Y に直接 (X を積まない)
          this.emit('ldy', '<WK_BSS');
          this.emit('leay', `${this.scalarOf(e.r.ref).sym},y`);
          this.noteTmp(e.pos);
          this.call('str_cat');
          return;
        }
        this.emit('pshs', 'x');
        this.genStrExpr(e.r);
        this.emit('tfr', 'x,y');
        this.emit('puls', 'x');
        this.noteTmp(e.pos);
        this.call('str_cat');
        return;
      case 'call':
        this.genStrCall(e);
        return;
      case 'fn':
        this.genFn(e);
        return;
      default:
        fail('Type Mismatch (文字列式が必要です)', e.pos);
    }
  }

  /** 文字列を返す組込関数。結果は一時スロット (X) */
  private genStrCall(e: Extract<Expr, { k: 'call' }>): void {
    const arg = (i: number): Expr => e.args[i] as Expr;
    switch (e.name) {
      case 'CHR$': this.genExpr(arg(0)); this.noteTmp(e.pos); this.call('str_chr'); return;
      case 'SPACE$': this.genExpr(arg(0)); this.noteTmp(e.pos); this.call('str_space'); return;
      case 'STR$':
        // 実数は str_str_num (B = 0 単精度 / 1 倍精度。VAL は読んだ綴りの精度)
        if (this.isValCall(arg(0))) { this.genValRaw(arg(0)); this.emit('tfr', 'a,b'); this.noteTmp(e.pos); this.call('str_str_num'); return; }
        if (this.isReal(arg(0)) || this.intMayOverflow(arg(0))) {
          this.genReal(arg(0));
          this.emit('ldb', `#${this.typeOfE(arg(0)) === 'DBL' ? 1 : 0}`);
          this.noteTmp(e.pos);
          this.call('str_str_num');
          return;
        }
        this.genExpr(arg(0)); this.noteTmp(e.pos); this.call('str_str_int'); return;
      case 'HEX$': case 'OCT$':
        // 16 ビットの範囲。実数は float_cu16 (0 方向。−65535〜65535 の外は 5)
        if (this.isReal(arg(0))) { this.genReal(arg(0)); this.call('float_cu16'); }
        else this.genExpr(arg(0));
        this.noteTmp(e.pos);
        this.call(e.name === 'HEX$' ? 'str_hex' : 'str_oct');
        return;
      case 'LEFT$':
      case 'RIGHT$':
        // X = 文字列、D = n
        this.genStrExpr(arg(0));
        this.emit('pshs', 'x');
        this.genExpr(arg(1));
        this.emit('puls', 'x');
        this.noteTmp(e.pos);
        this.call(e.name === 'LEFT$' ? 'str_left' : 'str_right');
        return;
      case 'MID$':
        // X = 文字列、D = 開始 m、Y = 長さ n (省略は 255)
        this.genStrExpr(arg(0));
        this.emit('pshs', 'x');
        this.genExpr(arg(1));
        this.emit('pshs', 'd');
        if (e.args.length === 3) this.genExpr(arg(2)); else this.emit('ldd', '#255');
        this.emit('tfr', 'd,y');
        this.emit('puls', 'd');
        this.emit('puls', 'x');
        this.noteTmp(e.pos);
        this.call('str_mid');
        return;
      case 'STRING$':
        // D = n、X = 文字列 (文字形式) または X = 0 で Y の下位 = 文字コード
        this.genExpr(arg(0));
        this.emit('pshs', 'd');
        if (this.isStr(arg(1))) {
          this.genStrExpr(arg(1));
        } else {
          this.genExpr(arg(1));
          this.emit('tfr', 'd,y');
          this.emit('ldx', '#0', '文字コード形式');
        }
        this.emit('puls', 'd');
        this.noteTmp(e.pos);
        this.call('str_string');
        return;
      case 'INKEY$': this.noteTmp(e.pos); this.call('key_inkey_str'); return;
      case 'INPUT$': this.genIntArg(arg(0)); this.noteTmp(e.pos); this.call('key_input_n'); return;
      case 'TIME$': this.noteTmp(e.pos); this.call('time_get'); return;
      case 'DATE$': this.noteTmp(e.pos); this.call('time_date_get'); return;
      default:
        fail(`${e.name} はコンパイラではまだ使えません`, e.pos);
    }
  }

  // ---- 浮動小数 ----
  private typeOfE(e: Expr): VarType {
    return this.a.exprTypes.get(e) ?? 'INT';
  }
  private isReal(e: Expr): boolean {
    return isRealType(this.a.exprTypes.get(e));
  }
  /** 実数の格納形の定数を定数領域に置き、そのラベルを返す (同じ並びは 1 つにまとめる) */
  private fconst(f: SF.Flt): string {
    const bytes = [...SF.pack(f)];
    const key = bytes.join(',');
    const found = this.fconstIndex.get(key);
    if (found) return found;
    const sym = `k_${this.fconsts.length + 1}`;
    this.fconsts.push({ sym, bytes });
    this.fconstIndex.set(key, sym);
    return sym;
  }
  private sfx(t: VarType): string {
    return t === 'DBL' ? 'd' : 's';
  }
  private sfPrec(t: VarType): SF.Prec {
    return t === 'DBL' ? 'D' : 'S';
  }
  /** 実数のスカラ変数のアドレスを X に (DP は即値、BSS は WK_BSS 相対) */
  private genScalarAddr(sc: Scalar): void {
    if (sc.loc.kind === 'dp') this.emit('ldx', `#${sc.sym}`);
    else { this.emit('ldx', '<WK_BSS'); this.emit('leax', `${sc.sym},x`); }
  }
  /** FAC をスタックへ積む (精度 t の大きさ) */
  private pushFac(t: VarType): void {
    this.emit('leas', `-${typeSize(t)},s`);
    this.emit('tfr', 's,x');
    this.call(`float_st${this.sfx(t)}`);
  }
  /** スタックの先頭の格納形を FAC へ読んで捨てる */
  private popFac(t: VarType): void {
    this.emit('tfr', 's,x');
    this.call(`float_ld${this.sfx(t)}`);
    this.emit('leas', `${typeSize(t)},s`);
  }
  /** 精度 t の [X] として直接渡せる被演算子 (同じ精度の定数・スカラ変数) なら X に置く準備を返す */
  private simpleRealOperand(e: Expr, t: VarType): (() => void) | null {
    const k = this.constFlt(e, t);
    if (k) { const sym = this.fconst(k); return () => this.emit('leax', `${sym},pcr`); }
    if (e.k === 'var' && e.ref.args === null) {
      const sc = this.scalarOf(e.ref);
      if (sc.type === t) return () => this.genScalarAddr(sc);
    }
    return null;
  }
  /** 定数式の精度 t の値 (定数でなければ null) */
  private constFlt(e: Expr, t: VarType): SF.Flt | null {
    const p = this.sfPrec(t);
    const r = this.a.realConst.get(e);
    if (r) return SF.convert(r, p);
    if (this.typeOfE(e) === 'INT') {
      const raw = constRaw(e);
      if (raw !== null) return SF.fromInt(raw, p);
    }
    return null;
  }
  /** 式に実数の部分式があるか (FAC を壊すか) */
  private touchesFac(e: Expr): boolean {
    if (this.isReal(e)) return true;
    switch (e.k) {
      case 'neg': case 'not': return this.touchesFac(e.e);
      case 'bin': return this.touchesFac(e.l) || this.touchesFac(e.r);
      case 'call': case 'fn': return e.args.some((a) => this.touchesFac(a));
      case 'var': return (e.ref.args ?? []).some((a) => this.touchesFac(a));
      default: return false;
    }
  }

  /** 式を精度 t (SNG / DBL) の値として FAC へ。倍精度 → 単精度は float_rnds、整数は float_ldi */
  genRealAs(e: Expr, t: VarType): void {
    const et = this.typeOfE(e);
    if (et === 'INT') { this.genIntAsReal(e, t); return; }
    if (t === 'DBL' && this.isValCall(e)) { this.genValRaw(e); return; }   // 倍精度の場所の VAL は読んだ綴りの精度のまま
    const k = t === 'DBL' ? this.a.realConst.get(e) : undefined;
    if (k) {   // 空白の入った整数の定数は単精度の型で倍精度の値を持つ
      this.emit('leax', `${this.fconst(SF.convert(k, 'D'))},pcr`);
      this.call('float_ldd');
      return;
    }
    this.genReal(e);
    if (et === 'DBL' && t === 'SNG') this.call('float_rnds');
  }

  /** 実数の式を FAC へ (式の型の精度。整数の式なら float_ldi) */
  genReal(e: Expr): void {
    const t = this.typeOfE(e);
    if (t === 'INT') { this.genIntAsReal(e, 'SNG'); return; }
    if (t === 'STR') fail('Type Mismatch (数値式が必要です)', e.pos);
    const k = this.a.realConst.get(e);
    if (k) {
      this.emit('leax', `${this.fconst(SF.convert(k, this.sfPrec(t)))},pcr`);
      this.call(`float_ld${this.sfx(t)}`);
      return;
    }
    switch (e.k) {
      case 'var': {
        if (e.ref.args) this.genArrayAddr(this.arrayOf(e.ref), e.ref.args);
        else this.genScalarAddr(this.scalarOf(e.ref));
        const vt = e.ref.args ? this.arrayOf(e.ref).type : this.scalarOf(e.ref).type;
        this.call(`float_ld${this.sfx(vt)}`);
        return;
      }
      case 'neg':
        this.genRealAs(e.e, t);
        this.genFacNeg();
        return;
      case 'bin':
        if (e.op === '^') return this.genPow(e.l, e.r);
        if (e.op === '+' || e.op === '-' || e.op === '*' || e.op === '/') return this.genRealBin(e.op, e.l, e.r, t);
        break;
      case 'call': return this.genRealCall(e, t);
      case 'fn': this.genFn(e); return;
      default: break;
    }
    throw new Error(`genReal: ${e.k}`);
  }

  /** FAC の符号を反転 (0 は 0 のまま) */
  private genFacNeg(): void {
    const z = this.newLabel('fz');
    this.emit('tst', '<FAC_EXP');
    this.emit('beq', z);
    this.emit('lda', '<FAC_SGN');
    this.emit('eora', '#FLT_SIGN');
    this.emit('sta', '<FAC_SGN');
    this.label(z);
  }

  /** 二項演算 (精度 t)。非可換の - / は [X] op FAC なので X に左辺 */
  private genRealBin(op: '+' | '-' | '*' | '/', l: Expr, r: Expr, t: VarType): void {
    const routine = `float_${op === '+' ? 'add' : op === '-' ? 'sub' : op === '*' ? 'mul' : 'div'}${this.sfx(t)}`;
    const commutative = op === '+' || op === '*';
    const sr = commutative ? this.simpleRealOperand(r, t) : null;
    if (sr) { this.genRealAs(l, t); sr(); this.call(routine); return; }
    const sl = this.simpleRealOperand(l, t);
    if (sl) { this.genRealAs(r, t); sl(); this.call(routine); return; }
    this.genRealAs(l, t);
    this.pushFac(t);
    this.genRealAs(r, t);
    this.emit('tfr', 's,x');
    this.call(routine);
    this.emit('leas', `${typeSize(t)},s`);
  }

  /** ^ (単精度。FAC ← [X] ^ FAC、X は底。倍精度の被演算子は単精度へ落とす) */
  private genPow(l: Expr, r: Expr): void {
    const sl = this.simpleRealOperand(l, 'SNG');
    if (sl) { this.genRealAs(r, 'SNG'); sl(); this.call('float_pow'); return; }
    this.genRealAs(l, 'SNG');
    this.pushFac('SNG');
    this.genRealAs(r, 'SNG');
    this.emit('tfr', 's,x');
    this.call('float_pow');
    this.emit('leas', '4,s');
  }

  /** 実数の比較 (精度 t)。D = [X] (左辺) と FAC (右辺) の比較 −1/0/1 → cmpd #0 で CC に (l − r の符号) */
  private genRealCompare(l: Expr, r: Expr, t: VarType): void {
    const routine = `float_cmp${this.sfx(t)}`;
    const sl = this.simpleRealOperand(l, t);
    if (sl) { this.genRealAs(r, t); sl(); this.call(routine); }
    else {
      this.genRealAs(l, t);
      this.pushFac(t);
      this.genRealAs(r, t);
      this.emit('tfr', 's,x');
      this.call(routine);
      this.emit('leas', `${typeSize(t)},s`);
    }
    this.emit('cmpd', '#0', '[左辺] と FAC (右辺) の比較 −1/0/1');
  }

  /**
   * 整数の式を実数の場所で使う: + - * 単項 - は D で計算し、あふれたら同じ式を実数で計算し直す
   * (乗算のあふれを調べるのは checkedMul が真のときだけ)。
   * (7T-BASIC 3.1 は整数の演算があふれると実数に昇格する)
   */
  private genIntAsReal(e: Expr, t: VarType): void {
    const k = this.constFlt(e, t);
    if (k) {
      this.emit('leax', `${this.fconst(k)},pcr`);
      this.call(`float_ld${this.sfx(t)}`);
      return;
    }
    const mayOverflow = e.k === 'neg' || (e.k === 'bin' && (e.op === '+' || e.op === '-' || e.op === '*'));
    if (!mayOverflow) { this.genExpr(e); this.call('float_ldi'); return; }
    const id = ++this.labelSeq;
    const slot = `ovs_${id}`;
    this.extraBssSyms.push({ sym: slot, off: this.a.bssSize + this.extraBss });
    this.extraBss += 2;
    this.emit('ldx', '<WK_BSS');
    this.emit('sts', `${slot},x`, 'あふれのときに戻すため、今の S を退避');
    const saved = this.ovTarget;
    this.ovTarget = `ov${id}`;
    this.genExpr(e);
    this.ovTarget = saved;
    this.call('float_ldi');
    this.emit('lbra', `ov${id}_end`);
    this.label(`ov${id}`);
    this.emit('ldx', '<WK_BSS');
    this.emit('lds', `${slot},x`, '整数があふれた: 実数で計算し直す');
    this.genIntDirectReal(e, t);
    this.label(`ov${id}_end`);
  }
  /** 整数の + - * 単項 - を実数で計算する (整数の演算があふれたときに計算し直す経路) */
  private genIntDirectReal(e: Expr, t: VarType): void {
    if (e.k === 'neg') { this.genIntDirectReal(e.e, t); this.genFacNeg(); return; }
    if (e.k === 'bin' && (e.op === '+' || e.op === '-' || e.op === '*') && this.typeOfE(e) === 'INT') {
      const k = this.constFlt(e, t);
      if (k) { this.emit('leax', `${this.fconst(k)},pcr`); this.call(`float_ld${this.sfx(t)}`); return; }
      const routine = `float_${e.op === '+' ? 'add' : e.op === '-' ? 'sub' : 'mul'}${this.sfx(t)}`;
      this.genIntDirectReal(e.l, t);
      this.pushFac(t);
      this.genIntDirectReal(e.r, t);
      this.emit('tfr', 's,x');
      this.call(routine);
      this.emit('leas', `${typeSize(t)},s`);
      return;
    }
    if (this.typeOfE(e) !== 'INT') { this.genRealAs(e, t); return; }
    const k = this.constFlt(e, t);
    if (k) { this.emit('leax', `${this.fconst(k)},pcr`); this.call(`float_ld${this.sfx(t)}`); return; }
    this.genExpr(e);
    this.call('float_ldi');
  }
  /** 整数の式が実数の場所で昇格し得るか (PRINT の項目など) */
  private intMayOverflow(e: Expr): boolean {
    return this.typeOfE(e) === 'INT' && (e.k === 'neg' || (e.k === 'bin' && (e.op === '+' || e.op === '-' || e.op === '*')))
      && constValue(e) === null;
  }

  /** FAC を変数 (スカラか配列要素) へ格納する。添字の計算が FAC を壊すときは FAC を退避する */
  private genStoreFac(ref: VarRef): void {
    const t = ref.args ? this.arrayOf(ref).type : this.scalarOf(ref).type;
    if (t === 'INT') { this.call('float_cint'); this.genIntStore(ref); return; }
    const st = `float_st${this.sfx(t)}`;
    if (!ref.args) { this.genScalarAddr(this.scalarOf(ref)); this.call(st); return; }
    if (!ref.args.some((a) => this.touchesFac(a))) {
      this.genArrayAddr(this.arrayOf(ref), ref.args);
      this.call(st);
      return;
    }
    this.pushFac('DBL');
    this.genArrayAddr(this.arrayOf(ref), ref.args);
    this.emit('pshs', 'x');
    this.emit('leax', '2,s');
    this.call('float_ldd');
    this.emit('puls', 'x');
    this.call(st);
    this.emit('leas', '8,s');
  }
  /** D の整数を数値変数へ (実数の変数なら float_ldi で変換) */
  private genStoreD(ref: VarRef): void {
    const t = ref.args ? this.arrayOf(ref).type : this.scalarOf(ref).type;
    if (t === 'INT') { this.genIntStore(ref); return; }
    this.call('float_ldi');
    this.genStoreFac(ref);
  }

  /** 実数を返す組込関数 */
  private genRealCall(e: Extract<Expr, { k: 'call' }>, t: VarType): void {
    const arg = (i: number): Expr => e.args[i] as Expr;
    if (SNG_FUNCS.has(e.name)) {
      this.genRealAs(arg(0), 'SNG');
      this.call(`float_${e.name.toLowerCase()}`);
      return;
    }
    switch (e.name) {
      case 'ABS':
        this.genReal(arg(0));
        this.emit('lda', '<FAC_SGN');
        this.emit('anda', '#$7F', 'ABS: 符号を消す');
        this.emit('sta', '<FAC_SGN');
        return;
      case 'INT': this.genReal(arg(0)); this.call('float_int'); return;
      case 'FIX': this.genReal(arg(0)); this.call('float_fix'); return;
      case 'CSNG': this.genRealAs(arg(0), 'SNG'); return;
      case 'CDBL':
        if (this.isValCall(arg(0))) { this.genValRaw(arg(0)); return; }
        this.genRealAs(arg(0), 'DBL');
        return;
      case 'RND':
        if (e.args.length === 0) { this.emit('leax', `${this.fconst(SF.ldi(1, 'S'))},pcr`); this.call('float_lds'); }
        else this.genRealAs(arg(0), 'SNG');
        this.call('float_rnd');
        return;
      case 'VAL':
        this.genValRaw(e);
        this.call('float_rnds');
        return;
      case 'FRE':
        this.emit('ldb', `#${this.typeOfE(arg(0)) === 'STR' ? 1 : 0}`, 'FRE: 0 数値 / 1 文字列');
        this.call('sys_fre');
        this.call('float_ldu');
        return;
      case 'VARPTR': {
        const v = arg(0);
        if (v.k !== 'var') fail('VARPTR の引数は変数です', v.pos);
        if (v.ref.args) this.genArrayAddr(this.arrayOf(v.ref), v.ref.args);
        else {
          const sc = this.scalarOf(v.ref);
          if (sc.loc.kind === 'dp') this.emit('ldx', `#${sc.sym}`);
          else { this.emit('ldx', '<WK_BSS'); this.emit('leax', `${sc.sym},x`); }
        }
        this.emit('tfr', 'x,d');
        this.call('float_ldu');
        return;
      }
      default:
        throw new Error(`genRealCall: ${e.name} (${t})`);
    }
  }
  private isValCall(e: Expr): boolean {
    return e.k === 'call' && e.name === 'VAL';
  }
  /** VAL を評価して FAC へ (精度は読んだ綴りで決まり、A = 0 単精度 / 1 倍精度。丸めない) */
  private genValRaw(e: Expr): void {
    const c = e as Extract<Expr, { k: 'call' }>;
    this.genStrExpr(c.args[0] as Expr);
    this.call('str_val_num');
  }

  // ---- 文 ----
  /** 整数の引数を D に置く。浮動小数の定数は型付けが整数化した値 (folded) を使う */
  private genIntArg(e: Expr): void {
    const f = this.a.folded.get(e);
    if (f !== undefined) { this.loadImm(f); return; }
    // 実行時の実数: 横座標・半径は 0 方向 (float_fixi)、それ以外は最近接 (genExpr の float_cint)
    if (this.a.fixArgs.has(e)) { this.genReal(e); this.call('float_fixi'); return; }
    this.genExpr(e);
  }
  /** FAC が負 (0 でない) なら Illegal Function Call (アドレス・秒数。7T-BASIC 3.1 は負を誤りにする) */
  private genFacNonNegative(): void {
    const ok = this.newLabel('nn');
    this.emit('tst', '<FAC_EXP');
    this.emit('beq', ok);
    this.emit('tst', '<FAC_SGN');
    this.jumpIfc('lbmi');
    this.label(ok);
  }
  /** コンパイル時に決まる整数の引数の値 (無ければ null) */
  private argConst(e: Expr): number | null {
    return this.a.folded.get(e) ?? constValue(e);
  }
  private loadImm(v: number): void {
    if (v === 0) { this.emit('clra'); this.emit('clrb'); return; }
    this.emit('ldd', `#${immText(v)}`);
  }
  /** 引数を積む (null は省略 = -1、または dflt) */
  private pushArg(e: Expr | null, dflt = -1): void {
    if (e === null) this.loadImm(dflt);
    else this.genIntArg(e);
    this.emit('pshs', 'd');
  }
  /** #target fm77av の 320 モードで使えない語の前に置く検査 (タイプ B に GET BLOCK 1 が無い) */
  private genNot320(): void {
    if (this.opt.target !== 'fm77av') return;
    this.emit('ldx', '#WK_AV');
    this.emit('ldb', 'AV_SUBMON,x');
    this.emit('cmpb', '#AV_MON_B');
    this.jumpIfc('lbeq');
  }

  /** AV 拡張の文。引数は D・X か、書いた順に積んだスタックで渡す (並びは src/lib/av/ の各ルーチンの先頭の説明) */
  private genAv(word: AvWord, args: (Expr | null)[]): void {
    const stack = (routine: string): void => {
      for (const a of args) this.pushArg(a);
      this.call(routine);
      this.emit('leas', `${args.length * 2},s`);
    };
    switch (word) {
      case 'FMREG':
        // レジスタと値は 0〜255。外は Illegal Function Call
        this.genDX(args[0] as Expr, args[1] as Expr);
        this.emit('cmpd', '#255');
        this.jumpIfc('lbhi');
        this.emit('cmpx', '#255');
        this.jumpIfc('lbhi');
        this.emit('pshs', 'b');
        this.emit('tfr', 'x,d');
        this.emit('puls', 'a');
        this.call('av_opn_wr');
        return;
      case 'FM': stack('av_fm'); return;
      case 'PALETTE': stack('av_palette'); return;
      case 'PAGE': this.genDX(args[0] as Expr, args[1] as Expr); this.call('av_page'); return;
      case 'SCROLL':
        this.pushArg(args[2] ?? null);
        this.genDX(args[0] as Expr, args[1] as Expr);
        this.call('av_scroll');
        this.emit('leas', '2,s');
        return;
      case 'ALU': stack('av_alu'); return;
      case 'ALINE': stack('av_aline'); return;
      case 'SCREEN@': this.genIntArg(args[0] as Expr); this.call('av_screen'); return;
    }
  }

  /** D = d、X = x (null は省略 = -1) */
  private genDX(d: Expr | null, x: Expr | null): void {
    const xc = x === null ? -1 : this.argConst(x);
    if (xc !== null) {
      if (d === null) this.loadImm(-1); else this.genIntArg(d);
      this.emit('ldx', `#${immText(xc)}`);
      return;
    }
    // x がスカラ整数変数なら積まずに後で読む (読み出しは誤りも副作用も無い)
    const xs = this.opt.optimize && x !== null && x.k === 'var' && x.ref.args === null ? this.intSimple(x) : null;
    if (xs !== null) {
      if (d === null) this.loadImm(-1); else this.genIntArg(d);
      this.emit('ldx', xs);
      return;
    }
    this.genIntArg(x as Expr);
    this.emit('pshs', 'd');
    if (d === null) this.loadImm(-1); else this.genIntArg(d);
    this.emit('puls', 'x');
  }
  /** Illegal Function Call (5) へ飛ぶ (引数の範囲外が実行時に分かったとき) */
  private jumpIfc(cond: string): void {
    this.needErrIfc = true;
    this.emit(cond, 'rt_err_ifc');
  }
  /**
   * アドレス (PEEK / POKE。0〜65535、外は Illegal Function Call) を X に置く。
   * 定数は 65535 まで書ける。整数式は 0〜32767 (負は誤り)。D を壊す
   */
  private genAddr(e: Expr): void {
    const c = this.argConst(e);
    if (c !== null) {
      if (c < 0 || c > 0xFFFF) { this.jumpIfc('lbra'); return; }
      this.emit('ldx', `#$${c.toString(16).toUpperCase().padStart(4, '0')}`);
      return;
    }
    if (this.isReal(e)) {
      // 実数のアドレス: 負は 5、それ以外は float_cu16 (0 方向。65536 以上は 5)
      this.genReal(e);
      this.genFacNonNegative();
      this.call('float_cu16');
      this.emit('tfr', 'd,x');
      return;
    }
    this.genExpr(e);
    this.emit('tsta');
    this.jumpIfc('lbmi');
    this.emit('tfr', 'd,x');
  }
  /** 定数の表を作り、そのラベルを返す */
  private table(words: number[], note: string): string {
    const sym = `t_${this.tables.length + 1}`;
    this.tables.push({ sym, words, note });
    return sym;
  }
  /** 整数の並びを、すべて定数なら表に、そうでなければスタック上に作る (先頭が低いアドレス) */
  private genWordList(items: Expr[], note: string): { kind: 'table'; sym: string } | { kind: 'stack'; bytes: number } {
    const consts = items.map((e) => this.argConst(e));
    if (consts.every((c) => c !== null)) return { kind: 'table', sym: this.table(consts as number[], note) };
    for (let i = items.length - 1; i >= 0; i--) this.pushArg(items[i] as Expr);
    return { kind: 'stack', bytes: 2 * items.length };
  }
  /** 配列のヘッダのアドレスを X、要素の大きさを B、形式を A に置く (gfx_get_chr ほか) */
  private genArrayHeader(ref: VarRef, form: number): void {
    const ar = this.arrayOf(ref);
    this.emit('ldx', '<WK_BSS');
    this.emit('leax', `${ar.sym},x`, `${ar.name} のヘッダ`);
    this.emit('ldb', `#${ar.elemBytes}`, '要素の大きさ');
    this.emit('lda', `#${form}`, `形式 ${form}`);
  }

  private genN3Stmt(s: Stmt): void {
    switch (s.k) {
      // ---- 音 ----
      case 'beep':
        this.call('snd_beep');
        return;
      case 'sound':
        this.genDX(s.r, s.d);
        this.call('snd_sound');
        return;
      case 'play': {
        // snd_play: X = 声 0、Y = 声 1、2,s = 声 2 (省略は 0)。声 2 → 声 1 → 声 0 の順に評価して積む
        const [v0, v1, v2] = [s.voices[0] ?? null, s.voices[1] ?? null, s.voices[2] ?? null];
        for (const v of [v2, v1]) {
          if (v) this.genStrExpr(v); else this.emit('ldx', '#0', '省略した声');
          this.emit('pshs', 'x');
        }
        if (v0) this.genStrExpr(v0); else this.emit('ldx', '#0', '省略した声');
        this.emit('puls', 'y', '声 1 (,s に声 2 が残る)');
        this.call('snd_play');
        this.emit('leas', '2,s');
        return;
      }
      // ---- 時間と割り込み ----
      case 'timeset': this.genStrExpr(s.e); this.call('time_set'); return;
      case 'dateset': this.genStrExpr(s.e); this.call('time_date_set'); return;
      case 'alarm': this.genStrExpr(s.e); this.call('time_alarm'); return;
      case 'interval': {
        // 秒数は 0 方向へ切り捨てて 1〜65535 (0 は time_interval が 5、負・65536 以上は 5)
        const c = this.argConst(s.e);
        if (c !== null) {
          if (c < 0 || c > 0xFFFF) { this.jumpIfc('lbra'); return; }
          this.loadImm(c);
        } else if (this.isReal(s.e)) {
          // 実数の秒数: 0 方向へ切り捨て (float_fix)、負は 5、float_cu16 (65536 以上は 5)
          this.genReal(s.e);
          this.call('float_fix');
          this.genFacNonNegative();
          this.call('float_cu16');
        } else {
          this.genExpr(s.e);
          this.emit('tsta');
          this.jumpIfc('lbmi');
        }
        this.call('time_interval');
        return;
      }
      case 'evctl':
      case 'onevent': {
        // 対象 A: 0 TIME、1 INTERVAL、2 + n KEY(n) (time_ctl / time_on_set)
        if (s.ev === 'KEY') {
          this.genIntArg(s.n as Expr);
          this.emit('cmpd', '#10');
          this.jumpIfc('lbhi');
          this.emit('addb', '#2');
          this.emit('tfr', 'b,a', '対象 2 + n (KEY(n))');
        } else {
          this.emit('lda', `#${s.ev === 'TIME' ? 0 : 1}`, `対象 ${s.ev}`);
        }
        if (s.k === 'evctl') {
          this.emit('ldb', `#EVM_${s.mode}`);
          this.call('time_ctl');
        } else {
          this.emit('leax', `${this.targetLabel(s.target, s.pos)},pcr`, '割込みルーチンの飛び先');
          this.call('time_on_set');
        }
        return;
      }
      // ---- 画面と周辺 ----
      case 'locate':
        if (this.opt.optimize && s.s === null) {
          this.genDX(s.x, s.y);
          this.needLocate2 = true;
          this.emit('lbsr', 'rt_locate2');
          return;
        }
        this.pushArg(s.s);
        this.genDX(s.x, s.y);
        this.call('con_locate');
        this.emit('leas', '2,s');
        return;
      case 'width': this.genDX(s.c, s.l); this.call('con_width'); return;
      case 'console':
        for (let i = 0; i < 4; i++) this.pushArg(s.args[i] ?? null);
        this.call('con_console');
        this.emit('leas', '8,s');
        return;
      case 'color': this.genDX(s.f, s.b); this.call('con_color'); return;
      case 'palette': this.genDX(s.p, s.c); this.call('gfx_palette'); return;
      case 'screen': this.genDX(s.w, s.d); this.call('gfx_screen'); return;
      case 'av': this.genAv(s.word, s.args); return;
      case 'keydef':
        this.genStrExpr(s.e);
        this.emit('pshs', 'x');
        this.genIntArg(s.n);
        this.emit('puls', 'x');
        this.call('con_keydef');
        return;
      case 'keylist': this.call('con_keylist'); return;
      case 'poke': {
        // 値は 0〜255、アドレスは 0〜65535。外は Illegal Function Call
        const v = this.argConst(s.v);
        if (v !== null && (v < 0 || v > 255)) { this.jumpIfc('lbra'); return; }
        if (v === null) {
          this.genIntArg(s.v);
          this.emit('cmpd', '#255');
          this.jumpIfc('lbhi');
          this.emit('pshs', 'b');
        }
        this.genAddr(s.a);
        if (v === null) this.emit('puls', 'b'); else this.emit('ldb', `#${v}`);
        this.emit('stb', ',x', 'POKE (RAM モード移行後のメインメモリ)');
        return;
      }
      // ---- グラフィックス ----
      case 'pset':
        this.pushArg(s.x); this.pushArg(s.y); this.pushArg(s.c); this.pushFunc(s.f);
        if (s.reset) this.emit('ldb', '#1', 'PRESET'); else this.emit('clrb', '', 'PSET');
        this.call('gfx_pset');
        this.emit('leas', '8,s');
        return;
      case 'line':
        if (s.chr) {
          if (s.p1) { this.pushArg(s.p1[0]); this.pushArg(s.p1[1]); }
          else { this.pushArg(null, 0); this.pushArg(null, 0x8000); }
          this.pushArg(s.p2[0]); this.pushArg(s.p2[1]);
          this.pushArg(s.c, 0); this.pushArg(null, s.box | (s.c === null ? 0x100 : 0));
          this.genStrExpr(s.chr);
          this.call('gfx_line_chr');
          this.emit('leas', '12,s');
          return;
        }
        if (s.p1) { this.pushArg(s.p1[0]); this.pushArg(s.p1[1]); }
        else { this.pushArg(null, 0); this.pushArg(null, 0x8000); }
        this.pushArg(s.p2[0]); this.pushArg(s.p2[1]);
        this.pushFunc(s.f); this.pushArg(s.c); this.pushArg(null, s.box);
        this.call('gfx_line');
        this.emit('leas', '14,s');
        return;
      case 'connect': {
        if (s.pts.length > 255) fail('CONNECT の点が多すぎます (255 個まで)', s.pos);
        const list = this.genWordList(s.pts.flat(), 'CONNECT の点 [横][縦]');
        if (list.kind === 'table') this.emit('leax', `${list.sym},pcr`); else this.emit('leax', ',s');
        this.emit('ldb', `#${s.pts.length}`, '点の数');
        this.call('gfx_connect');
        if (list.kind === 'stack') this.emit('leas', `${list.bytes},s`);
        return;
      }
      case 'circle': return this.genCircle(s);
      case 'paint': {
        if (s.borders.length > 8) { this.comment('PAINT: 境界色が 9 色以上なので何も描かない'); return; }
        const list = s.borders.length > 0 ? this.genWordList(s.borders, 'PAINT の境界色') : null;
        this.pushArg(s.x); this.pushArg(s.y); this.pushArg(s.p);
        if (list === null) this.emit('ldx', '#0', '境界色なし (塗色が境界)');
        else if (list.kind === 'table') this.emit('leax', `${list.sym},pcr`);
        else this.emit('leax', '6,s', '境界色の並び');
        this.emit('ldb', `#${s.borders.length}`);
        this.call('gfx_paint');
        this.emit('leas', `${6 + (list?.kind === 'stack' ? list.bytes : 0)},s`);
        return;
      }
      case 'symbol':
        this.pushArg(s.x); this.pushArg(s.y); this.pushArg(s.w); this.pushArg(s.h);
        this.pushArg(s.c); this.pushArg(s.a); this.pushFunc(s.f);
        this.genStrExpr(s.s);
        this.call('gfx_symbol');
        this.emit('leas', '14,s');
        return;
      case 'gcursor': {
        this.pushArg(s.x); this.pushArg(s.y); this.pushArg(s.c);
        this.emit('ldb', `#${s.pairs.length}`, '組の数');
        this.call('gfx_gcursor');
        this.emit('leas', '6,s');
        // X = 読んだ座標の並び (各 [X:2][Y:2])。受け皿へ書いた順に格納する
        this.emit('pshs', 'x');
        s.pairs.forEach(([a, b], i) => {
          for (const [ref, off] of [[a, 4 * i], [b, 4 * i + 2]] as [VarRef, number][]) {
            this.emit('ldx', ',s');
            this.emit('ldd', `${off},x`);
            this.genStoreD(ref);
          }
        });
        this.emit('leas', '2,s');
        return;
      }
      case 'getat': {
        this.genNot320();
        const form = s.g ? (s.attr ? 4 : 3) : (s.attr ? 2 : 1);
        if (!s.g) {
          for (const e of s.rect) this.pushArg(e);
          this.genArrayHeader(s.arr, form);
          this.call('gfx_get_chr');
          this.emit('leas', '8,s');
          return;
        }
        const list = s.colors.length > 0 ? this.genWordList(s.colors, 'GET@ のパレットコード') : null;
        for (const e of s.rect) this.pushArg(e);
        this.pushArg(null, s.colors.length);
        if (list === null) this.emit('ldy', '#0', '色の省略 (背景色以外)');
        else if (list.kind === 'table') this.emit('leay', `${list.sym},pcr`);
        else this.emit('leay', '10,s', '色の並び');
        this.genArrayHeader(s.arr, form);
        this.call('gfx_get_blk');
        this.emit('leas', `${10 + (list?.kind === 'stack' ? list.bytes : 0)},s`);
        return;
      }
      case 'putat': {
        this.genNot320();
        const graphic = s.f !== null;
        const form = graphic ? (s.attr ? 4 : 3) : (s.attr ? 2 : 1);
        for (const e of s.rect) this.pushArg(e);
        if (graphic) this.pushFunc(s.f);
        this.pushArg(s.c);
        this.genArrayHeader(s.arr, form);
        this.call(graphic ? 'gfx_put_blk' : 'gfx_put_chr');
        this.emit('leas', `${graphic ? 12 : 10},s`);
        return;
      }
      default:
        throw new Error(`genN3Stmt: ${s.k}`);
    }
  }

  /** 機能コード (省略は -1) を積む */
  private pushFunc(f: number | null): void {
    this.pushArg(null, f ?? -1);
  }

  /**
   * CIRCLE: X、Y、半径、色、機能、塗りを積み、X = [比率 Q:2][開始 k:2][終了 k:2]。
   * 比率は ×256 を 0 方向へ、開始・終了は ×64 を最近接へ (省略は 115、0、0)。明示した値は 0〜1 の外なら
   * Illegal Function Call。整数式は 0 か 1 だけが範囲内
   */
  private genCircle(s: Extract<Stmt, { k: 'circle' }>): void {
    const parts: { e: Expr | null; dflt: number; scale: 256 | 64 }[] = [
      { e: s.ratio, dflt: 115, scale: 256 }, { e: s.start, dflt: 0, scale: 64 }, { e: s.end, dflt: 0, scale: 64 },
    ];
    const consts = parts.map((p) => (p.e === null ? p.dflt : this.a.circleConst.get(p.e) ?? null));
    if (consts.some((c) => c === -1)) { this.jumpIfc('lbra'); return; }
    const allConst = consts.every((c) => c !== null);
    if (!allConst) {
      // 並びをスタックに作る (終了 → 開始 → 比率の順に積み、比率が低いアドレス)
      for (let i = 2; i >= 0; i--) {
        const p = parts[i] as (typeof parts)[number];
        const c = consts[i] ?? null;
        if (c !== null) this.loadImm(c);
        else if (this.isReal(p.e as Expr)) {
          // 実数: 0〜1 を確かめてから 比率×256 は 0 方向 (float_fixi)、開始・終了×64 は最近接 (float_cint)
          this.genRealAs(p.e as Expr, 'SNG');
          this.genFacNonNegative();
          this.emit('leax', `${this.fconst(SF.ldi(1, 'S'))},pcr`);
          this.call('float_cmps');
          this.emit('cmpd', '#0', '1 − 値 が負なら範囲外');
          this.jumpIfc('lblt');
          this.emit('leax', `${this.fconst(SF.ldi(p.scale, 'S'))},pcr`);
          this.call('float_muls');
          this.call(p.scale === 256 ? 'float_fixi' : 'float_cint');
        } else {
          this.genExpr(p.e as Expr);
          this.emit('cmpd', '#1', '0〜1 の外は Illegal Function Call');
          this.jumpIfc('lbhi');
          if (p.scale === 256) { this.emit('tfr', 'b,a'); this.emit('clrb', '', '×256'); }
          else { this.emit('lda', '#64'); this.emit('mul', '', '×64'); }
        }
        this.emit('pshs', 'd');
      }
    }
    this.pushArg(s.x); this.pushArg(s.y); this.pushArg(s.r); this.pushArg(s.c); this.pushFunc(s.f);
    this.pushArg(null, s.fill ? 1 : 0);
    if (allConst) this.emit('leax', `${this.table(consts as number[], 'CIRCLE の比率×256・開始×64・終了×64')},pcr`);
    else this.emit('leax', '12,s', '比率・開始・終了の並び');
    this.call('gfx_circle');
    this.emit('leas', `${allConst ? 12 : 18},s`);
  }

  // ---- 共通ルーチンと定数 ----
  private runtimeHelpers(): void {
    for (const ar of this.arrayHelpers.values()) {
      this.blank();
      this.comment(`${ar.name}() の要素のアドレス。入口: D = 添字 / 出口: X = 要素のアドレス。D 破壊`);
      this.label(`rt_ax_${ar.sym}`);
      this.needErrSubscript = true;
      this.emit('cmpd', `#${ar.sizes[0]}`);
      this.emit('lbhs', 'rt_err_subscript');
      this.genElemAddr(ar);
      this.emit('rts');
    }
    if (this.needTmpLit) {
      this.blank();
      this.comment('文字列定数を一時スロットのディスクリプタに。入口: X = 文字列定数 / 出口: X = 一時スロット。A, B, Y, CC 破壊');
      this.label('rt_tmp_lit');
      this.emit('pshs', 'x');
      this.call('str_tmp_push');
      this.emit('tfr', 'x,y');
      this.emit('puls', 'x');
      this.emit('lbra', this.use('str_lit'));
    }
    if (this.needCatLit) {
      this.blank();
      this.comment('文字列 + 文字列定数。入口: X = 左辺、Y = 文字列定数 / 出口: X = 結果の一時スロット');
      this.label('rt_cat_lit');
      this.emit('pshs', 'x');
      this.emit('tfr', 'y,x');
      this.emit('lbsr', 'rt_tmp_lit');
      this.emit('tfr', 'x,y');
      this.emit('puls', 'x');
      this.emit('lbra', this.use('str_cat'));
    }
    if (this.needScreen2) {
      this.blank();
      this.comment('SCREEN(X,Y) (3 つ目の引数の省略 = -1 を積んで con_screen_fn)。入口: D = X、X = Y / 出口: D');
      this.label('rt_screen2');
      this.emit('ldy', '#-1');
      this.emit('pshs', 'y');
      this.call('con_screen_fn');
      this.emit('puls', 'y,pc');
    }
    if (this.needLocate2) {
      this.blank();
      this.comment('LOCATE X,Y (3 つ目の引数の省略 = -1 を積んで con_locate)。入口: D = X、X = Y / 出口: A, B, X, Y, CC 破壊');
      this.label('rt_locate2');
      this.emit('ldy', '#-1');
      this.emit('pshs', 'y');
      this.call('con_locate');
      this.emit('puls', 'y,pc');
    }
    if (this.needPrintLit) {
      this.blank();
      this.comment('文字列定数 ([len:1][bytes]) からディスクリプタをスタック上に作って con_print を呼ぶ');
      this.comment('入口: X = 文字列定数 / 出口: A, B, X, Y 破壊');
      this.label('rt_print_lit');
      this.emit('ldb', ',x+', 'len');
      this.emit('pshs', 'x', 'ptr');
      this.emit('pshs', 'b', '[len][ptr]');
      this.emit('leax', ',s');
      this.call('con_print');
      this.emit('leas', '3,s');
      this.emit('rts');
    }
    if (this.needErrOverflow) {
      this.blank();
      this.label('rt_err_overflow');
      this.emit('lda', `#${ERR_OVERFLOW}`, 'Overflow');
      this.call('err_raise');
    }
    if (this.needErrSubscript) {
      this.blank();
      this.label('rt_err_subscript');
      this.emit('lda', `#${ERR_SUBSCRIPT}`, 'Subscript Out Of Range');
      this.call('err_raise');
    }
    if (this.needErrIfc) {
      this.blank();
      this.label('rt_err_ifc');
      this.emit('lda', `#${ERR_ILLEGAL_FUNCTION_CALL}`, 'Illegal Function Call');
      this.call('err_raise');
    }
  }

  private dataArea(): void {
    if (this.fconsts.length > 0) {
      this.blank();
      this.comment('実数の定数 (格納形。単精度 4 B / 倍精度 8 B)');
      for (const k of this.fconsts) this.out.push(`${k.sym.padEnd(15)} fcb     ${k.bytes.map((b) => '$' + b.toString(16).toUpperCase().padStart(2, '0')).join(',')}`);
    }
    if (this.tables.length > 0) {
      this.blank();
      this.comment('定数の表 (点の並び、色の並び、CIRCLE の比率・開始・終了。各 2 B)');
      for (const t of this.tables) this.out.push(`${t.sym.padEnd(15)} fdb     ${t.words.map((w) => w & 0xFFFF).join(',')}`.padEnd(47) + ` ; ${t.note}`);
    }
    if (this.strings.length > 0) {
      this.blank();
      this.comment('文字列定数 (先頭 1 バイトが長さ)');
      for (const s of this.strings) {
        this.out.push(`${s.sym.padEnd(15)} fcb     ${s.bytes.length}`);
        this.emitBytes(s.bytes);
      }
    }
    if (this.a.hasData) this.genDataStream();
    if (this.a.needStmtIndex) {
      this.blank();
      this.comment('RESUME の再開表: 文の通し番号 → prog_main からのオフセット');
      this.comment('prog_stmt_tbl = その文の先頭 (IF の節の中なら IF の先頭)、prog_stmtn_tbl = 次の文');
      this.label('prog_stmt_tbl');
      for (const lab of this.resumeSame) this.out.push(`                fdb     ${lab}-prog_main`);
      this.label('prog_stmtn_tbl');
      for (let n = 0; n < this.resumeSame.length; n++) this.out.push(`                fdb     stn_${n}-prog_main`);
    }
    this.blank();
    this.comment('BSS とヒープの大きさ (core_entry が参照)');
    for (const b of this.extraBssSyms) this.out.push(`${b.sym.padEnd(15)} equ     ${b.off}`.padEnd(47) + ' ; 整数のあふれの昇格で S を退避 (BSS)');
    this.out.push(`${'prog_bss_size'.padEnd(15)} fdb     ${this.a.bssSize + this.extraBss}`);
    // 定数の CLEAR n が既定より大きければ、その大きさを取っておく
    let heap = HEAP_DEFAULT;
    for (const line of this.a.program.lines) {
      for (const s of lineStmts(line)) {
        const c = s.k === 'clear' && s.size !== null ? this.argConst(s.size) : null;
        if (c !== null && c <= 0x7FFF - 0x800) heap = Math.max(heap, c);
      }
    }
    this.out.push(`${'prog_heap_size'.padEnd(15)} fdb     ${this.a.usesStrings ? heap : 0}`.padEnd(48) + (this.a.usesStrings && heap === HEAP_DEFAULT ? '; 既定の大きさ' : ''));
    this.blank();
    this.out.push('                end');
  }

  /** DATA ストリーム: $01 <行番号:2> / $02 <len:1> <bytes> ... / $00 */
  private genDataStream(): void {
    this.blank();
    this.comment('DATA ストリーム。値は文字列のまま置き、型は READ 側で決める');
    this.label('prog_data');
    for (const line of this.a.program.lines) {
      const items: DataItem[] = [];
      for (const s of lineStmts(line)) if (s.k === 'data') items.push(...s.items);
      if (items.length === 0) continue;
      if (line.lineNo !== null) this.label(dataLabel(String(line.lineNo)));
      if (line.label !== null) this.label(dataLabel('@' + line.label));
      this.out.push(`                fcb     DATA_TAG_LINE`.padEnd(47) + ` ; ${line.lineNo ?? ''} 行`);
      this.out.push(`                fdb     ${line.lineNo ?? 0}`);
      for (const it of items) {
        const bytes = encodeString(it.text);
        if (bytes.length > 255) fail('String Too Long (DATA の値は 255 文字まで)', line.pos);
        this.out.push(`                fcb     DATA_TAG_ITEM,${bytes.length}`);
        this.emitBytes(bytes);
      }
    }
    this.out.push('                fcb     DATA_TAG_END');
  }

  /** 印字可能 ASCII (`"` を除く) は fcc、それ以外は fcb で出す */
  private emitBytes(bytes: number[]): void {
    let run: number[] = [];
    const flush = (): void => {
      if (run.length === 0) return;
      const text = String.fromCharCode(...run);
      this.out.push(`                fcc     "${text}"`);
      run = [];
    };
    let others: number[] = [];
    const flushOthers = (): void => {
      if (others.length === 0) return;
      this.out.push(`                fcb     ${others.map((b) => '$' + b.toString(16).toUpperCase().padStart(2, '0')).join(',')}`);
      others = [];
    };
    for (const b of bytes) {
      if (b >= 0x20 && b <= 0x7E && b !== 0x22) { flushOthers(); run.push(b); }
      else { flush(); others.push(b); }
    }
    flush();
    flushOthers();
  }
}

/** 即値の綴り (32768 以上は 16 進。負はそのまま) */
function immText(v: number): string {
  if (v >= 0x8000) return '$' + (v & 0xFFFF).toString(16).toUpperCase().padStart(4, '0');
  return String(toInt16(v));
}

/**
 * PRINT USING の書式 (定数) のどの数値欄にも `.` と `^^^^` が無いか (con_using_i16 を使えるか)。
 * con_using_scan と同じ規則で書式を先頭からたどり、値が当たり得る欄をすべて見る (decimal.ts の参照モデル)
 */
export function usingIntOnly(text: string): boolean {
  const fmt = String.fromCharCode(...encodeString(text));
  let pos = 0;
  while (pos < fmt.length) {
    const k = fieldKindAt(fmt, pos);
    if (k === 0) { pos += fmt[pos] === '_' && pos + 1 < fmt.length ? 2 : 1; continue; }
    if (k === 4) {
      const f = parseNumField(fmt, pos);
      if (f.dot || f.expo) return false;
      pos += f.len;
    } else if (k === 2) {
      let j = pos + 1;
      while (fmt[j] !== '&') j++;
      pos = j + 1;
    } else {
      pos++;
    }
  }
  return true;
}

/** RESTORE の飛び先ラベル (ラベルは dl_<名前>) */
function dataLabel(target: string): string {
  return target.startsWith('@') ? `dl_${target.slice(1)}` : `d_${target}`;
}

/** 文字列定数をバイト列にする。半角カタカナ (U+FF61〜U+FF9F) は $A1〜$DF */
export function encodeString(text: string): number[] {
  const out: number[] = [];
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    if (c < 0x80) out.push(c);
    else if (c >= 0xFF61 && c <= 0xFF9F) out.push(c - 0xFF61 + 0xA1);
    else if (c === 0xA5) out.push(0x5C);          // ¥
    else out.push(0x3F);                          // 表せない文字は '?'
  }
  return out;
}

export function generate(analyzed: Analyzed, opt: CodegenOptions): CodegenResult {
  return new Codegen(analyzed, opt).generate();
}
