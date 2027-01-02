// SPDX-License-Identifier: MIT
// Copyright (c) 2026 7032 / Naomitsu Tsugiiwa
// =============================================================================
// bridge.js — Webview 側の仲介
//
//   拡張本体とは postMessage でやりとりする。バイト列は Base64 の文字列で渡す。
//
//   画面・音・キーは WebM7 のページと同じモジュールを使う (自前では持たない):
//     - FM7Browser (fm7_browser.js): キー (BREAK キーを含む)・BEEP・PSG / OPN の Web Audio 出力・
//       描画ループ (requestAnimationFrame。装着したテープのモータが回っている間は 50 倍)
//     - renderToCanvas (display_canvas.js): 画面の canvas への写し (画面の取得で使う)
//   Session はその描画ループの 1 フレームごとに sync() で状態を進める。
//   キーは FM7Browser が document で受けるので、操作部 (.controls) の中のキーはエミュレータへ渡さない。
//
//   拡張 → Webview
//     init        { machine, bootMode, roms: { 欄: Base64 }, disks, ui, run? }   電源を入れる (ROM セットを組み直す。run があれば続けて実行)
//     romUi       { ui }                                             画面まわりの表示と設定を更新 (電源は入れ直さない)
//     run         { requestId, t77, name, startupText, waitFor }        リセット → (Ready) → 装着 → 自動入力
//     reset       { ejectTape }                                      電源を入れ直す (既定でテープを外す)
//     powerOff    {}                                                 電源を切る
//     mountTape   { t77, name } / ejectTape {} / enterText { text }
//     mountDisk   { replyTo, drive, data または blank ('2D' / '2DD'), name, index } / ejectDisk { drive }
//     exportDisk  { replyTo, drive } (D77 にして返す) / diskName { drive, name }
//     syncDisks   { replyTo }                                        まだ返していない書き込みを diskWritten で返してから答える
//     capture     { replyTo, kind }        exportTape { replyTo, format }        clearRecording {}
//     playWav     { replyTo, wav, countdown }
//     run { kind: 'debug', ... } / dbg*   debug 能力 (webview/debug.js の冒頭の表)
//   Webview → 拡張
//     ready / state { state, message, requestId } / end { reason, requestId }
//     dbgHalted { pc, reason } / dbgResumed {}
//     pickRomFile { slot } / pickRomFolder / setRomSource { slot, source } / clearRomFiles
//     setMachine { machine } / setBootMode { bootMode } / power { on }
//     setFmCard { on } / setJoystick { pads } / setPrefs { prefs } (音量・マウス・矢印キー。webview/prefs.js)
//     reset / pickDisk { drive } / newDisk { drive } / saveDisk { drive } / ejectDisk { drive }
//     diskSelected { drive, index } / diskWritten { drive, data }
//     pickTape / saveTape { format } / clearRecording / pickWavToSend / result { replyTo, ok, data, error }
//
//   Node のテストからは Session と FM7 などを import して使う (下の起動処理は Webview の中だけで動く)。
// =============================================================================

import { FM7 } from '#webm7/fm7.js';
import { FM7Browser } from '#webm7/fm7_browser.js';
import { renderToCanvas } from '#webm7/display_canvas.js';
import { Session, FRAME_US } from './session.js';
import { TextScreen, lastLineIsReady, colorIndices } from './screen.js';
import { DebugBridge } from './debug.js';
import { DiskDrives, DRIVES, blankDisk } from './disks.js';
import { assignPads, listPads, normalizePads } from './pads.js';
import { ARROWS_TO_KEYPAD, mouseToConnect, normalizePrefs } from './prefs.js';
import { badgeOf } from '../roms.js';

export { FM7, Session, FRAME_US, TextScreen, lastLineIsReady, DiskDrives, blankDisk };

const STATE_TEXT = {
    off: '停止中', boot: '起動中', idle: 'Ready', load: '読み込み中', run: '実行中', error: '失敗',
};
const REQ_TEXT = {
    required: '必須', requiredForBasicBoot: 'BASIC時必須', requiredForDosBoot: 'DOS時必須', optional: '任意', unused: '不要',
    requiredWithDisk: 'ディスク時必須',
};
const REQ_TITLE = {
    requiredForDosBoot: 'FM-7 / FM-77 を Boot Mode: DOS で起動する場合に必須 (AV 系では無くても起動を止めません)',
    requiredForBasicBoot: 'FM-7 / FM-77 を Boot Mode: BASIC で起動する場合に必須 (AV 系では無くても起動を止めません)',
    optional: '無ければ同梱互換で補います。補えなくても起動は止めません',
    requiredWithDisk: 'ドライブ 0 にディスクがあるときに必須',
};
const STATUS_TEXT = { builtin: '互換', loaded: 'OK', filled: '補完', missing: '無し', error: '読めない' };

function fromBase64(s) {
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

function toBase64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
}

function toRequest(m) {
    if (m.kind === 'debug') {
        return { kind: 'debug', requestId: m.requestId, image: fromBase64(m.image), breakAt: m.breakAt || [], stopOnEntry: !!m.stopOnEntry };
    }
    return { requestId: m.requestId, t77: fromBase64(m.t77), name: m.name || '', startupText: m.startupText, waitFor: m.waitFor };
}

function el(tag, attrs = {}, text) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
        if (k === 'class') e.className = v;
        else if (k.startsWith('data-')) e.setAttribute(k, v);
        else e[k] = v;
    }
    if (text !== undefined) e.textContent = text;
    return e;
}

function startWebview() {
    const vscode = acquireVsCodeApi();
    const $ = (id) => document.getElementById(id);
    const canvas = $('screen');
    const statusEl = $('status');
    const hintEl = $('audio-hint');
    let fm7 = null;
    let session = null;
    let debug = null;         // DebugBridge (webview/debug.js)
    let drives = null;        // DiskDrives (webview/disks.js)
    let padPrefs = normalizePads(null);
    let prefs = normalizePrefs(null);
    let muted = false;        // 消音 (音量と違って保存しない)
    let pointer = null;       // 画面の上のポインタの前の位置 (マウスの移動量を出すため)
    let pendingRun = null;
    let ui = null;
    let stopping = false;     // 電源を切る・機種を変えるために描画ループを止めている
    let wavCtx = null;        // WAV の送出に使う AudioContext (エミュレータの音とは別)
    let wavSource = null;

    const post = (m) => vscode.postMessage(m);
    const showState = (state, message, requestId) => {
        statusEl.textContent = `${STATE_TEXT[state] || state}${message && message !== STATE_TEXT[state] ? ` — ${message}` : ''}`;
        statusEl.dataset.state = state;
        $('power').textContent = state === 'off' ? '電源を入れる' : '電源を切る';
        post({ type: 'state', state, message, requestId });
    };

    // 操作部のキーはエミュレータへ渡さない (FM7Browser は document でキーを受ける)
    for (const c of document.querySelectorAll('.controls')) {
        for (const t of ['keydown', 'keyup']) c.addEventListener(t, (e) => e.stopPropagation());
    }

    // 音はクリック・キー入力で再開する (キー入力の分は FM7Browser が自分で行う)
    const audioRunning = () => !!fm7 && !!fm7.psg._audioCtx && fm7.psg._audioCtx.state === 'running';
    const resumeAudio = () => {
        if (fm7 && !(debug && debug.halted)) { fm7.psg.resumeAudio(); fm7.opn.resumeAudio(); }
        if (wavCtx && wavCtx.state === 'suspended') wavCtx.resume().catch(() => {});
    };
    document.addEventListener('pointerdown', () => { resumeAudio(); setTimeout(updateHint, 100); });
    const updateHint = () => { if (audioRunning()) hintEl.hidden = true; };

    // 描画ループ (FM7Browser) の 1 フレームごと。シミュレーションが例外で止まったら失敗にする
    const onFrame = () => {
        if (!session) return;
        updateButtons();
        if (!fm7._running) {
            if (!stopping && session.state !== 'off') {
                session.state = 'off';
                showState('error', 'エミュレーションの誤りで止まりました');
            }
            return;
        }
        try {
            session.sync();
            drives.poll();
        } catch (e) {
            showState('error', `エミュレーションの誤り: ${e && e.message ? e.message : e}`);
        }
    };

    const stopLoop = () => {
        if (!fm7) return;
        stopping = true;
        fm7.stop();
        stopping = false;
    };

    const startLoop = () => {
        fm7._lastFrameTime = performance.now();
        fm7.start(canvas);
        setTimeout(updateHint, 100);
    };

    const powerOff = () => {
        if (!session) return;
        if (debug) debug.reset();
        if (session.requestId !== undefined) post({ type: 'end', reason: 'powerOff', requestId: session.requestId });
        session.requestId = undefined;
        stopLoop();
        session.state = 'off';
        showState('off', '');
        updateButtons();
        const ctx = canvas.getContext('2d');
        if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    };

    // 電源を入れ直す (Session がリセットする)。止まっていれば描画ループを動かす
    const powerOn = (fn) => {
        if (debug) debug.reset();
        fn();
        if (!fm7._running) startLoop();
    };

    const init = (m) => {
        const roms = {};
        for (const [slot, b64] of Object.entries(m.roms || {})) roms[slot] = fromBase64(b64);
        if (session && session.requestId !== undefined && session.state !== 'off') {
            post({ type: 'end', reason: 'machineChanged', requestId: session.requestId });
        }
        if (fm7) { stopLoop(); fm7.destroy(); }
        fm7 = new FM7Browser();
        fm7._frameCallback = onFrame;
        fm7.driveNoise.setEnabled(false);   // ドライブの動作音は WebM7 のページと同じく既定では鳴らさない
        drives = new DiskDrives({
            fm7, onChange: renderDrives,
            onWritten: (drive, data) => post({ type: 'diskWritten', drive, data: toBase64(data) }),
        });
        (m.disks || []).forEach((d, i) => { if (d) drives.mount(i, fromBase64(d.data), d.name, d.index); });
        renderDrives();
        session = new Session(fm7, {
            machine: m.machine, bootMode: m.bootMode, roms, fmCard: !!(m.ui && m.ui.fmCard),
            onState: showState,
            onEnd: (reason, requestId) => post({ type: 'end', reason, requestId }),
        });
        debug = new DebugBridge({ fm7, session, post, toBase64, fromBase64, onHaltChange: debugHaltChanged });
        if (m.ui) renderUi(m.ui);
        else applyPrefs();
        if (m.run) pendingRun = toRequest(m.run);
        const req = pendingRun;
        pendingRun = null;
        powerOn(() => { if (req) startRequest(req); else session.powerOn(); });
        canvas.focus();
    };

    const startRequest = (req) => {
        if (req.kind === 'debug') debug.start(req);
        else session.run(req);
    };

    // デバッガで止まっている間は音を止める (時間が進まないので、鳴っていた音が鳴り続けないように)
    const debugHaltChanged = (halted) => {
        const dbgEl = $('dbgstatus');
        if (halted) {
            const pc = fm7.mainCPU.pc.toString(16).toUpperCase().padStart(4, '0');
            if (dbgEl) dbgEl.textContent = debug.panelPaused ? '一時停止中' : `デバッガで停止中 ($${pc})`;
            for (const chip of [fm7.psg, fm7.opn]) {
                if (chip._audioCtx && chip._audioCtx.state === 'running') chip._audioCtx.suspend().catch(() => {});
            }
            if (fm7._toneOff) fm7._toneOff();
            fm7._buzzerSounding = false;
        } else {
            if (dbgEl) dbgEl.textContent = '';
            fm7.psg.resumeAudio();
            fm7.opn.resumeAudio();
        }
        updateButtons();
    };

    /** 状態で使えるかどうかが変わるボタン (1 フレームごとに呼ぶ) */
    const updateButtons = () => {
        const pause = $('pause');
        pause.disabled = !debug || !debug.canTogglePause;
        const label = debug && debug.panelPaused ? '再開' : '一時停止';
        if (pause.textContent !== label) pause.textContent = label;
        $('rewind').disabled = $('eject').disabled = !fm7.cmt.loaded;
        $('clearrec').disabled = fm7.cmt.recordedPulseCount === 0;
    };

    // ---- 音量・マウス・矢印キー ----
    const hasPorts = () => !ui || ui.fmCardBuiltin || $('fmcard').checked;
    const applyPrefs = () => {
        const silent = muted || prefs.volume === 0;
        $('mute').textContent = silent ? '\u{1F507}' : '\u{1F50A}';
        $('mute').title = muted ? '消音を解除' : '消音';
        $('volume').value = String(prefs.volume);
        $('volume').title = `音量 ${prefs.volume}%`;
        $('arrows').checked = prefs.arrowsToKeypad;
        $('mouse').value = prefs.mouse;
        const kind = mouseToConnect(prefs.mouse, hasPorts());
        $('mouseinfo').textContent = kind === prefs.mouse ? '' : '（FM-7 / FM-77 では「FM 音源カード」を入れてリセットすると使えます）';
        if (!fm7) return;
        const gain = muted ? 0 : prefs.volume / 100;
        fm7.psg.setGain(gain);
        fm7.opn.setGain(gain);
        fm7.keyboard.setCustomMap(prefs.arrowsToKeypad ? ARROWS_TO_KEYPAD : {});
        if (fm7.mouseKind !== kind) { fm7.connectMouse(kind); pointer = null; }
    };
    const setPref = (key, value) => {
        prefs = { ...prefs, [key]: value };
        applyPrefs();
        post({ type: 'setPrefs', prefs });
    };
    const mouseOn = () => !!fm7 && fm7.mouseKind !== 'none';
    const mouseButtons = (e) => { if (mouseOn()) fm7.pressMouseButtons((e.buttons & 1) !== 0, (e.buttons & 2) !== 0); };
    // ポインタが画面の上にある間だけ、動いた分を 1 ピクセル 1 カウントで渡す
    canvas.addEventListener('mousemove', (e) => {
        if (!mouseOn()) return;
        if (pointer) fm7.moveMouse(e.clientX - pointer.x, e.clientY - pointer.y);
        pointer = { x: e.clientX, y: e.clientY };
    });
    canvas.addEventListener('mouseleave', () => {
        pointer = null;
        if (mouseOn()) fm7.pressMouseButtons(false, false);
    });
    canvas.addEventListener('mousedown', mouseButtons);
    canvas.addEventListener('mouseup', mouseButtons);
    canvas.addEventListener('contextmenu', (e) => { if (mouseOn()) e.preventDefault(); });

    // ---- ディスクドライブ ----
    const renderDrives = () => {
        for (let d = 0; d < DRIVES; d++) {
            const info = drives ? drives.info(d) : null;
            const g = info && info.geometry;
            $(`diskname${d}`).textContent = info ? `${info.name || '(名前なし)'}${g ? `（${g.type}）` : ''}` : '（空）';
            for (const b of ['save', 'eject']) $(`disk${b}${d}`).disabled = !info;
            const sel = $(`diskindex${d}`);
            sel.hidden = !info || info.disks.length < 2;
            sel.replaceChildren(...(sel.hidden ? [] : info.disks.map((n, i) => el('option', { value: String(i) }, `${i + 1}: ${n || '(名前なし)'}`))));
            if (!sel.hidden) sel.value = String(info.index);
        }
    };

    const mountDisk = (m) => {
        if (!drives) { reply(m.replyTo, false, null, 'パネルの電源が入っていません'); return; }
        const data = m.blank ? blankDisk(m.blank) : fromBase64(m.data);
        if (!drives.mount(m.drive, data, m.name, m.index || 0)) { reply(m.replyTo, false, null, 'ディスクイメージとして読めません'); return; }
        reply(m.replyTo, true, { index: drives.info(m.drive).index, data: m.blank ? toBase64(data) : undefined });
    };

    // ---- ジョイスティック (パッドの読み取りは FM7Browser が 1 フレームごとに行う) ----
    const connectedPads = () => listPads(navigator.getGamepads ? navigator.getGamepads() : []);
    const applyPads = () => {
        const pads = connectedPads();
        const assigned = assignPads(pads, padPrefs);
        for (let i = 0; i < 2; i++) {
            if (fm7) fm7.setJoystickAssignment(i, assigned[i]);
            const pref = padPrefs[i];
            const used = pads.find((p) => p.index === assigned[i]);
            const opts = [['auto', `自動${pref === 'auto' && used ? `（${used.key}）` : ''}`], ['', 'なし'], ...pads.map((p) => [p.key, p.key])];
            if (!opts.some(([v]) => v === pref)) opts.push([pref, `${pref}（未接続）`]);
            const sel = $(`joy${i}`);
            sel.replaceChildren(...opts.map(([v, t]) => el('option', { value: v }, t)));
            sel.value = pref;
        }
        const noPort = ui && !ui.fmCardBuiltin && !$('fmcard').checked;
        $('joyinfo').textContent = noPort ? '（FM-7 / FM-77 では「FM 音源カード」を入れてリセットすると使えます）'
            : pads.length ? '' : '（ゲームパッドをつなぎ、このパネルを開いたままボタンを 1 つ押すと出ます）';
    };

    // ---- 機種タブと ROM 欄 ----
    const renderUi = (u) => {
        ui = u;
        $('fmcard').checked = u.fmCard || u.fmCardBuiltin;
        $('fmcard').disabled = u.fmCardBuiltin;
        if (session) session.fmCard = u.fmCard;
        padPrefs = normalizePads(u.joystick);
        applyPads();
        prefs = normalizePrefs(u.prefs);
        applyPrefs();
        const tabs = $('tabs');
        tabs.replaceChildren();
        for (const t of u.machines) {
            const b = el('button', { type: 'button', class: `tab${t.id === u.config.machine ? ' active' : ''}${t.bootable ? '' : ' warn'}`, title: t.bootable ? t.label : `${t.label}（ROM が揃っていません）` }, t.label);
            b.addEventListener('click', () => {
                if (t.id === ui.config.machine) return;
                post({ type: 'setMachine', machine: t.id });
            });
            tabs.appendChild(b);
        }
        for (const r of document.querySelectorAll('input[name="bootMode"]')) r.checked = r.value === u.config.bootMode;
        $('romset').textContent = `ROM Set: ${u.config.romSetLabel}`;
        $('romfolder').textContent = u.folder || '(未指定)';
        const list = $('romlist');
        list.replaceChildren();
        for (const s of u.config.roms) {
            const row = el('div', { class: `romrow${s.requirement === 'unused' ? ' unused' : ''}`, 'data-slot': s.slot });
            row.appendChild(el('span', { class: 'romname' }, s.label));
            const badge = badgeOf(s.slot, s.requirement);
            row.appendChild(el('span', { class: `badge req-${badge}`, title: REQ_TITLE[badge] || '' }, REQ_TEXT[badge] || badge));
            const sel = el('select', { title: 'この ROM の供給元' });
            sel.appendChild(el('option', { value: 'builtin' }, '同梱互換'));
            sel.appendChild(el('option', { value: 'user' }, '自分の ROM'));
            sel.value = s.source;
            sel.addEventListener('change', () => post({ type: 'setRomSource', slot: s.slot, source: sel.value }));
            row.appendChild(sel);
            const pick = el('button', { type: 'button' }, 'ファイル…');
            pick.addEventListener('click', () => post({ type: 'pickRomFile', slot: s.slot }));
            row.appendChild(pick);
            const file = s.userFile ? decodeURIComponent(s.userFile.split('/').pop() || '') : (s.source === 'user' ? '(未登録)' : '');
            row.appendChild(el('span', { class: 'romfile', title: s.userFile || '' }, file));
            row.appendChild(el('span', { class: `tag st-${s.status}`, title: s.message || '' }, STATUS_TEXT[s.status] || s.status));
            list.appendChild(row);
        }
        $('romnote').textContent = u.note || '';
        if (!u.config.bootable) $('roms').open = true;
    };

    // ---- 画面の取得・テープの書き出し・WAV の送出 ----
    const reply = (replyTo, ok, data, error) => post({ type: 'result', replyTo, ok, data, error });

    const capture = async (m) => {
        if (!session) { reply(m.replyTo, false, null, 'パネルの電源が入っていません'); return; }
        if (m.kind === 'text') {
            const lines = session.textLines();
            reply(m.replyTo, true, { kind: 'text', lines, width: 40, height: lines.length });
            return;
        }
        if (m.kind === 'colors') {
            reply(m.replyTo, true, { kind: 'colors', colors: toBase64(colorIndices(fm7.display)), width: 640, height: 200 });
            return;
        }
        renderToCanvas(fm7.display, canvas, true);
        const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
        if (!blob) { reply(m.replyTo, false, null, '画面を PNG にできませんでした'); return; }
        const png = new Uint8Array(await blob.arrayBuffer());
        reply(m.replyTo, true, { kind: 'image', png: toBase64(png), width: canvas.width, height: canvas.height });
    };

    const exportTape = (m) => {
        if (!fm7) { reply(m.replyTo, false, null, 'パネルの電源が入っていません'); return; }
        if (fm7.cmt.recordedPulseCount === 0) { reply(m.replyTo, false, null, '仮想 CMT に書かれたものがありません'); return; }
        const buf = m.format === 'wav' ? fm7.saveTapeWAV() : fm7.saveTapeT77();
        reply(m.replyTo, true, toBase64(new Uint8Array(buf)));
    };

    const playWav = async (m) => {
        if (!wavCtx) {
            const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
            if (AC) wavCtx = new AC();
        }
        if (!wavCtx) { reply(m.replyTo, false, null, '音を出せません'); return; }
        if (wavCtx.state !== 'running') await wavCtx.resume().catch(() => {});
        if (wavCtx.state !== 'running') {
            hintEl.hidden = false;
            hintEl.textContent = '（WAV を鳴らすにはパネルを一度クリックしてください）';
            await new Promise((res) => document.addEventListener('pointerdown', res, { once: true }));
            await wavCtx.resume().catch(() => {});
        }
        if (wavCtx.state !== 'running') { reply(m.replyTo, false, null, '音を出せません'); return; }
        let buf;
        try {
            const bytes = fromBase64(m.wav);
            buf = await wavCtx.decodeAudioData(bytes.buffer.slice(0));
        } catch (e) {
            reply(m.replyTo, false, null, `WAV を読めません (${e && e.message ? e.message : e})`);
            return;
        }
        const stopBtn = $('wavstop');
        stopBtn.hidden = false;
        let cancelled = false;
        const cancel = () => {
            cancelled = true;
            if (wavSource) { try { wavSource.stop(); } catch (e) { /* 止まっている */ } }
        };
        stopBtn.onclick = cancel;
        for (let s = Math.max(0, Math.round(m.countdown || 0)); s > 0 && !cancelled; s--) {
            $('wavinfo').textContent = `WAV の送出まで ${s} 秒（実機で LOADM"",,R などを打ってください）`;
            await new Promise((res) => setTimeout(res, 1000));
        }
        if (!cancelled) {
            $('wavinfo').textContent = `WAV を送出しています（${Math.round(buf.duration)} 秒）`;
            await new Promise((res) => {
                const src = wavCtx.createBufferSource();
                src.buffer = buf;
                src.connect(wavCtx.destination);
                src.onended = res;
                wavSource = src;
                src.start();
            });
            wavSource = null;
        }
        stopBtn.hidden = true;
        $('wavinfo').textContent = '';
        reply(m.replyTo, true, cancelled ? 'cancelled' : 'finished');
    };

    window.addEventListener('message', (ev) => {
        const m = ev.data;
        if (!m || typeof m !== 'object') return;
        switch (m.type) {
            case 'init': init(m); break;
            case 'romUi': renderUi(m.ui); break;
            case 'run': {
                const req = toRequest(m);
                if (session) powerOn(() => startRequest(req));
                else pendingRun = req;
                break;
            }
            case 'reset': if (session) powerOn(() => session.powerOn({ ejectTape: m.ejectTape !== false })); break;
            case 'powerOff': powerOff(); break;
            case 'mountTape':
                if (fm7 && !session.mountTape(fromBase64(m.t77))) showState('error', `T77 の装着に失敗しました${m.name ? ` (${m.name})` : ''}`);
                break;
            case 'ejectTape': if (fm7) fm7.cmt.eject(); break;
            case 'clearRecording': if (fm7) fm7.cmt.clearRecording(); break;
            case 'mountDisk': mountDisk(m); break;
            case 'ejectDisk': if (drives) drives.eject(m.drive); break;
            case 'exportDisk': reply(m.replyTo, true, toBase64(new Uint8Array(fm7.saveDiskImage(m.drive)))); break;
            case 'diskName': if (drives) { drives.names[m.drive] = m.name; renderDrives(); } break;
            case 'syncDisks': if (drives) drives.flush(); reply(m.replyTo, true, null); break;
            case 'enterText': if (session) session.enterText(m.text); break;
            case 'capture': void capture(m); break;
            case 'exportTape': exportTape(m); break;
            case 'playWav': void playWav(m); break;
            default:
                if (typeof m.type === 'string' && m.type.startsWith('dbg')) {
                    if (!debug) reply(m.replyTo, false, null, 'パネルの電源が入っていません');
                    else if (!debug.handle(m, reply)) reply(m.replyTo, false, null, `知らない要求です (${m.type})`);
                }
                break;
        }
    });

    $('power').addEventListener('click', () => {
        if (session && session.state !== 'off') powerOff();
        else post({ type: 'power', on: true });
    });
    // リセットは拡張本体を通す (書き換えていないディスクのファイルを読み直すため)
    $('reset').addEventListener('click', () => { if (session) post({ type: 'reset' }); canvas.focus(); });
    $('fmcard').addEventListener('change', () => { post({ type: 'setFmCard', on: $('fmcard').checked }); applyPads(); applyPrefs(); });
    for (let i = 0; i < 2; i++) {
        $(`joy${i}`).addEventListener('change', () => {
            padPrefs[i] = $(`joy${i}`).value;
            applyPads();
            post({ type: 'setJoystick', pads: padPrefs });
        });
    }
    window.addEventListener('gamepadconnected', applyPads);
    window.addEventListener('gamepaddisconnected', applyPads);
    for (let d = 0; d < DRIVES; d++) {
        $(`diskpick${d}`).addEventListener('click', () => post({ type: 'pickDisk', drive: d }));
        $(`disknew${d}`).addEventListener('click', () => post({ type: 'newDisk', drive: d }));
        $(`disksave${d}`).addEventListener('click', () => post({ type: 'saveDisk', drive: d }));
        $(`diskeject${d}`).addEventListener('click', () => post({ type: 'ejectDisk', drive: d }));
        $(`diskindex${d}`).addEventListener('change', () => {
            const index = Number($(`diskindex${d}`).value);
            if (drives.select(d, index)) post({ type: 'diskSelected', drive: d, index });
        });
    }
    for (const r of document.querySelectorAll('input[name="bootMode"]')) {
        r.addEventListener('change', () => { if (r.checked) post({ type: 'setBootMode', bootMode: r.value }); });
    }
    $('tape').addEventListener('click', () => post({ type: 'pickTape' }));
    $('eject').addEventListener('click', () => { if (fm7) fm7.cmt.eject(); });
    $('rewind').addEventListener('click', () => { if (fm7) fm7.cmt.rewind(); });
    $('clearrec').addEventListener('click', () => post({ type: 'clearRecording' }));
    $('pause').addEventListener('click', () => { if (debug) debug.togglePause(); canvas.focus(); });
    $('mute').addEventListener('click', () => { muted = !muted; applyPrefs(); });
    // 動かしている間は音だけ変え、離したときに保存する
    $('volume').addEventListener('input', () => { muted = false; prefs = { ...prefs, volume: Number($('volume').value) }; applyPrefs(); });
    $('volume').addEventListener('change', () => setPref('volume', Number($('volume').value)));
    $('mouse').addEventListener('change', () => setPref('mouse', $('mouse').value));
    $('arrows').addEventListener('change', () => { setPref('arrowsToKeypad', $('arrows').checked); canvas.focus(); });
    $('savet77').addEventListener('click', () => post({ type: 'saveTape', format: 't77' }));
    $('savewav').addEventListener('click', () => post({ type: 'saveTape', format: 'wav' }));
    $('sendwav').addEventListener('click', () => post({ type: 'pickWavToSend' }));
    $('pickfolder').addEventListener('click', () => post({ type: 'pickRomFolder' }));
    $('clearroms').addEventListener('click', () => post({ type: 'clearRomFiles' }));

    post({ type: 'ready' });
}

if (typeof acquireVsCodeApi === 'function' && typeof document !== 'undefined') startWebview();
