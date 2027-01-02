// SPDX-License-Identifier: MIT
// Copyright (c) 2026 7032 / Naomitsu Tsugiiwa
// =============================================================================
// basic.js — BASIC の道具 (.bas の編集・コンパイル・デバッグ) の読み込み
//
//   道具は別のファイル dist/basic.cjs に束ねてあり (元は basic/)、ここから読んで
//   activateBasic(context, api) を呼ぶ。渡すのは、ほかの拡張に出しているのと同じ公開 API の V1 だけ。
//   道具が読めない・起動に失敗したときも、パネルと API はそのまま使えるようにする。
// =============================================================================

import { createRequire } from 'node:module';
import { join } from 'node:path';
import * as vscode from 'vscode';

/**
 * @param {vscode.ExtensionContext} context
 * @param {import('../../webext7-api').WebExt7ApiV1} api
 * @param {(line: string) => void} log
 */
export function activateBasicTools(context, api, log) {
    const file = join(context.extensionUri.fsPath, 'dist', 'basic.cjs');
    try {
        createRequire(file)(file).activateBasic(context, api);
    } catch (e) {
        log(`BASIC の編集・実行の機能を起動できません: ${e.stack || e.message}`);
        void vscode.window.showErrorMessage(`WebExt7: BASIC の編集・実行の機能を起動できません (${e.message})。パネルはそのまま使えます。`);
    }
}
