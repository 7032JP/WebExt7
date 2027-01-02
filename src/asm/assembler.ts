// 7T-ASM パス 1 — 1 ファイルを読み、セクションごとの大きさとシンボルを確定し、
// 各行のバイト生成手順 (emit) を残す。実アドレスの確定とバイト生成はリンカ (linker.ts) が行う。
//
// 大きさの決め方は lwasm のオブジェクト出力 (--obj) と同じにする (どちらで組んでも同じバイト列にするため):
//   - 直前までに定義済みで同じセクション内のラベルへの PC 相対は 8 ビットに収まれば 8 ビット、
//     前方参照・他セクション・外部シンボル・定数は 16 ビット (pcr と書いた形)。pc と書いた形 (n,pc) は、
//     8 ビットに収まる定数なら 8 ビット、それ以外は 16 ビット
//   - 定数オフセットのインデックスは 5 / 8 / 16 ビットのうち収まる最小 (equ の定数を含む式も同じ)。
//     数値リテラル以外で値が 0 になる式はオフセット無し (`,x`)。
//     アドレスのラベルや未定義・外部のシンボルを含むと 16 ビット
//   - ダイレクトページは自動選択しない (< で明示)。setdp を書いた後は、定数で上位バイトが
//     一致するときだけダイレクトを選ぶ
//   - 短い分岐は常に 8 ビット (収まらなければエラー)、長い分岐は常に 16 ビット

import { AsmError, type SourceLoc, type Val, constVal, isAddrOf, isConst } from "./types.ts";
import { type Ast, type SymResolver, evalExpr, parseExpr } from "./expr.ts";
import { type Force, type Indexed, parseOperand, splitLine, splitList } from "./parser.ts";
import {
  BRANCH, IMM8_ONLY, INDEX_RR_CODE, INHERENT, MEMORY, PUSH_BITS, STACK_OPS, TFR_CODES, TFR_OPS,
  longBranchOpcode, opcodeBytes,
} from "./isa.ts";

// パス 2 でリンカが渡す解決器。値はすべて絶対アドレス (rel はセクション名 → 1 を保つ)
export interface Pass2Resolver extends SymResolver {
  sectionBase(name: string): number;
}

export interface Item {
  loc: SourceLoc;
  section: string;
  offset: number;
  size: number;
  text: string;
  // バイト生成。pcAbs は この行の絶対アドレス。null は出力を持たない行
  emit: ((r: Pass2Resolver, pcAbs: number) => number[]) | null;
  // リスト表示用 (equ の値など)
  listValue: Ast | null;
}

export type Symbol =
  | { kind: "label"; section: string; offset: number; loc: SourceLoc }
  | { kind: "equ"; ast: Ast; section: string | null; offset: number; loc: SourceLoc }
  | { kind: "import"; loc: SourceLoc };

export interface SectionInfo {
  name: string;
  size: number;
  org: number | null;
  loc: SourceLoc;
}

export interface Module {
  file: string;
  sections: SectionInfo[];
  symbols: Map<string, Symbol>;
  exports: Map<string, SourceLoc>;
  imports: Map<string, SourceLoc>;
  items: Item[];
  errors: AsmError[];
  entry: { ast: Ast; loc: SourceLoc } | null;
}

export interface AssemblerOptions {
  includeDirs: string[];
  // ファイルを読む。無ければ null
  readFile: (path: string) => string | null;
}

const UNSUPPORTED = new Set([
  "macro", "endm", "pragma", "opt",
  "if", "ifdef", "ifndef", "ifeq", "ifne", "ifgt", "ifge", "iflt", "ifle", "else", "endc", "endif",
  "align", "fill", "fqb", "zmd", "zmq", "fcs", "struct", "endstruct", "ends!", "error", "warning",
  "includebin", "set", "symlen", "title", "pag", "page", "nam", "ttl", "os9", "mod", "emod", "cescapes",
]);

const INCLUDE_DEPTH_MAX = 16;

function dirOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

function joinPath(dir: string, name: string): string {
  if (dir === "" || name.startsWith("/")) return name;
  return dir.endsWith("/") ? dir + name : `${dir}/${name}`;
}

export class Assembler {
  private readonly opts: AssemblerOptions;
  private mod!: Module;
  private curSection: SectionInfo | null = null;
  private pendingOrg: number | null = null;
  private dpAuto: number | null = null; // setdp 後だけ自動ダイレクト選択
  private sectionByName = new Map<string, SectionInfo>();
  private equGuard = new Set<string>();
  private stopped = false;

  constructor(opts: AssemblerOptions) {
    this.opts = opts;
  }

  assembleFile(file: string): Module {
    this.mod = {
      file,
      sections: [],
      symbols: new Map(),
      exports: new Map(),
      imports: new Map(),
      items: [],
      errors: [],
      entry: null,
    };
    this.curSection = null;
    this.pendingOrg = null;
    this.dpAuto = null;
    this.sectionByName = new Map();
    this.stopped = false;
    const text = this.opts.readFile(file);
    if (text === null) {
      this.mod.errors.push(new AsmError({ file, line: 0 }, "ファイルを読めません"));
      return this.mod;
    }
    this.processText(file, text, 0);
    // export の定義確認
    for (const [name, loc] of this.mod.exports) {
      const s = this.mod.symbols.get(name);
      if (!s || s.kind === "import") this.mod.errors.push(new AsmError(loc, `export したシンボルが定義されていません: ${name}`));
      else if (s.kind === "equ") {
        // export できるのはセクションの中のラベルだけ。定数は include で共有する
        this.mod.errors.push(new AsmError(loc, `equ で定義した定数は export できません (include で共有してください): ${name}`));
      }
    }
    return this.mod;
  }

  private processText(file: string, text: string, depth: number): void {
    const lines = text.split("\n");
    for (let i = 0; i < lines.length && !this.stopped; i++) {
      const loc: SourceLoc = { file, line: i + 1 };
      const raw = lines[i]!.replace(/\r$/, "");
      try {
        this.handleLine(raw, loc, depth);
      } catch (e) {
        if (e instanceof AsmError) this.mod.errors.push(e);
        else throw e;
      }
    }
  }

  // ---- シンボル ----

  private defineLabel(name: string, loc: SourceLoc): void {
    if (this.mod.symbols.has(name)) throw new AsmError(loc, `ラベルが二重に定義されています: ${name}`);
    if (!this.curSection) throw new AsmError(loc, `セクションの外にラベルは置けません: ${name}`);
    this.mod.symbols.set(name, { kind: "label", section: this.curSection.name, offset: this.curSection.size, loc });
  }

  private pass1Resolver(): SymResolver {
    const sec = this.curSection;
    return {
      lookup: (name: string, loc: SourceLoc): Val => this.lookupPass1(name, loc),
      here: (): Val => (sec ? { value: sec.size, rel: new Map([[sec.name, 1]]), incomplete: false } : constVal(0)),
    };
  }

  private lookupPass1(name: string, loc: SourceLoc): Val {
    const s = this.mod.symbols.get(name);
    if (!s) return { value: 0, rel: new Map(), incomplete: true };
    switch (s.kind) {
      case "label":
        return { value: s.offset, rel: new Map([[s.section, 1]]), incomplete: false };
      case "import":
        return { value: 0, rel: new Map([[`\u0000import:${name}`, 1]]), incomplete: false };
      case "equ": {
        if (this.equGuard.has(name)) throw new AsmError(loc, `equ が循環しています: ${name}`);
        this.equGuard.add(name);
        try {
          const r: SymResolver = {
            lookup: (n, l) => this.lookupPass1(n, l),
            here: () => (s.section ? { value: s.offset, rel: new Map([[s.section, 1]]), incomplete: false } : constVal(0)),
          };
          return evalExpr(s.ast, r, s.loc);
        } finally {
          this.equGuard.delete(name);
        }
      }
    }
  }

  private eval1(ast: Ast, loc: SourceLoc): Val {
    return evalExpr(ast, this.pass1Resolver(), loc);
  }

  private requireConst(ast: Ast, loc: SourceLoc, what: string): number {
    const v = this.eval1(ast, loc);
    if (!isConst(v)) throw new AsmError(loc, `${what} は定義済みの定数でなければなりません`);
    return v.value;
  }

  // ---- 行 ----

  private addItem(loc: SourceLoc, text: string, size: number, emit: Item["emit"], listValue: Ast | null = null): void {
    const sec = this.curSection;
    if (!sec) throw new AsmError(loc, "セクションの外にコードやデータは置けません (section 名 で始めてください)");
    this.mod.items.push({ loc, section: sec.name, offset: sec.size, size, text, emit, listValue });
    sec.size += size;
  }

  private handleLine(raw: string, loc: SourceLoc, depth: number): void {
    const parts = splitLine(raw, loc);
    const { label, op, operand } = parts;
    if (op === null) {
      if (label !== null) this.defineLabel(label, loc);
      this.mod.items.push({ loc, section: this.curSection?.name ?? "", offset: this.curSection?.size ?? 0, size: 0, text: raw, emit: null, listValue: null });
      return;
    }
    if (UNSUPPORTED.has(op)) {
      throw new AsmError(loc, `${op} は 7T-ASM では使えません`);
    }
    switch (op) {
      case "section": {
        if (operand === null) throw new AsmError(loc, "section にはセクション名が要ります");
        const [name, ...flags] = splitList(operand, loc);
        if (flags.length > 0) throw new AsmError(loc, `セクションのフラグは非対応です: ${operand}`);
        if (!/^[A-Za-z_.][A-Za-z0-9_.]*$/.test(name ?? "")) throw new AsmError(loc, `セクション名として使えません: "${name}"`);
        let sec = this.sectionByName.get(name!);
        if (!sec) {
          sec = { name: name!, size: 0, org: this.pendingOrg, loc };
          this.pendingOrg = null;
          this.sectionByName.set(name!, sec);
          this.mod.sections.push(sec);
        }
        this.curSection = sec;
        if (label !== null) this.defineLabel(label, loc);
        this.noteLine(raw, loc);
        return;
      }
      case "ends":
      case "endsection":
      case "endsect":
        if (!this.curSection) throw new AsmError(loc, `${op} に対応する section がありません`);
        if (label !== null) this.defineLabel(label, loc);
        this.curSection = null;
        this.noteLine(raw, loc);
        return;
      case "equ":
      case "=": {
        if (label === null) throw new AsmError(loc, "equ にはラベルが要ります");
        if (operand === null) throw new AsmError(loc, "equ には式が要ります");
        if (this.mod.symbols.has(label)) throw new AsmError(loc, `ラベルが二重に定義されています: ${label}`);
        const ast = parseExpr(operand, loc);
        this.mod.symbols.set(label, { kind: "equ", ast, section: this.curSection?.name ?? null, offset: this.curSection?.size ?? 0, loc });
        this.mod.items.push({ loc, section: this.curSection?.name ?? "", offset: this.curSection?.size ?? 0, size: 0, text: raw, emit: null, listValue: ast });
        return;
      }
      case "export": {
        if (operand === null) throw new AsmError(loc, "export にはシンボル名が要ります");
        if (label !== null) this.defineLabel(label, loc);
        for (const name of splitList(operand, loc)) {
          if (name === "") throw new AsmError(loc, "export のシンボル名が空です");
          this.mod.exports.set(name, loc);
        }
        this.noteLine(raw, loc);
        return;
      }
      case "import":
      case "extern": {
        if (operand === null) throw new AsmError(loc, `${op} にはシンボル名が要ります`);
        if (label !== null) this.defineLabel(label, loc);
        for (const name of splitList(operand, loc)) {
          if (!/^[A-Za-z_.@][A-Za-z0-9_.@$]*$/.test(name)) throw new AsmError(loc, `シンボル名として使えません: "${name}"`);
          const prev = this.mod.symbols.get(name);
          if (prev && prev.kind !== "import") throw new AsmError(loc, `import したシンボルがこのファイルで定義されています: ${name}`);
          this.mod.symbols.set(name, { kind: "import", loc });
          this.mod.imports.set(name, loc);
        }
        this.noteLine(raw, loc);
        return;
      }
      case "include": {
        if (operand === null) throw new AsmError(loc, "include にはファイル名が要ります");
        if (label !== null) this.defineLabel(label, loc);
        if (depth >= INCLUDE_DEPTH_MAX) throw new AsmError(loc, "include の入れ子が深すぎます");
        const name = operand.replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
        const found = this.findInclude(name, loc.file);
        if (found === null) throw new AsmError(loc, `include ファイルが見つかりません: ${name}`);
        this.noteLine(raw, loc);
        this.processText(found.path, found.text, depth + 1);
        return;
      }
      case "org": {
        if (operand === null) throw new AsmError(loc, "org にはアドレスが要ります");
        const value = this.requireConst(parseExpr(operand, loc), loc, "org のアドレス");
        if (value < 0 || value > 0xffff) throw new AsmError(loc, `org のアドレスが範囲外です: ${value}`);
        if (this.curSection) {
          if (this.curSection.size !== 0 || this.curSection.org !== null) {
            throw new AsmError(loc, "org は、中身が無く、まだ org の無いセクションに 1 回だけ置けます");
          }
          this.curSection.org = value;
          if (label !== null) this.defineLabel(label, loc);
        } else {
          if (label !== null) throw new AsmError(loc, "セクションの外の org にラベルは付けられません");
          this.pendingOrg = value;
        }
        this.noteLine(raw, loc);
        return;
      }
      case "setdp": {
        if (operand === null) throw new AsmError(loc, "setdp には値が要ります");
        if (label !== null) this.defineLabel(label, loc);
        const value = this.requireConst(parseExpr(operand, loc), loc, "setdp の値");
        if (value < 0 || value > 0xff) throw new AsmError(loc, `setdp の値が範囲外です: ${value}`);
        this.dpAuto = value;
        this.noteLine(raw, loc);
        return;
      }
      case "end": {
        if (label !== null) this.defineLabel(label, loc);
        if (operand !== null) this.mod.entry = { ast: parseExpr(operand, loc), loc };
        this.noteLine(raw, loc);
        this.stopped = true;
        return;
      }
      case "fcb":
      case "fdb":
      case "fcc":
      case "fcn":
      case "rmb":
      case "rzb":
      case "zmb":
        if (label !== null) this.defineLabel(label, loc);
        this.handleData(op, operand, raw, loc);
        return;
      default:
        if (label !== null) this.defineLabel(label, loc);
        this.handleInstruction(op, operand, raw, loc);
        return;
    }
  }

  private noteLine(raw: string, loc: SourceLoc): void {
    this.mod.items.push({ loc, section: this.curSection?.name ?? "", offset: this.curSection?.size ?? 0, size: 0, text: raw, emit: null, listValue: null });
  }

  private findInclude(name: string, fromFile: string): { path: string; text: string } | null {
    const candidates = [joinPath(dirOf(fromFile), name), ...this.opts.includeDirs.map((d) => joinPath(d, name)), name];
    for (const p of candidates) {
      const text = this.opts.readFile(p);
      if (text !== null) return { path: p, text };
    }
    return null;
  }

  // ---- データ ----

  private handleData(op: string, operand: string | null, raw: string, loc: SourceLoc): void {
    if (operand === null) throw new AsmError(loc, `${op} にはオペランドが要ります`);
    switch (op) {
      case "fcb":
      case "fdb": {
        const width = op === "fcb" ? 1 : 2;
        const asts = splitList(operand, loc).map((s) => parseExpr(s, loc));
        this.addItem(loc, raw, asts.length * width, (r, pcAbs) => {
          const out: number[] = [];
          for (const ast of asts) {
            const v = evalExpr(ast, hereAt(r, pcAbs, this.sectionNameOf(loc)), loc).value;
            if (width === 1) {
              if (v < -128 || v > 255) throw new AsmError(loc, `fcb の値が 1 バイトに収まりません: ${v}`);
              out.push(v & 0xff);
            } else {
              if (v < -32768 || v > 65535) throw new AsmError(loc, `fdb の値が 2 バイトに収まりません: ${v}`);
              out.push((v >> 8) & 0xff, v & 0xff);
            }
          }
          return out;
        });
        return;
      }
      case "fcc":
      case "fcn": {
        const body = operand.slice(1, -1);
        const bytes = Array.from(new TextEncoder().encode(body));
        if (op === "fcn") bytes.push(0);
        this.addItem(loc, raw, bytes.length, () => bytes);
        return;
      }
      case "rmb":
      case "rzb":
      case "zmb": {
        const n = this.requireConst(parseExpr(operand, loc), loc, `${op} の大きさ`);
        if (n < 0 || n > 0xffff) throw new AsmError(loc, `${op} の大きさが範囲外です: ${n}`);
        const zeros = new Array<number>(n).fill(0);
        this.addItem(loc, raw, n, () => zeros);
        return;
      }
    }
  }

  private sectionNameOf(_loc: SourceLoc): string {
    return this.curSection?.name ?? "";
  }

  // ---- 命令 ----

  private handleInstruction(op: string, operand: string | null, raw: string, loc: SourceLoc): void {
    const sec = this.curSection;
    if (!sec) throw new AsmError(loc, "セクションの外にコードは置けません (section 名 で始めてください)");
    const secName = sec.name;

    // インヘレント
    const inh = INHERENT[op];
    if (inh !== undefined) {
      if (operand !== null) throw new AsmError(loc, `${op} にオペランドは付けられません`);
      const bytes = opcodeBytes(inh);
      this.addItem(loc, raw, bytes.length, () => bytes);
      return;
    }
    // PSH / PUL
    const stk = STACK_OPS[op];
    if (stk !== undefined) {
      if (operand === null) throw new AsmError(loc, `${op} にはレジスタ列が要ります`);
      let post = 0;
      const own = op === "pshs" || op === "puls" ? "s" : "u";
      for (const r of splitList(operand.toLowerCase(), loc)) {
        const bit = PUSH_BITS[r];
        if (bit === undefined) throw new AsmError(loc, `レジスタ名ではありません: "${r}"`);
        if (r === own) throw new AsmError(loc, `${op} に ${r} 自身は指定できません`);
        post |= bit;
      }
      const bytes = [stk, post];
      this.addItem(loc, raw, 2, () => bytes);
      return;
    }
    // TFR / EXG
    const tfr = TFR_OPS[op];
    if (tfr !== undefined) {
      if (operand === null) throw new AsmError(loc, `${op} にはレジスタ対が要ります`);
      const regs = splitList(operand.toLowerCase(), loc);
      if (regs.length !== 2) throw new AsmError(loc, `${op} は "r1,r2" の形で書きます`);
      const c1 = TFR_CODES[regs[0]!];
      const c2 = TFR_CODES[regs[1]!];
      if (c1 === undefined || c2 === undefined) throw new AsmError(loc, `レジスタ名ではありません: "${operand}"`);
      if ((c1 & 0x8) !== (c2 & 0x8)) throw new AsmError(loc, `${op} は同じ大きさのレジスタ同士で使います: "${operand}"`);
      const bytes = [tfr, (c1 << 4) | c2];
      this.addItem(loc, raw, 2, () => bytes);
      return;
    }
    // ANDCC / ORCC / CWAI
    const imm8 = IMM8_ONLY[op];
    if (imm8 !== undefined) {
      if (operand === null || !operand.startsWith("#")) throw new AsmError(loc, `${op} は即値 (#) だけを取ります`);
      const ast = parseExpr(operand.slice(1), loc);
      this.addItem(loc, raw, 2, (r, pcAbs) => [imm8, encodeImm8(evalExpr(ast, hereAt(r, pcAbs, secName), loc).value, loc)]);
      return;
    }
    // 分岐
    const isLong = op.startsWith("l") && BRANCH[op.slice(1)] !== undefined;
    const br = BRANCH[op];
    if (br !== undefined || isLong) {
      if (operand === null) throw new AsmError(loc, `${op} には飛び先が要ります`);
      const ast = parseExpr(operand, loc);
      if (isLong) {
        const opc = opcodeBytes(longBranchOpcode(op.slice(1)));
        const size = opc.length + 2;
        this.addItem(loc, raw, size, (r, pcAbs) => {
          const v = evalExpr(ast, hereAt(r, pcAbs, secName), loc);
          const off = (v.value - (pcAbs + size)) & 0xffff;
          return [...opc, off >> 8, off & 0xff];
        });
      } else {
        this.addItem(loc, raw, 2, (r, pcAbs) => {
          const v = evalExpr(ast, hereAt(r, pcAbs, secName), loc);
          if (!isAddrOf(v, secName)) throw new AsmError(loc, `短い分岐の飛び先は同じセクション内のラベルに限ります (長い分岐 l${op} を使ってください)`);
          const off = v.value - (pcAbs + 2);
          if (off < -128 || off > 127) throw new AsmError(loc, `短い分岐が届きません (${off} バイト)。l${op} を使ってください`);
          return [br!, off & 0xff];
        });
      }
      return;
    }
    // メモリ操作
    const m = MEMORY[op];
    if (m === undefined) throw new AsmError(loc, `未知の命令またはディレクティブです: ${op}`);
    if (operand === null) throw new AsmError(loc, `${op} にはオペランドが要ります`);
    const opnd = parseOperand(operand, loc);
    switch (opnd.kind) {
      case "imm": {
        if (m.imm === undefined) throw new AsmError(loc, `${op} に即値は使えません`);
        const opc = opcodeBytes(m.imm);
        const w = m.immSize!;
        const ast = opnd.expr;
        this.addItem(loc, raw, opc.length + w, (r, pcAbs) => {
          const v = evalExpr(ast, hereAt(r, pcAbs, secName), loc).value;
          if (w === 1) return [...opc, encodeImm8(v, loc)];
          if (v < -32768 || v > 65535) throw new AsmError(loc, `即値が 2 バイトに収まりません: ${v}`);
          return [...opc, (v >> 8) & 0xff, v & 0xff];
        });
        return;
      }
      case "mem": {
        if (m.dir === undefined || m.ext === undefined) throw new AsmError(loc, `${op} はインデックスアドレッシングだけを取ります`);
        const ast = opnd.expr;
        let direct: boolean;
        if (opnd.force === "<") direct = true;
        else if (opnd.force === ">") direct = false;
        else {
          const v = this.eval1(ast, loc);
          direct = this.dpAuto !== null && isConst(v) && ((v.value >> 8) & 0xff) === this.dpAuto;
        }
        const dp = this.dpAuto ?? 0;
        if (direct) {
          const opc = opcodeBytes(m.dir);
          this.addItem(loc, raw, opc.length + 1, (r, pcAbs) => {
            const v = evalExpr(ast, hereAt(r, pcAbs, secName), loc).value;
            if (v < 0 || v > 0xffff) throw new AsmError(loc, `アドレスが範囲外です: ${v}`);
            if ((v >> 8) !== dp) throw new AsmError(loc, `ダイレクトページ ($${hex2(dp)}xx) の外のアドレスです: $${hex4(v)}`);
            return [...opc, v & 0xff];
          });
        } else {
          const opc = opcodeBytes(m.ext);
          this.addItem(loc, raw, opc.length + 2, (r, pcAbs) => {
            const v = evalExpr(ast, hereAt(r, pcAbs, secName), loc).value;
            if (v < -32768 || v > 0xffff) throw new AsmError(loc, `アドレスが範囲外です: ${v}`);
            return [...opc, (v >> 8) & 0xff, v & 0xff];
          });
        }
        return;
      }
      case "idx": {
        if (m.idx === undefined) throw new AsmError(loc, `${op} にインデックスアドレッシングは使えません`);
        const opc = opcodeBytes(m.idx);
        const plan = this.planIndexed(opnd.idx, loc, opc.length);
        this.addItem(loc, raw, opc.length + 1 + plan.width, (r, pcAbs) => [
          ...opc,
          ...encodeIndexed(opnd.idx, plan, r, pcAbs, opc.length, secName, loc),
        ]);
        return;
      }
    }
  }

  // インデックスのポストバイト形式と追加バイト数を決める (パス 1)
  private planIndexed(idx: Indexed, loc: SourceLoc, prefixAndOpBytes: number): IndexPlan {
    const sec = this.curSection!;
    switch (idx.mode) {
      case "extind":
        return { form: "extind", width: 2 };
      case "acc":
      case "inc1":
      case "inc2":
      case "dec1":
      case "dec2":
        return { form: "fixed", width: 0 };
      case "off":
        break;
    }
    if (idx.expr === null) return { form: "fixed", width: 0 };
    if (idx.reg === "pcr" || idx.reg === "pc") {
      if (idx.force === "<") return { form: "pc8", width: 1 };
      if (idx.force === ">") return { form: "pc16", width: 2 };
      const v = this.eval1(idx.expr, loc);
      if (idx.reg === "pcr") {
        if (isAddrOf(v, sec.name)) {
          const off = v.value - (sec.size + prefixAndOpBytes + 2);
          if (off >= -128 && off <= 127) return { form: "pc8", width: 1 };
        }
        return { form: "pc16", width: 2 };
      }
      if (isConst(v) && v.value >= -128 && v.value <= 127) return { form: "pc8", width: 1 };
      return { form: "pc16", width: 2 };
    }
    if (idx.force === "<") return { form: "off8", width: 1 };
    if (idx.force === ">") return { form: "off16", width: 2 };
    const v = this.eval1(idx.expr, loc);
    if (isConst(v)) {
      // lwasm と同じ: 数値リテラルの `0,x` は 5 ビットの 0 だが、シンボルや式で書いた値 0 の
      // オフセット (`zero,x`、`0+0,x`、`[zero,x]`) はオフセット無しの `,x` (`[,x]`) になる
      if (v.value === 0 && idx.expr.t !== "num") return { form: "fixed", width: 0 };
      if (!idx.indirect && v.value >= -16 && v.value <= 15) return { form: "off5", width: 0 };
      if (v.value >= -128 && v.value <= 127) return { form: "off8", width: 1 };
    }
    return { form: "off16", width: 2 };
  }
}

interface IndexPlan {
  form: "fixed" | "off5" | "off8" | "off16" | "pc8" | "pc16" | "extind";
  width: 0 | 1 | 2;
}

function hereAt(r: Pass2Resolver, pcAbs: number, section: string): SymResolver {
  return {
    lookup: (n, l) => r.lookup(n, l),
    here: () => ({ value: pcAbs, rel: new Map([[section, 1]]), incomplete: false }),
    absolute: true,
  };
}

function encodeImm8(v: number, loc: SourceLoc): number {
  if (v < -128 || v > 255) throw new AsmError(loc, `即値が 1 バイトに収まりません: ${v}`);
  return v & 0xff;
}

function hex2(n: number): string {
  return n.toString(16).toUpperCase().padStart(2, "0");
}
function hex4(n: number): string {
  return n.toString(16).toUpperCase().padStart(4, "0");
}

// ポストバイトと追加バイトを作る (パス 2)
function encodeIndexed(
  idx: Indexed, plan: IndexPlan, r: Pass2Resolver, pcAbs: number, prefixAndOpBytes: number, section: string, loc: SourceLoc,
): number[] {
  const ind = idx.indirect ? 0x10 : 0;
  const rr = idx.reg && INDEX_RR_CODE[idx.reg] !== undefined ? INDEX_RR_CODE[idx.reg]! << 5 : 0;
  const value = (): number => evalExpr(idx.expr!, hereAt(r, pcAbs, section), loc).value;
  switch (plan.form) {
    case "extind": {
      const v = value();
      if (v < -32768 || v > 0xffff) throw new AsmError(loc, `アドレスが範囲外です: ${v}`);
      return [0x9f, (v >> 8) & 0xff, v & 0xff];
    }
    case "fixed": {
      switch (idx.mode) {
        case "inc1": return [0x80 | rr | 0x00];
        case "inc2": return [0x80 | rr | 0x01 | ind];
        case "dec1": return [0x80 | rr | 0x02];
        case "dec2": return [0x80 | rr | 0x03 | ind];
        case "acc": return [0x80 | rr | ind | (idx.acc === "a" ? 0x06 : idx.acc === "b" ? 0x05 : 0x0b)];
        default: return [0x80 | rr | 0x04 | ind]; // ,r
      }
    }
    case "off5": {
      const v = value();
      if (v < -16 || v > 15) throw new AsmError(loc, `内部エラー: 5 ビットオフセットの範囲外 ${v}`);
      return [rr | (v & 0x1f)];
    }
    case "off8": {
      const v = value();
      if (v < -128 || v > 127) throw new AsmError(loc, `8 ビットオフセットに収まりません: ${v}`);
      return [0x80 | rr | 0x08 | ind, v & 0xff];
    }
    case "off16": {
      const v = value();
      if (v < -32768 || v > 0xffff) throw new AsmError(loc, `16 ビットオフセットに収まりません: ${v}`);
      return [0x80 | rr | 0x09 | ind, (v >> 8) & 0xff, v & 0xff];
    }
    case "pc8": {
      const v = value();
      const off = idx.reg === "pcr" ? v - (pcAbs + prefixAndOpBytes + 2) : v;
      if (off < -128 || off > 127) throw new AsmError(loc, `PC 相対オフセットが 8 ビットに収まりません: ${off}`);
      return [0x8c | ind, off & 0xff];
    }
    case "pc16": {
      const v = value();
      const off = (idx.reg === "pcr" ? v - (pcAbs + prefixAndOpBytes + 3) : v) & 0xffff;
      return [0x8d | ind, off >> 8, off & 0xff];
    }
  }
}

export type { Force };
