// extension.ts — WebExt7 (7032.webext7) に組み込む BASIC の道具の本体
//
//   実行 (F5)                  保存 → ASCII の BASIC の .t77 → runTape (LOAD"",R)
//   コンパイルして実行 (Ctrl+F5) 保存 → コンパイル → .t77 → runTape (LOADM"",,R)
//   コンパイルして T77 / WAV / BIN で保存
//   コンパイルして WAV を送出    コンパイル → .wav → sendWav
//   結果を比べる                同じソースを 7T-BASIC 3.1 と 7T-BASIC 3.51 で走らせてテキスト画面を突き合わせる (conform.ts)
// 入口は activateBasic(context, api)。WebExt7 の拡張本体が自分の activate から呼び、公開 API (webext7-api.d.ts) の
// V1 をそのまま渡す。エミュレータの内側には触らない。組み立ての中身は runner.ts。
// 言語機能 (採番・Renumber・行ジャンプ・診断ほか) は language.ts。
// デバッガ (launch.json の type webext7-basic) は debug/adapter.ts を DebugAdapterInlineImplementation で包む。
// コンパイルエラー・警告は診断 (問題パネル) に出す。ファイルの読み書きは workspace.fs だけで行う
// (Node API を使わない)。ライブラリの asm は build.mjs が `basic:lib` として埋め込む。

import * as vscode from 'vscode';
import libFiles from 'basic:lib';
import { buildBinary, toAsciiBasicT77, toT77, toWav, tapeName, type BuildResult } from './pipeline.ts';
import { runConformance, screenText } from './conform.ts';
import { BasicDebugAdapter, type AdapterHost, type DapMessage, type DapRequest, type LaunchArgs } from './debug/adapter.ts';
import { DEBUG_TYPE, DISPLAY_NAME, LANGUAGE_ID, LANGUAGE_NAME } from './grammar.ts';
import { registerLanguageFeatures } from './language.ts';
import {
  EXTENSION_ID, FB3M7_ID, TRIAL_ID, compiledRunWarning, migrateLegacySettings, panelReveal, runCompiled, runInterpreter, sendProgramWav, userRomNotice,
  type SettingScope,
} from './runner.ts';
import type { EndEvent, RunHandle, RunTapeRequest, SessionEvent, WebExt7ApiV1 } from '../../webext7-api.d.ts';

let diagnostics: vscode.DiagnosticCollection;
let output: vscode.OutputChannel;
let api: WebExt7ApiV1;
/** 自分の ROM で F5 を実行する知らせを出したか (同梱の ROM に戻したら、また出す) */
let userRomNoticed = false;

/** WebExt7 の activate から呼ばれる入口 */
export function activateBasic(context: vscode.ExtensionContext, webext7: WebExt7ApiV1): void {
  api = webext7;
  diagnostics = vscode.languages.createDiagnosticCollection('7tbc');
  output = vscode.window.createOutputChannel(DISPLAY_NAME);
  context.subscriptions.push(
    diagnostics,
    output,
    vscode.commands.registerCommand('webext7.basic.run', () => runInterpreterCommand()),
    vscode.commands.registerCommand('webext7.basic.runCompiled', () => runCompiledCommand()),
    vscode.commands.registerCommand('webext7.basic.saveT77', () => saveCommand('t77')),
    vscode.commands.registerCommand('webext7.basic.saveWav', () => saveCommand('wav')),
    vscode.commands.registerCommand('webext7.basic.saveBin', () => saveCommand('bin')),
    vscode.commands.registerCommand('webext7.basic.sendWav', () => sendWavCommand()),
    vscode.commands.registerCommand('webext7.basic.conformanceCheck', () => conformanceCommand()),
    vscode.workspace.onDidCloseTextDocument((doc) => diagnostics.delete(doc.uri)),
    ...watchState(),
  );
  context.subscriptions.push(
    vscode.debug.registerDebugAdapterDescriptorFactory(DEBUG_TYPE, { createDebugAdapterDescriptor: () => new vscode.DebugAdapterInlineImplementation(new InlineDebugAdapter()) }),
    vscode.debug.registerDebugConfigurationProvider(DEBUG_TYPE, { resolveDebugConfiguration: async (_folder, config) => resolveDebugConfiguration(config) }),
  );
  registerLanguageFeatures(context);
  void migrateSettings(context);
  warnOldExtensions();
}

// ---------------------------------------------------------------------------
// 起動時の処理
// ---------------------------------------------------------------------------

/** 以前の拡張の設定を一度だけ webext7.basic.* へ写す */
async function migrateSettings(context: vscode.ExtensionContext): Promise<void> {
  const target = (s: SettingScope): vscode.ConfigurationTarget =>
    s === 'global' ? vscode.ConfigurationTarget.Global : vscode.ConfigurationTarget.Workspace;
  try {
    const done = await migrateLegacySettings({
      inspect: (key) => vscode.workspace.getConfiguration().inspect(key),
      update: (key, value, scope) => vscode.workspace.getConfiguration().update(key, value, target(scope)),
      hasWorkspace: vscode.workspace.workspaceFolders !== undefined || vscode.workspace.workspaceFile !== undefined,
    }, context.globalState);
    if (!done || done.length === 0) return;
    for (const d of done) output.appendLine(`設定の移行: ${d.from} → ${d.to} (${d.scope === 'global' ? 'ユーザー' : 'ワークスペース'}) = ${JSON.stringify(d.value)}`);
    void vscode.window.showInformationMessage(`${DISPLAY_NAME}: 以前の拡張の設定を ${done.length} 件、webext7.basic.* に写しました (元の設定は残っています)。`);
  } catch (e) {
    output.appendLine(`設定の移行に失敗しました: ${(e as Error).message}`);
  }
}

/** .bas を扱う以前の拡張が一緒に動いていれば案内する */
function warnOldExtensions(): void {
  if (vscode.extensions.getExtension(TRIAL_ID)) {
    void vscode.window.showWarningMessage(
      `${DISPLAY_NAME}: 拡張 7T-BASIC (${TRIAL_ID}) が入っています。同じ機能は WebExt7 にあるので、アンインストールしてください。残すと、補完や診断が二重に出ます。`,
      'アンインストール',
    ).then((pick) => { if (pick) void vscode.commands.executeCommand('workbench.extensions.uninstallExtension', TRIAL_ID); });
  }
  if (vscode.extensions.getExtension(FB3M7_ID)) {
    void vscode.window.showWarningMessage(
      `${DISPLAY_NAME}: 旧拡張 FB3M7 (${FB3M7_ID}) が入っています。.bas の扱いが二つの拡張で重なるので、FB3M7 を無効にしてください。`,
      '拡張機能ビューを開く',
    ).then((pick) => { if (pick) void vscode.commands.executeCommand('workbench.extensions.search', FB3M7_ID); });
  }
}

// ---------------------------------------------------------------------------
// パネル
// ---------------------------------------------------------------------------

/** 実行の前に、別のタブの後ろにある WebExt7 のパネルを前へ出す (無ければ runTape・debug.start が開く) */
async function showPanel(): Promise<void> {
  if (!api.isPanelOpen) return;
  const to = panelReveal(vscode.window.tabGroups.all.map((g) => ({
    viewColumn: g.viewColumn,
    isActive: g.isActive,
    tabs: g.tabs.map((t) => ({ isActive: t.isActive, ...(t.input instanceof vscode.TabInputWebview ? { viewType: t.input.viewType } : {}) })),
  })));
  if (to === null) return;
  await api.openPanel({ viewColumn: to === 'beside' ? vscode.ViewColumn.Beside : to, preserveFocus: true });
}

/** パネルの状態を出力パネルに出す。自分の要求の error は通知にも出す */
function watchState(): vscode.Disposable[] {
  return [
    api.onDidChangeState((e: SessionEvent) => {
      const who = e.requester && e.requester !== EXTENSION_ID ? ` [${e.requester}]` : '';
      output.appendLine(`パネル: ${e.state}${e.message ? ` (${e.message})` : ''}${who}`);
      if (e.state === 'error' && e.requester === EXTENSION_ID) void vscode.window.showErrorMessage(`${DISPLAY_NAME}: ${e.message || '実行に失敗しました'}`);
    }),
    api.onDidEnd((e: EndEvent) => output.appendLine(`パネル: 終了 (${e.reason})`)),
  ];
}

/** F5 の前: 利用者の ROM の BASIC なら知らせる (実行は止めない)。通知は ROM を選び直すまで一度だけ、出力パネルには毎回 */
function noticeUserRom(): void {
  const notice = userRomNotice(api.getConfig());
  if (!notice) { userRomNoticed = false; return; }
  output.appendLine(notice);
  if (userRomNoticed) return;
  userRomNoticed = true;
  void vscode.window.showInformationMessage(notice);   // 1 行に収まるよう、道具の名前は付けない
}

function logRun(request: RunTapeRequest, handle: RunHandle): void {
  output.appendLine(`パネル: ${request.name ?? ''} → ${request.startupText} (要求 ${handle.id}、${api.getConfig().romSetLabel})`);
}

// ---------------------------------------------------------------------------
// コンパイル
// ---------------------------------------------------------------------------

/**
 * コマンドの対象の .bas。編集中の .bas、無ければ表示中の .bas のエディタ (WebExt7 のパネルにフォーカスがある時は
 * activeTextEditor が無い)。どちらも無ければ誤りを出して null
 */
function activeBasDocument(): vscode.TextDocument | null {
  const active = vscode.window.activeTextEditor?.document;
  const doc = active?.languageId === LANGUAGE_ID ? active
    : vscode.window.visibleTextEditors.find((e) => e.document.languageId === LANGUAGE_ID)?.document;
  if (!doc) {
    void vscode.window.showErrorMessage(`${DISPLAY_NAME}: 対象の .bas が見つかりません。.bas ファイルをエディタで開いて表示してから、もう一度コマンドを選んでください`);
    return null;
  }
  return doc;
}

function baseNameOf(uri: vscode.Uri): string {
  const last = uri.path.split('/').pop() ?? 'program';
  return last.replace(/\.[^.]*$/, '') || 'program';
}

async function saveDocument(doc: vscode.TextDocument): Promise<boolean> {
  if (doc.isDirty && !(await doc.save())) {
    void vscode.window.showErrorMessage(`${DISPLAY_NAME}: ファイルを保存できませんでした`);
    return false;
  }
  return true;
}

/** 保存してからコンパイルし、診断を更新する。失敗なら null */
async function compileDocument(doc: vscode.TextDocument): Promise<{ result: BuildResult; bin: Uint8Array; name: string } | null> {
  if (!(await saveDocument(doc))) return null;
  const name = baseNameOf(doc.uri);
  const file = doc.uri.path.split('/').pop() ?? 'program.bas';
  const t0 = Date.now();
  let result: BuildResult;
  try {
    result = buildBinary(doc.getText(), libFiles, { sourceName: file });
  } catch (e) {
    result = { ok: false, bin: null, asm: null, diagnostics: [{ severity: 'error', line: 0, col: 0, message: `コンパイラの内部エラー: ${(e as Error).message}` }] };
  }
  diagnostics.set(doc.uri, result.diagnostics.map((d) => toVscodeDiagnostic(doc, d)));
  for (const d of result.diagnostics) output.appendLine(`${file}:${d.line}:${d.col}: ${d.severity === 'error' ? 'エラー' : '警告'}: ${d.message}`);
  if (!result.ok || !result.bin) {
    output.appendLine(`${file}: コンパイル失敗`);
    void vscode.commands.executeCommand('workbench.actions.view.problems');
    return null;
  }
  output.appendLine(`${file}: ${result.bin.length} バイト (${Date.now() - t0} ms)`);
  return { result, bin: result.bin, name };
}

function toVscodeDiagnostic(doc: vscode.TextDocument, d: BuildResult['diagnostics'][number]): vscode.Diagnostic {
  const line = Math.min(Math.max(d.line - 1, 0), Math.max(doc.lineCount - 1, 0));
  const text = doc.lineAt(line).text;
  const col = d.line > 0 ? Math.min(Math.max(d.col - 1, 0), text.length) : 0;
  // 桁から語の終わりまで (位置の無い誤りは 1 行目全体)
  let end = col;
  if (d.line > 0) {
    while (end < text.length && /[A-Za-z0-9$%!#]/.test(text[end] as string)) end++;
    if (end === col) end = Math.min(col + 1, text.length);
  } else {
    end = text.length;
  }
  const diag = new vscode.Diagnostic(new vscode.Range(line, col, line, end), d.message,
    d.severity === 'error' ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning);
  diag.source = '7tbc';
  return diag;
}

// ---------------------------------------------------------------------------
// コマンド
// ---------------------------------------------------------------------------

/** F5: コンパイルせず、ASCII の BASIC ファイルとして、選んでいる ROM の BASIC (既定は 7T-BASIC 3.1) に LOAD"",R させる */
async function runInterpreterCommand(): Promise<void> {
  const doc = activeBasDocument();
  if (!doc) return;
  if (!(await saveDocument(doc))) return;
  noticeUserRom();
  const name = baseNameOf(doc.uri);
  const file = doc.uri.path.split('/').pop() ?? 'program.bas';
  await showPanel();
  const r = runInterpreter(api, doc.getText(), name);
  diagnostics.set(doc.uri, r.diagnostics.map((d) => { const v = toVscodeDiagnostic(doc, d); v.source = LANGUAGE_NAME; return v; }));
  if (!r.request || !r.handle) {
    for (const d of r.diagnostics) output.appendLine(`${file}:${d.line}:${d.col}: エラー: ${d.message}`);
    void vscode.commands.executeCommand('workbench.actions.view.problems');
    return;
  }
  output.appendLine(`${file}: ASCII の BASIC として ${r.request.t77.length} バイトの T77 (テープ上の名前 ${r.request.name})`);
  logRun(r.request, r.handle);
}

/** Ctrl+F5: コンパイルして LOADM"",,R */
async function runCompiledCommand(): Promise<void> {
  const doc = activeBasDocument();
  if (!doc) return;
  const warning = compiledRunWarning(api, doc.getText());
  if (warning) {
    output.appendLine(`警告: ${warning}`);
    void vscode.window.showWarningMessage(`${DISPLAY_NAME}: ${warning}`);
  }
  const c = await compileDocument(doc);
  if (!c) return;
  await showPanel();
  const r = runCompiled(api, c.bin, c.name, fastTapeLib());
  logRun(r.request, r.handle);
}

const SAVE_KINDS: Record<'t77' | 'wav' | 'bin', { label: string; filters: Record<string, string[]> }> = {
  t77: { label: 'T77', filters: { 'T77 テープイメージ': ['t77'] } },
  wav: { label: 'WAV', filters: { 'WAV (カセット音声)': ['wav'] } },
  bin: { label: 'BIN', filters: { 'LOADM 形式の機械語': ['bin'] } },
};

async function saveCommand(kind: keyof typeof SAVE_KINDS): Promise<void> {
  const doc = activeBasDocument();
  if (!doc) return;
  const c = await compileDocument(doc);
  if (!c) return;
  const k = SAVE_KINDS[kind];
  const defaultUri = doc.uri.with({ path: doc.uri.path.replace(/\.[^./]*$/, '') + '.' + kind });
  const target = await vscode.window.showSaveDialog({ defaultUri, filters: k.filters, saveLabel: `${k.label} を保存` });
  if (!target) return;
  const bytes = kind === 't77' ? toT77(c.bin, c.name, fastTapeLib()) : kind === 'wav' ? toWav(c.bin, c.name, fastTapeLib()) : c.bin;
  await vscode.workspace.fs.writeFile(target, bytes);
  output.appendLine(`${k.label}: ${target.toString(true)} (${bytes.length} バイト${kind === 'bin' ? '' : `、テープ上の名前 ${tapeName(c.name)}`})`);
  void vscode.window.showInformationMessage(`${DISPLAY_NAME}: ${k.label} を保存しました (${bytes.length} バイト)`);
}

/** 設定 webext7.basic.fastTape が有効ならライブラリの表を返す (高速テープ)。適合チェックでは使わない */
function fastTapeLib(): typeof libFiles | undefined {
  return vscode.workspace.getConfiguration('webext7.basic').get<boolean>('fastTape', false) ? libFiles : undefined;
}

/** コンパイルして WAV を作り、WebExt7 の sendWav で鳴らす (実機の CMT IN へ) */
async function sendWavCommand(): Promise<void> {
  const doc = activeBasDocument();
  if (!doc) return;
  const c = await compileDocument(doc);
  if (!c) return;
  const s = sendProgramWav(api, c.bin, c.name, fastTapeLib());
  output.appendLine(`WAV の送出: ${s.wav.length} バイト (テープ上の名前 ${tapeName(c.name)})。実機で LOADM"",,R を打ってください`);
  const r = await s.done;
  output.appendLine(`WAV の送出: ${r === 'finished' ? '終わりました' : '止めました'}`);
}

/** 適合チェック: 7T-BASIC 3.1 で LOAD"",R、7T-BASIC 3.51 で LOADM"",,R を走らせてテキスト画面を比べる */
async function conformanceCommand(): Promise<void> {
  const doc = activeBasDocument();
  if (!doc) return;
  if (userRomNotice(api.getConfig())) {
    void vscode.window.showErrorMessage(`${DISPLAY_NAME}: 同梱の 7T-BASIC と比べる機能です。パネルの ROM Files で FBASIC30.ROM を「同梱互換」に戻してから、もう一度選んでください`);
    return;
  }
  const c = await compileDocument(doc);
  if (!c) return;
  const file = doc.uri.path.split('/').pop() ?? 'program.bas';
  const ascii = toAsciiBasicT77(doc.getText(), c.name);
  if (!ascii.t77) {
    diagnostics.set(doc.uri, ascii.diagnostics.map((d) => { const v = toVscodeDiagnostic(doc, d); v.source = LANGUAGE_NAME; return v; }));
    for (const d of ascii.diagnostics) output.appendLine(`${file}:${d.line}:${d.col}: エラー: ${d.message}`);
    void vscode.commands.executeCommand('workbench.actions.view.problems');
    return;
  }
  // 打鍵の列は .bas の隣の <名前>.keys (あれば)
  let keys: string | null = null;
  try {
    keys = new TextDecoder().decode(await vscode.workspace.fs.readFile(doc.uri.with({ path: doc.uri.path.replace(/\.[^./]*$/, '') + '.keys' })));
  } catch {
    keys = null;
  }
  await showPanel();
  output.show(true);
  output.appendLine(`適合チェック: ${file} をインタプリタとコンパイルの両方で走らせます${keys === null ? '' : ` (打鍵 ${c.name}.keys)`}`);
  const clock = { sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), now: () => Date.now() };
  const r = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `${DISPLAY_NAME}: 適合チェック (${file})` },
    () => runConformance(api, { asciiT77: ascii.t77 as Uint8Array, compiledT77: toT77(c.bin, c.name), name: c.name, keys, requester: EXTENSION_ID }, clock));
  if (r.message) output.appendLine(`適合チェック: ${r.message}`);
  if (r.status === 'aborted') { void vscode.window.showErrorMessage(`${DISPLAY_NAME}: 適合チェックを中止しました (${r.message})`); return; }
  if (r.status === 'match') {
    output.appendLine('適合チェック: 一致');
    void vscode.window.showInformationMessage(`${DISPLAY_NAME}: 適合チェック — 一致`);
    return;
  }
  output.appendLine(`適合チェック: ${r.diffs.length} 行が違います`);
  for (const d of r.diffs) output.appendLine(`  ${d.line}: コンパイル ${JSON.stringify(d.compiled ?? '')} / インタプリタ ${JSON.stringify(d.interpreter ?? '')}`);
  const left = await vscode.workspace.openTextDocument({ content: screenText(r.interpreter, true), language: 'plaintext' });
  const right = await vscode.workspace.openTextDocument({ content: screenText(r.compiled, false), language: 'plaintext' });
  await vscode.commands.executeCommand('vscode.diff', left.uri, right.uri, `適合チェック ${file}: インタプリタ ↔ コンパイル`);
}

// ---------------------------------------------------------------------------
// デバッガ
// ---------------------------------------------------------------------------

/**
 * launch.json が無い・program が無いときは今のエディタの .bas。
 * Run Without Debugging (noDebug) は Ctrl+F5 と同じ実行にし、デバッグを始めない
 */
async function resolveDebugConfiguration(config: vscode.DebugConfiguration): Promise<vscode.DebugConfiguration | undefined> {
  const doc = vscode.window.activeTextEditor?.document;
  if (!config.type && !config.request && !config.name) {
    if (!doc || doc.languageId !== LANGUAGE_ID) return config;
    config.type = DEBUG_TYPE;
    config.request = 'launch';
    config.name = 'WebExt7 BASIC: デバッグ';
  }
  if (config['noDebug']) {
    await vscode.commands.executeCommand('webext7.basic.runCompiled');
    return undefined;
  }
  if (!config['program']) {
    if (!doc || doc.languageId !== LANGUAGE_ID) {
      void vscode.window.showErrorMessage(`${DISPLAY_NAME}: デバッグする .bas を開いてください`);
      return undefined;
    }
    config['program'] = doc.uri.fsPath;
  }
  return config;
}

const debugHost: AdapterHost = {
  requester: EXTENSION_ID,
  async target() {
    if (!api.debug) return { error: 'デバッグの機能が使えません' };
    await showPanel();
    return { debug: api.debug, onDidEnd: api.onDidEnd };
  },
  async prepare(args: LaunchArgs) {
    if (!args.program) return { error: 'デバッグする .bas がありません' };
    const uri = vscode.Uri.file(args.program);
    const doc = await vscode.workspace.openTextDocument(uri);
    if (!(await saveDocument(doc))) return { error: 'ファイルを保存できませんでした' };
    const file = uri.path.split('/').pop() ?? 'program.bas';
    let result: BuildResult;
    try {
      result = buildBinary(doc.getText(), libFiles, { sourceName: file, debug: true });
    } catch (e) {
      result = { ok: false, bin: null, asm: null, diagnostics: [{ severity: 'error', line: 0, col: 0, message: `コンパイラの内部エラー: ${(e as Error).message}` }] };
    }
    diagnostics.set(doc.uri, result.diagnostics.map((d) => toVscodeDiagnostic(doc, d)));
    if (!result.ok || !result.bin || !result.dbg) {
      void vscode.commands.executeCommand('workbench.actions.view.problems');
      return { error: `${file}: コンパイル失敗 (問題パネルを見てください)` };
    }
    output.appendLine(`${file}: デバッグ用に ${result.bin.length} バイト (行 ${result.dbg.lines.length})`);
    return { image: result.bin, dbg: result.dbg, sourcePath: uri.fsPath, sourceName: file };
  },
};

/** VS Code の DebugAdapter の形に包む (DAP のメッセージはそのまま渡す) */
class InlineDebugAdapter implements vscode.DebugAdapter {
  private readonly emitter = new vscode.EventEmitter<vscode.DebugProtocolMessage>();
  readonly onDidSendMessage = this.emitter.event;
  private readonly adapter = new BasicDebugAdapter(debugHost, (m: DapMessage) => this.emitter.fire(m as vscode.DebugProtocolMessage));
  handleMessage(message: vscode.DebugProtocolMessage): void {
    void this.adapter.handle(message as DapRequest);
  }
  dispose(): void {
    this.adapter.dispose();
    this.emitter.dispose();
  }
}
