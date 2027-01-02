// SPDX-License-Identifier: MIT
// Copyright (c) 2026 7032 / Naomitsu Tsugiiwa
// =============================================================================
// controller.js — 拡張本体: パネル (Webview) と機種・ROM の設定、API の中身
//
//   - パネルは一つだけ (エミュレータは一台)
//   - 機種と起動モードは設定 webext7.machine / webext7.bootMode (ユーザー／ワークスペース)
//   - 自分の ROM は machine スコープの設定に URI だけを保存する
//     (webext7.roms.folder / webext7.roms.files / webext7.roms.source)。
//     ROM のバイト列はどこにも保存せず、電源を入れるたびに読み直す
//   - 同梱互換 ROM は拡張の assets/altroms/ にある (WebM7 の公開イメージと同じ置き場所)
//   - ディスク (ドライブ 0 / 1) の中身はここが持つ。BASIC などが書き込んだ分は Webview から戻ってくる。
//     元のファイルへは勝手に書かず、「保存…」で場所を選んで書く
//   - Webview とのメッセージは webview/bridge.js の冒頭の表
// =============================================================================

import * as vscode from 'vscode';
import {
    MACHINES, MACHINE_LABELS, SLOT_LABELS, BUILTIN_FILES,
    builtinFileFor, isAVMachine, matchFolder, normalizeBootMode, normalizeMachine, resolveSlots,
} from '../roms.js';

const CFG = 'webext7';
const DISK_FILTERS = { 'ディスクイメージ': ['d77', 'D77', '2d', '2D', '2dd', '2DD', 'hfe', 'HFE'], 'すべてのファイル': ['*'] };
const ROM_FILTERS = { 'ROM': ['rom', 'ROM', 'bin', 'BIN'] };

function toBase64(bytes) {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
}

function fromBase64(s) {
    return new Uint8Array(Buffer.from(s, 'base64'));
}

function nonce() {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let s = '';
    for (let i = 0; i < 32; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
    return s;
}

export class Controller {
    /** @param {vscode.ExtensionContext} context */
    constructor(context) {
        this.context = context;
        this.output = vscode.window.createOutputChannel('WebExt7');
        this._configEmitter = new vscode.EventEmitter();
        this._stateEmitter = new vscode.EventEmitter();
        this._endEmitter = new vscode.EventEmitter();
        this.onDidChangeConfig = this._configEmitter.event;
        this.onDidChangeState = this._stateEmitter.event;
        this.onDidEnd = this._endEmitter.event;
        this._breakEmitter = new vscode.EventEmitter();
        this._haltEmitter = new vscode.EventEmitter();
        this.onBreakpointHit = this._breakEmitter.event;
        this.onHalt = this._haltEmitter.event;
        context.subscriptions.push(this.output, this._configEmitter, this._stateEmitter, this._endEmitter, this._breakEmitter, this._haltEmitter);
        this._halted = false;       // デバッガで止まっているか (Webview の dbgHalted / dbgResumed で更新)

        const c = vscode.workspace.getConfiguration(CFG);
        this.machine = normalizeMachine(c.get('machine'));
        this.bootMode = normalizeBootMode(c.get('bootMode'));
        this.panel = null;
        this._ready = null;         // パネルの読み込み完了の Promise
        this._powered = false;      // パネルに init を送ったか
        this._state = { state: 'off', message: '', time: Date.now() };
        this._seq = 0;
        this._replies = new Map();  // replyTo → { resolve, reject }
        this._requests = new Map(); // requestId → { requester, settle }
        this._disks = [null, null];   // ドライブ → { name, uri, bytes, index, modified } (uri は無ければ null)
        this._builtin = new Set();
        this._userProbe = new Map();  // 欄 → 読んだ結果
        this._config = this._resolve();
        void this._refresh();

        context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => {
            if (!e.affectsConfiguration(CFG)) return;
            const cc = vscode.workspace.getConfiguration(CFG);
            const m = normalizeMachine(cc.get('machine'));
            const b = normalizeBootMode(cc.get('bootMode'));
            const changed = m !== this.machine || b !== this.bootMode;
            this.machine = m;
            this.bootMode = b;
            void this._refresh().then(() => { if (changed && this._powered) void this._powerOn(); });
        }));
    }

    // ---------------------------------------------------------------------
    // 設定と ROM
    // ---------------------------------------------------------------------

    _romSettings() {
        const c = vscode.workspace.getConfiguration(CFG);
        return {
            folder: c.get('roms.folder') || '',
            files: { ...(c.get('roms.files') || {}) },
            sources: { ...(c.get('roms.source') || {}) },
        };
    }

    async _updateRomSettings(mut) {
        const s = this._romSettings();
        mut(s);
        const c = vscode.workspace.getConfiguration(CFG);
        const G = vscode.ConfigurationTarget.Global;   // machine スコープはユーザーの設定にだけ書ける
        await c.update('roms.folder', s.folder || undefined, G);
        await c.update('roms.files', Object.keys(s.files).length ? s.files : undefined, G);
        await c.update('roms.source', Object.keys(s.sources).length ? s.sources : undefined, G);
        await this._refresh();
    }

    async _scanBuiltin() {
        if (this._builtin.size) return;
        const dir = vscode.Uri.joinPath(this.context.extensionUri, 'assets', 'altroms');
        try {
            for (const [name] of await vscode.workspace.fs.readDirectory(dir)) {
                if (BUILTIN_FILES.includes(name.toLowerCase())) this._builtin.add(name.toLowerCase());
            }
        } catch (e) {
            this.output.appendLine(`同梱互換 ROM のフォルダを読めません: ${e.message}`);
        }
    }

    /** 自分の ROM を指定した欄のファイルを読み直す */
    async _probeUserFiles() {
        const { files, sources } = this._romSettings();
        this._userProbe.clear();
        for (const [slot, uri] of Object.entries(files)) {
            if (sources[slot] !== 'user' || typeof uri !== 'string') continue;
            try {
                const bytes = await vscode.workspace.fs.readFile(vscode.Uri.parse(uri));
                this._userProbe.set(slot, { ok: true, size: bytes.length, bytes });
            } catch (e) {
                const notFound = e instanceof vscode.FileSystemError && e.code === 'FileNotFound';
                this._userProbe.set(slot, notFound ? { ok: false, reason: 'notFound' } : { ok: false, reason: 'unreadable', message: `ファイルを読めません (${e.message})` });
                if (notFound) this.output.appendLine(`${SLOT_LABELS[slot]}: 指定した ROM ファイルが見つかりません (${uri})`);
            }
        }
    }

    _resolve(machine = this.machine) {
        const { files, sources } = this._romSettings();
        return resolveSlots({
            machine, bootMode: this.bootMode, sources, files,
            probeUser: (slot) => this._userProbe.get(slot) || { ok: false, reason: 'notFound' },
            hasBuiltin: (slot) => this._builtin.has(builtinFileFor(slot, machine)),
            hasDisk: !!this._disks[0],
        });
    }

    async _refresh() {
        await this._scanBuiltin();
        await this._probeUserFiles();
        this._config = this._resolve();
        this._configEmitter.fire(this.getConfig());
        if (this.panel) void this.panel.webview.postMessage({ type: 'romUi', ui: this._ui() });
    }

    getConfig() {
        const r = this._config;
        return { machine: this.machine, bootMode: this.bootMode, roms: r.roms, romSetLabel: r.romSetLabel, bootable: r.bootable };
    }

    _ui() {
        const running = this._state.state === 'load' || this._state.state === 'run';
        return {
            config: this.getConfig(),
            folder: this._romSettings().folder,
            machines: MACHINES.map((id) => ({ id, label: MACHINE_LABELS[id], bootable: this._resolve(id).bootable })),
            fmCard: !!vscode.workspace.getConfiguration(CFG).get('fmCard'),
            fmCardBuiltin: isAVMachine(this.machine),
            joystick: this.context.globalState.get('joystick'),
            prefs: this.context.globalState.get('prefs'),
            note: running ? 'ROM の指定の変更は次の電源投入から効きます' : '',
        };
    }

    /** 電源を入れる (ROM を読み直して init を送る)。起動できなければ false */
    async _powerOn(run) {
        try { await this._ensurePanel(); } catch (e) { return false; }   // 準備の途中で閉じられた (状態は _onDisposed が知らせた)
        await this._syncDisks();
        await this._reloadDisks();
        await this._refresh();
        const r = this._config;
        if (!r.bootable) {
            this._setState({ state: 'error', message: `ROM が揃っていません (${r.blocking.join(', ')})`, requestId: run && run.requestId });
            return false;
        }
        const roms = {};
        for (const [slot, from] of Object.entries(r.feed)) {
            if (from === 'user') roms[slot] = toBase64(this._userProbe.get(slot).bytes);
            else roms[slot] = toBase64(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(this.context.extensionUri, 'assets', 'altroms', builtinFileFor(slot, this.machine))));
        }
        if (!this.panel) return false;   // ROM を読んでいる間に閉じられた
        this._powered = true;
        this.output.appendLine(`電源を入れます: ${MACHINE_LABELS[this.machine]} (${this.bootMode === 'dos' ? 'DOS' : 'BASIC'}) / ${r.romSetLabel}`);
        this._halted = false;
        await this.panel.webview.postMessage({ type: 'init', machine: this.machine, bootMode: this.bootMode, roms, disks: this._disks.map((d) => d && { name: d.name, data: toBase64(d.bytes), index: d.index }), ui: this._ui(), run });
        return true;
    }

    // ---------------------------------------------------------------------
    // パネル
    // ---------------------------------------------------------------------

    get isPanelOpen() {
        return !!this.panel;
    }

    async openPanel(options = {}) {
        const fresh = !this.panel;
        await this._ensurePanel(options);
        if (!fresh) this.panel.reveal(options.viewColumn ?? vscode.ViewColumn.Beside, options.preserveFocus ?? true);
        if (!this._powered) await this._powerOn();
    }

    async _ensurePanel(options = {}) {
        if (this.panel) return this._ready;
        const dist = vscode.Uri.joinPath(this.context.extensionUri, 'dist');
        const panel = vscode.window.createWebviewPanel('webext7.panel', 'WebExt7', {
            viewColumn: options.viewColumn ?? vscode.ViewColumn.Beside,
            preserveFocus: options.preserveFocus ?? true,
        }, {
            enableScripts: true,
            // 隠れても中身 (エミュレータの状態) を捨てない。描画の合図が来ないので、隠れている間は時間が進まない
            retainContextWhenHidden: true,
            localResourceRoots: [dist],
        });
        this.panel = panel;
        this._powered = false;
        let readyResolve;
        this._ready = new Promise((res, rej) => { readyResolve = res; this._readyReject = rej; });
        this._ready.catch(() => {});   // 待っている呼び出しが無いときに、処理されない拒否にしない
        panel.webview.onDidReceiveMessage((m) => this._onMessage(m, readyResolve), null, this.context.subscriptions);
        panel.onDidDispose(() => this._onDisposed(), null, this.context.subscriptions);
        panel.webview.html = this._html(panel.webview);
        return this._ready;
    }

    _onDisposed() {
        this.panel = null;
        this._powered = false;
        this._halted = false;
        this._readyReject(new Error('パネルが閉じられました'));   // 準備が終わった後なら何も起きない
        for (const [id] of this._requests) this._end('panelClosed', id);
        for (const [, r] of this._replies) r.reject(new Error('パネルが閉じられました'));
        this._replies.clear();
        this._setState({ state: 'off', message: 'パネルが閉じられました' });
        this._disks.forEach((d, i) => { if (d && d.modified) void this._warnUnsaved(i); });
    }

    /** パネルを閉じたときの知らせ (受け取ったディスクの中身は持ち続ける) */
    async _warnUnsaved(drive) {
        const pick = await vscode.window.showWarningMessage(`WebExt7: ドライブ ${drive} の「${this._disks[drive].name}」に、ファイルへ保存していない書き込みがあります。VS Code を閉じると消えます。`, '保存…');
        if (pick === '保存…') await this.commandSaveDisk(drive);
    }

    // ---------------------------------------------------------------------
    // 状態と終了
    // ---------------------------------------------------------------------

    getState() {
        return this._state;
    }

    _setState({ state, message = '', requestId }) {
        const req = requestId !== undefined ? this._requests.get(requestId) : undefined;
        const ev = { state, message, time: Date.now() };
        if (requestId !== undefined) ev.requestId = requestId;
        if (req && req.requester) ev.requester = req.requester;
        this._state = Object.freeze(ev);
        this.output.appendLine(`状態: ${state}${message ? ` (${message})` : ''}${requestId ? ` [${requestId}]` : ''}`);
        this._stateEmitter.fire(this._state);
        if (req && (state === 'run' || state === 'error')) req.settle(this._state);
        if (req && state === 'error') this._requests.delete(requestId);
        if (state === 'error' && !req) void vscode.window.showErrorMessage(`WebExt7: ${message}`);
        if (state === 'error' && req) this.output.show(true);
    }

    _end(reason, requestId) {
        const ev = { reason, time: Date.now() };
        if (requestId !== undefined) ev.requestId = requestId;
        const req = requestId !== undefined ? this._requests.get(requestId) : undefined;
        this._requests.delete(requestId);
        this._endEmitter.fire(Object.freeze(ev));
        if (req) req.settle(Object.freeze(ev));
    }

    // ---------------------------------------------------------------------
    // 実行
    // ---------------------------------------------------------------------

    async reset(options = {}) {
        const changed = (options.machine && normalizeMachine(options.machine) !== this.machine)
            || (options.bootMode && normalizeBootMode(options.bootMode) !== this.bootMode);
        if (options.machine) this.machine = normalizeMachine(options.machine);
        if (options.bootMode) this.bootMode = normalizeBootMode(options.bootMode);
        await this._ensurePanel();
        if (changed || !this._powered) { await this._powerOn(); return; }
        await this._syncDisks();
        for (const drive of await this._reloadDisks()) await this._sendDisk(drive, this._disks[drive]);
        await this.panel.webview.postMessage({ type: 'reset', ejectTape: options.ejectTape !== false });
    }

    async _ensurePowered() {
        await this._ensurePanel();
        if (!this._powered && !(await this._powerOn())) throw new Error(this._state.message);
    }

    async mountTape(t77, options = {}) {
        await this._ensurePowered();
        await this.panel.webview.postMessage({ type: 'mountTape', t77: toBase64(t77), name: options.name || '' });
    }

    // ---------------------------------------------------------------------
    // ディスク
    // ---------------------------------------------------------------------

    /** Webview がまだ返していない書き込みを受け取る */
    async _syncDisks() {
        if (!this.panel || !this._powered || !this._disks.some(Boolean)) return;
        await this._ask({ type: 'syncDisks' }).catch(() => {});   // 途中でパネルが閉じられた
    }

    /**
     * 書き換えていないディスクのファイルを読み直す (外で作り直したイメージを、リセットだけで使えるように)。
     * 読めなければ今の中身のまま使う。
     * @returns {Promise<number[]>} 中身が変わったドライブ
     */
    async _reloadDisks() {
        const changed = [];
        for (const [drive, d] of this._disks.entries()) {
            if (!d || d.modified || !d.uri) continue;
            try {
                const bytes = await vscode.workspace.fs.readFile(d.uri);
                if (Buffer.compare(bytes, d.bytes) === 0) continue;
                d.bytes = bytes;
                changed.push(drive);
            } catch (e) {
                this.output.appendLine(`ドライブ ${drive}: ${d.name} を読み直せないので、前に読んだ中身のまま使います (${e.message})`);
            }
        }
        return changed;
    }

    _sendDisk(drive, d) {
        return this._ask({ type: 'mountDisk', drive, name: d.name, index: d.index, ...(d.blank ? { blank: d.blank } : { data: toBase64(d.bytes) }) });
    }

    /** ドライブに入れる (リセットはしない)。blank は新しいディスクの種類 */
    async mountDisk(drive, { name, uri = null, bytes, blank }) {
        await this._ensurePowered();
        const r = await this._sendDisk(drive, { name, index: 0, bytes, blank });
        this._disks[drive] = { name, uri, bytes: blank ? fromBase64(r.data) : bytes, index: r.index, modified: false };
        this.output.appendLine(`ドライブ ${drive}: ${name} を入れました`);
        await this._refresh();
    }

    async _askDrive(drive, placeHolder) {
        if (drive === 0 || drive === 1) return drive;
        const pick = await vscode.window.showQuickPick([0, 1].map((n) => ({ label: `ドライブ ${n}`, description: this._disks[n] ? this._disks[n].name : '空', drive: n })), { placeHolder });
        return pick ? pick.drive : null;
    }

    /** 保存していない書き込みがあれば、捨ててよいかを尋ねる */
    async _mayDiscardDisk(drive) {
        await this._syncDisks();
        const d = this._disks[drive];
        if (!d || !d.modified) return true;
        const pick = await vscode.window.showWarningMessage(`ドライブ ${drive} の「${d.name}」に、ファイルへ保存していない書き込みがあります。`, { modal: true }, '保存…', '保存しないで続ける');
        if (pick === '保存しないで続ける') return true;
        return pick === '保存…' ? this.commandSaveDisk(drive) : false;
    }

    async commandMountDisk(driveArg) {
        const drive = await this._askDrive(driveArg, 'ディスクを入れるドライブ');
        if (drive === null) return;
        const uris = await vscode.window.showOpenDialog({ canSelectFiles: true, filters: DISK_FILTERS, title: `ドライブ ${drive} にディスクを入れる` });
        if (!uris || !uris[0] || !(await this._mayDiscardDisk(drive))) return;
        const name = uris[0].path.split('/').pop();
        try {
            await this.mountDisk(drive, { name, uri: uris[0], bytes: await vscode.workspace.fs.readFile(uris[0]) });
        } catch (e) {
            void vscode.window.showErrorMessage(`WebExt7: ${name}: ${e.message}`);
        }
    }

    async commandNewDisk(driveArg) {
        const drive = await this._askDrive(driveArg, '新しいディスクを入れるドライブ');
        if (drive === null) return;
        const pick = await vscode.window.showQuickPick([{ label: '2D', description: '320KB' }, { label: '2DD', description: '640KB' }], { placeHolder: '新しいディスクの種類' });
        if (!pick || !(await this._mayDiscardDisk(drive))) return;
        try {
            await this.mountDisk(drive, { name: `新しいディスク ${pick.label}`, blank: pick.label });
        } catch (e) {
            void vscode.window.showErrorMessage(`WebExt7: ${e.message}`);
        }
    }

    async commandEjectDisk(driveArg) {
        const drive = await this._askDrive(driveArg, '取り出すドライブ');
        if (drive === null || !(await this._mayDiscardDisk(drive))) return;
        this._disks[drive] = null;
        if (this.panel) await this.panel.webview.postMessage({ type: 'ejectDisk', drive });
        await this._refresh();
    }

    /** D77 で保存する。@returns {Promise<boolean>} 保存したか */
    async commandSaveDisk(driveArg) {
        const drive = await this._askDrive(driveArg, '保存するドライブ');
        if (drive === null) return false;
        await this._syncDisks();
        const d = this._disks[drive];
        if (!d) { void vscode.window.showErrorMessage(`WebExt7: ドライブ ${drive} は空です`); return false; }
        const file = `${d.name.replace(/\.[^.]*$/, '')}.d77`;
        const target = await vscode.window.showSaveDialog({ filters: { 'D77 ディスクイメージ': ['d77'] }, saveLabel: 'D77 で保存', ...(d.uri ? { defaultUri: vscode.Uri.joinPath(d.uri, '..', file) } : {}) });
        if (!target) return false;
        const saved = d.bytes;
        let bytes;
        try {
            // 2D のベタや HFE も、書き込みが無くても D77 にして保存する
            bytes = d.modified || /\.d77$/i.test(d.name) || !d.uri ? saved : fromBase64(await this._ask({ type: 'exportDisk', drive }));
            await vscode.workspace.fs.writeFile(target, bytes);
        } catch (e) {
            void vscode.window.showErrorMessage(`WebExt7: 保存できませんでした (${e.message})`);
            return false;
        }
        // 中身を取り出した後に新しい書き込みが来ていれば、そちらを残し、保存していない印も残す
        if (d.bytes === saved) { d.bytes = bytes; d.modified = false; }
        d.uri = target;
        d.name = target.path.split('/').pop();
        if (this.panel) await this.panel.webview.postMessage({ type: 'diskName', drive, name: d.name });
        void vscode.window.showInformationMessage(`WebExt7: ${d.name} に保存しました`);
        return true;
    }

    async enterText(text) {
        await this._ensurePowered();
        await this.panel.webview.postMessage({ type: 'enterText', text: String(text) });
    }

    runTape(request) {
        return this._startRequest(request, (id) => ({
            requestId: id, t77: toBase64(request.t77), name: request.name || '',
            startupText: String(request.startupText), waitFor: request.waitFor === 'none' ? 'none' : 'basicReady',
        }));
    }

    /** runTape と debug.start の共通: 前の要求を置き換えて Webview へ run を送る (要れば電源を入れる) */
    _startRequest(request, makeRun) {
        const id = `run-${Date.now().toString(36)}-${++this._seq}`;
        let settle;
        const settled = new Promise((res) => {
            let done = false;
            settle = (ev) => { if (!done) { done = true; res(ev); } };
        });
        this._requests.set(id, { requester: request.requester, settle });
        void (async () => {
            try {
                const run = makeRun(id);
                const m = request.machine ? normalizeMachine(request.machine) : this.machine;
                await this._ensurePanel();
                if (!this.panel.visible) this.panel.reveal(undefined, true);   // 隠れていると時間が進まない
                if (m !== this.machine || !this._powered) {
                    this.machine = m;
                    if (!(await this._powerOn(run))) {
                        this._requests.delete(id);
                        void this.panel?.webview.postMessage({ type: 'romUi', ui: this._ui() });
                    }
                    return;
                }
                await this.panel.webview.postMessage({ type: 'run', ...run });
            } catch (e) {
                if (!this._requests.has(id)) return;   // パネルが閉じられて、もう終わっている
                this._setState({ state: 'error', message: `実行できませんでした (${e.message})`, requestId: id });
                this._requests.delete(id);
            }
        })();
        return Object.freeze({ id, settled });
    }

    // ---------------------------------------------------------------------
    // 画面・テープ・WAV (Webview への問い合わせ)
    // ---------------------------------------------------------------------

    _ask(msg) {
        const replyTo = `q-${++this._seq}`;
        return new Promise((resolve, reject) => {
            this._replies.set(replyTo, { resolve, reject });
            void this.panel.webview.postMessage({ ...msg, replyTo });
        });
    }

    async captureScreen(kind) {
        await this._ensurePowered();
        const d = await this._ask({ type: 'capture', kind: kind === 'image' || kind === 'colors' ? kind : 'text' });
        if (d.kind === 'image') return Object.freeze({ kind: 'image', png: fromBase64(d.png), width: d.width, height: d.height });
        if (d.kind === 'colors') return Object.freeze({ kind: 'colors', colors: fromBase64(d.colors), width: d.width, height: d.height });
        return Object.freeze({ kind: 'text', lines: Object.freeze(d.lines), width: d.width, height: d.height });
    }

    async exportTape(format) {
        await this._ensurePowered();
        return fromBase64(await this._ask({ type: 'exportTape', format: format === 'wav' ? 'wav' : 't77' }));
    }

    async sendWav(wav, options = {}) {
        await this._ensurePanel();
        this.panel.reveal(undefined, true);
        const countdown = options.countdown ?? vscode.workspace.getConfiguration(CFG).get('sendWav.countdown', 5);
        return this._ask({ type: 'playWav', wav: toBase64(wav), countdown });
    }

    // ---------------------------------------------------------------------
    // debug 能力 (webview/debug.js の冒頭の表)
    // ---------------------------------------------------------------------

    get isHalted() {
        return this._halted;
    }

    /** リセット → Ready → イメージの書き込み → ブレークポイント → 実行アドレスから実行 */
    debugStart(request) {
        return this._startRequest(request, (id) => ({
            kind: 'debug', requestId: id, image: toBase64(request.image),
            breakAt: [...(request.breakAt || [])].map((a) => Number(a) & 0xFFFF), stopOnEntry: !!request.stopOnEntry,
        }));
    }

    async _dbg(msg) {
        if (!this.panel) throw new Error('パネルが開いていません');   // デバッグの相手がもう無い。開き直さない
        await this._ensurePowered();
        return this._ask(msg);
    }

    async debugLoadBinary(bytes, org) {
        return this._dbg({ type: 'dbgLoadBinary', bytes: toBase64(bytes), org: Number(org) & 0xFFFF });
    }

    async debugLoadLoadM(bytes) {
        const d = await this._dbg({ type: 'dbgLoadM', bytes: toBase64(bytes) });
        return Object.freeze({ entry: d.entry, blocks: Object.freeze(d.blocks.map((b) => Object.freeze(b))) });
    }

    async debugSetPC(addr) {
        await this.debugSetRegisters({ pc: addr });
    }

    async debugRun() {
        await this._dbg({ type: 'dbgRun' });
    }

    async debugHalt() {
        await this._dbg({ type: 'dbgHalt' });
    }

    async debugReadMemory(addr, length) {
        return fromBase64(await this._dbg({ type: 'dbgRead', addr: Number(addr) & 0xFFFF, length: Math.max(0, Number(length) | 0) }));
    }

    async debugWriteMemory(addr, bytes) {
        await this._dbg({ type: 'dbgWrite', addr: Number(addr) & 0xFFFF, bytes: toBase64(bytes) });
    }

    async debugSetBreakpoints(addrs) {
        await this._dbg({ type: 'dbgSetBreakpoints', addrs: [...addrs].map((a) => Number(a) & 0xFFFF) });
    }

    async debugGetRegisters() {
        return Object.freeze(await this._dbg({ type: 'dbgRegs' }));
    }

    async debugSetRegisters(regs) {
        await this._dbg({ type: 'dbgSetRegs', regs: { ...regs } });
    }

    async debugStepInstruction(count = 1) {
        return Object.freeze(await this._dbg({ type: 'dbgStep', count }));
    }

    _onHalted(m) {
        this._halted = true;
        const pc = Number(m.pc) & 0xFFFF;
        this.output.appendLine(`停止: $${pc.toString(16).toUpperCase().padStart(4, '0')} (${m.reason})`);
        if (m.reason === 'breakpoint') this._breakEmitter.fire(Object.freeze({ pc }));
        this._haltEmitter.fire(Object.freeze({ pc, reason: String(m.reason) }));
    }

    // ---------------------------------------------------------------------
    // Webview からのメッセージ
    // ---------------------------------------------------------------------

    _onMessage(m, readyResolve) {
        if (!m || typeof m !== 'object') return;
        switch (m.type) {
            case 'ready': readyResolve(); break;
            case 'state': this._setState(m); break;
            case 'end': this._end(m.reason, m.requestId); break;
            case 'dbgHalted': this._onHalted(m); break;
            case 'dbgResumed': this._halted = false; break;
            case 'result': {
                const r = this._replies.get(m.replyTo);
                if (!r) break;
                this._replies.delete(m.replyTo);
                if (m.ok) r.resolve(m.data); else r.reject(new Error(m.error || '失敗しました'));
                break;
            }
            case 'power': void this._powerOn(); break;
            case 'setMachine': void this.commandSetMachine(m.machine); break;
            case 'setBootMode': void this._setSetting('bootMode', normalizeBootMode(m.bootMode)); break;
            case 'pickRomFile': void this.commandPickRomFile(m.slot); break;
            case 'pickRomFolder': void this.commandPickRomFolder(); break;
            case 'setRomSource': void this._updateRomSettings((s) => { if (m.source === 'user') s.sources[m.slot] = 'user'; else delete s.sources[m.slot]; }); break;
            case 'clearRomFiles': void this.commandClearRomFiles(); break;
            case 'pickTape': void this.commandMountTape(); break;
            case 'reset': void this.reset().catch((e) => this.output.appendLine(`リセットできませんでした (${e.message})`)); break;
            case 'setFmCard': void this._setSetting('fmCard', !!m.on); break;
            case 'setJoystick': void this.context.globalState.update('joystick', m.pads); break;
            case 'setPrefs': void this.context.globalState.update('prefs', m.prefs); break;
            case 'clearRecording': void this.commandClearRecording(); break;
            case 'pickDisk': void this.commandMountDisk(m.drive); break;
            case 'newDisk': void this.commandNewDisk(m.drive); break;
            case 'saveDisk': void this.commandSaveDisk(m.drive); break;
            case 'ejectDisk': void this.commandEjectDisk(m.drive); break;
            case 'diskSelected': if (this._disks[m.drive]) this._disks[m.drive].index = m.index; break;
            case 'diskWritten': {
                const d = this._disks[m.drive];
                if (d) { d.bytes = fromBase64(m.data); d.modified = true; }
                break;
            }
            case 'saveTape': void this.commandSaveTape(m.format); break;
            case 'pickWavToSend': void this.commandSendWav(); break;
            default: break;
        }
    }

    /** 設定を書く。ワークスペースに値があればワークスペースに、無ければユーザーに */
    async _setSetting(key, value) {
        const c = vscode.workspace.getConfiguration(CFG);
        const i = c.inspect(key);
        const target = i && i.workspaceValue !== undefined ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
        await c.update(key, value, target);
    }

    // ---------------------------------------------------------------------
    // コマンド (パレットとパネルのボタン)
    // ---------------------------------------------------------------------

    async commandSetMachine(machine) {
        if (!machine) {
            const pick = await vscode.window.showQuickPick(MACHINES.map((id) => ({ label: MACHINE_LABELS[id], id, picked: id === this.machine })), { placeHolder: '機種を選ぶ' });
            if (!pick) return;
            machine = pick.id;
        }
        machine = normalizeMachine(machine);
        if (machine === this.machine) return;
        if (this._state.state === 'load' || this._state.state === 'run') {
            const ok = await vscode.window.showWarningMessage('機種を切り替えるとリセットします。よろしいですか？', { modal: true }, '切り替える');
            if (ok !== '切り替える') return;
        }
        this.machine = machine;
        await this._setSetting('machine', machine);
        if (this.panel) await this._powerOn();
        else await this._refresh();
    }

    async commandPickRomFile(slot) {
        if (!SLOT_LABELS[slot]) return;
        const uris = await vscode.window.showOpenDialog({ canSelectFiles: true, canSelectMany: false, filters: ROM_FILTERS, title: `${SLOT_LABELS[slot]} を選ぶ` });
        if (!uris || !uris[0]) return;
        await this._updateRomSettings((s) => { s.files[slot] = uris[0].toString(); s.sources[slot] = 'user'; });
        const st = this._config.roms.find((r) => r.slot === slot);
        if (st && st.status === 'error') void vscode.window.showErrorMessage(`WebExt7: ${SLOT_LABELS[slot]}: ${st.message}`);
    }

    async commandPickRomFolder() {
        const uris = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false, title: 'ROM のフォルダを選ぶ' });
        if (!uris || !uris[0]) return;
        const dir = uris[0];
        const names = (await vscode.workspace.fs.readDirectory(dir)).filter(([, t]) => t === vscode.FileType.File).map(([n]) => n);
        const hits = matchFolder(names);
        await this._updateRomSettings((s) => {
            s.folder = dir.toString();
            for (const [slot, name] of Object.entries(hits)) {
                s.files[slot] = vscode.Uri.joinPath(dir, name).toString();
                s.sources[slot] = 'user';
            }
        });
        const n = Object.keys(hits).length;
        void vscode.window.showInformationMessage(`WebExt7: フォルダの中に ROM が ${n} 本見つかりました${n ? `（${Object.keys(hits).map((k) => SLOT_LABELS[k]).join(', ')}）` : ''}`);
    }

    async commandClearRomFiles() {
        await this._updateRomSettings((s) => { s.folder = ''; s.files = {}; s.sources = {}; });
    }

    async commandMountTape() {
        const uris = await vscode.window.showOpenDialog({ canSelectFiles: true, filters: { 'T77 テープイメージ': ['t77', 'T77'] }, title: 'テープを装着する' });
        if (!uris || !uris[0]) return;
        const bytes = await vscode.workspace.fs.readFile(uris[0]);
        await this.mountTape(bytes, { name: uris[0].path.split('/').pop() });
        this.output.appendLine(`テープの装着を要求しました: ${uris[0].toString(true)}`);
    }

    async commandSaveTape(format) {
        const f = format === 'wav' ? 'wav' : 't77';
        let bytes;
        try {
            bytes = await this.exportTape(f);
        } catch (e) {
            void vscode.window.showErrorMessage(`WebExt7: ${e.message}`);
            return;
        }
        const target = await vscode.window.showSaveDialog({ filters: f === 'wav' ? { 'WAV (カセット音声)': ['wav'] } : { 'T77 テープイメージ': ['t77'] }, saveLabel: `${f.toUpperCase()} で保存` });
        if (!target) return;
        await vscode.workspace.fs.writeFile(target, bytes);
        void vscode.window.showInformationMessage(`WebExt7: ${f.toUpperCase()} を保存しました (${bytes.length} バイト)`);
    }

    /** 仮想 CMT に書かれたものを消す (戻せないので確かめる) */
    async commandClearRecording() {
        const pick = await vscode.window.showWarningMessage('BASIC などからテープに書いたものを消します。元に戻せません。', { modal: true }, '消す');
        if (pick === '消す' && this.panel) await this.panel.webview.postMessage({ type: 'clearRecording' });
    }

    async commandSendWav() {
        const uris = await vscode.window.showOpenDialog({ canSelectFiles: true, filters: { 'WAV (カセット音声)': ['wav', 'WAV'] }, title: '送出する WAV を選ぶ' });
        if (!uris || !uris[0]) return;
        const r = await this.sendWav(await vscode.workspace.fs.readFile(uris[0])).catch((e) => { void vscode.window.showErrorMessage(`WebExt7: ${e.message}`); return null; });
        if (r) this.output.appendLine(`WAV の送出: ${r === 'finished' ? '終わりました' : '止めました'}`);
    }

    // ---------------------------------------------------------------------
    // HTML
    // ---------------------------------------------------------------------

    _html(w) {
        const script = w.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview.js'));
        const n = nonce();
        const csp = [
            "default-src 'none'",
            `img-src ${w.cspSource} data: blob:`,
            `style-src ${w.cspSource} 'unsafe-inline'`,
            `script-src 'nonce-${n}' ${w.cspSource} blob:`,
        ].join('; ');
        return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>WebExt7</title>
<style>
  body { margin: 0; padding: 8px; background: var(--vscode-editor-background); color: var(--vscode-foreground); font-family: var(--vscode-font-family); font-size: 12px; }
  #tabs { display: flex; flex-wrap: wrap; gap: 2px; margin-bottom: 6px; }
  .tab { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); border: none; padding: 3px 8px; cursor: pointer; }
  .tab.active { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
  .tab.warn::after { content: ' !'; color: var(--vscode-errorForeground); }
  #screen { display: block; width: 100%; max-width: 1280px; aspect-ratio: 640 / 400; image-rendering: pixelated; background: #000; outline: none; }
  #screen:focus { outline: 1px solid var(--vscode-focusBorder); }
  .bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 6px; }
  button { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; padding: 2px 10px; cursor: pointer; }
  button:disabled { opacity: 0.5; cursor: default; }
  select { max-width: 16em; background: var(--vscode-dropdown-background); color: var(--vscode-dropdown-foreground); border: 1px solid var(--vscode-dropdown-border); }
  #status[data-state="error"] { color: var(--vscode-errorForeground); }
  #audio-hint, #romnote, #joyinfo, #mouseinfo { opacity: 0.7; }
  details { margin-top: 8px; }
  .romrow { display: grid; grid-template-columns: 9em 7em 7em 6em 1fr 4em; gap: 6px; align-items: center; margin: 2px 0; }
  .romrow.unused { opacity: 0.5; }
  .badge { font-size: 11px; opacity: 0.8; }
  .badge.req-required, .badge.req-requiredForBasicBoot, .badge.req-requiredForDosBoot, .badge.req-requiredWithDisk { color: var(--vscode-charts-orange); }
  .romfile { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tag.st-error, .tag.st-missing { color: var(--vscode-errorForeground); }
  .tag.st-filled { color: var(--vscode-charts-yellow); }
  .tag.st-loaded { color: var(--vscode-charts-green); }
</style>
</head>
<body>
<div id="tabs" class="controls"></div>
<canvas id="screen" width="640" height="200" tabindex="0"></canvas>
<div class="controls">
<div class="bar">
  <button id="power" type="button">電源を切る</button>
  <button id="reset" type="button">リセット</button>
  <button id="pause" type="button" disabled>一時停止</button>
  <span>起動: <label><input type="radio" name="bootMode" value="basic">BASIC</label> <label><input type="radio" name="bootMode" value="dos">DOS</label></span>
  <span>テープ: <button id="tape" type="button">装着…</button> <button id="rewind" type="button" disabled>巻き戻し</button> <button id="eject" type="button" disabled>取り出し</button></span>
</div>
${[0, 1].map((d) => `<div class="bar">
  <span>ドライブ ${d}: <button id="diskpick${d}" type="button">入れる…</button> <button id="disknew${d}" type="button">新しいディスク…</button> <button id="disksave${d}" type="button" disabled>保存…</button> <button id="diskeject${d}" type="button" disabled>取り出し</button></span>
  <span id="diskname${d}">（空）</span> <select id="diskindex${d}" title="イメージの中のディスク" hidden></select>
</div>`).join('\n')}
<div class="bar">
  <label title="FM-7 / FM-77 に挿す FM 音源カード (ジョイスティックの端子もこのカードにあります)。次のリセットから効きます"><input id="fmcard" type="checkbox">FM 音源カード</label>
  <label>ジョイスティック 1: <select id="joy0"></select></label>
  <label>2: <select id="joy1"></select></label>
  <span id="joyinfo"></span>
</div>
<div class="bar">
  <span>音量: <button id="mute" type="button" aria-label="消音">&#x1F50A;</button> <input id="volume" type="range" min="0" max="100" value="50" aria-label="音量"></span>
  <label title="バスマウスは全機種で使えます。端子 1 / 2 はジョイスティックの端子につなぐマウスです">マウス: <select id="mouse"><option value="none">なし</option><option value="bus">バスマウス</option><option value="port1">端子 1</option><option value="port2">端子 2</option></select></label>
  <label title="矢印キーを、テンキーの 8 / 2 / 4 / 6 として渡します"><input id="arrows" type="checkbox">矢印キーをテンキーにする</label>
  <span id="mouseinfo"></span>
</div>
<div class="bar">
  <button id="savet77" type="button">T77 で保存</button>
  <button id="savewav" type="button">WAV で保存</button>
  <button id="clearrec" type="button" disabled title="BASIC などからテープに書いたものを消します">録音を消す…</button>
  <button id="sendwav" type="button">WAV を送出…</button>
  <button id="wavstop" type="button" hidden>送出を止める</button>
  <span id="wavinfo"></span>
</div>
<div class="bar">
  <span>状態: <span id="status">読み込み中</span></span>
  <span id="dbgstatus"></span>
  <span id="audio-hint">（画面をクリックすると音が出ます。キー入力は画面をクリックしてから。ボタンや ROM 欄にフォーカスがある間のキーはエミュレータへ渡しません）</span>
</div>
<details id="roms">
  <summary>ROM Files <span id="romset"></span></summary>
  <div class="bar">フォルダ（一括選択）: <button id="pickfolder" type="button">フォルダを選ぶ…</button> <span id="romfolder"></span> <button id="clearroms" type="button">指定を消す</button></div>
  <div id="romnote"></div>
  <div id="romlist"></div>
</details>
</div>
<script type="module" nonce="${n}" src="${script.toString()}"></script>
</body>
</html>`;
    }
}
