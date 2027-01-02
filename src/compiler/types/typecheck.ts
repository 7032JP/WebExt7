// typecheck.ts — 静的型付けと記号表
//
// 型は整数・単精度・倍精度・文字列。型の決まり方:
//   接尾辞 % → 整数。$ → 文字列。接尾辞なし → DEFINT / DEFSNG / DEFDBL / DEFSTR で宣言した頭文字なら
//   その型、宣言が無ければ単精度 (defaultInt なら整数)。! → 単精度、# → 倍精度。
// DEFINT / DEFSNG / DEFDBL / DEFSTR はテキスト順に効く。
// 変数の置き場: 数値のスカラは DP $40〜$BF (128 バイト)、入り切らない分と配列・FOR の作業域・
// 文字列ディスクリプタ (3 B)・DEF FN の仮引数 (隠し変数) は BSS。
// 文と組込関数の整数の引数に書いた浮動小数の定数 (`PSET (100.6,10.6)` など) は
// コンパイル時に単精度へ丸めてから整数化する (横座標・半径・INTERVAL の秒数は 0 方向、それ以外は最近接)。
// CIRCLE の比率は 256 倍して 0 方向、開始・終了は 64 倍して最近接で整数化する。
// 浮動小数の値が実行時に来る式は、実行時に整数化する。

import { fail, type Pos } from '../errors.ts';
import type { Expr, Line, Program, Stmt, Suffix, VarRef } from '../parser/ast.ts';
import * as SF from '../float/softfloat.ts';
import { fltToBytes, FltOverflow, parseNumber } from '../float/decimal.ts';

export type VarType = 'INT' | 'SNG' | 'DBL' | 'STR';
/** 数値の型か */
export function isNumType(t: VarType | undefined): boolean {
  return t === 'INT' || t === 'SNG' || t === 'DBL';
}
/** 実数の型か */
export function isRealType(t: VarType | undefined): t is 'SNG' | 'DBL' {
  return t === 'SNG' || t === 'DBL';
}
/** 格納の大きさ (整数 2、単精度 4、倍精度 8、文字列ディスクリプタ 3) */
export function typeSize(t: VarType): number {
  return t === 'INT' ? 2 : t === 'SNG' ? 4 : t === 'DBL' ? 8 : 3;
}
/** 型宣言子 */
export const TYPE_CHAR: Record<VarType, string> = { INT: '%', SNG: '!', DBL: '#', STR: '$' };
/** 数値の型の昇格 */
export function promote(a: VarType, b: VarType): VarType {
  if (a === 'DBL' || b === 'DBL') return 'DBL';
  if (a === 'SNG' || b === 'SNG') return 'SNG';
  return 'INT';
}
export type VarLoc = { kind: 'dp'; off: number } | { kind: 'bss'; off: number };

export interface Scalar {
  name: string;      // BASIC の名前
  sym: string;       // asm の記号 (v_NAME / vf_NAME / vd_NAME / sv_NAME、DEF FN の仮引数は fn_ / fnf_ / fnd_ / fns_ で始まる)
  loc: VarLoc;
  type: VarType;
}

export interface ArrayInfo {
  name: string;
  sym: string;       // asm の記号 (a_NAME / af_NAME / ad_NAME / sa_NAME)。BSS 先頭からのオフセットの equ
  sizes: number[];   // 各次元の要素数 (上限 + 1)
  bssOff: number;    // ヘッダ先頭の BSS オフセット
  headerBytes: number;
  elemBytes: number; // 整数 2、文字列 3、単精度 4、倍精度 8
  type: VarType;
  declaredAt: Pos | null;
}

export interface ForInfo {
  id: number;
  v: Scalar;
  toConst: number | null;      // 整数の制御変数で終値が定数ならその値 (実数のときは null)
  stepConst: number | null;    // 整数の制御変数で増分が定数ならその値 (STEP 省略は 1。実数のときは null)
  limOff: number | null;       // 終値の BSS オフセット (定数なら null)
  stepOff: number | null;      // 増分の BSS オフセット (定数なら null)
  /** 実数の制御変数のとき: 終値・増分の定数 (制御変数の精度へ変換したもの。null は BSS に置く) */
  toReal: SF.Flt | null;
  stepReal: SF.Flt | null;
}

export interface WhileInfo {
  id: number;
}

/** DEF FN の定義 (有効な定義は実行時の印で決まる) */
export interface FnDef {
  name: string;
  suffix: Suffix;
  type: VarType;
  params: { ref: VarRef; hidden: Scalar }[];
  body: Expr;
  pos: Pos;
  /** 同じ関数の定義の中の通し番号 (1 から。実行した DEF FN の番号を印に置く) */
  index: number;
  /** 関数ごとの印 (BSS 1 B。0 は未定義) */
  flag: Scalar;
}

export interface AnalyzeOptions {
  /** 接尾辞なしで、DEFINT / DEFSNG / DEFDBL / DEFSTR の宣言も無い変数を INT16 として扱う */
  defaultInt: boolean;
  /** DP に入り切らないとき使用の重みの順に DP へ入れる。--no-opt では偽 */
  optimize?: boolean;
}

export interface Analyzed {
  program: Program;
  whiles: Map<Stmt, WhileInfo>;         // WHILE 文 → 情報
  wends: Map<Stmt, WhileInfo>;          // WEND 文 → 対応する WHILE
  scalars: Map<string, Scalar>;         // 鍵は、整数は名前、それ以外は名前 + 型宣言子
  arrays: Map<string, ArrayInfo>;       // 同上
  fors: Map<Stmt, ForInfo>;             // FOR 文 → 情報
  nexts: Map<Stmt, ForInfo[]>;          // NEXT 文 → 消化する FOR (内側から)
  targets: Map<string, string>;         // 飛び先 ("100" / "@NAME") → asm ラベル
  refScalar: Map<VarRef, Scalar>;       // 解決済みのスカラ参照 (DEF FN の仮引数は隠し変数)
  refArray: Map<VarRef, ArrayInfo>;     // 解決済みの配列参照
  exprTypes: Map<Expr, VarType>;        // 式の型
  fnKeys: Map<Expr, string>;            // FN 呼び出し → 関数の鍵 (整数は名前、それ以外は名前 + 型宣言子)
  fnStmts: Map<Stmt, FnDef>;            // DEF FN 文 → 定義
  fnByKey: Map<string, FnDef[]>;        // 関数の鍵 → すべての定義 (テキスト順)
  fnDefList: FnDef[];                   // すべての定義 (テキスト順)
  dataLines: Set<string>;               // DATA を持つ行 ("100" / "@NAME")
  onErrorTargets: Set<string>;          // ON ERROR GOTO の飛び先
  hasData: boolean;                     // DATA / READ / RESTORE を使う
  usesStrings: boolean;                 // 文字列を使う (一時スロットの後始末の判定)
  needStmtS: boolean;                   // ON ERROR GOTO を使う → 各文の先頭で sts <WK_STMTS
  needStmtIndex: boolean;               // RESUME / RESUME NEXT を使う → 文番号の記録と再開表
  bssSize: number;
  dpSlotsUsed: number;
  /** 文と組込関数の整数の引数に書いた浮動小数の定数を整数化した値。コード生成は genExpr の代わりにこれを使う */
  folded: Map<Expr, number>;
  /** 実数の定数式の値 (式の型の精度。数字と空白だけの綴りは、型が単精度でも値は倍精度のまま。softfloat でビット単位に畳んだもの) */
  realConst: Map<Expr, SF.Flt>;
  /** 0 方向へ整数化する実行時の実数の引数 (横座標・半径・INTERVAL の秒数。float_fixi) */
  fixArgs: Set<Expr>;
  /** CIRCLE の比率 (×256、0 方向)・開始・終了 (×64、最近接) の定数。0〜1 の外は -1 (実行時に Illegal Function Call) */
  circleConst: Map<Expr, number>;
  needEventPoll: boolean;               // ON INTERVAL / ON TIME / ON KEY(n) GOSUB を使う → 各文の先頭で WK_EVENT を見る
  usesSnd: boolean;                     // BEEP / SOUND / PLAY → prog_main の先頭で snd_init
  usesTime: boolean;                    // TIME$ / TIME / INTERVAL / KEY(n) / ON ... GOSUB → prog_main の先頭で time_init
}

/** 整数化のしかた: 0 方向 / 最近接 (端数 0.5 は 0 から遠い側) */
export type IntMode = 'fix' | 'cint';

const DP_VAR_BASE = 0x40;
const DP_VAR_END = 0xBF;
const DP_BYTES = DP_VAR_END - DP_VAR_BASE + 1;                     // 128 (整数 2 B、単精度 4 B、倍精度 8 B)
const DEFAULT_UPPER = 10;
const MAX_DIMS = 2;                                                // 配列の次元の上限

/** 単精度で計算する数値関数 (倍精度の引数は単精度へ落とす) */
export const SNG_FUNCS = new Set(['SQR', 'SIN', 'COS', 'TAN', 'EXP', 'LOG', 'ATN']);

/** 組込関数の型 (引数の型の並び → 結果)。'?' は数値か文字列で、typeOfCall が関数ごとに確かめる (STRING$・INSTR・FRE・VARPTR) */
export const BUILTINS: Record<string, { args: ('INT' | 'STR' | '?')[]; min: number; ret: VarType }> = {
  // 数値関数 (結果の型は typeOfCall が引数から決めるものもある)
  ABS: { args: ['INT'], min: 1, ret: 'INT' },
  SGN: { args: ['INT'], min: 1, ret: 'INT' },
  INT: { args: ['INT'], min: 1, ret: 'INT' },
  FIX: { args: ['INT'], min: 1, ret: 'INT' },
  CINT: { args: ['INT'], min: 1, ret: 'INT' },
  CSNG: { args: ['INT'], min: 1, ret: 'SNG' },
  CDBL: { args: ['INT'], min: 1, ret: 'DBL' },
  SQR: { args: ['INT'], min: 1, ret: 'SNG' },
  SIN: { args: ['INT'], min: 1, ret: 'SNG' },
  COS: { args: ['INT'], min: 1, ret: 'SNG' },
  TAN: { args: ['INT'], min: 1, ret: 'SNG' },
  EXP: { args: ['INT'], min: 1, ret: 'SNG' },
  LOG: { args: ['INT'], min: 1, ret: 'SNG' },
  ATN: { args: ['INT'], min: 1, ret: 'SNG' },
  RND: { args: ['INT'], min: 0, ret: 'SNG' },
  FRE: { args: ['?'], min: 1, ret: 'SNG' },
  VARPTR: { args: ['?'], min: 1, ret: 'SNG' },
  LEN: { args: ['STR'], min: 1, ret: 'INT' },
  ASC: { args: ['STR'], min: 1, ret: 'INT' },
  VAL: { args: ['STR'], min: 1, ret: 'SNG' },        // 結果の型は実行時に決まる
  'CHR$': { args: ['INT'], min: 1, ret: 'STR' },
  'LEFT$': { args: ['STR', 'INT'], min: 2, ret: 'STR' },
  'RIGHT$': { args: ['STR', 'INT'], min: 2, ret: 'STR' },
  'MID$': { args: ['STR', 'INT', 'INT'], min: 2, ret: 'STR' },
  INSTR: { args: ['?', 'STR', 'STR'], min: 2, ret: 'INT' },      // INSTR([n,]X$,Y$)。2 引数なら X$,Y$
  'STRING$': { args: ['INT', '?'], min: 2, ret: 'STR' },
  'SPACE$': { args: ['INT'], min: 1, ret: 'STR' },
  'STR$': { args: ['INT'], min: 1, ret: 'STR' },
  'HEX$': { args: ['INT'], min: 1, ret: 'STR' },
  'OCT$': { args: ['INT'], min: 1, ret: 'STR' },
  ERR: { args: [], min: 0, ret: 'INT' },
  ERL: { args: [], min: 0, ret: 'INT' },
  // 数値の引数の整数化は typeOfCall が個別に行う
  POINT: { args: ['INT', 'INT'], min: 2, ret: 'INT' },
  STICK: { args: ['INT'], min: 1, ret: 'INT' },
  STRIG: { args: ['INT', 'INT'], min: 2, ret: 'INT' },
  SCREEN: { args: ['INT', 'INT', 'INT'], min: 2, ret: 'INT' },
  POS: { args: ['INT'], min: 1, ret: 'INT' },
  CSRLIN: { args: [], min: 0, ret: 'INT' },
  PEEK: { args: ['INT'], min: 1, ret: 'INT' },
  'INKEY$': { args: [], min: 0, ret: 'STR' },
  'INPUT$': { args: ['INT'], min: 1, ret: 'STR' },
  'TIME$': { args: [], min: 0, ret: 'STR' },
  'DATE$': { args: [], min: 0, ret: 'STR' },
};

type Env = Map<string, Scalar>;   // DEF FN の本体の中: 仮引数の鍵 → 隠し変数

export class Analyzer {
  private readonly program: Program;
  private readonly defType = new Map<string, VarType>();    // DEFINT / DEFSNG / DEFDBL / DEFSTR の英字 → 型
  private readonly scalars = new Map<string, Scalar>();
  private readonly arrays = new Map<string, ArrayInfo>();
  private readonly fors = new Map<Stmt, ForInfo>();
  private readonly nexts = new Map<Stmt, ForInfo[]>();
  private readonly targets = new Map<string, string>();
  private readonly refScalar = new Map<VarRef, Scalar>();
  private readonly refArray = new Map<VarRef, ArrayInfo>();
  private readonly exprTypes = new Map<Expr, VarType>();
  private readonly fnByKey = new Map<string, FnDef[]>();
  private readonly pendingFns: { e: Extract<Expr, { k: 'fn' }>; key: string; env: Env | null }[] = [];
  private readonly fnKeys = new Map<Expr, string>();
  private readonly fnStmts = new Map<Stmt, FnDef>();
  private readonly fnDefList: FnDef[] = [];
  private readonly hiddenBySym = new Map<string, Scalar>();
  private readonly dataLines = new Set<string>();
  private readonly onErrorTargets = new Set<string>();
  private hasData = false;
  private usesStrings = false;
  private needStmtS = false;
  private needStmtIndex = false;
  private bssSize = 0;
  private dpUsed = 0;
  private readonly useWeight = new Map<Scalar, number>();   // 使用の重み (ループの入れ子 1 段ごとに 8 倍。5 段まで)
  private forCount = 0;
  private readonly forStack: ForInfo[] = [];
  private readonly whiles = new Map<Stmt, WhileInfo>();
  private readonly wends = new Map<Stmt, WhileInfo>();
  private readonly whileStack: WhileInfo[] = [];
  private whileCount = 0;
  private readonly opt: AnalyzeOptions;
  private readonly pendingTargets: { target: string; pos: Pos }[] = [];
  private readonly arrayUses = new Map<string, Pos>();
  private readonly folded = new Map<Expr, number>();
  private readonly realConst = new Map<Expr, SF.Flt>();
  private readonly fixArgs = new Set<Expr>();
  private readonly circleConst = new Map<Expr, number>();
  private needEventPoll = false;
  private usesSnd = false;
  private usesTime = false;

  constructor(program: Program, opt: AnalyzeOptions = { defaultInt: false }) {
    this.program = program;
    this.opt = opt;
  }

  analyze(): Analyzed {
    this.collectLineTargets();
    this.collectDims();
    this.defType.clear();          // DEFxxx は本文の型付けでテキスト順に効かせ直す
    for (const line of this.program.lines) {
      for (const s of line.stmts) this.checkStmt(s, null);
      for (const seg of line.elseSegs) for (const s of seg) this.checkStmt(s, null);
    }
    if (this.whileStack.length > 0) fail('While without Wend', this.program.lines[0]?.pos ?? { line: 1, col: 1 });
    if (this.opt.optimize) this.reorderDp();
    if (this.forStack.length > 0) {
      const f = this.forStack[this.forStack.length - 1] as ForInfo;
      fail(`For Without Next (${f.v.name} の FOR に対応する NEXT がありません)`, this.program.lines[0]?.pos ?? { line: 1, col: 1 });
    }
    for (const p of this.pendingTargets) {
      if (!this.targets.has(p.target)) fail(`Undefined Line Number (${p.target.replace(/^@/, '@')})`, p.pos);
    }
    this.checkFnCalls();
    return {
      program: this.program,
      whiles: this.whiles,
      wends: this.wends,
      scalars: this.scalars,
      arrays: this.arrays,
      fors: this.fors,
      nexts: this.nexts,
      targets: this.targets,
      refScalar: this.refScalar,
      refArray: this.refArray,
      exprTypes: this.exprTypes,
      fnKeys: this.fnKeys,
      fnStmts: this.fnStmts,
      fnByKey: this.fnByKey,
      fnDefList: this.fnDefList,
      dataLines: this.dataLines,
      onErrorTargets: this.onErrorTargets,
      hasData: this.hasData,
      usesStrings: this.usesStrings,
      needStmtS: this.needStmtS,
      needStmtIndex: this.needStmtIndex,
      bssSize: this.bssSize,
      dpSlotsUsed: this.dpUsed / 2,
      folded: this.folded,
      realConst: this.realConst,
      fixArgs: this.fixArgs,
      circleConst: this.circleConst,
      needEventPoll: this.needEventPoll,
      usesSnd: this.usesSnd,
      usesTime: this.usesTime,
    };
  }

  // ---- 宣言の収集 ----
  /**
   * DIM はプログラム全体で静的に解決する。DIM を書いた位置より前の行の参照にも効く
   * (7T-BASIC 3.1 で DIM が先に実行される場合と同じ大きさ)。同じ配列の DIM が 2 つあれば Duplicate Definition (下の CLEAR を挟む場合を除く)
   */
  private collectDims(): void {
    // CLEAR は配列を消すので、CLEAR を挟んだ同じ配列の DIM は誤りにせず、大きい方の大きさを取る
    const dims = new Map<string, { name: string; type: VarType; sizes: number[]; pos: Pos; era: number }>();
    let era = 0;
    for (const line of this.program.lines) {
      for (const s of lineStmts(line)) {
        if (s.k === 'deftype') { for (const c of s.letters) this.defType.set(c, s.type); continue; }
        if (s.k === 'clear') { this.defType.clear(); era++; continue; }
        if (s.k !== 'dim') continue;
        for (const a of s.arrays) {
          const ref: VarRef = { name: a.name, suffix: a.suffix, args: [], pos: a.pos };
          const type = this.varType(ref);
          if (a.dims.length < 1 || a.dims.length > MAX_DIMS) fail(`配列の次元は 1〜${MAX_DIMS} です`, a.pos);
          const key = this.varKey(ref, type);
          const sizes = a.dims.map((d) => d + 1);
          const p = dims.get(key);
          if (!p) { dims.set(key, { name: a.name, type, sizes, pos: a.pos, era }); continue; }
          if (p.era === era || p.sizes.length !== sizes.length) fail(`Duplicate Definition (${a.name}${type === 'INT' ? '' : TYPE_CHAR[type]})`, a.pos);
          p.sizes = p.sizes.map((n, i) => Math.max(n, sizes[i] as number));
          p.era = era;
        }
      }
    }
    for (const d of dims.values()) this.declareArray(d.name, d.type, d.sizes, d.pos);
  }

  private collectLineTargets(): void {
    let last = -1;
    for (const line of this.program.lines) {
      if (line.lineNo !== null) {
        const key = String(line.lineNo);
        if (this.targets.has(key)) fail(`行番号 ${line.lineNo} が重複しています`, line.pos);
        if (line.lineNo <= last) fail(`行番号 ${line.lineNo} が昇順ではありません`, line.pos);
        last = line.lineNo;
        this.targets.set(key, `l_${line.lineNo}`);
      }
      if (line.label !== null) {
        const key = '@' + line.label;
        if (this.targets.has(key)) fail(`ラベル @${line.label} が重複しています`, line.pos);
        this.targets.set(key, `lb_${line.label}`);
      }
      // DATA を持つ行 (RESTORE n の飛び先の検査。IF の節の中の DATA も行に属する)
      if (lineStmts(line).some((s) => s.k === 'data')) {
        if (line.lineNo !== null) this.dataLines.add(String(line.lineNo));
        if (line.label !== null) this.dataLines.add('@' + line.label);
      }
    }
  }

  // ---- 変数 ----
  /** 変数の型。接尾辞なしは DEFxxx、無ければ単精度 (--default-int なら整数) */
  varType(ref: VarRef): VarType {
    switch (ref.suffix) {
      case '%': return 'INT';
      case '$': return 'STR';
      case '!': return 'SNG';
      case '#': return 'DBL';
      default: {
        const d = this.defType.get(ref.name[0] ?? '');
        if (d) return d;
        return this.opt.defaultInt ? 'INT' : 'SNG';
      }
    }
  }

  /** 記号表の鍵: 整数は名前、それ以外は名前 + 型宣言子 (A% と A! と A# は別の変数。接尾辞の無い A は、A の型の接尾辞を付けたものと同じ変数) */
  private varKey(ref: VarRef, type: VarType): string {
    return type === 'INT' ? ref.name : `${ref.name}${TYPE_CHAR[type]}`;
  }

  /** スカラ変数の記号表エントリ (無ければ割り当てる)。DEF FN の本体では仮引数を隠し変数に解決する */
  scalar(ref: VarRef, env: Env | null = null): Scalar {
    const type = this.varType(ref);
    const key = this.varKey(ref, type);
    if (type === 'STR') this.usesStrings = true;
    if (env) {
      const h = env.get(key);
      if (h) { this.refScalar.set(ref, h); return h; }
    }
    let s = this.scalars.get(key);
    if (!s) {
      let loc: VarLoc;
      const size = typeSize(type);
      if (type !== 'STR' && this.dpUsed + size <= DP_BYTES) {
        loc = { kind: 'dp', off: this.dpUsed };
        this.dpUsed += size;
      } else {
        loc = { kind: 'bss', off: this.allocBss(size) };
      }
      s = { name: ref.name + (type === 'INT' ? '' : TYPE_CHAR[type]), sym: `${SCALAR_PREFIX[type]}${ref.name}`, loc, type };
      this.scalars.set(key, s);
    }
    this.refScalar.set(ref, s);
    this.useWeight.set(s, (this.useWeight.get(s) ?? 0) + 8 ** Math.min(this.forStack.length + this.whileStack.length, 5));
    return s;
  }

  /**
   * DP の割り当ての順。整数・実数のスカラが DP に入り切らなかったときだけ、使用の重みの大きい順
   * (同じなら出現順) に DP へ入れ直し、外れたものを BSS の末尾に置く (BSS から DP へ移ったものの元の場所は空きのまま)
   */
  private reorderDp(): void {
    const cands = [...this.scalars.values()].filter((sc) => sc.type !== 'STR');
    if (!cands.some((sc) => sc.loc.kind === 'bss')) return;
    const order = cands.map((sc, i) => ({ sc, i, w: this.useWeight.get(sc) ?? 0 })).sort((a, b) => b.w - a.w || a.i - b.i);
    let used = 0;
    const inDp = new Set<Scalar>();
    for (const { sc } of order) {
      const size = typeSize(sc.type);
      if (used + size <= DP_BYTES) { inDp.add(sc); used += size; }
    }
    let off = 0;
    for (const { sc } of order) {
      if (!inDp.has(sc)) continue;
      sc.loc = { kind: 'dp', off };
      off += typeSize(sc.type);
    }
    for (const sc of cands) {
      if (!inDp.has(sc) && sc.loc.kind === 'dp') sc.loc = { kind: 'bss', off: this.allocBss(typeSize(sc.type)) };
    }
    this.dpUsed = used;
  }

  private allocBss(bytes: number): number {
    const off = this.bssSize;
    this.bssSize += bytes;
    return off;
  }

  private declareArray(name: string, type: VarType, sizes: number[], pos: Pos | null): ArrayInfo {
    const headerBytes = 1 + 2 * sizes.length;
    const elemBytes = typeSize(type);
    const elems = sizes.reduce((a, b) => a * b, 1);
    const bytes = headerBytes + elemBytes * elems;
    if (this.bssSize + bytes > 0x8000) fail('Out Of Memory (配列が大きすぎます)', pos ?? { line: 1, col: 1 });
    const key = type === 'INT' ? name : `${name}${TYPE_CHAR[type]}`;
    const info: ArrayInfo = {
      name: name + (type === 'INT' ? '' : TYPE_CHAR[type]), sym: `${ARRAY_PREFIX[type]}${name}`,
      sizes, bssOff: this.allocBss(bytes), headerBytes, elemBytes, type, declaredAt: pos,
    };
    this.arrays.set(key, info);
    return info;
  }

  array(ref: VarRef): ArrayInfo {
    const type = this.varType(ref);
    if (type === 'STR') this.usesStrings = true;
    const args = ref.args ?? [];
    if (args.length < 1 || args.length > MAX_DIMS) fail(`配列の次元は 1〜${MAX_DIMS} です`, ref.pos);
    const key = this.varKey(ref, type);
    let a = this.arrays.get(key);
    if (!a) {
      a = this.declareArray(ref.name, type, args.map(() => DEFAULT_UPPER + 1), null);
    }
    if (a.sizes.length !== args.length) fail(`Subscript Out Of Range (${a.name} の次元数が宣言と違います)`, ref.pos);
    if (!this.arrayUses.has(key)) this.arrayUses.set(key, ref.pos);
    this.refArray.set(ref, a);
    return a;
  }

  // ---- 文 ----
  private checkStmt(s: Stmt, env: Env | null): void {
    switch (s.k) {
      case 'let': {
        const lt = this.checkVar(s.target, env);
        const rt = this.typeOf(s.e, env);
        if ((lt === 'STR') !== (rt === 'STR')) fail(`Type Mismatch (${s.target.name}${s.target.suffix} への代入)`, s.pos);
        break;
      }
      case 'print':
        if (s.using) this.expect(s.using, 'STR', env, 'PRINT USING の書式');
        for (const it of s.items) {
          if (it.k === 'expr') this.typeOf(it.e, env);
          else if (it.k === 'tab' || it.k === 'spc') this.expect(it.e, 'INT', env, it.k.toUpperCase());
        }
        break;
      case 'input':
        for (const v of s.vars) this.checkVar(v, env);
        break;
      case 'lineinput':
        if (this.checkVar(s.v, env) !== 'STR') fail('Type Mismatch (LINE INPUT の変数は文字列変数です)', s.v.pos);
        break;
      case 'if':
        this.expect(s.cond, 'INT', env, 'IF の条件');
        for (const t of s.then) this.checkStmt(t, env);
        break;
      case 'goto':
      case 'gosub':
        if (!s.junk) this.pendingTargets.push({ target: s.target, pos: s.pos });   // 余分な字句のある形は実行時の誤り
        break;
      case 'on':
        this.expect(s.e, 'INT', env, 'ON の式');
        if (!s.junk) for (const t of s.targets) this.pendingTargets.push({ target: t, pos: s.pos });
        break;
      case 'onerror':
        this.needStmtS = true;
        if (s.target !== null) {
          this.pendingTargets.push({ target: s.target, pos: s.pos });
          this.onErrorTargets.add(s.target);
        }
        break;
      case 'error':
        this.expect(s.e, 'INT', env, 'ERROR の番号');
        break;
      case 'resume':
        if (s.mode === 'line') this.pendingTargets.push({ target: s.target as string, pos: s.pos });
        else this.needStmtIndex = true;
        break;
      case 'for': {
        const v = this.scalar(s.v, env);
        // 制御変数は本体の 1 段内側として数える
        this.useWeight.set(v, (this.useWeight.get(v) ?? 0) + 8 ** Math.min(this.forStack.length + this.whileStack.length + 1, 5));
        if (!isNumType(v.type)) fail('Type Mismatch (FOR の制御変数は数値変数です)', s.v.pos);
        this.expect(s.from, 'INT', env, 'FOR の初期値');
        this.expect(s.to, 'INT', env, 'FOR の終値');
        if (s.step) this.expect(s.step, 'INT', env, 'STEP');
        let info: ForInfo;
        if (v.type === 'INT') {
          const toConst = constValue(s.to);
          const stepConst = s.step ? constValue(s.step) : 1;
          info = {
            id: ++this.forCount, v, toConst, stepConst, toReal: null, stepReal: null,
            limOff: toConst === null ? this.allocBss(2) : null,
            stepOff: stepConst === null ? this.allocBss(2) : null,
          };
        } else {
          // 実数の制御変数: 終値・増分は制御変数の精度で持つ
          const p = v.type === 'DBL' ? 'D' : 'S';
          const toReal = this.constFltAs(s.to, p);
          const stepReal = s.step ? this.constFltAs(s.step, p) : SF.ldi(1, p);
          const size = typeSize(v.type);
          info = {
            id: ++this.forCount, v, toConst: null, stepConst: null, toReal, stepReal,
            limOff: toReal === null ? this.allocBss(size) : null,
            stepOff: stepReal === null ? this.allocBss(size) : null,
          };
        }
        this.fors.set(s, info);
        this.forStack.push(info);
        break;
      }
      case 'next': {
        const count = Math.max(1, s.vars.length);
        const popped: ForInfo[] = [];
        for (let i = 0; i < count; i++) {
          const f = this.forStack.pop();
          if (!f) fail('Next Without For', s.pos);
          const v = s.vars[i];
          if (v) {
            if (!isNumType(this.varType(v))) fail('Type Mismatch (NEXT の変数)', v.pos);
            if (v.args) fail('NEXT の変数は単純変数です', v.pos);
          }
          popped.push(f);
        }
        this.nexts.set(s, popped);
        break;
      }
      case 'dim':
        // 確保は collectDims が済ませている (プログラム全体で静的に解決)
        for (const a of s.arrays) {
          if (this.varType({ name: a.name, suffix: a.suffix, args: [], pos: a.pos }) === 'STR') this.usesStrings = true;
        }
        break;
      case 'while': {
        this.expect(s.cond, 'INT', env, 'WHILE の条件');
        const info: WhileInfo = { id: ++this.whileCount };
        this.whiles.set(s, info);
        this.whileStack.push(info);
        break;
      }
      case 'wend': {
        const w = this.whileStack.pop();
        if (!w) fail('Wend without While', s.pos);
        this.wends.set(s, w);
        break;
      }
      case 'data':
        this.hasData = true;
        break;
      case 'read':
        this.hasData = true;
        for (const v of s.vars) this.checkVar(v, env);
        break;
      case 'restore':
        this.hasData = true;
        if (s.target !== null && !this.dataLines.has(s.target)) {
          fail(this.targets.has(s.target)
            ? `RESTORE の飛び先 ${s.target} に DATA がありません`
            : `Undefined Line Number (${s.target})`, s.pos);
        }
        break;
      case 'deffn':
        this.defineFn(s);
        break;
      case 'midset':
        if (this.checkVar(s.v, env) !== 'STR') fail('Type Mismatch (MID$ 文の左辺は文字列変数です)', s.v.pos);
        this.expect(s.m, 'INT', env, 'MID$ の開始位置');
        if (s.n) this.expect(s.n, 'INT', env, 'MID$ の長さ');
        this.expect(s.e, 'STR', env, 'MID$ 文の右辺');
        break;
      case 'swap': {
        const ta = this.checkVar(s.a, env);
        const tb = this.checkVar(s.b, env);
        if (ta !== tb) fail('Type Mismatch (SWAP の 2 つの変数は同じ型です)', s.pos);
        break;
      }
      case 'return':
        if (s.target !== null) this.pendingTargets.push({ target: s.target, pos: s.pos });   // RETURN 行番号 (time_retline)
        break;
      case 'deftype':
        // テキスト順に効く (7T-BASIC 3.1 は実行順。静的にはテキスト順で近似する)
        for (const c of s.letters) this.defType.set(c, s.type);
        break;
      case 'end':
      case 'stop':
      case 'cls':
      case 'rem':
      case 'rterr':
      case 'keylist':
        break;
      case 'randomize':
        if (s.e) this.expect(s.e, 'INT', env, 'RANDOMIZE の種');
        break;
      case 'clear':
        // 範囲の外の定数は実行時の誤りにする (wide)。DEFxxx はテキスト順に効くので、CLEAR より後ろの文から既定に戻す
        if (s.size) this.intArg(s.size, 'cint', env, 'CLEAR の文字領域の大きさ', true);
        if (s.top) this.intArg(s.top, 'cint', env, 'CLEAR の上限のアドレス', true);
        this.defType.clear();
        break;
      case 'beep':
        this.usesSnd = true;
        break;
      case 'sound':
        this.usesSnd = true;
        this.intArg(s.r, 'cint', env, 'SOUND のレジスタ番号');
        this.intArg(s.d, 'cint', env, 'SOUND のデータ');
        break;
      case 'play':
        this.usesSnd = true;
        for (const v of s.voices) if (v) this.expect(v, 'STR', env, 'PLAY の MML');
        this.usesStrings = true;
        break;
      case 'timeset':
        this.usesTime = true;
        this.expect(s.e, 'STR', env, 'TIME$ に代入する値');
        this.usesStrings = true;
        break;
      case 'dateset':
        this.expect(s.e, 'STR', env, 'DATE$ に代入する値');
        this.usesStrings = true;
        break;
      case 'alarm':
        this.usesTime = true;
        this.expect(s.e, 'STR', env, 'TIME の時刻');
        this.usesStrings = true;
        break;
      case 'interval':
        this.usesTime = true;
        this.intArg(s.e, 'fix', env, 'INTERVAL の秒数', true);
        break;
      case 'evctl':
        this.usesTime = true;
        if (s.n) this.intArg(s.n, 'cint', env, 'KEY の番号');
        break;
      case 'onevent':
        this.usesTime = true;
        this.needEventPoll = true;
        if (s.n) this.intArg(s.n, 'cint', env, 'KEY の番号');
        this.pendingTargets.push({ target: s.target, pos: s.pos });
        break;
      case 'locate':
        this.intArg(s.x, 'cint', env, 'LOCATE の X');
        this.intArg(s.y, 'cint', env, 'LOCATE の Y');
        if (s.s) this.intArg(s.s, 'cint', env, 'LOCATE の S');
        break;
      case 'width':
        if (s.c) this.intArg(s.c, 'cint', env, 'WIDTH の桁数');
        if (s.l) this.intArg(s.l, 'cint', env, 'WIDTH の行数');
        break;
      case 'console':
        for (const a of s.args) if (a) this.intArg(a, 'cint', env, 'CONSOLE の引数');
        break;
      case 'color':
        if (s.f) this.intArg(s.f, 'cint', env, 'COLOR の前景色');
        if (s.b) this.intArg(s.b, 'cint', env, 'COLOR の背景色');
        break;
      case 'palette':
        this.intArg(s.p, 'cint', env, 'COLOR= のパレット番号');
        this.intArg(s.c, 'cint', env, 'COLOR= のカラーコード');
        break;
      case 'av':
        s.args.forEach((a, i) => { if (a) this.intArg(a, 'cint', env, `${s.word} の第 ${i + 1} 引数`, s.word === 'ALINE' && i === 4); });
        break;
      case 'screen':
        if (s.w) this.intArg(s.w, 'cint', env, 'SCREEN の書き込み面');
        if (s.d) this.intArg(s.d, 'cint', env, 'SCREEN の表示面');
        break;
      case 'keydef':
        this.intArg(s.n, 'cint', env, 'KEY の番号');
        this.expect(s.e, 'STR', env, 'KEY の割り当て');
        this.usesStrings = true;
        break;
      case 'poke':
        this.intArg(s.a, 'cint', env, 'POKE のアドレス', true);
        this.intArg(s.v, 'cint', env, 'POKE の値');
        break;
      case 'pset':
        this.gfxXY(s.x, s.y, env);
        if (s.c) this.intArg(s.c, 'cint', env, 'パレットコード');
        break;
      case 'line':
        if (s.p1) this.gfxXY(s.p1[0], s.p1[1], env);
        this.gfxXY(s.p2[0], s.p2[1], env);
        if (s.c) this.intArg(s.c, 'cint', env, 'パレットコード');
        if (s.chr) { this.expect(s.chr, 'STR', env, 'LINE の文字'); this.usesStrings = true; }
        break;
      case 'connect':
        for (const [x, y] of s.pts) this.gfxXY(x, y, env);
        break;
      case 'circle':
        this.gfxXY(s.x, s.y, env);
        this.intArg(s.r, 'fix', env, 'CIRCLE の半径');
        if (s.c) this.intArg(s.c, 'cint', env, 'パレットコード');
        if (s.ratio) this.circleArg(s.ratio, 256, 'fix', env, 'CIRCLE の比率');
        if (s.start) this.circleArg(s.start, 64, 'cint', env, 'CIRCLE の開始位置');
        if (s.end) this.circleArg(s.end, 64, 'cint', env, 'CIRCLE の終了位置');
        break;
      case 'paint':
        this.gfxXY(s.x, s.y, env);
        if (s.p) this.intArg(s.p, 'cint', env, '塗色');
        for (const b of s.borders) this.intArg(b, 'cint', env, '境界色');
        break;
      case 'symbol':
        this.gfxXY(s.x, s.y, env);
        this.expect(s.s, 'STR', env, 'SYMBOL の文字列');
        this.usesStrings = true;
        this.intArg(s.w, 'cint', env, 'SYMBOL の横倍率');
        this.intArg(s.h, 'cint', env, 'SYMBOL の縦倍率');
        if (s.c) this.intArg(s.c, 'cint', env, 'パレットコード');
        if (s.a) this.intArg(s.a, 'cint', env, 'SYMBOL の角度');
        break;
      case 'gcursor':
        this.gfxXY(s.x, s.y, env);
        for (const [a, b] of s.pairs) {
          if (!isNumType(this.checkVar(a, env))) fail('Type Mismatch (GCURSOR の受け皿は数値変数です)', a.pos);
          if (!isNumType(this.checkVar(b, env))) fail('Type Mismatch (GCURSOR の受け皿は数値変数です)', b.pos);
        }
        if (s.c) this.intArg(s.c, 'cint', env, 'パレットコード');
        break;
      case 'getat':
      case 'putat': {
        const graphic = s.k === 'getat' ? s.g : s.f !== null;
        const [x1, y1, x2, y2] = s.rect;
        if (graphic) { this.gfxXY(x1, y1, env); this.gfxXY(x2, y2, env); }
        else for (const e of s.rect) this.intArg(e, 'cint', env, 'キャラクタ座標');
        this.wholeArray(s.arr);
        if (s.k === 'getat') {
          if (s.colors.length > 8) fail('GET@ のパレットコードは 8 個までです', s.pos);
          for (const c of s.colors) this.intArg(c, 'cint', env, 'パレットコード');
        } else if (s.c) {
          this.intArg(s.c, 'cint', env, 'パレットコード');
        }
        break;
      }
      default: {
        const never: never = s;
        throw new Error(`unknown stmt ${String(never)}`);
      }
    }
  }

  // ---- 整数の引数 ----
  /**
   * 整数として生成する引数。浮動小数の定数 (定数だけの式を含む) はコンパイル時に単精度へ丸めてから
   * mode のとおりに整数化して folded に記録する。それ以外は数値式であること (実数の式は実行時に整数化する)。
   * wide なら 16 ビットに収まらない定数も記録し (INTERVAL の 65535、POKE のアドレス)、範囲はコード生成が見る
   */
  private intArg(e: Expr, mode: IntMode, env: Env | null, what: string, wide = false): void {
    this.expect(e, 'INT', env, what);
    if (constValue(e) !== null) return;
    const k = this.constFltAs(e, 'S');
    if (k !== null) {
      // 単精度へ丸めてから整数化 (0 方向か最近接、端数 0.5 は 0 から遠い側)
      const v = mode === 'fix' ? SF.toNumber(SF.fix(k)) : roundHalfAway(SF.toNumber(k));
      if (!wide && (v < -32768 || v > 32767)) fail(`Overflow (${what}が -32768〜32767 の外です)`, e.pos);
      this.folded.set(e, v);
      return;
    }
    if (mode === 'fix' && isRealType(this.exprTypes.get(e))) this.fixArgs.add(e);
  }

  /** 実数の定数式を softfloat で畳む (+ - * / と単項 -。桁あふれ・0 除算は畳まずに実行時の誤りへ残す) */
  private foldReal(e: Expr, t: 'SNG' | 'DBL'): void {
    if (this.realConst.has(e)) return;
    const p: SF.Prec = t === 'DBL' ? 'D' : 'S';
    try {
      if (e.k === 'neg') {
        const v = this.constFltAs(e.e, p);
        if (v) this.realConst.set(e, SF.neg(v));
      } else if (e.k === 'bin' && ['+', '-', '*', '/'].includes(e.op)) {
        const l = this.constFltAs(e.l, p);
        const r = this.constFltAs(e.r, p);
        if (!l || !r) return;
        this.realConst.set(e, e.op === '+' ? SF.add(l, r) : e.op === '-' ? SF.sub(l, r) : e.op === '*' ? SF.mul(l, r) : SF.div(l, r));
      }
    } catch (x) {
      if (!(x instanceof SF.FloatError)) throw x;
    }
  }

  /** 定数式の値を精度 p の実数で (整数の定数も)。定数でなければ null */
  constFltAs(e: Expr, p: SF.Prec): SF.Flt | null {
    const r = this.realConst.get(e);
    if (r) return SF.convert(r, p);
    const raw = constRaw(e);
    if (raw !== null && this.exprTypes.get(e) === 'INT') {
      try { return SF.fromInt(raw, p); } catch { return null; }
    }
    return null;
  }

  /** グラフィック座標: 横は 0 方向、縦は最近接 */
  private gfxXY(x: Expr, y: Expr, env: Env | null): void {
    this.intArg(x, 'fix', env, '横座標');
    this.intArg(y, 'cint', env, '縦座標');
  }

  /** CIRCLE の比率・開始・終了 (0〜1)。定数は scale 倍して整数化 (比率は 0 方向、開始・終了は最近接)。範囲外は -1 */
  private circleArg(e: Expr, scale: number, mode: IntMode, env: Env | null, what: string): void {
    this.expect(e, 'INT', env, what);
    const k = this.constFltAs(e, 'S');
    if (k !== null) {
      const v = SF.toNumber(k);
      const x = SF.mul(k, SF.ldi(scale, 'S'));
      this.circleConst.set(e, v < 0 || v > 1 ? -1 : mode === 'fix' ? SF.toNumber(SF.fix(x)) : SF.cint(x));
    }
  }

  /** GET@ / PUT@ の配列名 (添字なし)。宣言が無ければ 1 次元・上限 10 で確保する */
  private wholeArray(ref: VarRef): void {
    const type = this.varType(ref);
    if (type !== 'INT') fail('Type Mismatch (GET@ / PUT@ の配列は整数の配列です)', ref.pos);
    let a = this.arrays.get(this.varKey(ref, type));
    if (!a) a = this.declareArray(ref.name, type, [DEFAULT_UPPER + 1], null);
    this.refArray.set(ref, a);
  }

  /** 変数参照を解決して型を返す */
  private checkVar(ref: VarRef, env: Env | null): VarType {
    if (ref.args) {
      const a = this.array(ref);
      for (const x of ref.args) this.expect(x, 'INT', env, '添字');
      return a.type;
    }
    return this.scalar(ref, env).type;
  }

  /** DEF FN。仮引数は隠し変数に束縛し、本体はその場で型付けする */
  private defineFn(s: Extract<Stmt, { k: 'deffn' }>): void {
    const fnRef: VarRef = { name: s.name, suffix: s.suffix, args: null, pos: s.pos };
    const type = this.varType(fnRef);
    const key = `${s.name}${type === 'INT' ? '' : TYPE_CHAR[type]}`;
    const env: Env = new Map();
    const params: FnDef['params'] = [];
    for (const p of s.params) {
      const pt = this.varType(p);
      const pkey = this.varKey(p, pt);
      if (env.has(pkey)) fail(`DEF FN の仮引数 ${p.name}${p.suffix} が重複しています`, p.pos);
      if (pt === 'STR') this.usesStrings = true;
      // 再定義で同じ仮引数名なら同じ隠し変数を使い回す
      const sym = `fn${FN_TAG[type]}_${s.name}_${p.name}${FN_TAG[pt]}`;
      let hidden = this.hiddenBySym.get(sym);
      if (!hidden) {
        hidden = { name: `FN${key}(${p.name}${pt === 'INT' ? '' : TYPE_CHAR[pt]})`, sym, loc: { kind: 'bss', off: this.allocBss(typeSize(pt)) }, type: pt };
        this.hiddenBySym.set(sym, hidden);
      }
      env.set(pkey, hidden);
      this.refScalar.set(p, hidden);
      params.push({ ref: p, hidden });
    }
    const bt = this.typeOf(s.body, env);
    if ((bt === 'STR') !== (type === 'STR')) fail(`Type Mismatch (FN${s.name}${s.suffix} の本体の型が関数の型と違います)`, s.pos);
    let defs = this.fnByKey.get(key);
    if (!defs) { defs = []; this.fnByKey.set(key, defs); }
    let flag = defs[0]?.flag;
    if (!flag) flag = { name: `FN${key}`, sym: `fn${FN_TAG[type]}_${s.name}_def`, loc: { kind: 'bss', off: this.allocBss(1) }, type: 'INT' };
    const def: FnDef = { name: s.name, suffix: s.suffix, type, params, body: s.body, pos: s.pos, index: defs.length + 1, flag };
    defs.push(def);
    this.fnStmts.set(s, def);
    this.fnDefList.push(def);
  }

  /** FN の呼び出しの引数を定義と照らす。定義が無い呼び出しは実行時の Undefined User Function (コード生成) */
  private checkFnCalls(): void {
    for (const { e, key, env } of this.pendingFns) {
      const defs = this.fnByKey.get(key);
      if (!defs) continue;
      const def = defs.find((d) => d.params.length === e.args.length);
      if (!def) { e.badArgs = true; continue; }   // 7T-BASIC 3.1 と同じく実行時の Syntax Error (コード生成)
      e.args.forEach((a, i) => {
        const p = def.params[i] as FnDef['params'][number];
        this.expect(a, p.hidden.type === 'STR' ? 'STR' : 'INT', env, `FN${e.name}${e.suffix} の第 ${i + 1} 引数`);
      });
    }
  }

  // ---- 式 ----
  /** want が 'INT' なら数値式 (整数・単精度・倍精度。整数の場所では float_cint で整数化する)、'STR' なら文字列式 */
  private expect(e: Expr, want: VarType, env: Env | null, what: string): void {
    const t = this.typeOf(e, env);
    const ok = want === 'STR' ? t === 'STR' : isNumType(t);
    if (!ok) fail(`Type Mismatch (${what}は${want === 'STR' ? '文字列' : '数値'}式です)`, e.pos);
  }

  /** 式の型を求めて記録する。型の混在は Type Mismatch (コンパイル時) */
  typeOf(e: Expr, env: Env | null = null): VarType {
    const t = this.typeOfInner(e, env);
    this.exprTypes.set(e, t);
    if (isRealType(t)) this.foldReal(e, t);
    // 文字列定数そのもの (PRINT の項目など) は一時スロットを使わないので数えない
    if (t === 'STR' && e.k !== 'str') this.usesStrings = true;
    return t;
  }

  private typeOfInner(e: Expr, env: Env | null): VarType {
    switch (e.k) {
      case 'num': {
        // 整数の綴りで -32768〜32767 は整数、それ以外は 7T-BASIC 3.1 の読み取り手順 (decimal.ts) で単精度か倍精度
        const text = e.text ?? String(e.value);
        if (!e.isFloat && e.value <= 32767 && !text.startsWith('&')) return 'INT';
        if (text.startsWith('&') && e.value <= 32767) return 'INT';
        if (/%$/.test(text)) fail('Overflow (整数定数は -32768〜32767)', e.pos);
        let r;
        try { r = parseNumber(text.toUpperCase(), 0); } catch (x) {
          if (x instanceof FltOverflow) fail('Overflow (定数が実数の範囲を超えます)', e.pos);
          throw x;
        }
        const p: SF.Prec = r.type === 'dbl' ? 'D' : 'S';
        // 数字と空白だけの綴り: 型は単精度、値は丸めない (空白が入って 8 桁以上のときは、倍精度の場所で全部の桁が見える)
        if (r.type === 'sng' && /^[0-9 ]+$/.test(text) && text.length <= 19) {
          this.realConst.set(e, SF.unpack(fltToBytes(parseNumber(`${text.replace(/ /g, '')}#`, 0).value), 'D'));
          return 'SNG';
        }
        this.realConst.set(e, SF.unpack(fltToBytes(r.value), p));
        return r.type === 'dbl' ? 'DBL' : 'SNG';
      }
      case 'str':
        return 'STR';
      case 'var':
        return this.checkVar(e.ref, env);
      case 'neg': {
        // -32768 は 32768 の単項マイナスとして現れる (定数畳み込みで 1 つの定数になる)
        if (e.e.k === 'num' && !e.e.isFloat && e.e.value === 32768 && !(e.e.text ?? '').startsWith('&')) { this.exprTypes.set(e.e, 'INT'); return 'INT'; }
        this.expect(e.e, 'INT', env, '単項 - の被演算子');
        return this.exprTypes.get(e.e) as VarType;
      }
      case 'not':
        this.expect(e.e, 'INT', env, 'NOT の被演算子');
        return 'INT';
      case 'bin': {
        const lt = this.typeOf(e.l, env);
        const rt = this.typeOf(e.r, env);
        const mixed = (lt === 'STR') !== (rt === 'STR');
        if (e.op === '+') {
          if (mixed) fail("Type Mismatch ('+' の両辺の型が違います)", e.pos);
          return lt === 'STR' ? 'STR' : promote(lt, rt);   // 文字列の連結
        }
        if (['=', '<>', '<', '>', '<=', '>='].includes(e.op)) {
          if (mixed) fail(`Type Mismatch ('${e.op}' の両辺の型が違います)`, e.pos);
          if (lt === 'STR') this.usesStrings = true;    // 文字列定数の比較も一時スロットを使う
          return 'INT';                                 // 比較の結果は -1 / 0
        }
        if (lt === 'STR' || rt === 'STR') fail(`Type Mismatch ('${e.op}' は数値演算です)`, e.pos);
        switch (e.op) {
          case '-': case '*': return promote(lt, rt);
          case '/': return promote(promote(lt, rt), 'SNG');    // 実数除算
          case '^': return 'SNG';                              // 単精度で計算
          default: return 'INT';                               // \ MOD と論理演算 (被演算子は CINT)
        }
      }
      case 'call':
        return this.typeOfCall(e, env);
      case 'fn': {
        const fnRef: VarRef = { name: e.name, suffix: e.suffix, args: null, pos: e.pos };
        const type = this.varType(fnRef);
        const key = `${e.name}${type === 'INT' ? '' : TYPE_CHAR[type]}`;
        // 定義は呼び出しより後ろの行でもよい (実行時に決まる)。引数の検査はすべての定義を読んだ後
        for (const a of e.args) this.typeOf(a, env);
        this.pendingFns.push({ e, key, env });
        this.fnKeys.set(e, key);
        return type;
      }
      default: {
        const never: never = e;
        throw new Error(`unknown expr ${String(never)}`);
      }
    }
  }

  private typeOfCall(e: Extract<Expr, { k: 'call' }>, env: Env | null): VarType {
    const b = BUILTINS[e.name];
    if (!b) fail(`${e.name} はコンパイラではまだ使えません`, e.pos);
    if (e.args.length < b.min || e.args.length > b.args.length) {
      fail(`${e.name} の引数の数が違います (${b.min === b.args.length ? b.min : `${b.min}〜${b.args.length}`} 個)`, e.pos);
    }
    if (e.name === 'INSTR') {
      // INSTR([n,]X$,Y$): 2 引数なら先頭が X$
      this.usesStrings = true;
      const off = e.args.length === 3 ? 1 : 0;
      if (off === 1) this.expect(e.args[0] as Expr, 'INT', env, 'INSTR の開始位置');
      this.expect(e.args[off] as Expr, 'STR', env, 'INSTR の対象');
      this.expect(e.args[off + 1] as Expr, 'STR', env, 'INSTR の探す文字列');
      return 'INT';
    }
    // 数値の引数は整数化 (浮動小数の定数はコンパイル時に)。POINT の横は 0 方向、他は最近接
    const arg = (i: number): Expr => e.args[i] as Expr;
    switch (e.name) {
      case 'POINT': this.intArg(arg(0), 'fix', env, 'POINT の横座標'); this.intArg(arg(1), 'cint', env, 'POINT の縦座標'); return 'INT';
      case 'SCREEN': e.args.forEach((a, i) => this.intArg(a, 'cint', env, `SCREEN の第 ${i + 1} 引数`)); return 'INT';
      case 'STICK':
        this.intArg(arg(0), 'cint', env, 'STICK の番号');
        return 'INT';
      case 'STRIG':
        this.intArg(arg(0), 'cint', env, 'STRIG の番号');
        this.intArg(arg(1), 'cint', env, 'STRIG のトリガ');
        return 'INT';
      case 'POS': this.intArg(arg(0), 'cint', env, 'POS の引数'); return 'INT';
      case 'PEEK': this.intArg(arg(0), 'cint', env, 'PEEK のアドレス', true); return 'INT';
      case 'INPUT$': this.intArg(arg(0), 'cint', env, 'INPUT$ の文字数'); this.usesStrings = true; return 'STR';
      case 'TIME$': this.usesTime = true; this.usesStrings = true; return 'STR';
      // 引数の型を保つ関数。整数の引数は整数のまま
      case 'ABS': case 'INT': case 'FIX': {
        this.expect(arg(0), 'INT', env, `${e.name} の引数`);
        return this.exprTypes.get(arg(0)) as VarType;
      }
      case 'FRE': if (this.typeOf(arg(0), env) === 'STR') this.usesStrings = true; return 'SNG';
      case 'VARPTR':
        if (arg(0).k !== 'var') fail('VARPTR の引数は変数です', arg(0).pos);
        this.typeOf(arg(0), env);
        return 'SNG';
      default: break;
    }
    e.args.forEach((a, i) => {
      const want = b.args[i] as 'INT' | 'STR' | '?';
      if (want === '?') { this.typeOf(a, env); return; }     // STRING$(n, X$ | m)
      this.expect(a, want, env, `${e.name} の第 ${i + 1} 引数`);
    });
    if (b.args.includes('STR') || b.ret === 'STR') this.usesStrings = true;
    return b.ret;
  }
}

/** 変数・配列・DEF FN の仮引数の記号の頭 */
const SCALAR_PREFIX: Record<VarType, string> = { INT: 'v_', SNG: 'vf_', DBL: 'vd_', STR: 'sv_' };
const ARRAY_PREFIX: Record<VarType, string> = { INT: 'a_', SNG: 'af_', DBL: 'ad_', STR: 'sa_' };
const FN_TAG: Record<VarType, string> = { INT: '', SNG: 'f', DBL: 'd', STR: 's' };

/** 行のすべての文 (行レベル、IF の THEN 節、ELSE 節。書いた順) */
export function lineStmts(line: Line): Stmt[] {
  const out: Stmt[] = [];
  const walk = (stmts: Stmt[]): void => {
    for (const s of stmts) { out.push(s); if (s.k === 'if') walk(s.then); }
  };
  walk(line.stmts);
  for (const seg of line.elseSegs) walk(seg);
  return out;
}

/** 端数 0.5 を 0 から遠い側へ丸める最近接 */
export function roundHalfAway(v: number): number {
  return v < 0 ? -Math.floor(-v + 0.5) : Math.floor(v + 0.5);
}

/** 式に浮動小数の定数 (小数・指数・`!`・`#`) か実数演算 (`/`、`^`) が含まれるか */
export function containsFloat(e: Expr): boolean {
  switch (e.k) {
    case 'num': return e.isFloat;
    case 'neg': case 'not': return containsFloat(e.e);
    case 'bin': return e.op === '/' || e.op === '^' || containsFloat(e.l) || containsFloat(e.r);
    case 'call': case 'fn': return e.args.some(containsFloat);
    default: return false;
  }
}

/**
 * 定数だけの数値式の値 (浮動小数の定数を含む)。単精度の定数と演算は Math.fround で仮数 24 ビットへ
 * 最近接で丸める。倍精度の綴りが混じれば
 * その演算は倍精度 (JavaScript の数) のまま。+ - * / と単項 - だけを畳む。定数でなければ null
 */
export function constNumber(e: Expr): number | null {
  const r = constNum(e);
  return r === null ? null : r.v;
}
function constNum(e: Expr): { v: number; dbl: boolean } | null {
  switch (e.k) {
    case 'num': {
      const dbl = e.dbl === true;
      return { v: e.isFloat && !dbl ? Math.fround(e.value) : e.value, dbl };
    }
    case 'neg': { const r = constNum(e.e); return r === null ? null : { v: -r.v, dbl: r.dbl }; }
    case 'bin': {
      if (!['+', '-', '*', '/'].includes(e.op)) return null;
      const l = constNum(e.l); const r = constNum(e.r);
      if (l === null || r === null) return null;
      if (e.op === '/' && r.v === 0) return null;
      const v = e.op === '+' ? l.v + r.v : e.op === '-' ? l.v - r.v : e.op === '*' ? l.v * r.v : l.v / r.v;
      const dbl = l.dbl || r.dbl;
      return { v: dbl ? v : Math.fround(v), dbl };
    }
    default: return null;
  }
}

/** 整数で閉じる定数式の値 (16 ビットに収まるときだけ)。収まらなければ null */
export function constValue(e: Expr): number | null {
  const v = constRaw(e);
  if (v === null) return null;
  if (v < -32768 || v > 32767) return null;
  return v;
}

export function constRaw(e: Expr): number | null {
  switch (e.k) {
    case 'num': return e.isFloat || e.value > 32767 ? null : e.value;      // 32767 を超える綴りは実数
    case 'neg': {
      if (e.e.k === 'num' && !e.e.isFloat && e.e.value === 32768 && !(e.e.text ?? '').startsWith('&')) return -32768;
      const v = constRaw(e.e); return v === null ? null : -v;
    }
    case 'not': { const v = constRaw(e.e); return v === null ? null : toInt16(~v); }
    case 'bin': {
      const l = constRaw(e.l); const r = constRaw(e.r);
      if (l === null || r === null) return null;
      switch (e.op) {
        case '+': return l + r;
        case '-': return l - r;
        case '*': return l * r;
        case '\\': return r === 0 ? null : Math.trunc(l / r);
        case 'MOD': return r === 0 ? null : l - r * Math.trunc(l / r);
        case 'AND': return toInt16(l & r);
        case 'OR': return toInt16(l | r);
        case 'XOR': return toInt16(l ^ r);
        case 'EQV': return toInt16(~(l ^ r));
        case 'IMP': return toInt16(~l | r);
        case '=': return l === r ? -1 : 0;
        case '<>': return l !== r ? -1 : 0;
        case '<': return l < r ? -1 : 0;
        case '>': return l > r ? -1 : 0;
        case '<=': return l <= r ? -1 : 0;
        case '>=': return l >= r ? -1 : 0;
        default: return null;
      }
    }
    default: return null;
  }
}

export function toInt16(v: number): number {
  const u = v & 0xFFFF;
  return u >= 0x8000 ? u - 0x10000 : u;
}

export function analyze(program: Program, opt: AnalyzeOptions = { defaultInt: false }): Analyzed {
  return new Analyzer(program, opt).analyze();
}

export { type Line };
