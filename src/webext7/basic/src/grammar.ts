// grammar.ts — .bas の TextMate 文法を作る
//
// 言語 ID・スコープ名は `7tbasic`、`source.7tbasic`。
// 色分けのスコープの末尾も `.7tbasic`。
//
// 予約語はコンパイラの字句解析と同じ表 (src/compiler/lexer/tokens.ts の KEYWORDS)
// から作る。切り方も字句解析に合わせる:
//   - 名前の先頭に予約語の綴りがあればそこを予約語にする (TOTAL → TO + TAL)。
//     TextMate は同じ位置で一致した規則のうち先に書いたものを選ぶので、予約語の規則を名前の規則より前に置く
//   - 名前の途中の予約語では切らない (SCORES は 1 つの名前)。名前の規則が名前全体を先に読む
//   - REM と ' は行末まで注釈
// 7T-BASIC 3.51 で足した構文は
// 字句解析の表に無いので、名前を切らないよう語全体の一致に限る。色分けだけの
// 対象にする語 (lang/vocab.ts の EDITOR_ONLY_WORDS) も同じ扱い。
// ほかの規則: 行番号の参照 (GOTO 100 の 100)、PLAY の MML、補助語 (AS / OFF など)。

import { KEYWORDS } from '../../../compiler/lexer/tokens.ts';
import { CLAUSE_WORDS, EDITOR_ONLY_WORDS, FUNCTION_WORDS, OPERATOR_WORDS } from './lang/vocab.ts';

export const LANGUAGE_ID = '7tbasic';
export const SCOPE_NAME = 'source.7tbasic';
/** 言語の表示名 (編集中の診断の出どころ) */
export const LANGUAGE_NAME = '7T-BASIC';
/** 道具の表示名 (パレットの分類、出力パネル、通知の頭) */
export const DISPLAY_NAME = 'WebExt7 BASIC';
/** launch.json の type */
export const DEBUG_TYPE = 'webext7-basic';

export const ADDED_WORDS: readonly string[] = ['DECLARE', 'CONST', 'INCLUDE', 'ASM', 'BINARY'];

const CONTROL = new Set([
  'IF', 'THEN', 'ELSE', 'GOTO', 'GOSUB', 'GO', 'TO', 'SUB', 'RETURN', 'FOR', 'NEXT', 'STEP', 'ON',
  'END', 'STOP', 'WHILE', 'WEND', 'RESUME', 'ERROR',
]);

function escapeRe(s: string): string {
  return s.replace(/[$.*+?^()[\]{}|\\]/g, '\\$&');
}

/** 長い語から先に並べた選択肢 (正規表現の最長一致の代わり) */
function alternation(words: Iterable<string>): string {
  return [...words].sort((a, b) => b.length - a.length || (a < b ? -1 : 1)).map(escapeRe).join('|');
}

export interface Grammar {
  scopeName: string;
  name: string;
  fileTypes: string[];
  patterns: unknown[];
  repository: Record<string, unknown>;
}

export function buildGrammar(keywords: readonly string[] = KEYWORDS): Grammar {
  const kw = keywords.filter((k) => k !== 'REM' && k !== 'DATA');
  const control = kw.filter((k) => CONTROL.has(k));
  const ops = kw.filter((k) => OPERATOR_WORDS.has(k));
  const funcs = kw.filter((k) => !CONTROL.has(k) && !OPERATOR_WORDS.has(k) && (k.endsWith('$') || isFunctionWord(k)));
  const others = kw.filter((k) => !control.includes(k) && !ops.includes(k) && !funcs.includes(k));
  const s = LANGUAGE_ID;
  return {
    scopeName: SCOPE_NAME,
    name: DISPLAY_NAME,
    fileTypes: ['bas'],
    patterns: [
      { include: '#line-number' },
      { include: '#pragma' },
      { include: '#statement' },
    ],
    repository: {
      'line-number': { match: '^\\s*([0-9]+)', captures: { 1: { name: `entity.name.function.line-number.${s}` } } },
      pragma: { match: '^\\s*(#[A-Za-z]+)\\b(.*)$', captures: { 1: { name: `keyword.control.directive.${s}` } } },
      statement: {
        patterns: [
          { include: '#comment' },
          { include: '#play-string' },
          { include: '#string' },
          { include: '#data' },
          { include: '#label' },
          { include: '#number' },
          { include: '#added' },
          { include: '#editor-only' },
          { include: '#line-reference' },
          { include: '#keyword' },
          { include: '#name' },
          { include: '#operator' },
        ],
      },
      comment: {
        patterns: [
          { match: "'.*$", name: `comment.line.apostrophe.${s}` },
          { match: '(?i)REM.*$', name: `comment.line.rem.${s}` },
        ],
      },
      // PLAY の後ろの文字列は MML として中を色分けする
      'play-string': {
        name: `string.quoted.double.mml.${s}`,
        begin: '(?i)(?<=PLAY)\\s*"',
        end: '"|$',
        patterns: [
          { match: '(?i)[OLTVSMN]\\s*[0-9]+', name: `keyword.other.mml.command.${s}` },
          { match: '(?i)[A-GR][#+\\-]?\\.?[0-9]*', name: `support.constant.mml.note.${s}` },
          { match: '[<>]', name: `keyword.operator.mml.octave.${s}` },
        ],
      },
      string: { match: '"[^"]*("|$)', name: `string.quoted.double.${s}` },
      // DATA の残りは字句解析しない生テキスト。引用符の外の `:` で終わる
      data: {
        match: '(?i)(DATA)((?:"[^"]*(?:"|$)|[^:"])*)',
        captures: { 1: { name: `keyword.other.data.${s}` }, 2: { name: `string.unquoted.data.${s}` } },
      },
      label: { match: '@[A-Za-z][A-Za-z0-9_]*', name: `entity.name.label.${s}` },
      number: {
        patterns: [
          { match: '(?i)&H[0-9A-F]+', name: `constant.numeric.hex.${s}` },
          { match: '(?i)&O?[0-7]+', name: `constant.numeric.octal.${s}` },
          { match: '(?i)(?:[0-9]+\\.?[0-9]*|\\.[0-9]+)(?:[ED][+-]?[0-9]+)?[!#%]?', name: `constant.numeric.decimal.${s}` },
        ],
      },
      added: { match: `(?i)\\b(?:${alternation(ADDED_WORDS)})\\b`, name: `keyword.other.added.${s}` },
      'editor-only': {
        patterns: [
          { match: `(?i)\\b(?:${alternation(EDITOR_ONLY_WORDS.filter((w) => CLAUSE_WORDS.has(w)))})\\b`, name: `storage.modifier.${s}` },
          { match: `(?i)\\b(?:${alternation(EDITOR_ONLY_WORDS.filter((w) => !CLAUSE_WORDS.has(w) && (w.endsWith('$') || FUNCTION_WORDS.has(w))))})(?![A-Za-z0-9])`, name: `support.function.${s}` },
          { match: `(?i)\\b(?:${alternation(EDITOR_ONLY_WORDS.filter((w) => !CLAUSE_WORDS.has(w) && !w.endsWith('$') && !FUNCTION_WORDS.has(w)))})\\b`, name: `keyword.other.${s}` },
        ],
      },
      // 行番号を参照する予約語と、その後ろの行番号 (ON 式 GOTO 行,行,… の並びを含む)
      'line-reference': {
        match: '(?i)(GO\\s*TO|GO\\s*SUB|THEN|ELSE|RESTORE|RESUME|RUN)(\\s*)([0-9]+(?:\\s*,\\s*[0-9]+)*)',
        captures: { 1: { name: `keyword.control.${s}` }, 3: { name: `constant.numeric.line-number.reference.${s}` } },
      },
      keyword: {
        patterns: [
          { match: `(?i)GO\\s+(?:TO|SUB)`, name: `keyword.control.${s}` },
          { match: `(?i)(?:${alternation(control)})`, name: `keyword.control.${s}` },
          { match: `(?i)(?:${alternation(ops)})`, name: `keyword.operator.word.${s}` },
          { match: `(?i)(?:${alternation(funcs)})`, name: `support.function.${s}` },
          { match: `(?i)(?:${alternation(others)})`, name: `keyword.other.${s}` },
        ],
      },
      name: { match: '[A-Za-z][A-Za-z0-9]*[%!#$]?', name: `variable.other.${s}` },
      operator: { match: '<=|>=|<>|=<|=>|><|[-+*/\\\\^=<>]', name: `keyword.operator.${s}` },
    },
  };
}

// 値を返す組込関数 (lang/vocab.ts の FUNCTION_WORDS)
function isFunctionWord(k: string): boolean {
  return FUNCTION_WORDS.has(k);
}
