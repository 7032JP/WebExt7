// scan.ts — 言語機能 (採番・Renumber・行ジャンプ・診断・アウトライン・補完・大文字化) が使う行の読み取り
//
// 字句の切り方は 7tbc の字句解析 (src/compiler/lexer/lexer.ts の lexLine) をそのまま使う。
// 文字列・注釈 (REM と ')・DATA の残り・名前の先頭の予約語 (TOTAL → TO + TAL)・GOTO100 のような
// 詰め書きの扱いがコンパイラと一致する。編集中の行は字句の誤りを含むので、誤りの桁の 1 文字を空白に
// 置き換えて読み直す (桁の位置は変わらない)。vscode API は使わない (node --test で確かめる)。

import { lexLine, type LineInfo } from '../../../../compiler/lexer/lexer.ts';
import { CompileError } from '../../../../compiler/errors.ts';
import type { Token } from '../../../../compiler/lexer/tokens.ts';

/** 行の中の範囲 (桁は 0 始まり、end は含まない) */
export interface Span {
  start: number;
  end: number;
}

/** 飛び先の参照 (GOTO 100 の 100、GOSUB @NAME の @NAME) */
export interface Ref extends Span {
  /** 参照を導く予約語 (GOTO / GOSUB / THEN / ELSE / RESTORE / RESUME / RUN) */
  keyword: string;
  /** 行番号の参照なら番号、ラベルの参照なら null */
  value: number | null;
  /** ラベルの参照なら大文字の名前 (@ を除く)、行番号の参照なら null */
  label: string | null;
}

export interface ScannedLine {
  text: string;
  /** 字句 (行末の eol は除く。pos.col は 1 始まり) */
  tokens: Token[];
  /** 注釈 (REM または ') の始まりの桁。無ければ -1 */
  commentCol: number;
  /** 行頭の行番号 */
  lineNumber: (Span & { value: number }) | null;
  /** 行頭のラベル @名前:の名前の範囲 (@ を含み : を含まない) */
  label: (Span & { name: string }) | null;
  /** 飛び先の参照 */
  refs: Ref[];
}

/** 行番号を参照する予約語。GOTO / GOSUB は ON 式 GOTO 行,行,… の並びを取る */
export const REFERENCE_KEYWORDS: readonly string[] = ['GOTO', 'GOSUB', 'THEN', 'ELSE', 'RESTORE', 'RESUME', 'RUN'];
const LIST_KEYWORDS = new Set(['GOTO', 'GOSUB']);
const REFERENCE_SET = new Set(REFERENCE_KEYWORDS);

const LEADING_LINE_NUMBER = /^(\s*)(\d+)/;
const LABEL_REF = /^@([A-Za-z][A-Za-z0-9_]*)/;

/** 行を字句に分ける。字句の誤りは 1 文字ずつ空白に置き換えて読み直す */
export function lexTolerant(text: string): { tokens: Token[]; commentCol: number } {
  let t = text;
  for (let attempt = 0; attempt <= text.length; attempt++) {
    const out: Token[] = [];
    const info: LineInfo = { commentCol: -1 };
    try {
      lexLine(t, 1, out, info);
      return { tokens: out.filter((k) => k.kind !== 'eol'), commentCol: info.commentCol };
    } catch (e) {
      if (!(e instanceof CompileError)) throw e;
      const i = e.col - 1;
      if (i < 0 || i >= t.length || t[i] === ' ') return { tokens: out.filter((k) => k.kind !== 'eol'), commentCol: info.commentCol };
      t = t.slice(0, i) + ' ' + t.slice(i + 1);
    }
  }
  return { tokens: [], commentCol: -1 };
}

/** 数値の字句の範囲 */
function numberSpan(tok: Token): Span {
  const start = tok.pos.col - 1;
  return { start, end: start + tok.text.length };
}

export function scanLine(text: string): ScannedLine {
  const { tokens, commentCol } = lexTolerant(text);
  const lead = LEADING_LINE_NUMBER.exec(text);
  const lineNumber = lead
    ? { start: (lead[1] as string).length, end: (lead[1] as string).length + (lead[2] as string).length, value: Number.parseInt(lead[2] as string, 10) }
    : null;
  let label: ScannedLine['label'] = null;
  const first = tokens[0];
  if (first && first.kind === 'label') {
    const start = first.pos.col - 1;
    label = { start, end: start + 1 + first.text.length, name: first.text };
  }

  // 参照: 予約語の後ろの (行番号 | @名前) (GOTO / GOSUB は , で続く並び)
  const refs: Ref[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const k = tokens[i] as Token;
    if (k.kind !== 'keyword' || !REFERENCE_SET.has(k.text)) continue;
    let j = i + 1;
    for (;;) {
      const t = tokens[j];
      if (!t) break;
      if (t.kind === 'number' && !t.isFloat && /^\d+$/.test(t.text)) {
        refs.push({ ...numberSpan(t), keyword: k.text, value: t.value, label: null });
        j++;
      } else if (t.kind === 'op' && t.text === '@') {
        const m = LABEL_REF.exec(text.slice(t.pos.col - 1));
        if (!m) break;
        const start = t.pos.col - 1;
        refs.push({ start, end: start + m[0].length, keyword: k.text, value: null, label: (m[1] as string).toUpperCase() });
        // 名前の字句 (予約語で切られた場合は複数) を読み飛ばす
        j++;
        while (tokens[j] && (tokens[j] as Token).pos.col - 1 < start + m[0].length) j++;
      } else {
        break;
      }
      const sep = tokens[j];
      if (!LIST_KEYWORDS.has(k.text) || !sep || sep.kind !== 'op' || sep.text !== ',') break;
      j++;
    }
    i = j - 1;
  }
  return { text, tokens, commentCol, lineNumber, label, refs };
}

export function scanLines(lines: readonly string[]): ScannedLine[] {
  return lines.map(scanLine);
}

/** 文書の行に分ける (CRLF / CR も 1 つの改行) */
export function splitLines(source: string): string[] {
  return source.split(/\r\n|\r|\n/);
}

/** 行番号 → 最初に現れる行の位置 (0 始まり) */
export function lineNumberIndex(scans: readonly ScannedLine[]): Map<number, number> {
  const map = new Map<number, number>();
  scans.forEach((s, i) => { if (s.lineNumber && !map.has(s.lineNumber.value)) map.set(s.lineNumber.value, i); });
  return map;
}

/** ラベル名 (大文字) → 最初に現れる行の位置 */
export function labelIndex(scans: readonly ScannedLine[]): Map<string, number> {
  const map = new Map<string, number>();
  scans.forEach((s, i) => { if (s.label && !map.has(s.label.name)) map.set(s.label.name, i); });
  return map;
}

/** 参照の飛び先の行 (見つからなければ undefined) */
export function resolveRef(ref: Ref, lines: Map<number, number>, labels: Map<string, number>): number | undefined {
  return ref.value !== null ? lines.get(ref.value) : labels.get(ref.label as string);
}

/** 桁 character を含む参照 */
export function refAt(scan: ScannedLine, character: number): Ref | undefined {
  return scan.refs.find((r) => character >= r.start && character <= r.end);
}

/**
 * 原文を保つ範囲の印 (文字列・DATA の残り・注釈の本文)。REM の語そのものは含まない。
 * 大文字化と補完の抑止に使う
 */
export function protectedMask(scan: ScannedLine): boolean[] {
  const { text } = scan;
  const mask = new Array<boolean>(text.length).fill(false);
  const mark = (from: number, to: number): void => { for (let i = Math.max(from, 0); i < Math.min(to, text.length); i++) mask[i] = true; };
  for (const t of scan.tokens) {
    const s = t.pos.col - 1;
    if (t.kind === 'string') {
      const close = text.indexOf('"', s + 1);
      mark(s, close < 0 ? text.length : close + 1);
    } else if (t.kind === 'data') {
      mark(s, s + t.text.length);
    }
  }
  if (scan.commentCol >= 0) {
    const isRem = text[scan.commentCol] !== "'";
    mark(scan.commentCol + (isRem ? 3 : 0), text.length);
  }
  return mask;
}
