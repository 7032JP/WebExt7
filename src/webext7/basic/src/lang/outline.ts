// outline.ts — アウトライン
//
//   - REM / ' の注釈の行 → 見出し (注釈の本文)
//   - 行頭のラベル @名前: → ラベル
//   - GOSUB の飛び先の行 → サブルーチン
// vscode API は使わない。

import type { ScannedLine } from './scan.ts';

export interface OutlineEntry {
  kind: 'comment' | 'label' | 'subroutine';
  name: string;
  detail: string;
  line: number;
}

export function outline(scans: readonly ScannedLine[]): OutlineEntry[] {
  const subNumbers = new Set<number>();
  const subLabels = new Set<string>();
  for (const s of scans) {
    for (const r of s.refs) {
      if (r.keyword !== 'GOSUB') continue;
      if (r.value !== null) subNumbers.add(r.value);
      else subLabels.add(r.label as string);
    }
  }
  const out: OutlineEntry[] = [];
  scans.forEach((s, i) => {
    const no = s.lineNumber?.value;
    const where = no !== undefined ? `行 ${no}` : '';
    if (s.label) {
      out.push({ kind: subLabels.has(s.label.name) ? 'subroutine' : 'label', name: `@${s.label.name}`, detail: where, line: i });
      return;
    }
    if (s.commentCol >= 0) {
      const body = s.text.slice(s.commentCol).replace(/^(REM|')\s?/i, '').trim();
      if (body.length > 0) { out.push({ kind: 'comment', name: body, detail: where, line: i }); return; }
    }
    if (no !== undefined && subNumbers.has(no)) out.push({ kind: 'subroutine', name: `サブルーチン ${no}`, detail: '', line: i });
  });
  return out;
}
