// 7T-ASM 公開 API — コンパイラと拡張から使う純粋部分。Node API に依存しない

export { Assembler } from "./assembler.ts";
export type { AssemblerOptions, Module } from "./assembler.ts";
export { link, LinkError, toLoadBlocks, toRaw, toMap, toListing } from "./linker.ts";
export type { LinkOptions, LinkResult } from "./linker.ts";
export { AsmError } from "./types.ts";
export type { SourceLoc } from "./types.ts";

import { Assembler, type AssemblerOptions } from "./assembler.ts";
import { type LinkOptions, type LinkResult, link } from "./linker.ts";

// 複数ファイルを列挙順に組み立ててリンクする
export function assembleAndLink(files: string[], asmOpts: AssemblerOptions, linkOpts: LinkOptions): LinkResult {
  const asm = new Assembler(asmOpts);
  const modules = files.map((f) => asm.assembleFile(f));
  return link(modules, linkOpts);
}
