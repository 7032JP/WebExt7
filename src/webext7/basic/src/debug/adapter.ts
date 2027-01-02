// adapter.ts — 7T-BASIC 3.51 の Debug Adapter (DAP の要求と応答)
//
// vscode API を使わない純粋部分 (型だけ使う)。WebExt7 の debug 能力 (WebExt7DebugApi) は引数で受ける。
// extension.ts が vscode.DebugAdapterInlineImplementation で包む。試験は偽の APIと、
// ヘッドレスのコアの上の同じ API。
// DAP の部品集は使わず、使う範囲のメッセージの形だけをここに書く (DAP 1.x の仕様のとおり)。

import type * as vscode from 'vscode';
import type { CpuRegisters, EndEvent, MachineId, WebExt7DebugApi } from '../../../webext7-api.d.ts';
import type { DebugInfo, DebugScalar } from '../../../../compiler/debuginfo.ts';
import { DbgMap } from './dbgmap.ts';
import { arrayHeaderSize, descriptor, elemSize, encodeValue, flatIndex, formatString, formatValue, indexOf } from './values.ts';
import { breakpointSet, stepStopsAt, type Step, type StepKind } from './stepper.ts';

// ---------------------------------------------------------------------------
// DAP のメッセージ (使う範囲)
// ---------------------------------------------------------------------------

export interface DapRequest { seq: number; type: 'request'; command: string; arguments?: Record<string, unknown> }
export interface DapResponse { seq: number; type: 'response'; request_seq: number; success: boolean; command: string; message?: string; body?: unknown }
export interface DapEvent { seq: number; type: 'event'; event: string; body?: unknown }
export type DapMessage = DapRequest | DapResponse | DapEvent;

interface DapVariable { name: string; value: string; type?: string; variablesReference: number; indexedVariables?: number; presentationHint?: { kind?: string; attributes?: string[] } }

/** 例外フィルタ */
export const EXCEPTION_FILTER = { filter: 'onErrorTrapped', label: 'ON ERROR で捕捉されるものも止める', default: false } as const;
/** スレッドは 1 つ (メイン CPU) */
const THREAD_ID = 1;
/** 大きい配列を開くときの 1 回の要素の数 */
const ARRAY_CHUNK = 100;
/** GOSUB の階層の推定で S から読む長さ */
const STACK_SCAN = 256;
/** 切り離しでパネルの応答を待つ時間の上限 */
const RELEASE_WAIT_MS = 1000;

// ---------------------------------------------------------------------------
// 呼び手 (extension.ts・試験) が渡すもの
// ---------------------------------------------------------------------------

export interface LaunchArgs {
  /** .bas のパス (既定は今のエディタ。extension.ts が埋める) */
  program?: string;
  stopOnEntry?: boolean;
  machine?: MachineId;
}

export interface Prepared {
  /** LOADM 形式 */
  image: Uint8Array;
  dbg: DebugInfo;
  /** ブレークポイントの source.path と照らすパス (DAP の Source.path) */
  sourcePath: string;
  /** 表示名 */
  sourceName: string;
  /** エディタの側のソースの SHA-1 (デバッグ情報が持つコンパイル時のものと違えば警告する) */
  sourceSha1?: string;
}

export interface DebugTarget {
  debug: WebExt7DebugApi;
  /** パネルが閉じられた・別の実行に置き換えられた (WebExt7ApiV1.onDidEnd) */
  onDidEnd: vscode.Event<EndEvent>;
}

export interface AdapterHost {
  /** 保存 → デバッグ用にコンパイル。失敗なら利用者に見せる文 */
  prepare(args: LaunchArgs): Promise<Prepared | { error: string }>;
  /** WebExt7 の debug 能力。無ければ利用者に見せる文 (「WebExt7 を更新してください」) */
  target(): Promise<DebugTarget | { error: string }>;
  /** start の requester */
  readonly requester?: string;
}

// ---------------------------------------------------------------------------
// 本体
// ---------------------------------------------------------------------------

type VarProvider = () => Promise<DapVariable[]>;

export class BasicDebugAdapter {
  private seq = 1;
  private prepared: Prepared | null = null;
  private map: DbgMap | null = null;
  private api: WebExt7DebugApi | null = null;
  private launchArgs: LaunchArgs = {};
  private readonly subs: { dispose(): void }[] = [];
  /** 利用者のブレークポイント: アドレス → 物理行 */
  private readonly userBps = new Map<number, number>();
  private trapFilter = false;
  private step: Step | null = null;
  private internal: number[] = [];
  private errAddr = -1;
  private coreEndPc = -1;
  private started = false;
  private runId: string | null = null;
  private ended = false;
  /** パネルが閉じられた (この後に debug 能力を呼ぶと、WebExt7 がパネルを開き直してしまう) */
  private panelClosed = false;
  private halted = false;
  private pausing = false;
  /** 停止ごとに作り直す変数の参照 */
  private refs = new Map<number, VarProvider>();
  private nextRef = 1;
  private stopRegs: CpuRegisters | null = null;
  private progBytes: Uint8Array | null = null;

  private readonly host: AdapterHost;
  private readonly send: (m: DapMessage) => void;

  constructor(host: AdapterHost, send: (m: DapMessage) => void) {
    this.host = host;
    this.send = send;
  }

  dispose(): void {
    for (const s of this.subs) s.dispose();
    this.subs.length = 0;
  }

  // ---- 送る ----
  private respond(req: DapRequest, body?: unknown): void {
    this.send({ seq: this.seq++, type: 'response', request_seq: req.seq, success: true, command: req.command, ...(body === undefined ? {} : { body }) });
  }
  private fail(req: DapRequest, message: string): void {
    this.send({ seq: this.seq++, type: 'response', request_seq: req.seq, success: false, command: req.command, message, body: { error: { id: 1, format: message, showUser: true } } });
  }
  private event(event: string, body?: unknown): void {
    this.send({ seq: this.seq++, type: 'event', event, ...(body === undefined ? {} : { body }) });
  }
  private output(text: string, category: 'console' | 'stderr' = 'console'): void {
    this.event('output', { category, output: text.endsWith('\n') ? text : text + '\n' });
  }

  /** DAP の要求を 1 つ処理する (応答は send で返す) */
  async handle(req: DapRequest): Promise<void> {
    try {
      await this.dispatch(req);
    } catch (e) {
      this.fail(req, (e as Error).message ?? String(e));
    }
  }

  private async dispatch(req: DapRequest): Promise<void> {
    const args = req.arguments ?? {};
    switch (req.command) {
      case 'initialize':
        this.respond(req, {
          supportsConfigurationDoneRequest: true,
          supportsSetVariable: true,
          supportsEvaluateForHovers: true,
          supportsTerminateRequest: true,
          exceptionBreakpointFilters: [EXCEPTION_FILTER],
        });
        return;
      case 'launch': return this.launch(req, args as LaunchArgs);
      case 'setBreakpoints': return this.setBreakpoints(req, args);
      case 'setExceptionBreakpoints':
        this.trapFilter = ((args['filters'] as string[] | undefined) ?? []).includes(EXCEPTION_FILTER.filter);
        this.respond(req, { breakpoints: [] });
        return;
      case 'configurationDone': return this.configurationDone(req);
      case 'threads':
        this.respond(req, { threads: [{ id: THREAD_ID, name: 'メイン CPU' }] });
        return;
      case 'stackTrace': return this.stackTrace(req);
      case 'scopes': return this.scopes(req);
      case 'variables': return this.variables(req, args);
      case 'setVariable': return this.setVariable(req, args);
      case 'evaluate': return this.evaluate(req, args);
      case 'continue':
        this.respond(req, { allThreadsContinued: true });
        await this.resume(null);
        return;
      case 'next': case 'stepIn': case 'stepOut':
        this.respond(req);
        await this.resume(req.command as StepKind);
        return;
      case 'pause':
        this.respond(req);
        if (this.api && !this.halted) { this.pausing = true; await this.api.halt(); }
        return;
      case 'disconnect': case 'terminate':
        // パネルの応答が返らなくても、VS Code の側のデバッグは終わらせる
        await Promise.race([this.release(), new Promise((r) => setTimeout(r, RELEASE_WAIT_MS))]);
        this.respond(req);
        if (req.command === 'terminate' && !this.ended) { this.ended = true; this.event('terminated'); }
        return;
      case 'source':
        // 行の分からない停止 (Ready までの間の一時停止など) で VS Code が中身を尋ねてくる
        this.respond(req, { content: 'ここは .bas の行に対応していません (BASIC の起動中か、ライブラリの中です)', mimeType: 'text/plain' });
        return;
      default:
        this.fail(req, `未対応の要求です: ${req.command}`);
    }
  }

  // ---- 起動 ----
  private async launch(req: DapRequest, args: LaunchArgs): Promise<void> {
    this.launchArgs = args;
    const t = await this.host.target();
    if ('error' in t) { this.fail(req, t.error); return; }
    const p = await this.host.prepare(args);
    if ('error' in p) { this.fail(req, p.error); return; }
    this.prepared = p;
    this.map = new DbgMap(p.dbg);
    this.api = t.debug;
    // 誤りを起こし得ないプログラムには err_raise_msg がリンクされない
    this.errAddr = this.map.hasRoutine('err_raise_msg') ? this.map.routine('err_raise_msg') : -1;
    this.coreEndPc = this.map.hasRoutine('core_end') ? this.map.routine('core_end') : -1;
    this.internal = [this.errAddr, this.coreEndPc].filter((x) => x >= 0);
    if (p.sourceSha1 !== undefined && p.sourceSha1 !== p.dbg.sourceSha1) this.output('注意: エディタの内容とコンパイルしたソースが違います', 'stderr');
    this.subs.push(
      t.debug.onHalt((e) => { void this.onHalt(e.pc, e.reason); }),
      t.onDidEnd((e) => {
        // 自分の要求の終わりだけ (start が前の要求を superseded で終わらせた知らせは受けない)。要求に結び付かないもの (パネルを閉じた) は受ける
        if (e.reason === 'panelClosed') this.panelClosed = true;
        if (this.ended || !this.started || (e.requestId !== undefined && e.requestId !== this.runId)) return;
        this.ended = true;
        this.output(`WebExt7: 終了 (${e.reason})`);
        this.event('terminated');
      }),
    );
    this.respond(req);
    this.event('initialized');
  }

  private async setBreakpoints(req: DapRequest, args: Record<string, unknown>): Promise<void> {
    const src = args['source'] as { path?: string; name?: string } | undefined;
    const wanted = ((args['breakpoints'] as { line: number }[] | undefined) ?? []).map((b) => b.line);
    const mine = this.map !== null && this.prepared !== null && (src?.path === undefined || samePath(src.path, this.prepared.sourcePath));
    if (!mine || !this.map) {
      this.respond(req, { breakpoints: wanted.map((line) => ({ verified: false, line, message: 'デバッグ中のプログラムの外です' })) });
      return;
    }
    this.userBps.clear();
    const out = wanted.map((line) => {
      const l = (this.map as DbgMap).lineForBreakpoint(line);
      if (!l) return { verified: false, line, message: 'この行より後ろにコードがありません' };
      this.userBps.set(l.addr, l.srcLine);
      return { verified: true, line: l.srcLine };
    });
    this.respond(req, { breakpoints: out });
    if (this.started && !this.ended && this.api) await this.api.setBreakpoints(this.breakpoints());
  }

  private breakpoints(): number[] {
    return breakpointSet(this.userBps.keys(), this.internal, this.step ? (this.map as DbgMap).lineAddrs() : null);
  }

  private async configurationDone(req: DapRequest): Promise<void> {
    this.respond(req);
    if (!this.api || !this.prepared || this.started) return;
    this.started = true;
    this.halted = false;
    this.panelClosed = false;
    const h = this.api.start({
      image: this.prepared.image,
      breakAt: this.breakpoints(),
      stopOnEntry: this.launchArgs.stopOnEntry === true,
      ...(this.launchArgs.machine ? { machine: this.launchArgs.machine } : {}),
      ...(this.host.requester ? { requester: this.host.requester } : {}),
    });
    this.runId = h.id;
    void h.settled.then((ev) => {
      if ('state' in ev && ev.state === 'error' && !this.ended) {
        this.ended = true;
        this.output(`WebExt7: ${ev.message || '起動に失敗しました'}`, 'stderr');
        this.event('terminated');
      }
    });
  }

  // ---- 停止 ----
  private stopped(reason: string, extra: Record<string, unknown> = {}): void {
    this.halted = true;
    this.refs = new Map();
    this.nextRef = 1;
    this.stopRegs = null;
    this.event('stopped', { reason, threadId: THREAD_ID, allThreadsStopped: true, ...extra });
  }

  private async onHalt(pc: number, reason: string): Promise<void> {
    if (this.ended || !this.api || !this.map) return;
    this.halted = true;
    if (reason === 'entry') { this.step = null; this.stopped('entry'); return; }
    if (reason === 'pause' || this.pausing) { this.pausing = false; this.step = null; await this.syncBreakpoints(); this.stopped('pause'); return; }
    if (pc === this.coreEndPc) {
      this.ended = true;
      this.event('exited', { exitCode: 0 });
      this.event('terminated');
      await this.release();
      return;
    }
    if (pc === this.errAddr) {
      const regs = await this.api.getRegisters();
      const base = regs.dp << 8;
      const w = this.map.info.work;
      const dp = await this.api.readMemory(base, 0x40);
      const word = (off: number): number => ((dp[off] as number) << 8) | (dp[off + 1] as number);
      const trapped = word(w['WK_ONERR'] as number) !== 0 && ((dp[w['WK_ERRFLAG'] as number] as number) & 1) === 0;
      if (trapped && !this.trapFilter) { await this.run(); return; }   // ON ERROR で捕捉される: 黙って続ける
      const name = await this.readCString(regs.x);
      const line = word(w['WK_LINE'] as number);
      const description = `${name} In ${line}`;
      this.step = null;
      await this.syncBreakpoints();
      this.stopped('exception', { description, text: `${description}${trapped ? ' (ON ERROR で捕捉される)' : ''} (エラー番号 ${regs.a})` });
      return;
    }
    if (this.userBps.has(pc)) { this.step = null; await this.syncBreakpoints(); this.stopped('breakpoint', { hitBreakpointIds: [] }); return; }
    if (this.step && this.map.lineAt(pc)) {
      const regs = await this.api.getRegisters();
      if (stepStopsAt(this.step, regs.s)) { this.step = null; await this.syncBreakpoints(); this.stopped('step'); return; }
    }
    await this.run();
  }

  private async syncBreakpoints(): Promise<void> {
    if (this.api) await this.api.setBreakpoints(this.breakpoints());
  }

  private async run(): Promise<void> {
    if (!this.api || this.ended) return;
    this.halted = false;
    await this.api.run();
  }

  private async resume(kind: StepKind | null): Promise<void> {
    if (!this.api || this.ended) return;
    if (kind) {
      const regs = await this.api.getRegisters();
      this.step = { kind, startS: regs.s };
    } else {
      this.step = null;
    }
    await this.syncBreakpoints();
    this.event('continued', { threadId: THREAD_ID, allThreadsContinued: true });
    await this.run();
  }

  /** 終わり・切り離し: ブレークポイントを外して走らせたままにする (エミュレータの画面は残す) */
  private async release(): Promise<void> {
    this.step = null;
    if (!this.api || !this.started) return;
    if (this.panelClosed) { this.dispose(); return; }
    const api = this.api;
    this.userBps.clear();
    this.internal = [];
    try {
      await api.setBreakpoints([]);
      if (api.isHalted) await api.run();
    } catch {
      // パネルが閉じられた後など
    }
    this.dispose();
  }

  // ---- メモリ ----
  private async readCString(addr: number): Promise<string> {
    const b = await (this.api as WebExt7DebugApi).readMemory(addr, 32);
    let s = '';
    for (const c of b) { if (c === 0) break; s += String.fromCharCode(c); }
    return s;
  }
  private async regs(): Promise<CpuRegisters> {
    this.stopRegs ??= await (this.api as WebExt7DebugApi).getRegisters();
    return this.stopRegs;
  }
  private async dpBase(): Promise<number> {
    return (await this.regs()).dp << 8;
  }
  private async bssBase(): Promise<number> {
    const base = await this.dpBase();
    const off = (this.map as DbgMap).info.work['WK_BSS'] as number;
    const b = await (this.api as WebExt7DebugApi).readMemory(base + off, 2);
    return ((b[0] as number) << 8) | (b[1] as number);
  }
  private async dpWord(name: string): Promise<number> {
    const base = await this.dpBase();
    const b = await (this.api as WebExt7DebugApi).readMemory(base + ((this.map as DbgMap).info.work[name] as number), 2);
    return ((b[0] as number) << 8) | (b[1] as number);
  }

  // ---- 呼び出しの階層 ----
  private async stackTrace(req: DapRequest): Promise<void> {
    if (!this.api || !this.map || !this.prepared) { this.respond(req, { stackFrames: [], totalFrames: 0 }); return; }
    const regs = await this.regs();
    const wkLine = this.map.info.options.lineTracking ? await this.dpWord('WK_LINE') : null;
    const source = { name: this.prepared.sourceName, path: this.prepared.sourcePath };
    const cur = this.map.currentSrcLine(regs.pc, wkLine);
    const frames: unknown[] = [{
      id: 0, name: cur === null ? '(行は不明)' : lineName(this.map, cur), line: cur ?? 0, column: cur === null ? 0 : 1,
      ...(cur === null ? { presentationHint: 'subtle' } : { source }),
    }];
    // GOSUB の階層 (推定): S から先の 2 B の値のうち、prog_main の中を指し、直前の 3 B が飛び先が行の先頭の LBSR のもの
    const stack = await this.api.readMemory(regs.s, Math.min(STACK_SCAN, 0x10000 - regs.s));
    const prog = await this.progMain();
    const main = this.map.info.routines.find((r) => r.name === 'prog_main') as { addr: number; size: number };
    for (let i = 0; i + 1 < stack.length; i++) {
      const ret = ((stack[i] as number) << 8) | (stack[i + 1] as number);
      const at = ret - 3 - main.addr;
      if (!this.map.inMain(ret) || at < 0 || prog[at] !== 0x17) continue;
      const rel = (((prog[at + 1] as number) << 8) | (prog[at + 2] as number)) << 16 >> 16;
      if (!this.map.lineAt((ret + rel) & 0xffff)) continue;
      const call = this.map.lineContaining(ret - 3);
      if (!call) continue;
      frames.push({ id: frames.length, name: `${lineName(this.map, call.srcLine)} の GOSUB`, line: call.srcLine, column: 1, source, presentationHint: 'label' });
      i++;
    }
    this.respond(req, { stackFrames: frames, totalFrames: frames.length });
  }

  private async progMain(): Promise<Uint8Array> {
    if (!this.progBytes) {
      const main = (this.map as DbgMap).info.routines.find((r) => r.name === 'prog_main') as { addr: number; size: number };
      this.progBytes = await (this.api as WebExt7DebugApi).readMemory(main.addr, main.size);
    }
    return this.progBytes;
  }

  // ---- 変数 ----
  private ref(p: VarProvider): number {
    const r = this.nextRef++;
    this.refs.set(r, p);
    return r;
  }

  private async scopes(req: DapRequest): Promise<void> {
    if (!this.map) { this.respond(req, { scopes: [] }); return; }
    const map = this.map;
    this.refs = new Map();
    this.nextRef = 1;
    const scopes = [
      { name: '変数', variablesReference: this.ref(() => this.scalarVars()), expensive: false, namedVariables: map.info.scalars.length },
      { name: '配列', variablesReference: this.ref(() => this.arrayVars()), expensive: false, namedVariables: map.info.arrays.length },
      { name: 'システム', variablesReference: this.ref(() => this.systemVars()), expensive: false },
      { name: 'レジスタ', variablesReference: this.ref(() => this.registerVars()), expensive: true },
    ];
    this.respond(req, { scopes });
  }

  private async variables(req: DapRequest, args: Record<string, unknown>): Promise<void> {
    const p = this.refs.get(args['variablesReference'] as number);
    this.respond(req, { variables: p ? await p() : [] });
  }

  /** スカラの値 (DP は $40–$BF を 1 回、BSS は WK_BSS を読んでから 1 回で読む) */
  private async scalarVars(): Promise<DapVariable[]> {
    const api = this.api as WebExt7DebugApi;
    const info = (this.map as DbgMap).info;
    const list = [...info.scalars].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const dpBase = await this.dpBase();
    const dp = await api.readMemory(dpBase + 0x40, 0x80);
    const bssBase = await this.bssBase();
    const bss = info.bssSize > 0 ? await api.readMemory(bssBase, info.bssSize) : new Uint8Array();
    const out: DapVariable[] = [];
    for (const s of list) {
      const bytes = s.loc === 'dp' ? dp.subarray(s.addr - 0x40, s.addr - 0x40 + elemSize(s.type)) : bss.subarray(s.off, s.off + elemSize(s.type));
      out.push({ name: s.name, value: await this.valueOf(s.type, bytes), type: s.type, variablesReference: 0 });
    }
    return out;
  }

  private async valueOf(type: DebugScalar['type'], bytes: Uint8Array): Promise<string> {
    if (type !== 'STR') return formatValue(type, bytes);
    const d = descriptor(bytes);
    if (d.len === 0) return '""';
    return formatString(await (this.api as WebExt7DebugApi).readMemory(d.ptr, d.len));
  }

  private async arrayVars(): Promise<DapVariable[]> {
    const info = (this.map as DbgMap).info;
    return info.arrays.map((a) => {
      const count = a.dims.reduce((n, d) => n * (d + 1), 1);
      return {
        name: a.name, value: `${a.type}(${a.dims.join(',')})`, type: a.type,
        variablesReference: this.ref(() => this.arrayChildren(a.name, 0, count, a.dims.length > 1 ? 1 : 0)),
        indexedVariables: count,
      };
    });
  }

  /** 配列の要素 [from, from+count)。2 次元以上は先頭の添字ごとにまとめる。大きいときは ARRAY_CHUNK ずつ */
  private async arrayChildren(name: string, from: number, count: number, group: number): Promise<DapVariable[]> {
    const info = (this.map as DbgMap).info;
    const a = info.arrays.find((x) => x.name === name);
    if (!a) return [];
    const inner = a.dims.slice(1).reduce((n, d) => n * (d + 1), 1);
    if (group > 0 && inner > 1) {
      const out: DapVariable[] = [];
      for (let i = 0; i <= (a.dims[0] as number); i++) {
        out.push({ name: `${a.name}(${i},…)`, value: '', variablesReference: this.ref(() => this.arrayChildren(name, i * inner, inner, 0)), indexedVariables: inner });
      }
      return out;
    }
    if (count > ARRAY_CHUNK) {
      const out: DapVariable[] = [];
      for (let k = 0; k < count; k += ARRAY_CHUNK) {
        const n = Math.min(ARRAY_CHUNK, count - k);
        out.push({ name: `[${from + k}…${from + k + n - 1}]`, value: '', variablesReference: this.ref(() => this.arrayChildren(name, from + k, n, 0)), indexedVariables: n });
      }
      return out;
    }
    const size = elemSize(a.type);
    const base = (await this.bssBase()) + a.off + arrayHeaderSize(a.dims) + from * size;
    const bytes = await (this.api as WebExt7DebugApi).readMemory(base, count * size);
    const out: DapVariable[] = [];
    for (let k = 0; k < count; k++) {
      out.push({ name: `${a.name}(${indexOf(a.dims, from + k).join(',')})`, value: await this.valueOf(a.type, bytes.subarray(k * size, (k + 1) * size)), type: a.type, variablesReference: 0 });
    }
    return out;
  }

  private async systemVars(): Promise<DapVariable[]> {
    const api = this.api as WebExt7DebugApi;
    const w = (this.map as DbgMap).info.work;
    const dp = await api.readMemory(await this.dpBase(), 0x40);
    const word = (off: number): number => ((dp[off] as number) << 8) | (dp[off + 1] as number);
    const v = (name: string, value: number): DapVariable => ({ name, value: String(value), variablesReference: 0, presentationHint: { attributes: ['readOnly'] } });
    return [
      v('ERR', dp[w['WK_ERR'] as number] as number),
      v('ERL', word(w['WK_ERL'] as number)),
      v('実行中の行', word(w['WK_LINE'] as number)),
      v('直近の DATA の行', word(w['WK_DATALINE'] as number)),
    ];
  }

  private async registerVars(): Promise<DapVariable[]> {
    const r = await this.regs();
    const h = (v: number, n: number): string => '$' + v.toString(16).toUpperCase().padStart(n, '0');
    return [
      ['PC', h(r.pc, 4)], ['A', h(r.a, 2)], ['B', h(r.b, 2)], ['X', h(r.x, 4)], ['Y', h(r.y, 4)],
      ['U', h(r.u, 4)], ['S', h(r.s, 4)], ['DP', h(r.dp, 2)], ['CC', h(r.cc, 2)], ['サイクル', String(r.cycles)],
    ].map(([name, value]) => ({ name: name as string, value: value as string, variablesReference: 0, presentationHint: { attributes: ['readOnly'] } }));
  }

  /** 変数ペインの書き換え: スカラと配列の要素の整数・実数だけ (文字列は読み取りだけ) */
  private async setVariable(req: DapRequest, args: Record<string, unknown>): Promise<void> {
    const name = String(args['name']);
    const loc = await this.locate(name);
    if (!loc) { this.fail(req, `${name} は書き換えられません`); return; }
    if (loc.type === 'STR') { this.fail(req, '文字列の変数は書き換えられません'); return; }
    const bytes = encodeValue(loc.type, String(args['value']));
    if (typeof bytes === 'string') { this.fail(req, bytes); return; }
    await (this.api as WebExt7DebugApi).writeMemory(loc.addr, bytes);
    this.respond(req, { value: formatValue(loc.type, bytes), type: loc.type });
  }

  /** 変数名・配列の要素 (添字は定数か変数) → アドレスと型 */
  private async locate(expr: string): Promise<{ addr: number; type: DebugScalar['type'] } | null> {
    const info = (this.map as DbgMap).info;
    const e = expr.trim().toUpperCase();
    const m = /^([A-Z][A-Z0-9]*[%!#$]?)\s*(?:\((.*)\))?$/.exec(e);
    if (!m) return null;
    const name = (m[1] as string).replace(/%$/, '');
    // 接尾辞の無い名前は整数 (名前に接尾辞なし) か、既定の単精度 (名前 + !) のどちらか
    const named = <T extends { name: string }>(list: readonly T[]): T | undefined => list.find((x) => x.name === name) ?? (/[!#$]$/.test(name) ? undefined : list.find((x) => x.name === `${name}!`));
    if (m[2] === undefined) {
      const s = named(info.scalars);
      if (!s) return null;
      return { addr: s.loc === 'dp' ? s.addr : (await this.bssBase()) + s.off, type: s.type };
    }
    const a = named(info.arrays);
    if (!a) return null;
    const idx: number[] = [];
    for (const part of (m[2] as string).split(',')) {
      const t = part.trim();
      if (/^\d+$/.test(t)) { idx.push(Number(t)); continue; }
      const sub = await this.locate(t);
      if (!sub || sub.type !== 'INT') return null;
      const b = await (this.api as WebExt7DebugApi).readMemory(sub.addr, 2);
      idx.push((((b[0] as number) << 8) | (b[1] as number)) << 16 >> 16);
    }
    const n = flatIndex(a.dims, idx);
    if (n < 0) return null;
    return { addr: (await this.bssBase()) + a.off + arrayHeaderSize(a.dims) + n * elemSize(a.type), type: a.type };
  }

  /** ウォッチ式・ホバー: 変数名と配列の要素だけ (式の評価器は持たない) */
  private async evaluate(req: DapRequest, args: Record<string, unknown>): Promise<void> {
    if (!this.api || !this.map || !this.halted) { this.fail(req, '止まっているときだけ読めます'); return; }
    const loc = await this.locate(String(args['expression']));
    if (!loc) { this.fail(req, '変数名か配列の要素 (添字は定数か変数) だけを読めます'); return; }
    const bytes = await this.api.readMemory(loc.addr, elemSize(loc.type));
    this.respond(req, { result: await this.valueOf(loc.type, bytes), type: loc.type, variablesReference: 0 });
  }
}

function lineName(map: DbgMap, srcLine: number): string {
  const l = map.info.lines.find((x) => x.srcLine === srcLine);
  return l && l.lineNo !== null ? `${l.lineNo} 行` : `${srcLine} 行目`;
}

function samePath(a: string, b: string): boolean {
  const n = (p: string): string => p.replace(/\\/g, '/').replace(/^([a-z]):/, (_, d: string) => d.toUpperCase() + ':');
  return n(a) === n(b);
}
