// dbgmap.ts — .dbg.jsonの読み込み、物理行 ⇔ アドレス、PC → 行
//
// vscode API を使わない純粋部分。

import type { DebugInfo, DebugLine } from '../../../../compiler/debuginfo.ts';

export class DbgMap {
  readonly info: DebugInfo;
  /** addr の昇順 (lines は srcLine の昇順で、コードは行の順に並ぶので同じ並び) */
  private readonly byAddr: DebugLine[];
  private readonly mainStart: number;
  private readonly mainEnd: number;
  private readonly routineAddr = new Map<string, number>();

  constructor(info: DebugInfo) {
    if (info.format !== '7tbc-debug' || info.version !== 1) throw new Error(`.dbg.json の形式が違います (${String(info.format)} ${String(info.version)})`);
    this.info = info;
    this.byAddr = [...info.lines].sort((a, b) => a.addr - b.addr);
    for (const r of info.routines) this.routineAddr.set(r.name, r.addr);
    const main = info.routines.find((r) => r.name === 'prog_main');
    if (!main) throw new Error('.dbg.json に prog_main がありません');
    this.mainStart = main.addr;
    this.mainEnd = main.addr + main.size;
  }

  /** JSON の文字列から */
  static parse(text: string): DbgMap {
    return new DbgMap(JSON.parse(text) as DebugInfo);
  }

  /** そのルーチンがリンクされているか */
  hasRoutine(name: string): boolean {
    return this.routineAddr.has(name);
  }

  /** ルーチン (セクション) の先頭アドレス */
  routine(name: string): number {
    const a = this.routineAddr.get(name);
    if (a === undefined) throw new Error(`.dbg.json にルーチン ${name} がありません`);
    return a;
  }

  /** すべての行の先頭アドレス (ステップの一時ブレークポイント) */
  lineAddrs(): number[] {
    return this.byAddr.map((l) => l.addr);
  }

  /** 物理行 (1 始まり) のブレークポイントを張る行。その行にコードが無ければ次のコードのある行。無ければ null */
  lineForBreakpoint(srcLine: number): DebugLine | null {
    for (const l of this.info.lines) if (l.srcLine >= srcLine) return l;
    return null;
  }

  /** 行の先頭アドレスならその行 */
  lineAt(addr: number): DebugLine | null {
    const l = this.lineContaining(addr);
    return l && l.addr === addr ? l : null;
  }

  /** PC を含む行 (prog_main の中で、行の範囲にあるとき) */
  lineContaining(pc: number): DebugLine | null {
    let lo = 0, hi = this.byAddr.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const l = this.byAddr[mid] as DebugLine;
      if (pc < l.addr) hi = mid - 1;
      else if (pc >= l.end) lo = mid + 1;
      else return l;
    }
    return null;
  }

  /** PC が prog_main の中か */
  inMain(pc: number): boolean {
    return pc >= this.mainStart && pc < this.mainEnd;
  }

  /** 行番号 → 物理行 (最初に出るもの) */
  srcLineOfLineNo(lineNo: number): number | null {
    const l = this.info.lines.find((x) => x.lineNo === lineNo);
    return l ? l.srcLine : null;
  }

  /** 停止した PC から今いる物理行。ライブラリの中なら WK_LINE の行番号から (--no-line なら不明 = null) */
  currentSrcLine(pc: number, wkLine: number | null): number | null {
    const l = this.lineContaining(pc);
    if (l) return l.srcLine;
    if (!this.info.options.lineTracking || wkLine === null) return null;
    return this.srcLineOfLineNo(wkLine);
  }
}
