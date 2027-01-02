// 7T-ASM 共通型 — ソース位置とエラー

export interface SourceLoc {
  file: string;
  line: number;
}

// 行番号付きのアセンブルエラー。format() は「ファイル(行): エラー: 文」の文字列を返す
export class AsmError extends Error {
  readonly loc: SourceLoc;
  constructor(loc: SourceLoc, message: string) {
    super(message);
    this.name = "AsmError";
    this.loc = loc;
  }
  format(): string {
    return `${this.loc.file}(${this.loc.line}): エラー: ${this.message}`;
  }
}

// 式の評価結果。
//   value      数値 (パス 1 ではセクション先頭からのオフセット、パス 2 では絶対値)
//   rel        セクション名 → 係数。ラベルは自分のセクションに +1、差を取ると打ち消し合う。
//              空なら定数
//   incomplete パス 1 で未定義シンボルを含む、またはアドレス同士の積などで線形でなくなった
export interface Val {
  value: number;
  rel: Map<string, number>;
  incomplete: boolean;
}

export function constVal(n: number): Val {
  return { value: n, rel: new Map(), incomplete: false };
}

export function isConst(v: Val): boolean {
  if (v.incomplete) return false;
  for (const c of v.rel.values()) if (c !== 0) return false;
  return true;
}

// 指定セクションのアドレス (係数 +1 がそのセクションだけ) か
export function isAddrOf(v: Val, section: string): boolean {
  if (v.incomplete) return false;
  for (const [s, c] of v.rel) {
    if (c === 0) continue;
    if (s !== section || c !== 1) return false;
  }
  return v.rel.get(section) === 1;
}
