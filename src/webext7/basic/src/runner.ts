// runner.ts — F5 / Ctrl+F5 / 送出の組み立て
//
// vscode API を使わない純粋部分 (型だけ使う)。extension.ts が VS Code のものを渡して呼ぶ。テストは偽の
// WebExt7 API を渡して確かめる。
//   - userRomNotice       BASIC の ROM が利用者のもののとき、F5 で知らせる文面
//   - interpreterRequest  F5: .bas → ASCII の BASIC の T77 → runTape の要求 (LOAD"",R)
//   - compiledRequest     Ctrl+F5: LOADM 形式 → T77 → runTape の要求 (LOADM"",,R)
//   - targetWarning       Ctrl+F5: #target fm77av なのにパネルの機種が FM-7 / FM-77 のときの警告
//   - runInterpreter / compiledRunWarning / runCompiled / sendProgramWav  上の組み立てで API を呼ぶ (F5 / Ctrl+F5 / Send WAV)
//   - panelReveal         実行の前に WebExt7 のパネルを前へ出すか、出すならどの列か
//   - migrateLegacySettings  以前の拡張の設定 (7tbasic.*、fbasic.*) を一度だけ webext7.basic.* へ写す

import type { MachineConfig, MachineId, RunHandle, RunTapeRequest, WebExt7ApiV1 } from '../../webext7-api.d.ts';
import { targetOfLine } from '../../../compiler/lexer/lexer.ts';
import { tapeName, toAsciiBasicT77, toT77, toWav, type Diagnostic, type LibFiles } from './pipeline.ts';

/** WebExt7 の ID (runTape の requester。BASIC の道具は WebExt7 の一部として動く) */
export const EXTENSION_ID = '7032.webext7';
/** 別建ての BASIC の拡張。残っていれば取り除くよう案内する */
export const TRIAL_ID = '7032.7tbasic';
/** FB3M7 (旧拡張。同時に入っていれば無効にするよう案内する) */
export const FB3M7_ID = '7032.fb3m7';

/** Ready の後に打つ文字列 (改行は WebExt7 が足す) */
export const STARTUP_TEXT = {
  interpreter: 'LOAD"",R',
  compiled: 'LOADM"",,R',
} as const;

// ---------------------------------------------------------------------------
// パネルを前へ出す
// ---------------------------------------------------------------------------

/** WebExt7 のパネルの viewType。VS Code はタブの viewType の頭に自分の接頭辞を付ける */
const PANEL_VIEW_TYPE = 'webext7.panel';

/** エディタの列 (vscode.TabGroup) のうち使う部分 */
export interface GroupLike {
  readonly viewColumn: number;
  readonly isActive: boolean;
  readonly tabs: readonly { readonly isActive: boolean; readonly viewType?: string }[];
}

/**
 * 開いているパネルが別のタブの後ろに隠れているとき、前へ出す列を返す。隠れている間はエミュレータの時間が進まない。
 * .bas と同じ列にあれば 'beside' (.bas を隠さないよう隣へ移す)、別の列ならその列。もう見えている、見つからないなら null
 */
export function panelReveal(groups: readonly GroupLike[]): number | 'beside' | null {
  for (const g of groups) {
    const tab = g.tabs.find((t) => t.viewType !== undefined && t.viewType.endsWith(PANEL_VIEW_TYPE));
    if (!tab) continue;
    if (tab.isActive) return null;
    return g.isActive ? 'beside' : g.viewColumn;
  }
  return null;
}

// ---------------------------------------------------------------------------
// runTape の要求
// ---------------------------------------------------------------------------

/** F5: .bas のソース → ASCII の BASIC ファイルの T77 → runTape の要求。ASCII に無い文字があれば要求は null */
export function interpreterRequest(source: string, programName: string): { request: RunTapeRequest | null; diagnostics: Diagnostic[] } {
  const r = toAsciiBasicT77(source, programName);
  if (!r.t77) return { request: null, diagnostics: r.diagnostics };
  return { request: tapeRequest(r.t77, programName, STARTUP_TEXT.interpreter), diagnostics: [] };
}

/** Ctrl+F5: LOADM 形式のバイナリ → 機械語の T77 → runTape の要求 */
export function compiledRequest(bin: Uint8Array, programName: string, fastLib?: LibFiles): RunTapeRequest {
  return tapeRequest(toT77(bin, programName, fastLib), programName, STARTUP_TEXT.compiled);
}

/** 機種は渡さない (パネルの選択に従う) */
function tapeRequest(t77: Uint8Array, programName: string, startupText: string): RunTapeRequest {
  return { t77, name: tapeName(programName), startupText, waitFor: 'basicReady', requester: EXTENSION_ID };
}

// ---------------------------------------------------------------------------
// #target
// ---------------------------------------------------------------------------

export const MACHINE_LABEL: Readonly<Record<MachineId, string>> = {
  fm7: 'FM-7', fm77: 'FM-77', fm77av: 'FM77AV', fm77av20: 'FM77AV20', fm77av40: 'FM77AV40',
  fm77av20ex: 'FM77AV20EX', fm77av40ex: 'FM77AV40EX',
};

/** ソースの #target。行頭 (空白の後) の `#target fm7` / `#target fm77av` を読む。無ければ null */
export function sourceTarget(source: string): 'fm7' | 'fm77av' | null {
  let found: 'fm7' | 'fm77av' | null = null;
  for (const line of source.split(/\r\n|\r|\n/)) {
    const v = targetOfLine(line);
    if (v === 'fm7' || v === 'fm77av') found = v;
  }
  return found;
}

/** Ctrl+F5: `#target fm77av` なのにパネルの機種が FM-7 / FM-77 なら警告の文面。それ以外は null */
export function targetWarning(source: string, machine: MachineId): string | null {
  if (sourceTarget(source) !== 'fm77av') return null;
  if (machine !== 'fm7' && machine !== 'fm77') return null;
  return `このソースは #target fm77av ですが、パネルの機種は ${MACHINE_LABEL[machine]} です。` +
    'FM77AV 系の機能を使う部分は動きません。パネルで FM77AV 系の機種を選んでください (今回は今の機種で実行します)。';
}

// ---------------------------------------------------------------------------
// 利用者の ROM
// ---------------------------------------------------------------------------

/**
 * BASIC の ROM の欄が利用者の ROM で動くなら、F5 で知らせる文面。同梱の互換 ROM (補完を含む) なら null。
 * コンパイルした機械語は BASIC の ROM を使わないので、Ctrl+F5・保存・送出・デバッガでは知らせない
 */
export function userRomNotice(config: MachineConfig): string | null {
  const basic = config.roms.find((r) => r.slot === 'fbasic');
  if (basic?.source !== 'user' || basic.status !== 'loaded') return null;
  return '自分の ROM なので、7T-BASIC と動きが違うことがあります。';
}

// ---------------------------------------------------------------------------
// API の呼び出し
// ---------------------------------------------------------------------------

/** F5: ASCII の BASIC の T77 を runTape (LOAD"",R)。ASCII に無い文字があれば呼ばずに診断を返す */
export function runInterpreter(api: WebExt7ApiV1, source: string, programName: string): { request: RunTapeRequest | null; handle: RunHandle | null; diagnostics: Diagnostic[] } {
  const r = interpreterRequest(source, programName);
  return { ...r, handle: r.request ? api.runTape(r.request) : null };
}

/** Ctrl+F5 の前: #target fm77av なのにパネルの機種が FM-7 / FM-77 なら警告の文面 (実行は止めない) */
export function compiledRunWarning(api: WebExt7ApiV1, source: string): string | null {
  return targetWarning(source, api.getConfig().machine);
}

/** Ctrl+F5: 機械語の T77 を runTape (LOADM"",,R) */
export function runCompiled(api: WebExt7ApiV1, bin: Uint8Array, programName: string, fastLib?: LibFiles): { request: RunTapeRequest; handle: RunHandle } {
  const request = compiledRequest(bin, programName, fastLib);
  return { request, handle: api.runTape(request) };
}

/** Send WAV: LOADM 形式 → WAV (Save WAV と同じバイト列) → sendWav */
export function sendProgramWav(api: WebExt7ApiV1, bin: Uint8Array, programName: string, fastLib?: LibFiles): { wav: Uint8Array; done: Promise<'finished' | 'cancelled'> } {
  const wav = toWav(bin, programName, fastLib);
  return { wav, done: api.sendWav(wav) };
}

// ---------------------------------------------------------------------------
// 旧設定の移行
// ---------------------------------------------------------------------------

/** 旧キー → 新キー。先に書いたものが勝つ (別建ての BASIC の拡張 7tbasic.*、FB3M7 0.0.2 の fbasic.*) */
export const LEGACY_SETTINGS: readonly (readonly [string, string])[] = [
  ['7tbasic.fastTape', 'webext7.basic.fastTape'],
  ...['7tbasic', 'fbasic'].flatMap((old) => ['lineNumber.increment', 'lineNumber.start', 'autoLineNumber.enabled', 'autoUppercase']
    .map((k) => [`${old}.${k}`, `webext7.basic.${k}`] as const)),
];

/** 写したことを記録する globalState のキー */
export const MIGRATED_KEY = 'webext7.basic.legacySettingsMigrated';

/** vscode.WorkspaceConfiguration.inspect の戻り値のうち使う部分 */
export interface InspectLike {
  readonly globalValue?: unknown;
  readonly workspaceValue?: unknown;
}

/** 写す先のスコープ (呼び手が vscode.ConfigurationTarget の Global / Workspace へ直す) */
export type SettingScope = 'global' | 'workspace';

export interface SettingsAccess {
  /** 全体のキー (例 'fbasic.autoUppercase') の inspect */
  inspect(key: string): InspectLike | undefined;
  update(key: string, value: unknown, scope: SettingScope): PromiseLike<void>;
  /** ワークスペースを開いているか (開いていなければワークスペースのスコープには書かない) */
  readonly hasWorkspace: boolean;
}

export interface StateAccess {
  get(key: string): unknown;
  update(key: string, value: unknown): PromiseLike<void>;
}

export interface MigratedSetting {
  from: string;
  to: string;
  scope: SettingScope;
  value: unknown;
}

/**
 * 旧設定を一度だけ写す。利用者がユーザー・ワークスペースに明示した値 (inspect の globalValue / workspaceValue) を、
 * 新しいキーの同じスコープが未設定のときだけ写す。既定値は写さない。元のキーは消さない。
 * 一度呼んだら (写したものが無くても) globalState に記録し、二度目は何もしない (null を返す)
 */
export async function migrateLegacySettings(settings: SettingsAccess, state: StateAccess): Promise<MigratedSetting[] | null> {
  if (state.get(MIGRATED_KEY)) return null;
  const done: MigratedSetting[] = [];
  for (const [from, to] of LEGACY_SETTINGS) {
    const old = settings.inspect(from);
    if (!old) continue;
    const cur = settings.inspect(to);
    const scopes: [SettingScope, unknown, unknown][] = [['global', old.globalValue, cur?.globalValue]];
    if (settings.hasWorkspace) scopes.push(['workspace', old.workspaceValue, cur?.workspaceValue]);
    for (const [scope, value, existing] of scopes) {
      if (value === undefined || existing !== undefined) continue;
      await settings.update(to, value, scope);
      done.push({ from, to, scope, value });
    }
  }
  await state.update(MIGRATED_KEY, true);
  return done;
}
