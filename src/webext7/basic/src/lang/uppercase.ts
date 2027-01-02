// uppercase.ts — コードの大文字化
//
// 文字列・注釈の本文・DATA の残りは原文のまま (REM の語そのものは大文字にする)。
// DATA の残りは 7tbc が生テキストのまま読むので、大文字にすると
// プログラムの動作が変わる。vscode API は使わない。

import { protectedMask, scanLine } from './scan.ts';

export function uppercaseLine(text: string): string {
  const mask = protectedMask(scanLine(text));
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    out += !mask[i] && c >= 'a' && c <= 'z' ? c.toUpperCase() : c;
  }
  return out;
}

/** 入力した桁 col の英小文字を大文字にしてよいか (文字列・注釈の本文・DATA の中なら false) */
export function shouldUppercaseAt(text: string, col: number): boolean {
  const c = text[col];
  if (c === undefined || c < 'a' || c > 'z') return false;
  return !protectedMask(scanLine(text))[col];
}
