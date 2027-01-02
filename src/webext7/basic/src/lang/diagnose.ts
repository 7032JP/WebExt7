// diagnose.ts — 編集中の検査
//
//   - 参照先の行番号・ラベルが無い → エラー (0 は ON ERROR GOTO 0 / RESUME 0 の指定なので除く)
//   - 行番号の重複 → エラー、行番号が昇順でない → 警告
//   - FOR / NEXT、WHILE / WEND の対応 (行の並びで数える目安) → 警告
// コンパイルの誤り (7tbc) は、コンパイルして実行・保存するときとデバッグを始めるときに、別の診断として出す (extension.ts)。vscode API は使わない。

import { labelIndex, lineNumberIndex, type ScannedLine } from './scan.ts';
import type { Token } from '../../../../compiler/lexer/tokens.ts';

export interface LintDiagnostic {
  line: number;
  start: number;
  end: number;
  severity: 'error' | 'warning';
  message: string;
}

export function lint(scans: readonly ScannedLine[]): LintDiagnostic[] {
  const out: LintDiagnostic[] = [];
  const lines = lineNumberIndex(scans);
  const labels = labelIndex(scans);
  const seen = new Set<number>();
  let prev: number | undefined;
  scans.forEach((s, i) => {
    if (s.lineNumber) {
      const n = s.lineNumber.value;
      const at = { line: i, start: s.lineNumber.start, end: s.lineNumber.end };
      if (seen.has(n)) {
        out.push({ ...at, severity: 'error', message: `行番号 ${n} が重複しています。` });
      } else {
        seen.add(n);
        if (prev !== undefined && n <= prev) out.push({ ...at, severity: 'warning', message: `行番号 ${n} が昇順になっていません（直前は ${prev}）。` });
        prev = n;
      }
    }
    for (const r of s.refs) {
      if (r.value !== null) {
        if (r.value === 0 || lines.has(r.value)) continue;
        out.push({ line: i, start: r.start, end: r.end, severity: 'error', message: `行番号 ${r.value} は存在しません。` });
      } else if (!labels.has(r.label as string)) {
        out.push({ line: i, start: r.start, end: r.end, severity: 'error', message: `ラベル @${r.label} は存在しません。` });
      }
    }
  });
  checkBlocks(scans, out);
  return out;
}

/** FOR / NEXT、WHILE / WEND の対応をスタックで数える */
function checkBlocks(scans: readonly ScannedLine[], out: LintDiagnostic[]): void {
  type Open = { line: number; start: number; end: number };
  const fors: Open[] = [];
  const whiles: Open[] = [];
  const warn = (o: Open, message: string): void => { out.push({ ...o, severity: 'warning', message }); };
  scans.forEach((s, i) => {
    const toks = s.tokens;
    toks.forEach((t, j) => {
      if (t.kind !== 'keyword') return;
      const at = { line: i, start: t.pos.col - 1, end: t.pos.col - 1 + t.text.length };
      if (t.text === 'FOR') fors.push(at);
      else if (t.text === 'WHILE') whiles.push(at);
      else if (t.text === 'WEND') { if (whiles.pop() === undefined) warn(at, '対応する WHILE がありません。'); }
      else if (t.text === 'NEXT') {
        // NEXT I,J は 2 つのループを閉じる
        let count = 0;
        let k = j + 1;
        while (toks[k] && (toks[k] as Token).kind === 'ident') {
          count++;
          k++;
          const sep = toks[k];
          if (!sep || sep.kind !== 'op' || sep.text !== ',') break;
          k++;
        }
        for (let c = 0; c < Math.max(count, 1); c++) {
          if (fors.pop() === undefined) { warn(at, '対応する FOR がありません。'); break; }
        }
      }
    });
  });
  for (const f of fors) warn(f, '対応する NEXT がありません。');
  for (const w of whiles) warn(w, '対応する WEND がありません。');
}
