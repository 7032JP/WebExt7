// lexer.ts — 字句解析
//
// 1 行ずつ字句に分ける。行末は 'eol'、入力の終わりは 'eof'。
// DATA の後ろは `:` (引用符の外) または行末までを 'data' 字句 (生テキスト) にする。
// 予約語の切り方は tokens.ts の注記のとおり (名前の先頭で予約語の最長一致を試す)。
// `?` は PRINT の別記法、REM と `'` 以降は行末まで読み飛ばす (REM は字句を出し、`'` は 'eol' に印を付けるだけ)。

import { fail, type Pos } from '../errors.ts';
import { AV_KEYWORDS, KEYWORDS_BY_LENGTH, type Token } from './tokens.ts';

const TWO_CHAR_OPS = ['<=', '>=', '<>', '=<', '=>', '><'];
const ONE_CHAR_OPS = '+-*/\\^=<>(),;:@';   // `@` は GET@ / PUT@ と飛び先のラベル (@名前)

function isAlpha(c: string): boolean {
  return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');
}
function isDigit(c: string): boolean {
  return c >= '0' && c <= '9';
}
function isAlnum(c: string): boolean {
  return isAlpha(c) || isDigit(c);
}

export type Target = 'fm7' | 'fm77av';

export interface Pragmas {
  /** `#target` の値。無ければ null */
  target: Target | null;
  /** `#strict` があるか */
  strict: boolean;
  /** プラグマの行を空行にしたソース (行番号を保つ) */
  source: string;
}

/** 行が `#target 機種` の形なら機種の綴りを小文字で返す。VS Code 拡張の sourceTarget と共通 */
export function targetOfLine(line: string): string | null {
  const m = /^\s*#target\s+([A-Za-z0-9]+)\s*$/i.exec(line);
  return m ? (m[1] as string).toLowerCase() : null;
}

/**
 * プラグマを読む。`#target` は最初の文より前に 1 回だけ書ける。
 * 注釈の行 (`REMtext` のように続けて書いたものも) と空行は文に数えない。読むのは `#target` と `#strict` だけで、他の `#` の行は字句解析の誤りのまま
 */
export function readPragmas(source: string): Pragmas {
  const lines = source.split('\n');
  let target: Target | null = null;
  let strict = false;
  let seenStmt = false;
  let changed = false;
  for (let i = 0; i < lines.length; i++) {
    const text = (lines[i] as string).replace(/\r$/, '');
    const pos = { line: i + 1, col: 1 };
    if (/^\s*#target\b/i.test(text)) {
      const v = targetOfLine(text);
      if (v !== 'fm7' && v !== 'fm77av') fail('#target は fm7 か fm77av です', pos);
      if (target !== null) fail('#target は 1 回だけ書けます', pos);
      if (seenStmt) fail('#target は最初の文より前に書きます', pos);
      target = v;
      lines[i] = '';
      changed = true;
    } else if (/^\s*#strict\s*$/i.test(text)) {
      strict = true;
      lines[i] = '';
      changed = true;
    } else if (!/^\s*(?:[0-9]+\s*)?(?:$|'|REM)/i.test(text)) {
      seenStmt = true;
    }
  }
  return { target, strict, source: changed ? lines.join('\n') : source };
}

/**
 * 行の字句解析器。`lex(source)` が全体を字句の配列にする。
 * av は `#target fm77av` のとき true で、AV の語を予約語にする
 */
export function lex(source: string, av = false): Token[] {
  const out: Token[] = [];
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  for (let li = 0; li < lines.length; li++) {
    const text = lines[li] ?? '';
    lexLine(text, li + 1, out, undefined, av);
  }
  out.push({ kind: 'eof', text: '', value: 0, isFloat: false, suffix: '', pos: { line: lines.length + 1, col: 1 } });
  return out;
}

/** lexLine が返す行の付帯情報 (VS Code 拡張の言語機能が使う) */
export interface LineInfo {
  /** 注釈 (REM または ') の始まりの桁 (0 始まり)。無ければ -1 */
  commentCol: number;
}

/**
 * 1 行を字句に分けて out に足す (行末の 'eol' を含む)。誤りは CompileError で、それまでの字句は out に残る。
 * info を渡すと注釈の位置を書き込む (コンパイラ自身は使わない)
 */
export function lexLine(text: string, lineNo: number, out: Token[], info?: LineInfo, av = false): void {
  if (info) info.commentCol = -1;
  let i = 0;
  const n = text.length;
  const posAt = (col: number): Pos => ({ line: lineNo, col: col + 1 });
  const push = (kind: Token['kind'], t: string, col: number, extra?: Partial<Token>): void => {
    out.push({ kind, text: t, value: 0, isFloat: false, suffix: '', pos: posAt(col), ...extra });
  };
  let atLineStart = true;
  let quote = false;
  while (i < n) {
    const c = text[i] ?? '';
    if (c === ' ' || c === '\t') { i++; continue; }
    const start = i;
    // 行頭のラベル @name:
    if (atLineStart && c === '@') {
      let j = i + 1;
      while (j < n && (isAlnum(text[j] ?? '') || text[j] === '_')) j++;
      if (j === i + 1 || text[j] !== ':') fail('ラベルは @名前: の形で書きます', posAt(start));
      push('label', text.slice(i + 1, j).toUpperCase(), start);
      i = j + 1;
      atLineStart = false;
      continue;
    }
    atLineStart = false;
    // 注釈 (' は行末まで)
    if (c === "'") { if (info) info.commentCol = i; quote = true; break; }
    // 文字列定数
    if (c === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"') j++;
      push('string', text.slice(i + 1, j), start);
      i = j < n ? j + 1 : j;       // 閉じ引用符が無ければ行末まで (7T-BASIC 3.1 と同じ扱い)
      continue;
    }
    // 数値定数
    if (isDigit(c) || (c === '.' && isDigit(text[i + 1] ?? ''))) {
      // 桁の間の空白は読み飛ばす (`A=1 2 3` は 123)。行番号の数は空白で切る (`GOTO 1 00` は 1 行へ)
      const prev = out[out.length - 1];
      const lineNoPlace = prev === undefined || prev.kind === 'eol' || (prev.kind === 'keyword' && ['GOTO', 'GOSUB', 'THEN', 'ELSE', 'RESTORE', 'RESUME'].includes(prev.text));
      const skip = (k: number): number => {
        if (lineNoPlace) return k;
        let m = k;
        while (text[m] === ' ') m++;
        return m;
      };
      const digits = (k: number): number => {
        let m = k;
        for (;;) {
          while (m < n && isDigit(text[m] ?? '')) m++;
          const q = skip(m);
          if (q === m || !isDigit(text[q] ?? '')) return m;
          m = q;
        }
      };
      let j = digits(i);
      let isFloat = false;
      const dot = skip(j);
      if (text[dot] === '.') { isFloat = true; j = dot + 1; const q = skip(j); if (isDigit(text[q] ?? '')) j = digits(q); }
      const spaced = text.slice(i, j).includes(' ');
      const ep = skip(j);
      const e = (text[ep] ?? '').toUpperCase();
      // `E` は空白の後でも読むが、`D` は仮数に空白があると読まない。指数の符号の後の空白も読み飛ばす
      if (e === 'E' || (e === 'D' && !spaced && ep === j)) {
        const sg = text[skip(ep + 1)] === '+' || text[skip(ep + 1)] === '-' ? skip(ep + 1) + 1 : ep + 1;
        const d = skip(sg);
        if (isDigit(text[d] ?? '') && (sg === ep + 1 || text[ep + 1] === '+' || text[ep + 1] === '-')) { isFloat = true; j = digits(d); }
      }
      let suffix: Token['suffix'] = '';
      if (text[j] === '!' || text[j] === '#') { suffix = text[j] as '!' | '#'; isFloat = true; j++; }
      else if (text[j] === '%') { suffix = '%'; j++; }
      const lit = text.slice(i, j);
      const packed = lit.replace(/ /g, '');
      const value = isFloat ? Number.parseFloat(packed.replace(/[dD]/, 'e').replace(/[!#]$/, '')) : Number.parseInt(packed.replace(/%$/, ''), 10);
      push('number', lit, start, { value, isFloat, suffix });
      i = j;
      continue;
    }
    // 16 進・8 進定数 (&H、&O、&)
    if (c === '&') {
      let j = i + 1;
      let radix = 8;
      const t = (text[j] ?? '').toUpperCase();
      // `&` の直後の桁は 8 進数 (`&12` は 10、`&7` は 7)
      if (t === 'H') { radix = 16; j++; } else if (t === 'O') { radix = 8; j++; }
      const ds = j;
      for (;;) {
        while (j < n && /[0-9A-Fa-f]/.test(text[j] ?? '') && (radix === 16 || /[0-7]/.test(text[j] ?? ''))) j++;
        // 桁の間の空白は読み飛ばす (`&H1 F` は 31)。`&H1 AND 3` の AND のような語は読まない
        let q = j;
        while (text[q] === ' ') q++;
        const rest = text.slice(q);
        if (q === j || j === ds || !(radix === 16 ? /^[0-9A-F]+(?![G-Za-z])/ : /^[0-7]/).test(rest) || /^(AND|DEF|DATA)/.test(rest)) break;
        j = q;
      }
      if (j === ds) fail('16 進・8 進定数の桁がありません', posAt(start));
      const value = Number.parseInt(text.slice(ds, j).replace(/ /g, ''), radix);
      push('number', text.slice(i, j), start, { value });
      i = j;
      continue;
    }
    // 予約語 (最長一致) または名前
    if (isAlpha(c)) {
      const upperRest = text.slice(i).toUpperCase();
      if (av) {
        const a = AV_KEYWORDS.find((k) => upperRest.startsWith(k) && !isAlnum(text[i + k.length] ?? ''));
        if (a !== undefined) { push('keyword', a, start); i += a.length; continue; }
      }
      let kw: string | null = null;
      for (const k of KEYWORDS_BY_LENGTH) {
        if (upperRest.startsWith(k)) { kw = k; break; }
      }
      if (kw !== null) {
        if (kw === 'REM') { push('keyword', 'REM', start); if (info) info.commentCol = start; break; }    // 行末まで注釈 (eol は出す)
        if (kw === 'DATA') {
          // DATA の残りは字句解析せず生テキストで保持する。引用符の外の `:` で終わる。
          // 閉じていない引用符は行末まで (7T-BASIC 3.1 と同じ扱い)
          push('keyword', 'DATA', start);
          i += 3 + 1;
          let j = i;
          let inQuote = false;
          while (j < n) {
            const d = text[j] ?? '';
            if (d === '"') inQuote = !inQuote;
            else if (d === ':' && !inQuote) break;
            j++;
          }
          push('data', text.slice(i, j), i);
          i = j;
          continue;
        }
        // GO TO / GO SUB の分かち書き
        if (kw === 'GO') {
          const m = /^GO\s*(TO|SUB)/.exec(upperRest);
          if (m) { push('keyword', m[1] === 'TO' ? 'GOTO' : 'GOSUB', start); i += m[0].length; continue; }
        }
        push('keyword', kw, start);
        i += kw.length;
        continue;
      }
      let j = i;
      while (j < n && isAlnum(text[j] ?? '')) j++;
      const nameEnd = j;
      let suffix: Token['suffix'] = '';
      const s = text[j] ?? '';
      if (s === '%' || s === '!' || s === '#' || s === '$') { suffix = s; j++; }
      push('ident', text.slice(i, nameEnd).toUpperCase(), start, { suffix });
      i = j;
      continue;
    }
    if (c === '?') { push('keyword', 'PRINT', start); i++; continue; }
    const two = text.slice(i, i + 2);
    if (TWO_CHAR_OPS.includes(two)) {
      const norm = two === '=<' ? '<=' : two === '=>' ? '>=' : two === '><' ? '<>' : two;
      push('op', norm, start);
      i += 2;
      continue;
    }
    if (ONE_CHAR_OPS.includes(c)) { push('op', c, start); i++; continue; }
    // 半角カタカナなどは文字列の外では使えない
    fail(`解釈できない文字 '${c}'`, posAt(start));
  }
  push('eol', '', n);
  if (quote) (out[out.length - 1] as Token).quote = true;
}
