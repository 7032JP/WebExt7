// SPDX-License-Identifier: MIT
// Copyright (c) 2026 7032 / Naomitsu Tsugiiwa
// =============================================================================
// debug.js — Webview 側の debug 能力の仲介 (DOM に依存しない。Node のテストでも同じように動く)
//
//   止める・進める・ブレークポイント・レジスタとメモリは WebM7 のコアの M7DebugSession が行う。
//   ここは拡張本体とのメッセージを M7DebugSession と Session へつなぐだけで、エミュレーションの動作は持たない。
//
//   M7DebugSession が止めると FM7 の halted が立ち、止まっている間は描画ループ (FM7Browser) が
//   runFor を呼んでも時間が進まない (主・サブの CPU、タイマー、音の進行が止まる)。画面は表示し続ける。
//
//   拡張 → Webview (replyTo 付きは result で答える)
//     run { kind: 'debug', requestId, image, breakAt, stopOnEntry }   デバッグの開始 (start)
//     dbgSetBreakpoints { addrs }   dbgRun {}   dbgHalt {}   dbgRegs {}   dbgSetRegs { regs }
//     dbgStep { count }   dbgRead { addr, length }   dbgWrite { addr, bytes }
//     dbgLoadBinary { bytes, org }   dbgLoadM { bytes }
//   Webview → 拡張
//     dbgHalted { pc, reason }   止まった (reason は 'breakpoint' / 'step' / 'pause' / 'entry')
//     dbgResumed {}              動き出した (再開・リセット)
//
//   start の流れ: リセット → Ready → イメージをメモリへ書く → 実行アドレスに内部のブレークポイントを張る
//   → EXEC &H<実行アドレス> を打つ → 着いたら利用者のブレークポイントに張り替えて run にする
//   → stopOnEntry なら 'entry' で止めたまま知らせ、そうでなければ再開する。
//
//   パネルの「一時停止」も同じ停止を使う。デバッグ中 (start してから、ブレークポイントを全部
//   外すまで) と、デバッガが止めている間は使えない (止めた側の知らないところで動き出さないように)。
// =============================================================================

import { M7DebugSession } from '#webm7/debug.js';

export class DebugBridge {
    /**
     * @param {object} opts
     * @param {object} opts.fm7 WebM7 のコアの FM7
     * @param {object} opts.session Session (session.js)
     * @param {(m: object) => void} opts.post 拡張本体へ送る
     * @param {(bytes: Uint8Array) => string} opts.toBase64
     * @param {(s: string) => Uint8Array} opts.fromBase64
     * @param {(halted: boolean) => void} [opts.onHaltChange] 止まった・動き出した (音を止める・戻すため)
     */
    constructor(opts) {
        this.fm7 = opts.fm7;
        this.session = opts.session;
        this.post = opts.post;
        this.toBase64 = opts.toBase64;
        this.fromBase64 = opts.fromBase64;
        this.onHaltChange = opts.onHaltChange || (() => {});
        this.dbg = new M7DebugSession(this.fm7).attach();
        this.dbg.onStop = (e) => this._onStop(e);
        this._requestId = undefined;   // start した要求
        this._panelPaused = false;     // パネルの「一時停止」で止まっている
        this._entry = null;   // start の途中: { requestId, entry (実行アドレス), breakAt, stopOnEntry }
    }

    get halted() { return this.dbg.halted; }
    get panelPaused() { return this._panelPaused; }

    /** パネルの「一時停止」「再開」が使えるか */
    get canTogglePause() {
        if (this.dbg.halted) return this._panelPaused;
        return this.session.state !== 'off' && !(this._requestId !== undefined && this.session.requestId === this._requestId);
    }

    /** パネルの「一時停止」「再開」 */
    togglePause() {
        if (!this.canTogglePause) return;
        if (this.dbg.halted) { this._resume(); return; }
        const e = this.dbg.halt('pause');
        if (!e) return;
        this._panelPaused = true;
        this._halted(e);
    }

    /** 電源を入れ直す前: ブレークポイントと停止を捨てる */
    reset() {
        const was = this.dbg.halted;
        this._requestId = undefined;
        this._panelPaused = false;
        this._entry = null;
        this.dbg.reset();
        if (was) { this.post({ type: 'dbgResumed' }); this.onHaltChange(false); }
    }

    /** デバッグの開始 (Session がリセットして Ready を待ってから onReady を呼ぶ) */
    start(req) {
        this.reset();
        this._requestId = req.requestId;
        const image = req.image;
        this.session.debugStart({
            requestId: req.requestId,
            onReady: () => {
                let entry;
                try {
                    ({ entry } = this.dbg.loadLoadM(image));
                } catch (e) {
                    this.session._set('error', `LOADM 形式のイメージを読めません (${e && e.message ? e.message : e})`);
                    return;
                }
                this._entry = { requestId: req.requestId, entry, breakAt: req.breakAt || [], stopOnEntry: !!req.stopOnEntry };
                this.dbg.setBreakpoints([entry]);
                this.session.enterText(`EXEC &H${entry.toString(16).toUpperCase()}\n`);
            },
        });
    }

    _onStop(e) {
        const entry = this._entry;
        if (entry && e.reason === 'breakpoint' && e.pc === entry.entry && this.session.requestId === entry.requestId) {
            // 実行アドレスに着いた (内部の停止は知らせない)
            this._entry = null;
            this.dbg.setBreakpoints(entry.breakAt);
            this.session.enterRun();
            if (entry.stopOnEntry) this._halted({ pc: e.pc, reason: 'entry' });
            else this.dbg.resume();
            return;
        }
        this._halted(e);
    }

    _halted(e) {
        this.post({ type: 'dbgHalted', pc: e.pc, reason: e.reason });
        this.onHaltChange(true);
    }

    _resume() {
        if (!this.dbg.halted) return;
        this._panelPaused = false;
        this.dbg.resume();
        this.post({ type: 'dbgResumed' });
        this.onHaltChange(false);
    }

    /**
     * メッセージを扱う。扱ったら true。
     * @param {object} m
     * @param {(replyTo: string, ok: boolean, data?: any, error?: string) => void} reply
     */
    handle(m, reply) {
        const ok = (data) => reply(m.replyTo, true, data);
        const fail = (msg) => reply(m.replyTo, false, null, msg);
        const dbg = this.dbg;
        switch (m.type) {
            case 'dbgSetBreakpoints':
                dbg.setBreakpoints(m.addrs || []);
                // 全部外したら、デバッグは終わったとみなしてパネルの「一時停止」を戻す
                if (!(m.addrs && m.addrs.length)) this._requestId = undefined;
                ok(null);
                return true;
            case 'dbgRun': this._resume(); ok(null); return true;
            case 'dbgHalt': {
                const e = dbg.halt('pause');
                if (e) this._halted(e);
                ok(null);
                return true;
            }
            case 'dbgRegs': ok(dbg.getRegisters()); return true;
            case 'dbgSetRegs':
                if (!dbg.halted) { fail('止まっているときだけレジスタを書けます'); return true; }
                dbg.setRegisters(m.regs || {});
                ok(null);
                return true;
            case 'dbgStep':
                if (!dbg.halted) { fail('止まっているときだけ 1 命令ずつ実行できます'); return true; }
                dbg.step(m.count ?? 1);
                ok(dbg.getRegisters());
                return true;
            case 'dbgRead': ok(this.toBase64(dbg.readMemory(m.addr | 0, m.length | 0))); return true;
            case 'dbgWrite': dbg.writeMemory(m.addr | 0, this.fromBase64(m.bytes)); ok(null); return true;
            case 'dbgLoadBinary': ok(dbg.loadBinary(this.fromBase64(m.bytes), m.org | 0)); return true;
            case 'dbgLoadM':
                try {
                    ok(dbg.loadLoadM(this.fromBase64(m.bytes)));
                } catch (e) {
                    fail(`LOADM 形式のイメージを読めません (${e && e.message ? e.message : e})`);
                }
                return true;
            default:
                return false;
        }
    }
}
