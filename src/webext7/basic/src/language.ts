// language.ts — 言語機能と VS Code の仲介
//
//   Enter での自動採番 (webext7.basic.onEnter)、Renumber (webext7.basic.renumber)、番号なし行への一括採番
//   (webext7.basic.addLineNumbers)、大文字化 (webext7.basic.uppercase と入力時)、行ジャンプ (リンクと F12)、
//   編集中の診断、アウトライン、補完、ホバー。設定キーは webext7.basic.* (FB3M7 の fbasic.* は初回に一度だけ写す。runner.ts)。
// 中身の処理は lang/ の純粋部分 (vscode API を使わない) が行う。

import * as vscode from 'vscode';
import { DISPLAY_NAME, LANGUAGE_ID, LANGUAGE_NAME } from './grammar.ts';
import { labelIndex, lineNumberIndex, protectedMask, refAt, resolveRef, scanLines, type ScannedLine } from './lang/scan.ts';
import { addLineNumbers, nextLineNumber, renumberLines, type LineEdit } from './lang/lineNumbers.ts';
import { lint } from './lang/diagnose.ts';
import { outline } from './lang/outline.ts';
import { shouldUppercaseAt, uppercaseLine } from './lang/uppercase.ts';
import { KIND_LABEL, WORDS, findWord, hoverMarkdown, wordBody } from './lang/vocab.ts';

const SELECTOR: vscode.DocumentSelector = { language: LANGUAGE_ID };

function getConfig(): { increment: number; start: number; autoEnabled: boolean; autoUppercase: boolean } {
  const c = vscode.workspace.getConfiguration('webext7.basic');
  return {
    increment: c.get<number>('lineNumber.increment', 10),
    start: c.get<number>('lineNumber.start', 10),
    autoEnabled: c.get<boolean>('autoLineNumber.enabled', true),
    autoUppercase: c.get<boolean>('autoUppercase', true),
  };
}

function documentLines(doc: vscode.TextDocument): string[] {
  const out: string[] = [];
  for (let i = 0; i < doc.lineCount; i++) out.push(doc.lineAt(i).text);
  return out;
}

// 文書ごとの読み取り結果 (文書の version が同じ間は使い回す)
const scanCache = new WeakMap<vscode.TextDocument, { version: number; scans: ScannedLine[] }>();
function scansOf(doc: vscode.TextDocument): ScannedLine[] {
  const hit = scanCache.get(doc);
  if (hit && hit.version === doc.version) return hit.scans;
  const scans = scanLines(documentLines(doc));
  scanCache.set(doc, { version: doc.version, scans });
  return scans;
}

async function applyLineEdits(editor: vscode.TextEditor, edits: readonly LineEdit[]): Promise<boolean> {
  if (edits.length === 0) return true;
  const doc = editor.document;
  return editor.edit((eb) => { for (const e of edits) eb.replace(doc.lineAt(e.line).range, e.text); });
}

function activeFBasicEditor(): vscode.TextEditor | undefined {
  const editor = vscode.window.activeTextEditor;
  return editor && editor.document.languageId === LANGUAGE_ID ? editor : undefined;
}

// ---------------------------------------------------------------------------
// 行番号
// ---------------------------------------------------------------------------

async function defaultEnter(): Promise<void> {
  await vscode.commands.executeCommand('default:type', { text: '\n' });
}

async function onEnter(): Promise<void> {
  const editor = activeFBasicEditor();
  const cfg = getConfig();
  if (!editor || !cfg.autoEnabled) { await defaultEnter(); return; }
  const pos = editor.selection.active;
  const next = nextLineNumber(documentLines(editor.document), pos.line, pos.character, cfg.increment);
  if (next === null) { await defaultEnter(); return; }
  await editor.edit((eb) => eb.replace(editor.selection, `\n${next} `));
}

async function renumberCommand(): Promise<void> {
  const editor = activeFBasicEditor();
  if (!editor) return;
  const cfg = getConfig();
  const r = renumberLines(documentLines(editor.document), cfg.start, cfg.increment, scansOf(editor.document));
  if (r.count === 0) { void vscode.window.showInformationMessage(`${DISPLAY_NAME}: 行番号付きの行がありません。`); return; }
  await applyLineEdits(editor, r.edits);
  if (r.unresolved.length > 0) void vscode.window.showWarningMessage(`${DISPLAY_NAME}: 参照先が存在しない行番号がありました: ${r.unresolved.join(', ')}`);
  else void vscode.window.showInformationMessage(`${DISPLAY_NAME}: ${r.count} 行を ${cfg.start} から ${cfg.increment} 刻みで振り直しました。`);
}

async function addLineNumbersCommand(): Promise<void> {
  const editor = activeFBasicEditor();
  if (!editor) return;
  await applyLineEdits(editor, addLineNumbers(documentLines(editor.document), getConfig().increment));
}

/** リンクから呼ばれる。行番号 (数) またはラベル (`@名前`) の行へカーソルを移す */
function revealLine(target: number | string): void {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return;
  const scans = scansOf(editor.document);
  const line = typeof target === 'number' ? lineNumberIndex(scans).get(target) : labelIndex(scans).get(String(target).replace(/^@/, '').toUpperCase());
  if (line === undefined) { void vscode.window.showWarningMessage(`${DISPLAY_NAME}: ${typeof target === 'number' ? `行番号 ${target}` : target} は見つかりません。`); return; }
  const pos = new vscode.Position(line, 0);
  editor.selection = new vscode.Selection(pos, pos);
  editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
}

// ---------------------------------------------------------------------------
// 大文字化
// ---------------------------------------------------------------------------

let applyingUppercase = false;

async function onTypeUppercase(e: vscode.TextDocumentChangeEvent): Promise<void> {
  if (applyingUppercase || !getConfig().autoUppercase) return;
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document !== e.document || e.document.languageId !== LANGUAGE_ID) return;
  if (e.contentChanges.length !== 1) return;
  const change = e.contentChanges[0] as vscode.TextDocumentContentChangeEvent;
  // 1 文字の英小文字の入力だけ (貼り付け・日本語・記号は対象外)
  if (change.text.length !== 1 || change.text < 'a' || change.text > 'z') return;
  const { line, character } = change.range.start;
  if (!shouldUppercaseAt(e.document.lineAt(line).text, character)) return;
  applyingUppercase = true;
  try {
    await editor.edit((eb) => eb.replace(new vscode.Range(line, character, line, character + 1), change.text.toUpperCase()),
      { undoStopBefore: false, undoStopAfter: false });
  } finally {
    applyingUppercase = false;
  }
}

async function uppercaseCommand(): Promise<void> {
  const editor = activeFBasicEditor();
  if (!editor) return;
  const edits: LineEdit[] = [];
  documentLines(editor.document).forEach((text, line) => { const u = uppercaseLine(text); if (u !== text) edits.push({ line, text: u }); });
  await applyLineEdits(editor, edits);
}

// ---------------------------------------------------------------------------
// プロバイダ
// ---------------------------------------------------------------------------

class DefinitionProvider implements vscode.DefinitionProvider {
  provideDefinition(doc: vscode.TextDocument, pos: vscode.Position): vscode.Definition | undefined {
    const scans = scansOf(doc);
    const scan = scans[pos.line];
    const ref = scan && refAt(scan, pos.character);
    if (!ref) return undefined;
    const line = resolveRef(ref, lineNumberIndex(scans), labelIndex(scans));
    return line === undefined ? undefined : new vscode.Location(doc.uri, new vscode.Position(line, 0));
  }
}

class DocumentLinkProvider implements vscode.DocumentLinkProvider {
  provideDocumentLinks(doc: vscode.TextDocument): vscode.DocumentLink[] {
    const scans = scansOf(doc);
    const lines = lineNumberIndex(scans);
    const labels = labelIndex(scans);
    const links: vscode.DocumentLink[] = [];
    scans.forEach((s, i) => {
      for (const r of s.refs) {
        if (resolveRef(r, lines, labels) === undefined) continue;
        const target = r.value ?? `@${r.label}`;
        const link = new vscode.DocumentLink(new vscode.Range(i, r.start, i, r.end),
          vscode.Uri.parse(`command:webext7.basic.revealLine?${encodeURIComponent(JSON.stringify([target]))}`));
        link.tooltip = typeof target === 'number' ? `行 ${target} へジャンプ` : `${target} へジャンプ`;
        links.push(link);
      }
    });
    return links;
  }
}

class DocumentSymbolProvider implements vscode.DocumentSymbolProvider {
  provideDocumentSymbols(doc: vscode.TextDocument): vscode.DocumentSymbol[] {
    const kinds = { comment: vscode.SymbolKind.String, label: vscode.SymbolKind.Key, subroutine: vscode.SymbolKind.Function };
    return outline(scansOf(doc)).map((o) => {
      const range = doc.lineAt(o.line).range;
      return new vscode.DocumentSymbol(o.name, o.detail, kinds[o.kind], range, range);
    });
  }
}

const COMPLETION_KIND = { statement: vscode.CompletionItemKind.Keyword, clause: vscode.CompletionItemKind.Keyword, function: vscode.CompletionItemKind.Function, operator: vscode.CompletionItemKind.Operator };

class CompletionProvider implements vscode.CompletionItemProvider {
  private readonly items = WORDS.map((w) => {
    const item = new vscode.CompletionItem(w.name, COMPLETION_KIND[w.kind]);
    item.detail = KIND_LABEL[w.kind];
    const body = wordBody(w);
    if (body) item.documentation = new vscode.MarkdownString(body);
    return item;
  });

  provideCompletionItems(doc: vscode.TextDocument, pos: vscode.Position): vscode.CompletionItem[] | undefined {
    const scan = scansOf(doc)[pos.line];
    if (!scan) return this.items;
    // 文字列・注釈・DATA の中では出さない (カーソルの直前の桁で判定する)
    const mask = protectedMask(scan);
    if (pos.character > 0 && mask[pos.character - 1]) return undefined;
    return this.items;
  }
}

class HoverProvider implements vscode.HoverProvider {
  provideHover(doc: vscode.TextDocument, pos: vscode.Position): vscode.Hover | undefined {
    const scan = scansOf(doc)[pos.line];
    if (scan && protectedMask(scan)[pos.character]) return undefined;
    const range = doc.getWordRangeAtPosition(pos, /[A-Za-z]+\$?/);
    if (!range) return undefined;
    const w = findWord(doc.getText(range));
    return w ? new vscode.Hover(new vscode.MarkdownString(hoverMarkdown(w)), range) : undefined;
  }
}

// ---------------------------------------------------------------------------
// 編集中の診断
// ---------------------------------------------------------------------------

function refreshLint(doc: vscode.TextDocument, collection: vscode.DiagnosticCollection): void {
  if (doc.languageId !== LANGUAGE_ID) return;
  collection.set(doc.uri, lint(scansOf(doc)).map((d) => {
    const diag = new vscode.Diagnostic(new vscode.Range(d.line, d.start, d.line, d.end), d.message,
      d.severity === 'error' ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning);
    diag.source = LANGUAGE_NAME;
    return diag;
  }));
}

export function registerLanguageFeatures(context: vscode.ExtensionContext): void {
  const lintCollection = vscode.languages.createDiagnosticCollection(LANGUAGE_ID);
  context.subscriptions.push(
    lintCollection,
    vscode.commands.registerCommand('webext7.basic.onEnter', onEnter),
    vscode.commands.registerCommand('webext7.basic.renumber', renumberCommand),
    vscode.commands.registerCommand('webext7.basic.addLineNumbers', addLineNumbersCommand),
    vscode.commands.registerCommand('webext7.basic.uppercase', uppercaseCommand),
    vscode.commands.registerCommand('webext7.basic.revealLine', revealLine),
    vscode.languages.registerDefinitionProvider(SELECTOR, new DefinitionProvider()),
    vscode.languages.registerDocumentLinkProvider(SELECTOR, new DocumentLinkProvider()),
    vscode.languages.registerDocumentSymbolProvider(SELECTOR, new DocumentSymbolProvider()),
    vscode.languages.registerCompletionItemProvider(SELECTOR, new CompletionProvider()),
    vscode.languages.registerHoverProvider(SELECTOR, new HoverProvider()),
    vscode.workspace.onDidOpenTextDocument((doc) => refreshLint(doc, lintCollection)),
    vscode.workspace.onDidChangeTextDocument((e) => { refreshLint(e.document, lintCollection); void onTypeUppercase(e); }),
    vscode.workspace.onDidCloseTextDocument((doc) => lintCollection.delete(doc.uri)),
  );
  for (const doc of vscode.workspace.textDocuments) refreshLint(doc, lintCollection);
}
