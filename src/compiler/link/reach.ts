// reach.ts — ライブラリルーチンの到達可能性解析
//
// 各セクション (= ルーチン) の import の並びから、プログラムが必要とするルーチンの
// 閉包を求める。ファイルの読み込みは呼び出し側が行い、ここは純粋な計算だけ。
// 並びは core_entry → 群の順 → prog_main → core_imgend。

export interface SectionInfo {
  name: string;          // セクション名 (= ルーチン名、<群>_<名前>)
  imports: string[];     // import している記号
  file: string;          // 由来 (呼び出し側が .asm のパスを入れる。計算には使わない)
}

export interface ReachResult {
  order: string[];       // リンク順のセクション名
  missing: string[];     // 参照されたが定義が無い記号 (prog_* 以外)
  /** ルーチン → それを最初に import した親 (根の core_entry・core_imgend は無し、prog_main の import は 'prog_main')。
   *  大きさの報告の「根からの道筋」に使う */
  parent: Map<string, string>;
}

const GROUP_ORDER = ['core', 'int', 'con', 'key', 'err', 'str', 'data', 'float', 'num', 'gfx', 'snd', 'time', 'sys', 'av'];

function groupRank(name: string): number {
  const g = name.split('_')[0] ?? '';
  const i = GROUP_ORDER.indexOf(g);
  return i < 0 ? GROUP_ORDER.length : i;
}

/**
 * roots から import を辿って到達可能なセクションを求める。
 * prog_main の import は progImports として渡す (生成 asm は sections に含めない)。
 */
export function reachable(progImports: string[], sections: SectionInfo[]): ReachResult {
  const byName = new Map<string, SectionInfo>();
  for (const s of sections) byName.set(s.name, s);
  const seen = new Set<string>();
  const missing = new Set<string>();
  const parent = new Map<string, string>();
  // 幅優先: 根に近い親を道筋にする (道筋が短いほど「誰が引き込んだか」が読みやすい)
  const queue: string[] = ['core_entry', 'core_imgend'];
  for (const n of progImports) { if (!parent.has(n)) parent.set(n, 'prog_main'); queue.push(n); }
  for (let qi = 0; qi < queue.length; qi++) {
    const n = queue[qi] as string;
    if (seen.has(n)) continue;
    if (n.startsWith('prog_')) continue;
    const s = byName.get(n);
    if (!s) { missing.add(n); continue; }
    seen.add(n);
    for (const d of s.imports) {
      if (!parent.has(d) && d !== 'core_entry' && d !== 'core_imgend' && !d.startsWith('prog_')) parent.set(d, n);
      queue.push(d);
    }
  }
  const libs = [...seen].filter((n) => n !== 'core_entry' && n !== 'core_imgend');
  libs.sort((a, b) => {
    const ga = groupRank(a); const gb = groupRank(b);
    if (ga !== gb) return ga - gb;
    return a < b ? -1 : a > b ? 1 : 0;
  });
  // 並び: core_entry → ライブラリ → prog_main → core_imgend
  return { order: ['core_entry', ...libs, 'prog_main', 'core_imgend'], missing: [...missing].sort(), parent };
}

/** ルーチンの根からの道筋 (`prog_main > con_using_int > con_using_num` の形)。根そのものは名前だけ */
export function reachPath(name: string, parent: ReadonlyMap<string, string>): string {
  const path = [name];
  const seen = new Set(path);
  let p = parent.get(name);
  while (p !== undefined && !seen.has(p)) { path.unshift(p); seen.add(p); p = parent.get(p); }
  return path.join(' > ');
}

/** .asm のテキストから section 名と import を拾う */
export function scanSection(text: string, file: string): SectionInfo | null {
  let name: string | null = null;
  const imports: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/;.*$/, '').trim();
    const m = /^(?:\S+\s+)?(section|import)\s+(\S+)/i.exec(line);
    if (!m) continue;
    const kw = (m[1] ?? '').toLowerCase();
    const arg = m[2] ?? '';
    if (kw === 'section') { if (name === null) name = arg; }
    else imports.push(arg);
  }
  return name === null ? null : { name, imports, file };
}
