// ast.ts — 抽象構文木 (整数と実数の式、文字列・DATA・エラー処理・DEF FN・PRINT USING、
//          音・時間・グラフィックス・画面)

import type { Pos } from '../errors.ts';

export type Suffix = '' | '%' | '!' | '#' | '$';

/** 変数参照 (スカラまたは配列要素) */
export interface VarRef {
  name: string;          // 英大文字化した名前 (先頭 16 文字が有意)
  suffix: Suffix;
  args: Expr[] | null;   // 配列の添字。スカラは null
  pos: Pos;
}

export type BinOp = '+' | '-' | '*' | '/' | '\\' | 'MOD' | '^'
  | '=' | '<>' | '<' | '>' | '<=' | '>='
  | 'AND' | 'OR' | 'XOR' | 'EQV' | 'IMP';

export type Expr =
  | { k: 'num'; value: number; isFloat: boolean; dbl?: boolean; text?: string; pos: Pos }   // dbl: 倍精度の綴り (`#`、D 指数、最初の空白までの有効桁が 8 桁以上)
  | { k: 'str'; value: string; pos: Pos }
  | { k: 'var'; ref: VarRef; pos: Pos }
  | { k: 'neg'; e: Expr; pos: Pos }
  | { k: 'not'; e: Expr; pos: Pos }
  | { k: 'bin'; op: BinOp; l: Expr; r: Expr; pos: Pos }
  | { k: 'call'; name: string; args: Expr[]; pos: Pos }           // 組込関数 (LEN、MID$、ERR など)
  | { k: 'fn'; name: string; suffix: Suffix; args: Expr[]; badArgs?: boolean; pos: Pos };   // ユーザー関数 FN名(引数)

export type PrintItem =
  | { k: 'expr'; e: Expr }
  | { k: 'tab'; e: Expr }
  | { k: 'spc'; e: Expr }
  | { k: 'zone' }          // `,`
  | { k: 'semi' };         // `;`

/** GOTO 等の飛び先: 行番号は "100"、ラベルは "@NAME" */
export type Target = string;

/** DATA の値 1 つ。引用符なしは前後の空白を落とした後のテキスト */
export interface DataItem {
  text: string;
  quoted: boolean;
}

/** グラフィックの機能 */
export type GfxFunc = 0 | 1 | 2 | 3 | 4;
export type AvWord = 'FMREG' | 'FM' | 'PALETTE' | 'PAGE' | 'SCROLL' | 'ALU' | 'ALINE' | 'SCREEN@';
/** 割り込みの状態 (time_ctl の B。ABI.inc EVM_xxx) */
export type EvMode = 'ON' | 'OFF' | 'STOP';
/** 7T-BASIC 3.1 が実行時に誤りとする綴りのうち、実行時の誤りとして生成するもの */
export type RtErr = 'ERR_SYNTAX' | 'ERR_OPERAND';

export type Stmt =
  | { k: 'let'; target: VarRef; e: Expr; pos: Pos }
  | { k: 'print'; using: Expr | null; items: PrintItem[]; quote?: boolean; pos: Pos }
  | { k: 'input'; prompt: string | null; promptSep: ';' | ',' | null; vars: VarRef[]; pos: Pos }
  | { k: 'lineinput'; prompt: string | null; v: VarRef; pos: Pos }
  // IF: then は THEN の後から次の ELSE (または行末) まで。elseSeg は条件が偽のときに飛ぶ行の ELSE 節の番号
  // (Line.elseSegs の添字。IF より後ろで最初の ELSE)。
  // null なら次の ELSE が無い (行の終わりへ)
  | { k: 'if'; cond: Expr; then: Stmt[]; elseSeg: number | null; pos: Pos }
  | { k: 'goto'; target: Target; junk?: boolean; pos: Pos }
  | { k: 'gosub'; target: Target; junk?: boolean; pos: Pos }
  | { k: 'return'; target: Target | null; pos: Pos }                     // RETURN [行番号]
  | { k: 'for'; v: VarRef; from: Expr; to: Expr; step: Expr | null; pos: Pos }
  | { k: 'next'; vars: VarRef[]; pos: Pos }
  | { k: 'on'; e: Expr; kind: 'goto' | 'gosub'; targets: Target[]; junk?: boolean; pos: Pos }
  | { k: 'onerror'; target: Target | null; pos: Pos }                    // ON ERROR GOTO n (null は 0 = 解除)
  | { k: 'error'; e: Expr; pos: Pos }
  | { k: 'resume'; mode: 'same' | 'next' | 'line'; target: Target | null; pos: Pos }
  | { k: 'while'; cond: Expr; pos: Pos }
  | { k: 'wend'; pos: Pos }
  | { k: 'dim'; arrays: { name: string; suffix: Suffix; dims: number[]; pos: Pos }[]; pos: Pos }
  | { k: 'deftype'; type: 'INT' | 'SNG' | 'DBL' | 'STR'; letters: string[]; pos: Pos }
  | { k: 'data'; items: DataItem[]; pos: Pos }
  | { k: 'read'; vars: VarRef[]; pos: Pos }
  | { k: 'restore'; target: Target | null; pos: Pos }
  | { k: 'deffn'; name: string; suffix: Suffix; params: VarRef[]; body: Expr; pos: Pos }
  | { k: 'midset'; v: VarRef; m: Expr; n: Expr | null; e: Expr; pos: Pos }
  | { k: 'swap'; a: VarRef; b: VarRef; pos: Pos }
  | { k: 'end'; pos: Pos }
  | { k: 'stop'; pos: Pos }
  | { k: 'cls'; pos: Pos }
  | { k: 'rem'; pos: Pos }
  | { k: 'randomize'; e: Expr | null; pos: Pos }                        // RANDOMIZE [n]
  | { k: 'clear'; size: Expr | null; top: Expr | null; bare: boolean; pos: Pos }  // CLEAR [n][,m] (bare は引数も , も無い形)
  // ---- 実行時の誤りとして生成する綴り ----
  | { k: 'rterr'; err: RtErr; what: string; pos: Pos }
  // ---- 音 ----
  | { k: 'beep'; pos: Pos }
  | { k: 'sound'; r: Expr; d: Expr; pos: Pos }
  | { k: 'play'; voices: (Expr | null)[]; pos: Pos }                     // 1〜3 声。null は省略
  // ---- 時間と割り込み ----
  | { k: 'timeset'; e: Expr; pos: Pos }                                  // TIME$ = 式
  | { k: 'dateset'; e: Expr; pos: Pos }                                  // DATE$ = 式
  | { k: 'alarm'; e: Expr; pos: Pos }                                    // TIME "hh:mm:ss"
  | { k: 'interval'; e: Expr; pos: Pos }                                 // INTERVAL 式
  | { k: 'evctl'; ev: 'TIME' | 'INTERVAL' | 'KEY'; n: Expr | null; mode: EvMode; pos: Pos }   // TIME / INTERVAL / KEY(n) ON|OFF|STOP
  | { k: 'onevent'; ev: 'TIME' | 'INTERVAL' | 'KEY'; n: Expr | null; target: Target; pos: Pos } // ON INTERVAL / TIME / KEY(n) GOSUB
  // ---- 画面と周辺 ----
  | { k: 'locate'; x: Expr; y: Expr; s: Expr | null; pos: Pos }
  | { k: 'width'; c: Expr | null; l: Expr | null; pos: Pos }
  | { k: 'console'; args: (Expr | null)[]; pos: Pos }                    // 開始行、行数、機能キー行、単色表示
  | { k: 'color'; f: Expr | null; b: Expr | null; pos: Pos }
  | { k: 'palette'; p: Expr; c: Expr; pos: Pos }                         // COLOR = (p, c)
  | { k: 'screen'; w: Expr | null; d: Expr | null; pos: Pos }
  | { k: 'keydef'; n: Expr; e: Expr; pos: Pos }                          // KEY n, s$
  | { k: 'keylist'; pos: Pos }
  | { k: 'poke'; a: Expr; v: Expr; pos: Pos }
  // ---- グラフィックス ----
  | { k: 'av'; word: AvWord; args: (Expr | null)[]; pos: Pos }     // AV 拡張の文
  | { k: 'pset'; reset: boolean; x: Expr; y: Expr; c: Expr | null; f: GfxFunc | null; pos: Pos }
  | { k: 'line'; p1: [Expr, Expr] | null; p2: [Expr, Expr]; f: GfxFunc | null; c: Expr | null; box: 0 | 1 | 2; chr: Expr | null; pos: Pos }
  | { k: 'connect'; pts: [Expr, Expr][]; pos: Pos }
  | { k: 'circle'; x: Expr; y: Expr; r: Expr; c: Expr | null; ratio: Expr | null; start: Expr | null; end: Expr | null; fill: boolean; f: GfxFunc | null; pos: Pos }
  | { k: 'paint'; x: Expr; y: Expr; p: Expr | null; borders: Expr[]; pos: Pos }
  | { k: 'symbol'; x: Expr; y: Expr; s: Expr; w: Expr; h: Expr; c: Expr | null; a: Expr | null; f: GfxFunc | null; pos: Pos }
  | { k: 'gcursor'; x: Expr; y: Expr; pairs: [VarRef, VarRef][]; c: Expr | null; pos: Pos }
  | { k: 'getat'; attr: boolean; rect: [Expr, Expr, Expr, Expr]; arr: VarRef; g: boolean; colors: Expr[]; pos: Pos }
  | { k: 'putat'; attr: boolean; rect: [Expr, Expr, Expr, Expr]; arr: VarRef; f: GfxFunc | null; c: Expr | null; pos: Pos };

export interface Line {
  lineNo: number | null;
  label: string | null;
  stmts: Stmt[];
  /** 行の中の ELSE 節 (書いた順)。実行が ELSE に達したら行の終わりへ進む (7T-BASIC 3.1 と同じ) */
  elseSegs: Stmt[][];
  pos: Pos;
}

/** コンパイル時の警告 (呼び出し側が位置と内容を表示する) */
export interface Warning {
  message: string;
  pos: Pos;
}

export interface Program {
  lines: Line[];
  warnings: Warning[];
}
