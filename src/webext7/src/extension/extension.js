// SPDX-License-Identifier: MIT
// Copyright (c) 2026 7032 / Naomitsu Tsugiiwa
// =============================================================================
// extension.js — WebExt7 (7032.webext7) の入口
//
//   activate は公開 API の入口 (WebExt7Exports) を返す。他の拡張は
//   vscode.extensions.getExtension('7032.webext7') → activate() → getApi(1) で受け取る。
//   コマンドは webext7. で始める。webext7.basic. のコマンドは BASIC の道具 (basic.js) が登録する。
// =============================================================================

import * as vscode from 'vscode';
import { Controller } from './controller.js';
import { createExports } from './api.js';
import { activateBasicTools } from './basic.js';

let controller = null;

/** @param {vscode.ExtensionContext} context */
export function activate(context) {
    controller = new Controller(context);
    const c = controller;
    const reg = (id, fn) => context.subscriptions.push(vscode.commands.registerCommand(id, fn));
    reg('webext7.openPanel', () => c.openPanel({ preserveFocus: false }));
    reg('webext7.reset', () => c.reset());
    reg('webext7.selectMachine', () => c.commandSetMachine());
    reg('webext7.pickRomFolder', () => c.commandPickRomFolder());
    reg('webext7.clearRomFiles', () => c.commandClearRomFiles());
    reg('webext7.mountTape', () => c.commandMountTape());
    reg('webext7.mountDisk', () => c.commandMountDisk());
    reg('webext7.newDisk', () => c.commandNewDisk());
    reg('webext7.saveDisk', () => c.commandSaveDisk());
    reg('webext7.ejectDisk', () => c.commandEjectDisk());
    reg('webext7.saveTapeT77', () => c.commandSaveTape('t77'));
    reg('webext7.saveTapeWav', () => c.commandSaveTape('wav'));
    reg('webext7.sendWav', () => c.commandSendWav());
    const exports = createExports(c);
    activateBasicTools(context, exports.getApi(1), (line) => c.output.appendLine(line));
    return exports;
}

export function deactivate() {
    if (controller && controller.panel) controller.panel.dispose();
    controller = null;
}
