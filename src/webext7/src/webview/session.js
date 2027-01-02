// SPDX-License-Identifier: MIT
// Copyright (c) 2026 7032 / Naomitsu Tsugiiwa
// =============================================================================
// session.js — WebM7 のコアを外から動かす仲介 (DOM に依存しない。Node のテストでも同じように動く)
//
//   電源投入: 機種を設定 → ROM の欄を読み込む → 起動モードを設定 (ここまでは最初の 1 回だけ) → reset()
//   → テキスト画面の空白でない最後の行が Ready だけになるまで回す (boot。waitFor が 'none' の要求では待たない)
//   → 要求があれば T77 を装着し、呼び手の文字列 + 改行を自動入力 (load)
//   → モータが回り始め、その後の停止が MOTOR_IDLE_US 続く (またはテープの終わり) まで回す → 実行中 (run)
//     (読み込みの途中でモータが止まることがあるので、最初の停止では run にしない。
//      止まっている間にモータが再び回れば load のまま待ち直す)
//   → 実行の後で、空白でない最後の行が Ready だけに戻れば終了 (returnedToReady)
//
//   ディスク: 要求の無い電源投入では、ドライブ 0 のディスクから起動する。起動したソフトは Ready を出すとは
//   限らないので、待つ上限を過ぎても失敗にせず run にする。Ready を待つ要求 (runTape・デバッグの開始) では、
//   Ready が出るまでディスクを外して見せ、ディスクの無いときと同じ BASIC で動かす。
//
//   時間はシミュレータ内の時間 (µs)。Webview では WebM7 のページと同じ描画ループ (WebM7 の
//   FM7Browser) がシミュレータを回し、1 フレームごとに sync() で進んだ分を数える。Node のテストでは
//   step() が自分で回す (装着したテープのモータが回っている間は WebM7 のページと同じく 50 倍)。
//   状態の名前は webext7-api.d.ts の SessionState と同じ。
// =============================================================================

import { ticksToUs } from '#webm7/scheduler.js';
import { TextScreen, lastLineIsReady } from './screen.js';

export const FRAME_US = 16667;
export const TAPE_TURBO = 50;
const BOOT_TIMEOUT_US = 20_000_000;     // 起動を待つ上限
const MOTOR_TIMEOUT_US = 5_000_000;     // 自動入力からモータが回り始めるまでの上限
const TAPE_TIMEOUT_US = 180_000_000;    // テープ読み込みの上限
export const MOTOR_IDLE_US = 2_000_000; // モータの停止がこれだけ続いたら読み込みが終わったとみなす
const DEBUG_ENTRY_TIMEOUT_US = 10_000_000; // デバッグの開始で、打鍵から実行アドレスに着くまでの上限
const READY_POLL_FRAMES = 10;           // Ready を探す間隔 (フレーム)

/** 欄 → コアの読み込み */
const LOADERS = {
    fbasic: (fm7, d) => fm7.loadFBasicROM(d),
    bootdos: (fm7, d) => fm7.loadBootROM(d),
    bootbas: (fm7, d) => fm7.loadBootBasROM(d),
    subsys_c: (fm7, d) => fm7.loadSubROM(d),
    kanji: (fm7, d) => fm7.loadKanjiROM(d),
    initiate: (fm7, d) => fm7.loadInitiateROM(d),
    subsys_a: (fm7, d) => fm7.loadSubROM_A(d),
    subsys_b: (fm7, d) => fm7.loadSubROM_B(d),
    cg: (fm7, d) => fm7.loadCGROM(d),
    kanji2: (fm7, d) => fm7.loadKanji2ROM(d),
    extsub: (fm7, d) => fm7.loadExtSubROM(d),
    dicrom: (fm7, d) => fm7.loadDicromROM(d),
};

export const AV_MACHINES = ['fm77av', 'fm77av20', 'fm77av40', 'fm77av20ex', 'fm77av40ex'];

function toArrayBuffer(u8) {
    return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
}

/**
 * 状態:
 *   off     電源を入れる前、または切った後
 *   boot    リセット後、Ready を待っている
 *   idle    Ready が出た (装着するテープが無い)
 *   load    テープの読み込み中、またはデバッグの開始で実行アドレスに着くのを待っている
 *   run     読み込みが終わった (実行中)
 *   error   起動しない・モータが回らない等。message に理由
 */
export class Session {
    /**
     * @param {object} fm7 WebM7 コアの FM7 (またはそれを継いだもの)
     * @param {object} opts
     * @param {string} opts.machine 機種 (webext7-api.d.ts の MachineId)
     * @param {'basic'|'dos'} [opts.bootMode]
     * @param {Record<string, Uint8Array>} opts.roms 欄 → ROM のバイト列 (読み込む欄だけ)
     * @param {boolean} [opts.fmCard] FM 音源カードを挿すか (FM-7 / FM-77。AV 系は内蔵なので関係しない)
     * @param {(state: string, message: string, requestId?: string) => void} [opts.onState]
     * @param {(reason: string, requestId?: string) => void} [opts.onEnd]
     */
    constructor(fm7, opts) {
        this.fm7 = fm7;
        this.machine = opts.machine;
        this.bootMode = opts.bootMode === 'dos' ? 'dos' : 'basic';
        this.roms = opts.roms;
        this.fmCard = !!opts.fmCard;   // 変えたときは次の電源投入・リセットから効く
        this.onState = opts.onState || (() => {});
        this.onEnd = opts.onEnd || (() => {});
        const av = AV_MACHINES.includes(this.machine);
        const fontSrc = av ? this.roms.cg : this.roms.subsys_c;
        this.screen = fontSrc ? new TextScreen(fontSrc.subarray(0, 2048), 40, 20) : null;
        this.state = 'off';
        this.message = '';
        this.requestId = undefined;
        this._pending = null;   // { requestId, t77, name, startupText, waitFor }。デバッグの開始では { requestId, onReady, waitFor }
        this._timer = 0;        // 状態ごとの経過時間 (µs)
        this._frames = 0;
        this._motorSeen = false;
        this._motorIdleUs = 0;  // load 中、モータが止まってからの経過時間 (µs)
        this._debugLoading = false; // load 中、テープではなくデバッグの開始 (実行アドレスに着くのを待つ)
        this._romsLoaded = false;
        this._ticks = 0;        // sync() が最後に見たスケジューラの経過 (マスタークロック)
    }

    _set(state, message = '') {
        this.state = state;
        this.message = message;
        this._timer = 0;
        this.onState(state, message, this.requestId);
    }

    /**
     * 電源を入れ直す (ROM を読み込むのは最初の 1 回だけ)。走っている要求は superseded で終わる
     * @param {{ ejectTape?: boolean }} [opts] テープを外すか (既定 true。外さないときは巻き戻す)
     */
    powerOn(opts = {}) {
        const fm7 = this.fm7;
        if (!this._romsLoaded) {
            fm7.setMachineType(this.machine);
            fm7.clearROMs();
            for (const [slot, data] of Object.entries(this.roms)) {
                const load = LOADERS[slot];
                if (load && data) load(fm7, toArrayBuffer(data));
            }
            fm7.setStartupSystem(this.bootMode);
            this._romsLoaded = true;
        }
        this._endCurrent('superseded');
        if (fm7.keyboard.clearAutoType) fm7.keyboard.clearAutoType();
        if (opts.ejectTape !== false) fm7.cmt.eject();
        if (fm7.setFMCard) fm7.setFMCard(this.fmCard);
        this._showDisks(!this._pending || this._pending.waitFor === 'none');
        fm7.reset();
        this._ticks = fm7.scheduler.elapsedTicks;
        this._motorSeen = false;
        this._debugLoading = false;
        this.requestId = this._pending ? this._pending.requestId : undefined;
        this._set('boot', this._diskInDrive0 ? 'ディスクから起動しています' : 'BASIC の起動を待っています');
        if (this._pending && this._pending.waitFor === 'none') this._start(this._pending);
    }

    get _diskInDrive0() {
        const fdc = this.fm7.fdc;
        return !!(fdc && fdc.disks[0]);
    }

    /** 装着してあるディスクをコアに見せる / 外して見せる (装着の記録 diskSlots は変えない) */
    _showDisks(show) {
        const fdc = this.fm7.fdc;
        if (!fdc) return;
        for (let d = 0; d < fdc.disks.length; d++) {
            fdc.disks[d] = (show && fdc.diskSlots[d][fdc.diskSlotIndex[d]]) || null;
        }
    }

    /** 走っている要求があれば終わったことにする */
    _endCurrent(reason) {
        if (this.requestId !== undefined && (this.state === 'boot' || this.state === 'load' || this.state === 'run')) {
            const id = this.requestId;
            this.requestId = undefined;
            this.onEnd(reason, id);
        }
    }

    /**
     * リセットし、Ready が出たら (waitFor が 'none' ならリセットの直後に) t77 を装着して startupText + 改行を打つ。
     * @param {{ requestId?: string, t77: Uint8Array, name?: string, startupText: string, waitFor?: 'basicReady'|'none' }} req
     */
    run(req) {
        this._endCurrent('superseded');
        this._pending = { requestId: req.requestId, t77: req.t77, name: req.name || '', startupText: req.startupText, waitFor: req.waitFor || 'basicReady' };
        this.powerOn();
    }

    /**
     * リセットし、Ready が出たら load にしてから onReady() を呼ぶ (デバッグの開始。テープは使わない)。
     * 呼び手は実行アドレスに着いたら enterRun() を呼ぶ。
     * @param {{ requestId?: string, onReady: () => void }} req
     */
    debugStart(req) {
        this._endCurrent('superseded');
        this._pending = { requestId: req.requestId, onReady: req.onReady, waitFor: 'basicReady' };
        this.powerOn();
    }

    /** デバッグの開始で実行アドレスに着いた: 実行中 (run) にする */
    enterRun() {
        if (this.state !== 'load' || !this._debugLoading) return;
        this._debugLoading = false;
        this._set('run', '実行中');
    }

    /** 今の状態のまま仮想 CMT に装着する (リセットしない) */
    mountTape(t77) {
        return this.fm7.loadTape(toArrayBuffer(t77));
    }

    /** キーの自動入力 (改行は呼び手が書く) */
    enterText(text) {
        this.fm7.keyboard.queueText(text);
    }

    _start(p) {
        this._pending = null;
        this._showDisks(true);
        if (p.onReady) {
            this._debugLoading = true;
            this._set('load', 'プログラムを書き込んで実行アドレスへ移っています');
            p.onReady();
            return;
        }
        if (!this.fm7.loadTape(toArrayBuffer(p.t77))) {
            this._set('error', `T77 の装着に失敗しました${p.name ? ` (${p.name})` : ''}`);
            return;
        }
        this.fm7.keyboard.queueText(`${p.startupText}\n`);
        this._motorSeen = false;
        this._motorIdleUs = 0;
        this._set('load', `テープを読み込んでいます${p.name ? ` (${p.name})` : ''}`);
    }

    /** テキスト画面 (40 桁 × 20 行) */
    textLines() {
        if (!this.screen) return [];
        return this.screen.read(this.fm7.display.vramBanks[0]);
    }

    get tapeTurbo() {
        const cmt = this.fm7.cmt;
        return cmt.motor && cmt.loaded;
    }

    /** シミュレータを us だけ進める (呼び出しの始めに、装着したテープのモータが回っていれば TAPE_TURBO 倍) */
    step(us) {
        if (this.state === 'off') return;
        let left = us * (this.tapeTurbo ? TAPE_TURBO : 1);
        while (left > 0) {
            const n = Math.min(FRAME_US, left);
            this.fm7.scheduler.runFor(n);
            left -= n;
            this.sync();
        }
    }

    /** 外で回したシミュレータの進みを数えて状態を進める (1 フレームに 1 回) */
    sync() {
        const t = this.fm7.scheduler.elapsedTicks;
        const d = t - this._ticks;
        this._ticks = t;
        if (this.state === 'off' || d <= 0) return;
        const us = ticksToUs(d);
        this._timer += us;
        this._frames++;
        this._advance(us);
    }

    /** @param {number} us 前の sync() からのシミュレータ内の時間 */
    _advance(us) {
        const cmt = this.fm7.cmt;
        switch (this.state) {
            case 'boot':
                if (this._frames % READY_POLL_FRAMES !== 0) return;
                if (lastLineIsReady(this.textLines())) {
                    const p = this._pending;
                    if (!p) { this._set('idle', 'Ready'); return; }
                    this._start(p);
                } else if (this._timer > BOOT_TIMEOUT_US) {
                    if (!this._pending && this._diskInDrive0) { this._set('run', 'ディスクから起動しました'); return; }
                    this._pending = null;
                    this._showDisks(true);
                    this._set('error', 'BASIC が起動しませんでした (Ready が出ません)');
                }
                return;
            case 'load': {
                if (this._debugLoading) {
                    if (this._timer > DEBUG_ENTRY_TIMEOUT_US) {
                        this._debugLoading = false;
                        this._set('error', '実行アドレスに着きませんでした');
                    }
                    return;
                }
                const atEnd = cmt.eot || !cmt.loaded;
                if (cmt.motor) { this._motorSeen = true; this._motorIdleUs = 0; }
                else if (this._motorSeen) this._motorIdleUs += us;
                if (this._motorSeen && (atEnd || this._motorIdleUs >= MOTOR_IDLE_US)) { this._set('run', '実行中'); return; }
                if (!this._motorSeen && this._timer > MOTOR_TIMEOUT_US) { this._set('error', 'テープのモータが回りませんでした'); return; }
                if (this._timer > TAPE_TIMEOUT_US) this._set('error', 'テープの読み込みが終わりませんでした');
                return;
            }
            case 'run':
                if (this._frames % READY_POLL_FRAMES !== 0) return;
                if (this.requestId !== undefined && !cmt.motor && lastLineIsReady(this.textLines())) {
                    const id = this.requestId;
                    this.requestId = undefined;
                    this.onEnd('returnedToReady', id);
                }
                return;
            default:
                return;
        }
    }
}
