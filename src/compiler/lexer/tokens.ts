// tokens.ts — 字句の種類と予約語
//
// 名前の先頭に予約語の綴りがあればそこは予約語として切る (TOTAL → TO + TAL)。
// 名前の途中に予約語が現れても名前は切れない (SCORES は 1 つの名前)。
// そのため字句解析は英字の位置で「予約語の最長一致」を先に試し、
// 一致しなければ英数字の並びを名前として読む。

import type { Pos } from '../errors.ts';

export type TokenKind =
  | 'number'    // 整数定数 (value)。小数・指数形式は isFloat=true
  | 'string'    // 文字列定数 (text)
  | 'ident'     // 変数名 (text は英大文字化した名前、suffix は型宣言子)
  | 'keyword'   // 予約語 (text は大文字)
  | 'op'        // 演算子・区切り (text)
  | 'label'     // @name (text は名前)
  | 'data'      // DATA 文の残り (text は `:` または行末までの生テキスト)
  | 'eol'
  | 'eof';

export interface Token {
  kind: TokenKind;
  /** 'eol' の直前が ' の注釈だった (7T-BASIC 3.1 の PRINT はこれを Syntax Error にする) */
  quote?: boolean;
  text: string;
  value: number;
  isFloat: boolean;
  suffix: '' | '%' | '!' | '#' | '$';
  pos: Pos;
}

/**
 * 予約語。コンパイラが受け付けないものも含める (7T-BASIC 3.1 と同じ切り方で名前を切るため。
 * 未対応の語は構文解析でエラーにする)。
 */
export const KEYWORDS: readonly string[] = [
  // 文
  'LET', 'PRINT', 'INPUT', 'IF', 'THEN', 'ELSE', 'GOTO', 'GOSUB', 'GO', 'TO', 'SUB',
  'RETURN', 'FOR', 'NEXT', 'STEP', 'ON', 'END', 'STOP', 'REM', 'DIM',
  'DEFINT', 'DEFSNG', 'DEFDBL', 'DEFSTR', 'CLS',
  // 演算子
  'AND', 'OR', 'NOT', 'XOR', 'EQV', 'IMP', 'MOD',
  // PRINT の補助
  'TAB', 'SPC', 'USING',
  // そのほかの文と関数 (名前の切り方を 7T-BASIC 3.1 に合わせるために予約しておく)
  'DATA', 'READ', 'RESTORE', 'WHILE', 'WEND', 'ERROR', 'RESUME', 'ERR', 'ERL',
  'SWAP', 'DEF', 'FN', 'POKE', 'PEEK', 'LOCATE', 'COLOR', 'WIDTH', 'SCREEN', 'KEY',
  'INKEY$', 'INTERVAL', 'TIME$', 'TIME', 'OPEN', 'CLOSE', 'LINE', 'PSET', 'PRESET',
  'CIRCLE', 'PAINT', 'GET', 'PUT', 'SYMBOL', 'POINT', 'PLAY', 'SOUND', 'BEEP',
  'ABS', 'SGN', 'INT', 'FIX', 'CINT', 'CSNG', 'CDBL', 'SQR', 'SIN', 'COS', 'TAN',
  'EXP', 'LOG', 'ATN', 'RND', 'FRE', 'POS', 'VAL', 'VARPTR', 'USR', 'CSRLIN',
  'LEFT$', 'RIGHT$', 'MID$', 'STR$', 'CHR$', 'ASC', 'LEN', 'INSTR', 'STRING$',
  'SPACE$', 'HEX$', 'INPUT$', 'RANDOMIZE', 'CLEAR', 'RUN', 'NEW', 'LIST', 'CONT',
  'ERASE', 'MOTOR', 'OUT', 'INP', 'WAIT', 'CALL', 'EXEC', 'LOAD', 'SAVE',
  'TRON', 'TROFF', 'AUTO', 'DELETE', 'RENUM', 'EDIT', 'MERGE', 'KILL', 'NAME',
  'FILES', 'CHAIN', 'COMMON', 'LSET', 'RSET', 'FIELD', 'EOF', 'LOC', 'LOF',
  'OCT$', 'LPRINT', 'LLIST', 'LPOS', 'TAPE', 'CONSOLE', 'VIEW', 'WINDOW',
  // グラフィックス・時間
  'CONNECT', 'GCURSOR', 'DATE$',
];

/**
 * AV 拡張の語。`#target fm77av` のときだけ予約語にする。7T-BASIC 3.1 の語と違い、語の直後が
 * 英数字なら予約語にしない (FMAX は変数名)。長い語を先に置く
 */
export const AV_KEYWORDS: readonly string[] = ['PALETTE', 'SCROLL', 'FMREG', 'STRIG', 'STICK', 'ALINE', 'PAGE', 'ALU', 'FM'];

/** 長い語から先に一致を試すための並び */
export const KEYWORDS_BY_LENGTH: readonly string[] = [...KEYWORDS].sort((a, b) => b.length - a.length);
