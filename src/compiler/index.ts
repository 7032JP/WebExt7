// index.ts — コンパイラの入口 (Node API 非依存)。ソース文字列 → 6809 asm テキスト

import { lex, readPragmas, type Target } from './lexer/lexer.ts';
import { parse } from './parser/parser.ts';
import { analyze, type Analyzed } from './types/typecheck.ts';
import { generate, type CodegenResult } from './codegen/codegen.ts';
import type { Warning } from './parser/ast.ts';
export { CompileError } from './errors.ts';
export { targetOfLine, type Target } from './lexer/lexer.ts';
export { reachable, reachPath, scanSection, type SectionInfo, type ReachResult } from './link/reach.ts';

export interface CompileOptions {
  sourceName?: string;
  lineTracking?: boolean;
  sourceComments?: boolean;
  /** 接尾辞なし・DEFINT 無しの数値変数を INT16 として扱う */
  defaultInt?: boolean;
  /** `*` に int_smul16 を使い桁あふれを Overflow にする (既定 true) */
  checkedMul?: boolean;
  /** 生成コードを縮める (既定 true) */
  optimize?: boolean;
  /** 機種 (ソースの #target より優先する) */
  target?: Target;
}

export interface CompileOutput extends CodegenResult {
  analyzed: Analyzed;
  /** 警告 (7T-BASIC 3.1 が実行時に誤りとする綴りを実行時の誤りとして生成したもの) */
  warnings: Warning[];
}

export function compile(source: string, opts: CompileOptions = {}): CompileOutput {
  const pragmas = readPragmas(source);
  const target = opts.target ?? pragmas.target ?? 'fm7';
  const toks = lex(pragmas.source, target === 'fm77av');
  const program = parse(toks, { target, strict: pragmas.strict });
  const analyzed = analyze(program, { defaultInt: opts.defaultInt ?? false, optimize: opts.optimize ?? true });
  const gen = generate(analyzed, {
    sourceName: opts.sourceName ?? 'program.bas',
    lineTracking: opts.lineTracking ?? true,
    sourceComments: opts.sourceComments ?? true,
    checkedMul: opts.checkedMul ?? true,
    optimize: opts.optimize ?? true,
    target,
  });
  return { ...gen, analyzed, warnings: program.warnings };
}
