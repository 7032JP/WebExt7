// conform.ts — 適合チェック (「BASIC のままとコンパイルの結果を比べる」) の流れと比較の規則
//
// vscode の API は使わない (WebExt7 の API の型だけを使う)。extension.ts が WebExt7 の API と時計を渡して呼ぶ。テストは偽の
// WebExt7 API と、本物のコアの上の同じ API で確かめる。
//   最小形 (WebExt7 V1.0 だけ): 7T-BASIC 3.1 は ASCII の BASIC の T77 を CLS:LOAD"",R で走らせて returnedToReady を待つ。
//   7T-BASIC 3.51 は機械語の T77 を LOADM"",,R で走らせ、END で BASIC に戻らないので、テキスト画面を一定の間隔で取り、
//   一定時間変わらなければ終わりとみなす。どちらもテキスト画面 (captureScreen('text')) だけを比べる。
//   待ちの時間と上限はここの固定値 (設定項目にしない)。

import type { EndEvent, RunHandle, WebExt7ApiV1 } from '../../webext7-api.d.ts';

/** Ready の後に打つ文字列 (7T-BASIC 3.1 は CLS してから) */
export const CONFORM_STARTUP_TEXT = {
  interpreter: 'CLS:LOAD"",R',
  compiled: 'LOADM"",,R',
} as const;

/** 待ちの時間 (ms。固定値) */
export const CONFORM_TIMING = {
  /** テキスト画面を取る間隔 (7T-BASIC 3.51 の終わりの判定) */
  pollMs: 500,
  /** 画面がこの間変わらなければ 7T-BASIC 3.51 の終わりとみなす */
  stableMs: 3000,
  /** 読み込みが終わってから打鍵を始めるまで */
  keysDelayMs: 3000,
  /** 打鍵の 1 行ごとに、画面が落ち着くのを待つ上限 */
  keyLineMs: 2000,
  /** 読み込みと打鍵が終わってからの、1 回の実行の上限。Webview は実時間で回るので、長い実行も収まる長さにする */
  runMs: 600_000,
} as const;

// ---------------------------------------------------------------------------
// 比較の規則
// ---------------------------------------------------------------------------

/** 行末の空白を落とし、末尾の空行を落とす。dropReady なら末尾の Ready (とその前の空行) も落とす */
export function normalizeScreen(lines: readonly string[], dropReady: boolean): string[] {
  const out = lines.map((l) => l.replace(/\s+$/, ''));
  while (out.length > 0 && out[out.length - 1] === '') out.pop();
  if (dropReady && out.length > 0 && out[out.length - 1] === 'Ready') {
    out.pop();
    while (out.length > 0 && out[out.length - 1] === '') out.pop();
  }
  return out;
}

export interface ScreenDiff {
  /** 比べた範囲での行 (1 始まり) */
  readonly line: number;
  readonly compiled: string | undefined;
  readonly interpreter: string | undefined;
}

/** LOAD が出す探索・見つけたファイルの行 (7T-BASIC 3.1 は「名前 0 A」、他の BASIC は「Found: 名前」) */
const LOAD_HEAD = /^(\S.{0,8}\s+0 A|Found: .*)\s*$/;

/**
 * 7T-BASIC 3.51 の画面と 7T-BASIC 3.1 の画面を比べる。7T-BASIC 3.1 側は末尾の Ready と、先頭に残った打ち込んだ命令の行・LOAD が出す行
 * (先頭の 4 行のうち、見つけたファイルの行まで) を落とす。
 * 一方が画面の行数いっぱいで他方より長いとき (末尾の Ready で上へ流れた分) は、末尾どうしで比べる
 */
export function compareScreens(compiled: readonly string[], interpreter: readonly string[], height: number): ScreenDiff[] {
  const c = normalizeScreen(compiled, false);
  const i = normalizeScreen(interpreter, true);
  if (i.length > 0 && i[0] === CONFORM_STARTUP_TEXT.interpreter) i.shift();
  for (let k = 0; k < Math.min(4, i.length); k++) if (LOAD_HEAD.test(i[k] as string)) { i.splice(0, k + 1); break; }
  let a = c, b = i;
  if (a.length > b.length && a.length >= height - 1) a = a.slice(a.length - b.length);
  else if (b.length > a.length && b.length >= height - 1) b = b.slice(b.length - a.length);
  const diffs: ScreenDiff[] = [];
  for (let k = 0; k < Math.max(a.length, b.length); k++) {
    if (a[k] !== b[k]) diffs.push({ line: k + 1, compiled: a[k], interpreter: b[k] });
  }
  return diffs;
}

// ---------------------------------------------------------------------------
// 流れ
// ---------------------------------------------------------------------------

/** 適合チェックが使う WebExt7 の API の部分 (V1.0) */
export type ConformApi = Pick<WebExt7ApiV1, 'runTape' | 'onDidEnd' | 'enterText' | 'captureScreen'>;

export interface ConformInput {
  /** ASCII の BASIC ファイルの T77 (F5 と同じ) */
  readonly asciiT77: Uint8Array;
  /** 7tbc の機械語の T77 (高速テープの設定に関わらず標準の形式) */
  readonly compiledT77: Uint8Array;
  /** テープ上の名前 (表示用) */
  readonly name: string;
  /** 打鍵の列 (`<名前>.keys` の中身)。無ければ null */
  readonly keys: string | null;
  readonly requester?: string;
}

export interface ConformClock {
  /** ms だけ待つ */
  sleep(ms: number): Promise<void>;
  /** 今の時刻 (ms) */
  now(): number;
}

export type ConformStatus = 'match' | 'differ' | 'aborted';

export interface ConformResult {
  readonly status: ConformStatus;
  /** 7T-BASIC 3.1 の画面 (取れたとき) */
  readonly interpreter: readonly string[];
  /** 7T-BASIC 3.51 の画面 (取れたとき) */
  readonly compiled: readonly string[];
  readonly diffs: readonly ScreenDiff[];
  /** 中止の理由や、終わりの判定を上限で打ち切ったことの説明 */
  readonly message: string;
}

/** 実行の終わり (onDidEnd) を要求 ID ごとに待てるようにする */
class EndWatcher {
  private readonly seen = new Map<string, EndEvent>();
  private readonly waiters = new Map<string, (e: EndEvent) => void>();
  private readonly sub: { dispose(): void };
  constructor(api: ConformApi) {
    this.sub = api.onDidEnd((e) => {
      if (e.requestId === undefined) {
        // 要求に結び付かない終わり (パネルを閉じた・電源を切った) は待っているもの全部に渡す
        for (const [id, w] of this.waiters) { this.waiters.delete(id); w(e); }
        return;
      }
      const w = this.waiters.get(e.requestId);
      if (w) { this.waiters.delete(e.requestId); w(e); } else this.seen.set(e.requestId, e);
    });
  }
  /** 終わっていればその事象、まだなら undefined */
  peek(id: string): EndEvent | undefined {
    return this.seen.get(id);
  }
  wait(id: string): Promise<EndEvent> {
    const s = this.seen.get(id);
    if (s) return Promise.resolve(s);
    return new Promise((res) => this.waiters.set(id, res));
  }
  dispose(): void {
    this.sub.dispose();
  }
}

function sameLines(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((l, k) => l === b[k]);
}

/** 7T-BASIC 3.1 で走らせて同じソースの 7T-BASIC 3.51 と画面を比べる */
export async function runConformance(api: ConformApi, input: ConformInput, clock: ConformClock): Promise<ConformResult> {
  const ends = new EndWatcher(api);
  const T = CONFORM_TIMING;
  let interpreter: readonly string[] = [];
  let compiled: readonly string[] = [];
  const aborted = (message: string): ConformResult => ({ status: 'aborted', interpreter, compiled, diffs: [], message });
  const text = async (): Promise<readonly string[]> => (await api.captureScreen('text')).lines ?? [];

  /** 読み込みの終わり (settled) を待つ。run 以外で解決したら中止の理由 */
  const loaded = async (h: RunHandle): Promise<string | null> => {
    const ev = await h.settled;
    if ('state' in ev) return ev.state === 'run' ? null : `読み込みに失敗しました (${ev.state}${ev.message ? `: ${ev.message}` : ''})`;
    return `実行が終わりました (${ev.reason})`;
  };
  /** 打鍵 (行ごとに改行を付け、画面が落ち着くか上限まで待つ。最後の行に改行が無ければ付けない) */
  const typeKeys = async (h: RunHandle): Promise<string | null> => {
    if (input.keys === null) return null;
    await clock.sleep(T.keysDelayMs);
    const lines = input.keys.replace(/\r/g, '').split('\n');
    for (let k = 0; k < lines.length; k++) {
      const last = k === lines.length - 1;
      if (last && lines[k] === '') break;
      const e = ends.peek(h.id);
      if (e) return e.reason === 'returnedToReady' ? null : `実行が終わりました (${e.reason})`;
      await api.enterText((lines[k] as string) + (last ? '' : '\n'));
      let prev = await text();
      for (let t = 0; t < T.keyLineMs; t += T.pollMs) {
        await clock.sleep(T.pollMs);
        const cur = await text();
        if (sameLines(cur, prev)) break;
        prev = cur;
      }
    }
    return null;
  };

  try {
    // ---- 7T-BASIC 3.1 (インタプリタ) ----
    const h1 = api.runTape({ t77: input.asciiT77, name: input.name, startupText: CONFORM_STARTUP_TEXT.interpreter, requester: input.requester });
    let why = await loaded(h1);
    if (why) return aborted(`インタプリタ: ${why}`);
    why = await typeKeys(h1);
    if (why) return aborted(`インタプリタ: ${why}`);
    const t1 = clock.now();
    const end1 = await Promise.race([ends.wait(h1.id), clock.sleep(T.runMs).then(() => null)]);
    if (end1 === null) return aborted(`インタプリタ: ${T.runMs / 1000} 秒待っても Ready に戻りませんでした (${Math.round((clock.now() - t1) / 1000)} 秒)`);
    if (end1.reason !== 'returnedToReady') return aborted(`インタプリタ: 実行が終わりました (${end1.reason})`);
    interpreter = await text();
    const height = (await api.captureScreen('text')).height;

    // ---- 7T-BASIC 3.51 (コンパイル) ----
    const h2 = api.runTape({ t77: input.compiledT77, name: input.name, startupText: CONFORM_STARTUP_TEXT.compiled, requester: input.requester });
    why = await loaded(h2);
    if (why) return aborted(`コンパイル: ${why}`);
    why = await typeKeys(h2);
    if (why) return aborted(`コンパイル: ${why}`);
    // END で BASIC に戻らないので、画面が stableMs 変わらなくなるまで待つ
    const t2 = clock.now();
    let last = await text();
    let since = clock.now();
    let note = '';
    for (;;) {
      await clock.sleep(T.pollMs);
      const e = ends.peek(h2.id);
      if (e && e.reason !== 'returnedToReady') return aborted(`コンパイル: 実行が終わりました (${e.reason})`);
      const cur = await text();
      if (!sameLines(cur, last)) { last = cur; since = clock.now(); }
      if (clock.now() - since >= T.stableMs) break;
      if (clock.now() - t2 >= T.runMs) { note = `コンパイルした方の画面が ${T.runMs / 1000} 秒のうちに落ち着かなかったので、その時点の画面で比べました`; break; }
    }
    compiled = last;
    const diffs = compareScreens(compiled, interpreter, height);
    return { status: diffs.length === 0 ? 'match' : 'differ', interpreter, compiled, diffs, message: note };
  } finally {
    ends.dispose();
  }
}

/** 差分の画面と出力パネルに出す本文 (行末の空白を落とした画面) */
export function screenText(lines: readonly string[], dropReady: boolean): string {
  return normalizeScreen(lines, dropReady).join('\n') + '\n';
}
