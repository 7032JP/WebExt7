// 7T-ASM リンカ — セクション配置、シンボル解決、パス 2 (バイト生成)、出力形式
//
// セクションはモジュール (ファイル) の列挙順、ファイル内では出現順に詰めて並べる。
// org 付きセクションはそのアドレスへ置く (後戻りはエラー)。
// 出力は LOADM 形式 (decb): $00 長さ(2) 開始(2) データ … $FF $0000 実行(2)。
// 連続した領域ごとに 1 ブロック。map は lwlink の map と同じ情報 (セクションの実アドレスと長さ、シンボルの値)。

import { AsmError, type SourceLoc, type Val, constVal } from "./types.ts";
import { type SymResolver, evalExpr } from "./expr.ts";
import type { Module, Pass2Resolver, Symbol } from "./assembler.ts";

export interface LinkOptions {
  org: number;
  entry?: string | null; // export されたシンボル名。省略時は org (先頭セクションの先頭)
}

export interface PlacedSection {
  name: string;
  file: string;
  addr: number;
  size: number;
}

export interface Block {
  addr: number;
  bytes: Uint8Array;
}

export interface LinkResult {
  sections: PlacedSection[];
  blocks: Block[];
  symbols: { name: string; file: string; value: number; exported: boolean }[];
  entry: number;
  // リスト用: モジュールごとの行とバイト
  listings: Map<string, ListingLine[]>;
}

export interface ListingLine {
  addr: number | null;
  bytes: number[];
  value: number | null;
  loc: SourceLoc;
  text: string;
}

function hex4(n: number): string {
  return n.toString(16).toUpperCase().padStart(4, "0");
}

export class LinkError extends Error {
  readonly errors: AsmError[];
  constructor(errors: AsmError[]) {
    super(errors.map((e) => e.format()).join("\n"));
    this.name = "LinkError";
    this.errors = errors;
  }
}

export function link(modules: Module[], opts: LinkOptions): LinkResult {
  const errors: AsmError[] = [];
  for (const m of modules) errors.push(...m.errors);
  if (errors.length > 0) throw new LinkError(errors);

  // ---- 配置 ----
  const placed: PlacedSection[] = [];
  const base = new Map<string, number>();
  const sectionOwner = new Map<string, Module>();
  let cursor = opts.org;
  for (const m of modules) {
    for (const s of m.sections) {
      if (base.has(s.name)) {
        errors.push(new AsmError(s.loc, `セクション名が他のファイルと重複しています: ${s.name} (${sectionOwner.get(s.name)!.file})`));
        continue;
      }
      if (s.org !== null) {
        if (s.org < cursor) errors.push(new AsmError(s.loc, `org $${hex4(s.org)} は直前のセクション末尾 $${hex4(cursor)} より前です`));
        else cursor = s.org;
      }
      base.set(s.name, cursor);
      sectionOwner.set(s.name, m);
      placed.push({ name: s.name, file: m.file, addr: cursor, size: s.size });
      cursor += s.size;
    }
  }
  if (cursor > 0x10000) errors.push(new AsmError({ file: modules[modules.length - 1]?.file ?? "", line: 0 }, `イメージが $FFFF を超えます (末尾 $${cursor.toString(16).toUpperCase()})`));
  if (errors.length > 0) throw new LinkError(errors);

  // ---- 外部シンボル ----
  const exportsByName = new Map<string, { mod: Module; sym: Symbol }>();
  for (const m of modules) {
    for (const [name, loc] of m.exports) {
      if (exportsByName.has(name)) {
        errors.push(new AsmError(loc, `export が他のファイルと重複しています: ${name} (${exportsByName.get(name)!.mod.file})`));
        continue;
      }
      exportsByName.set(name, { mod: m, sym: m.symbols.get(name)! });
    }
  }
  for (const m of modules) {
    for (const [name, loc] of m.imports) {
      if (!exportsByName.has(name)) errors.push(new AsmError(loc, `import したシンボルをどのファイルも export していません: ${name}`));
    }
  }
  if (errors.length > 0) throw new LinkError(errors);

  // ---- パス 2 の解決器 (モジュールごと) ----
  const resolvers = new Map<Module, Pass2Resolver>();
  const guard = new Set<string>();
  const resolveSymbol = (m: Module, name: string, loc: SourceLoc): Val => {
    const s = m.symbols.get(name);
    if (!s) throw new AsmError(loc, `未定義のシンボルです: ${name}`);
    switch (s.kind) {
      case "label":
        return { value: base.get(s.section)! + s.offset, rel: new Map([[s.section, 1]]), incomplete: false };
      case "import": {
        const target = exportsByName.get(name)!;
        return resolveSymbol(target.mod, name, loc);
      }
      case "equ": {
        const key = `${m.file}\u0000${name}`;
        if (guard.has(key)) throw new AsmError(loc, `equ が循環しています: ${name}`);
        guard.add(key);
        try {
          const r: SymResolver = {
            lookup: (n, l) => resolveSymbol(m, n, l),
            here: () => (s.section ? { value: base.get(s.section)! + s.offset, rel: new Map([[s.section, 1]]), incomplete: false } : constVal(0)),
            absolute: true,
          };
          return evalExpr(s.ast, r, s.loc);
        } finally {
          guard.delete(key);
        }
      }
    }
  };
  for (const m of modules) {
    resolvers.set(m, {
      lookup: (n, l) => resolveSymbol(m, n, l),
      here: () => constVal(0),
      absolute: true,
      sectionBase: (n) => base.get(n) ?? 0,
    });
  }

  // ---- パス 2 ----
  const image = new Map<number, number>(); // アドレス → バイト
  const listings = new Map<string, ListingLine[]>();
  for (const m of modules) {
    const r = resolvers.get(m)!;
    const lines: ListingLine[] = [];
    for (const it of m.items) {
      const secBase = it.section === "" ? null : base.get(it.section) ?? null;
      const pcAbs = secBase === null ? 0 : secBase + it.offset;
      let bytes: number[] = [];
      let value: number | null = null;
      try {
        if (it.emit) {
          bytes = it.emit(r, pcAbs);
          if (bytes.length !== it.size) {
            throw new AsmError(it.loc, `内部エラー: パス 1 の大きさ ${it.size} とパス 2 の大きさ ${bytes.length} が違います`);
          }
          for (let i = 0; i < bytes.length; i++) image.set(pcAbs + i, bytes[i]!);
        } else if (it.listValue) {
          const hereSec = it.section;
          const rr: SymResolver = {
            lookup: (n, l) => r.lookup(n, l),
            here: () => (hereSec === "" ? constVal(0) : { value: pcAbs, rel: new Map([[hereSec, 1]]), incomplete: false }),
            absolute: true,
          };
          value = evalExpr(it.listValue, rr, it.loc).value;
        }
      } catch (e) {
        if (e instanceof AsmError) errors.push(e);
        else throw e;
      }
      lines.push({ addr: it.emit && secBase !== null ? pcAbs : null, bytes, value, loc: it.loc, text: it.text });
    }
    listings.set(m.file, lines);
  }
  if (errors.length > 0) throw new LinkError(errors);

  // ---- ブロック化 (連続領域ごと) ----
  const addrs = [...image.keys()].sort((a, b) => a - b);
  const blocks: Block[] = [];
  let start = -1;
  let buf: number[] = [];
  for (const a of addrs) {
    if (start >= 0 && a === start + buf.length) {
      buf.push(image.get(a)!);
      continue;
    }
    if (start >= 0) blocks.push({ addr: start, bytes: Uint8Array.from(buf) });
    start = a;
    buf = [image.get(a)!];
  }
  if (start >= 0) blocks.push({ addr: start, bytes: Uint8Array.from(buf) });

  // ---- 実行アドレス ----
  let entry = opts.org;
  if (opts.entry) {
    const t = exportsByName.get(opts.entry);
    if (!t) throw new LinkError([new AsmError({ file: "", line: 0 }, `エントリのシンボルが export されていません: ${opts.entry}`)]);
    entry = resolveSymbol(t.mod, opts.entry, { file: t.mod.file, line: 0 }).value;
  }

  // ---- シンボル一覧 ----
  const symbols: LinkResult["symbols"] = [];
  for (const m of modules) {
    for (const [name, s] of m.symbols) {
      if (s.kind === "import") continue;
      try {
        symbols.push({ name, file: m.file, value: resolveSymbol(m, name, s.loc).value & 0xffff, exported: m.exports.has(name) });
      } catch {
        // 評価できないシンボルは一覧に出さない (エラーは既に報告済み)
      }
    }
  }
  symbols.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  return { sections: placed, blocks, symbols, entry, listings };
}

// LOADM (decb) 形式
export function toLoadBlocks(result: LinkResult): Uint8Array {
  const out: number[] = [];
  for (const b of result.blocks) {
    let off = 0;
    while (off < b.bytes.length) {
      const n = Math.min(0xffff, b.bytes.length - off);
      const addr = b.addr + off;
      out.push(0x00, n >> 8, n & 0xff, addr >> 8, addr & 0xff);
      for (let i = 0; i < n; i++) out.push(b.bytes[off + i]!);
      off += n;
    }
  }
  out.push(0xff, 0x00, 0x00, result.entry >> 8, result.entry & 0xff);
  return Uint8Array.from(out);
}

// 生バイト列 (先頭ブロックの開始から連続。隙間は 0)
export function toRaw(result: LinkResult): Uint8Array {
  if (result.blocks.length === 0) return new Uint8Array(0);
  const first = result.blocks[0]!.addr;
  const last = result.blocks[result.blocks.length - 1]!;
  const out = new Uint8Array(last.addr + last.bytes.length - first);
  for (const b of result.blocks) out.set(b.bytes, b.addr - first);
  return out;
}

// map (lwlink の map と同じ情報)
export function toMap(result: LinkResult): string {
  const lines: string[] = [];
  for (const s of result.sections) {
    lines.push(`Section: ${s.name} (${s.file}) load at ${hex4(s.addr)}, length ${hex4(s.size)}`);
  }
  for (const s of result.symbols) {
    lines.push(`Symbol: ${s.name} (${s.file}) = ${hex4(s.value)}${s.exported ? "  [export]" : ""}`);
  }
  lines.push(`Entry: ${hex4(result.entry)}`);
  return lines.join("\n") + "\n";
}

// リスト (1 ファイル分)
export function toListing(lines: ListingLine[]): string {
  const out: string[] = [];
  for (const l of lines) {
    const addr = l.addr !== null ? hex4(l.addr) : l.value !== null ? `=${hex4(l.value & 0xffff)}` : "";
    const hex = l.bytes.map((b) => b.toString(16).toUpperCase().padStart(2, "0")).join("");
    const head = `${addr.padEnd(5)} ${hex.slice(0, 16).padEnd(16)}`;
    out.push(`${head} (${l.loc.file}):${String(l.loc.line).padStart(5, "0")} ${l.text}`);
    for (let i = 16; i < hex.length; i += 16) out.push(`      ${hex.slice(i, i + 16)}`);
  }
  return out.join("\n") + "\n";
}
