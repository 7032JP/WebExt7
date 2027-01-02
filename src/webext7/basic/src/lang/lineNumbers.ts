// lineNumbers.ts — 行番号の自動採番 (Enter)、Renumber、番号なし行への一括採番
//
// 参照の書き換えは scan.ts の参照 (7tbc の字句解析で切った GOTO / GOSUB / THEN / ELSE / RESTORE /
// RESUME / RUN の後ろの行番号) だけに行う。文字列・注釈・DATA の中の数は変えない。
// vscode API は使わない。戻り値の「行の置き換え」を呼び手 (language.ts) が編集にする。

import { scanLines, type ScannedLine } from './scan.ts';

/** 行の置き換え (line は 0 始まり) */
export interface LineEdit {
  line: number;
  text: string;
}

const LEADING = /^(\s*)(\d+)/;

/**
 * Enter で入れる次の行番号。入れないとき (行番号で始まらない行、空行、桁が行番号の中か手前、
 * 次の番号が既にある) は null
 */
export function nextLineNumber(lines: readonly string[], line: number, character: number, increment: number): number | null {
  const text = lines[line] ?? '';
  const m = LEADING.exec(text);
  if (!m || text.trim() === '') return null;
  const numberEnd = (m[1] as string).length + (m[2] as string).length;
  if (character <= numberEnd) return null;
  const next = Number.parseInt(m[2] as string, 10) + increment;
  for (const l of lines) {
    const n = LEADING.exec(l);
    if (n && Number.parseInt(n[2] as string, 10) === next) return null;
  }
  return next;
}

export interface RenumberResult {
  /** 変わった行だけ */
  edits: LineEdit[];
  /** 振り直した行番号の数 (重複は 1 つと数える) */
  count: number;
  /** 参照先が無い行番号 (書き換えずに残した) */
  unresolved: number[];
}

/** 範囲の置き換えを右から当てる */
function applySpans(text: string, spans: { start: number; end: number; text: string }[]): string {
  let out = text;
  for (const s of [...spans].sort((a, b) => b.start - a.start)) out = out.slice(0, s.start) + s.text + out.slice(s.end);
  return out;
}

/** 現れた順に start から increment 刻みで振り直し、参照も追従させる */
export function renumberLines(lines: readonly string[], start: number, increment: number, scans: readonly ScannedLine[] = scanLines(lines)): RenumberResult {
  const map = new Map<number, number>();
  let next = start;
  for (const s of scans) {
    if (s.lineNumber && !map.has(s.lineNumber.value)) { map.set(s.lineNumber.value, next); next += increment; }
  }
  const edits: LineEdit[] = [];
  const unresolved = new Set<number>();
  if (map.size === 0) return { edits, count: 0, unresolved: [] };
  scans.forEach((s, i) => {
    const spans: { start: number; end: number; text: string }[] = [];
    if (s.lineNumber) spans.push({ start: s.lineNumber.start, end: s.lineNumber.end, text: String(map.get(s.lineNumber.value)) });
    for (const r of s.refs) {
      if (r.value === null) continue;
      const to = map.get(r.value);
      if (to === undefined) { if (r.value !== 0) unresolved.add(r.value); continue; }
      spans.push({ start: r.start, end: r.end, text: String(to) });
    }
    const text = applySpans(s.text, spans);
    if (text !== s.text) edits.push({ line: i, text });
  });
  return { edits, count: map.size, unresolved: [...unresolved].sort((a, b) => a - b) };
}

/**
 * 番号なしの空でない行に「直前の番号 + increment」を付ける (既にある番号と重なれば次の空き)。
 * 番号付きの行と空行はそのまま
 */
export function addLineNumbers(lines: readonly string[], increment: number): LineEdit[] {
  const used = new Set<number>();
  for (const l of lines) { const m = LEADING.exec(l); if (m) used.add(Number.parseInt(m[2] as string, 10)); }
  const edits: LineEdit[] = [];
  let last = 0;
  lines.forEach((text, i) => {
    const m = LEADING.exec(text);
    if (m) { last = Number.parseInt(m[2] as string, 10); return; }
    if (text.trim() === '') return;
    let n = last + increment;
    while (used.has(n)) n += increment;
    used.add(n);
    last = n;
    edits.push({ line: i, text: `${n} ${text}` });
  });
  return edits;
}
