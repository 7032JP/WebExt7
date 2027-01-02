// errors.ts — コンパイルエラー (位置付き)。呼び出し側は `file:line:col: エラー: message` の形で表示する

export class CompileError extends Error {
  readonly line: number;
  readonly col: number;
  constructor(message: string, line: number, col: number) {
    super(message);
    this.name = 'CompileError';
    this.line = line;
    this.col = col;
  }
}

/** 位置情報 (ソースの行・桁。1 始まり) */
export interface Pos {
  line: number;
  col: number;
}

export function fail(message: string, pos: Pos): never {
  throw new CompileError(message, pos.line, pos.col);
}
