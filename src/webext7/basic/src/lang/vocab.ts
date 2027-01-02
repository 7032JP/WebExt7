// vocab.ts — 補完・ホバー・文法が使う語の表
//
// 語の正本は 7tbc の字句解析の予約語 (src/compiler/lexer/tokens.ts の KEYWORDS)。
// KEYWORDS に無い語 (EDITOR_ONLY_WORDS。ディスクやプリンタの命令・関数と、AV 拡張の語) も
// 色分け・補完の対象にする。これらは 7tbc では名前として読まれる (文法では語全体の
// 一致のときだけ色を付け、名前を切らない)。
// 語の説明 (ホバー) は BASIC としての動きを書く。「コンパイルでは使えません」はコンパイラの表から作る (compileSupport と availabilityNote)。

import { AV_KEYWORDS, KEYWORDS } from '../../../../compiler/lexer/tokens.ts';
import { DELETED_STMTS, N3_STMTS } from '../../../../compiler/parser/parser.ts';
import { BUILTINS } from '../../../../compiler/types/typecheck.ts';

export type WordKind = 'statement' | 'function' | 'operator' | 'clause';

export interface Word {
  name: string;
  kind: WordKind;
  /** 7tbc の予約語の表 (KEYWORDS) にある語 */
  reserved: boolean;
  description: string | undefined;
}

/** 演算子の予約語 */
export const OPERATOR_WORDS: ReadonlySet<string> = new Set(['AND', 'OR', 'NOT', 'XOR', 'EQV', 'IMP', 'MOD']);

/** 値を返す組込関数 (文字列を返すものは末尾の $ で判定する) */
export const FUNCTION_WORDS: ReadonlySet<string> = new Set([
  'ABS', 'SGN', 'INT', 'FIX', 'CINT', 'CSNG', 'CDBL', 'SQR', 'SIN', 'COS', 'TAN', 'EXP', 'LOG', 'ATN',
  'RND', 'FRE', 'POS', 'VAL', 'VARPTR', 'USR', 'CSRLIN', 'ASC', 'LEN', 'INSTR', 'PEEK', 'INP', 'EOF',
  'LOC', 'LOF', 'LPOS', 'ERR', 'ERL', 'POINT', 'TAB', 'SPC', 'FN', 'STICK', 'STRIG',
  // KEYWORDS に無い語
  'ANPORT', 'CVD', 'CVI', 'CVS', 'DSKF', 'PEN',
]);

/** 命令の補助語 (ファイルのモードなど) */
export const CLAUSE_WORDS: ReadonlySet<string> = new Set(['AS', 'OUTPUT', 'APPEND', 'RANDOM', 'OFF', 'ALL']);

/** 色分け・補完の対象にする、KEYWORDS に無い語 */
export const EDITOR_ONLY_WORDS: readonly string[] = [
  // 命令
  'BUBINI', 'BUBR', 'BUBW', 'CLOAD', 'CLOADM', 'COM', 'COPY', 'CSAVE', 'DSKINI', 'LOADM', 'MCOPY', 'MON',
  'SAVEM', 'SET', 'SKIPF', 'TERM', 'UNLIST', 'VERIFY', 'VOLCOPY',
  // 補助語
  'AS', 'OUTPUT', 'APPEND', 'RANDOM', 'OFF', 'ALL',
  // 関数
  'ANPORT', 'CVD', 'CVI', 'CVS', 'DSKF', 'DSKI$', 'DSKO$', 'MKD$', 'MKI$', 'MKS$', 'PEN',
  // AV 拡張 (#target fm77av の語。fm7 ではただの名前で、診断はコンパイラが #target で切り替える)
  ...AV_KEYWORDS,
].filter((w) => !KEYWORDS.includes(w));

export function wordKind(name: string): WordKind {
  if (OPERATOR_WORDS.has(name)) return 'operator';
  if (CLAUSE_WORDS.has(name)) return 'clause';
  if (name.endsWith('$') || FUNCTION_WORDS.has(name)) return 'function';
  return 'statement';
}

export const KIND_LABEL: Readonly<Record<WordKind, string>> = { statement: '命令', function: '関数', operator: '演算子', clause: '補助語' };

/** 語の簡単な説明 (BASIC としての動き。使えるかどうかの但し書きは availabilityNote が足す) */
export const DESCRIPTIONS: Readonly<Record<string, string>> = {
  // 制御
  IF: '条件で処理を分ける。`IF 条件 THEN 文 [ELSE 文]`',
  THEN: '`IF` の条件が成り立つときの処理を示す',
  ELSE: '`IF` の条件が成り立たないときの処理を示す',
  FOR: '繰り返しの始まり。`FOR 変数=初期値 TO 終値 [STEP 増分]`',
  NEXT: '`FOR` の繰り返しの終わり',
  TO: '`FOR` の終値を示す',
  STEP: '`FOR` の増分を示す',
  WHILE: '条件が成り立つ間の繰り返しの始まり。`WHILE 条件` 〜 `WEND`',
  WEND: '`WHILE` の繰り返しの終わり',
  GOTO: '指定した行番号へ飛ぶ',
  GOSUB: '指定した行番号のサブルーチンを呼び出す',
  GO: '`GO TO`（`GOTO` と同じ）、`GO SUB`（`GOSUB` と同じ）の前半',
  SUB: '`GO SUB`（`GOSUB` と同じ）の後半',
  RETURN: 'サブルーチンから、呼び出した `GOSUB` の次の文へ戻る',
  ON: '`ON 式 GOTO/GOSUB 行,…` は値で行き先を選ぶ。`ON ERROR GOTO 行` はエラーのとき、`ON KEY(n)/TIME/INTERVAL GOSUB 行` は割り込みのときの行き先を決める',
  END: 'プログラムを終わる',
  STOP: 'プログラムを止める。BASIC では `CONT` で続きから動かせる。コンパイルしたプログラムは、そこで終わる',
  CONT: '`STOP`、`END`、BREAK キーで止めたプログラムを続きから動かす',
  ERROR: '指定した番号のエラーを起こす。`ERROR 番号`',
  RESUME: 'エラー処理を終えて、プログラムの実行へ戻る。`RESUME [NEXT|行番号]`',
  REM: '注釈。行の終わりまで実行しない（`\'` と同じ）',
  // 変数・データ
  LET: '変数へ代入する（`LET` は省略できる）',
  DIM: '配列を用意する。`DIM 配列(添字の最大値)`',
  ERASE: '配列を消す。`ERASE 配列名`',
  DATA: '`READ` で読み込む定数を並べる',
  READ: '`DATA` の値を変数へ読み込む',
  RESTORE: '`READ` が読む `DATA` の位置を戻す。`RESTORE [行番号]`',
  DEF: '関数を定義する。`DEF FN名(引数)=式`。機械語の入り口を決める `DEF USR` は、コンパイルでは使えません',
  FN: '`DEF FN` で定義した関数を呼び出す',
  DEFINT: '指定した英字で始まる変数を整数型にする。`DEFINT A-C`',
  DEFSNG: '指定した英字で始まる変数を単精度実数型にする',
  DEFDBL: '指定した英字で始まる変数を倍精度実数型にする',
  DEFSTR: '指定した英字で始まる変数を文字列型にする',
  SWAP: '2 つの変数の値を入れ替える',
  COMMON: '`CHAIN` で移る先のプログラムへ渡す変数を決める',
  RANDOMIZE: '乱数の系列を変える。`RANDOMIZE [数値]`',
  CLEAR: '変数を初期化する。`CLEAR [文字領域の大きさ][,メモリの上限]`',
  // 画面・入出力
  PRINT: '画面に出力。`PRINT [USING 書式;] 式`',
  USING: '`PRINT USING` の書式を指定する',
  INPUT: 'キーボードから変数へ読み込む。`INPUT ["文";] 変数,…`',
  LOCATE: 'カーソルの位置を指定する。`LOCATE 桁,行[,カーソルの表示]`',
  CONSOLE: 'スクロールする範囲と、ファンクションキーの行の表示などを決める',
  CLS: '画面を消す',
  WIDTH: '画面の桁数と行数を決める。`WIDTH [桁][,行]`',
  KEY: 'ファンクションキーに文字列を割り当てる。`KEY LIST` は一覧、`KEY(n) ON/OFF/STOP` は割り込みの許可、禁止、保留',
  LPRINT: 'プリンタに出力する',
  // グラフィック
  SCREEN: '書き込む面と表示する面を選ぶ。`SCREEN [書き込み面][,表示面]`。式の中の `SCREEN(桁,行)` は、その位置の文字コード',
  COLOR: '文字色と背景色を決める。`COLOR [文字色][,背景色]`。`COLOR=(パレット,色)` はパレットを決める',
  LINE: '線や四角を描く。`LINE [(x1,y1)]-(x2,y2)[,機能][,色][,B|BF]`（機能は PSET など）。`LINE INPUT` は 1 行をそのまま文字列へ読み込む',
  PSET: '点を描く。`PSET (x,y[,色][,機能])`',
  PRESET: '点を背景色にする。`PRESET (x,y)`',
  CONNECT: '指定した点を順に直線で結ぶ。`CONNECT (x1,y1)-(x2,y2)[-(x3,y3)…]`',
  PAINT: '囲まれた範囲を塗る。`PAINT (x,y)[,塗る色[,境界の色,…]]`',
  CIRCLE: '円、だ円、円弧を描く。`CIRCLE (x,y),半径[,色[,比率[,開始[,終了]]]]`',
  SYMBOL: '文字列を、大きさと向きを決めて描く。`SYMBOL (x,y),"文字列",横倍率,縦倍率[,色][,角度]`',
  GCURSOR: 'グラフィックカーソルを出して動かし、リターンキーを押した位置の座標を読み取る。`GCURSOR (x,y),(変数,変数)`',
  GET: '`GET@` は、画面の文字や図形を配列へ読み込む（コンパイルでは整数の配列だけ）。`@` の無い `GET` はランダムファイルのレコードを読む命令で、同梱の 7T-BASIC でもコンパイルでも使えません',
  PUT: '`PUT@` は、`GET@` で読み込んだ配列を画面へ描く（コンパイルでは整数の配列だけ）。`@` の無い `PUT` はランダムファイルのレコードを書く命令で、同梱の 7T-BASIC でもコンパイルでも使えません',
  // サウンド
  PLAY: '文字列に書いた曲（MML）を演奏する。`PLAY "文字列"[,"文字列"[,"文字列"]]`',
  SOUND: '音源（PSG）のレジスタへ直接書く。`SOUND レジスタ,値`',
  BEEP: 'ブザーを鳴らす',
  // メモリ・割り込み
  POKE: 'メモリへ書き込む。`POKE アドレス,値`',
  EXEC: '機械語のプログラムを実行する。`EXEC [アドレス]`',
  INTERVAL: '一定の秒数ごとの割り込みの間隔を決める。`INTERVAL 秒数`。`INTERVAL ON/OFF/STOP` は割り込みの許可、禁止、保留',
  TIME: '割り込みを起こす時刻を決める。`TIME "hh:mm:ss"`。`TIME ON/OFF/STOP` は割り込みの許可、禁止、保留',
  // ファイル・テープ・ディスク
  OPEN: 'ファイルや機器を開く',
  CLOSE: '`OPEN` で開いたファイルや機器を閉じる',
  FIELD: 'ランダムファイルのバッファに文字変数を割り当てる',
  LSET: 'ランダムファイルのバッファへ左詰めで入れる',
  RSET: 'ランダムファイルのバッファへ右詰めで入れる',
  SAVE: 'プログラムを保存する',
  LOAD: 'プログラムを読み込む',
  SAVEM: 'メモリの内容（機械語）を保存する。`SAVEM "名前",開始,終了,実行アドレス`',
  LOADM: '機械語のプログラムを読み込む。`LOADM ["名前"][,[オフセット][,R]]`',
  SKIPF: '指定したファイルの次までテープを進める',
  MOTOR: 'テープのモーターを回す、止める。`MOTOR [ON|OFF]`',
  MERGE: '保存してあるプログラムを、今のプログラムに混ぜる',
  CHAIN: '別のプログラムを読み込んで実行する',
  FILES: 'ファイルの一覧を表示する',
  KILL: 'ファイルを消す',
  NAME: 'ファイルの名前を変える',
  DSKINI: 'ディスクのディレクトリを初期化する',
  BUBINI: 'バブルカセットのディレクトリを初期化する',
  BUBR: 'バブルカセットから読み込む',
  BUBW: 'バブルカセットへ書き込む',
  // 通信
  COM: '通信回線からの割り込みの許可、禁止、停止。`COM(n) ON/OFF/STOP`',
  TERM: 'ターミナルモードにする',
  // 編集系
  AUTO: '行番号を自動で出す',
  RENUM: '行番号を付け直す',
  LIST: 'プログラムを画面に表示する',
  LLIST: 'プログラムをプリンタに印刷する',
  UNLIST: '指定した行番号から後ろを `LIST` で表示しないようにする',
  DELETE: '指定した範囲の行を消す',
  EDIT: '指定した行を画面に出して直す',
  NEW: 'プログラムと変数を消す',
  RUN: 'プログラムを実行する',
  TRON: '実行した行の追跡を始める',
  TROFF: '実行した行の追跡を止める',
  MON: 'モニタを起動する',
  // 補助語
  OFF: '`KEY(n) OFF`、`TIME OFF`、`INTERVAL OFF`、`MOTOR OFF` のように、働きを止めるときに書く',
  // 演算子
  AND: '論理積（どちらのビットも 1 なら 1）', OR: '論理和（どちらかのビットが 1 なら 1）', NOT: '否定（ビットを反転する）',
  XOR: '排他的論理和（ビットが違えば 1）', EQV: '同値（ビットが同じなら 1）', IMP: '包含（左が 1 で右が 0 のときだけ 0）', MOD: '整数の割り算の余り',
  // 関数
  ABS: '絶対値', SGN: '符号（負なら -1、0 なら 0、正なら 1）', INT: '引数を超えない最大の整数', FIX: '小数部を切り捨てた値（0 の方向）',
  SQR: '平方根', SIN: 'サイン（ラジアン）', COS: 'コサイン（ラジアン）', TAN: 'タンジェント（ラジアン）', ATN: 'アークタンジェント（ラジアン）',
  EXP: 'e を底とする指数関数', LOG: '自然対数', RND: '0 から 1 までの乱数', CINT: '整数へ丸めた値', CSNG: '単精度にした値', CDBL: '倍精度にした値',
  ASC: '文字列の先頭の文字コード', 'CHR$': '文字コードの文字', LEN: '文字列の長さ', 'LEFT$': '文字列の左から n 文字',
  'RIGHT$': '文字列の右から n 文字', 'MID$': '文字列の途中を取り出す。`MID$(文字列,位置[,文字数])`。文の先頭に書くと、その部分を置き換える', 'STR$': '数値を文字列にする', VAL: '文字列を数値にする',
  'STRING$': '同じ文字を n 個並べた文字列', 'SPACE$': 'n 個の空白', 'HEX$': '16 進の文字列', 'OCT$': '8 進の文字列',
  INSTR: '文字列の中で、探す文字列が見つかった位置（無ければ 0）', 'INKEY$': '押されているキーの文字（無ければ空の文字列）', 'INPUT$': 'キーボードから n 文字を読み込む',
  PEEK: 'メモリの内容', POS: 'カーソルの桁の位置', CSRLIN: 'カーソルの行の位置', FRE: '空きメモリの大きさ（引数が文字列なら、文字列の領域の空き）',
  LPOS: 'プリンタの印字位置',
  VARPTR: '変数のアドレス', USR: '`DEF USR` で決めた機械語を呼び出す', 'TIME$': '時刻。代入すると設定できる', 'DATE$': '日付。代入すると設定できる',
  ERL: '起きたエラーの行番号', ERR: '起きたエラーの番号', TAB: '`PRINT` の中で、指定した桁まで空白を出す', SPC: '`PRINT` の中で、n 個の空白を出す',
  POINT: '指定した位置に点があれば -1、無ければ 0', PEN: 'タッチペンの状態', ANPORT: 'アナログポートの値',
  EOF: 'ファイルの終わりかどうか', LOC: 'ランダムファイルで次に読み書きするレコードの番号', LOF: '入力バッファの文字数（ランダムファイルでは最大のレコード番号）',
  DSKF: 'ディスクの空きの大きさ', 'DSKI$': 'ディスクのセクタを読み込む', 'DSKO$': 'ディスクのセクタへ書き込む',
  CVI: '2 バイトの文字列を整数へ直す', CVS: '4 バイトの文字列を単精度へ直す', CVD: '8 バイトの文字列を倍精度へ直す',
  'MKI$': '整数を 2 バイトの文字列へ直す', 'MKS$': '単精度を 4 バイトの文字列へ直す', 'MKD$': '倍精度を 8 バイトの文字列へ直す',
  // AV 拡張
  STICK: 'ジョイスティックの方向。`STICK(番号)`', STRIG: 'ジョイスティックのトリガ。`STRIG(番号,トリガ)`',
  FMREG: 'FM 音源のレジスタへ書く。`FMREG レジスタ,値`', FM: 'FM 音源のチャンネルの高さとキーを決める。`FM チャンネル,ブロック,F ナンバー,キー`',
  PALETTE: 'アナログパレットの色を決める。`PALETTE 番号,青,赤,緑`', PAGE: '書き込むページと表示するページを選ぶ。`PAGE 書き込み,表示`',
  SCROLL: '画面全体をハードウェアで動かす。`SCROLL x,y[,ページ]`', ALU: '`ALINE` で使う演算と色を決める。`ALU 演算,色,マスク`',
  ALINE: '`ALU` の設定で直線を描く。`ALINE x0,y0,x1,y1[,線種]`',
};

function build(): Word[] {
  const names = [...KEYWORDS, ...EDITOR_ONLY_WORDS];
  const reserved = new Set(KEYWORDS);
  return [...new Set(names)].sort().map((name) => ({ name, kind: wordKind(name), reserved: reserved.has(name), description: DESCRIPTIONS[name] }));
}

/** 補完・ホバーの対象の語 (名前の順) */
export const WORDS: readonly Word[] = build();
const BY_NAME = new Map(WORDS.map((w) => [w.name, w]));

export function findWord(name: string): Word | undefined {
  return BY_NAME.get(name.toUpperCase());
}

/** KEYWORDS に無くても、コンパイルで命令の一部として読む語 (`KEY(1) OFF` など) */
const COMPILE_CLAUSES: ReadonlySet<string> = new Set(['OFF']);

/** 文の形で読む、関数の表 (BUILTINS) に無い関数の語 */
const COMPILE_FORMS: ReadonlySet<string> = new Set(['TAB', 'SPC', 'FN']);

/** コンパイルで使えるか。'av' は #target fm77av のときだけ。コンパイラの表から決める */
export function compileSupport(w: Word): 'yes' | 'no' | 'av' {
  if (AV_KEYWORDS.includes(w.name)) return 'av';
  if (!w.reserved) return COMPILE_CLAUSES.has(w.name) ? 'yes' : 'no';
  if (N3_STMTS.has(w.name) || DELETED_STMTS.has(w.name)) return 'no';
  if (w.kind === 'function' && !COMPILE_FORMS.has(w.name) && !Object.hasOwn(BUILTINS, w.name)) return 'no';
  return 'yes';
}

/**
 * 同梱の 7T-BASIC (7T-BASIC 3.1) に無いか、書いても働かない語。
 * 利用者が自分の ROM を選んだときは使えるものもあるので、「同梱の」と書く。
 */
const NOT_IN_BUNDLED_BASIC: ReadonlySet<string> = new Set([
  'BUBINI', 'BUBW', 'BUBR', 'COM', 'COMMON', 'DSKF', 'DSKINI', 'EOF', 'LOF', 'KILL', 'LLIST', 'LPRINT', 'LPOS',
  'MON', 'NAME', 'PEN', 'RSET', 'TERM', 'TRON', 'TROFF',
  'LSET', 'FIELD', 'LOC', 'CVI', 'CVS', 'CVD', 'MKI$', 'MKS$', 'MKD$', 'DSKI$', 'DSKO$',
  'CALL', 'CLOAD', 'CLOADM', 'COPY', 'CSAVE', 'INP', 'MCOPY', 'OUT', 'SET', 'TAPE', 'VERIFY', 'VIEW', 'VOLCOPY',
  'WAIT', 'WINDOW', 'WRITE', 'AS', 'OUTPUT', 'APPEND', 'RANDOM', 'ALL',
]);

/** 使える場面の但し書き。どこでも使える語は undefined */
export function availabilityNote(w: Word): string | undefined {
  const c = compileSupport(w);
  if (c === 'av') return 'コンパイルで、プログラムの先頭に `#target fm77av` と書いたときだけ使えます';
  if (NOT_IN_BUNDLED_BASIC.has(w.name)) return c === 'no' ? '同梱の 7T-BASIC でもコンパイルでも使えません' : '同梱の 7T-BASIC では使えません';
  return c === 'no' ? 'コンパイルでは使えません' : undefined;
}

/** 説明と但し書き (Markdown)。どちらも無ければ空 */
export function wordBody(w: Word): string {
  const note = availabilityNote(w);
  return [w.description, note && `（${note}）`].filter((s) => s).join('\n\n');
}

/** ホバーの本文 (Markdown) */
export function hoverMarkdown(w: Word): string {
  const body = wordBody(w);
  return `**${w.name}** — ${KIND_LABEL[w.kind]}${body ? `\n\n${body}` : ''}`;
}
