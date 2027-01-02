// SPDX-License-Identifier: MIT
// Copyright (c) 2026 7032 / Naomitsu Tsugiiwa
// =============================================================================
// api.js — 公開 API の入口 (webext7-api.d.ts の WebExt7Exports と WebExt7ApiV1)
//
//   activate が返すのは createExports の戻り値。getApi(1) で V1 の API を渡す。
//   中身は Controller (controller.js) に任せる。
//   vscode に依存しないので Node のテストから偽の Controller で確かめられる。
// =============================================================================

export const API_MAJOR = 1;
export const API_MINOR = 1;

/** V1.0 で全部ある能力 (webext7-api.d.ts の Capability) */
export const CAPABILITIES_V1 = ['panel', 'machine', 'rom', 'tape', 'startupText', 'screen', 'tapeCapture', 'sendWav'];
/** V1.1 で足した能力 */
export const CAPABILITIES_V1_1 = ['debug'];

/**
 * debug 能力 (webext7-api.d.ts の WebExt7DebugApi)
 * @returns {import('../../webext7-api').WebExt7DebugApi}
 */
export function createDebugApi(ctrl) {
    return Object.freeze({
        loadBinary: (bytes, org) => ctrl.debugLoadBinary(bytes, org),
        loadLoadM: (bytes) => ctrl.debugLoadLoadM(bytes),
        setPC: (addr) => ctrl.debugSetPC(addr),
        run: () => ctrl.debugRun(),
        halt: () => ctrl.debugHalt(),
        readMemory: (addr, length) => ctrl.debugReadMemory(addr, length),
        writeMemory: (addr, bytes) => ctrl.debugWriteMemory(addr, bytes),
        setBreakpoints: (addrs) => ctrl.debugSetBreakpoints(addrs),
        onBreakpointHit: ctrl.onBreakpointHit,
        onHalt: ctrl.onHalt,
        start: (request) => ctrl.debugStart(request),
        getRegisters: () => ctrl.debugGetRegisters(),
        setRegisters: (regs) => ctrl.debugSetRegisters(regs),
        stepInstruction: (count) => ctrl.debugStepInstruction(count),
        get isHalted() { return ctrl.isHalted; },
    });
}

/**
 * @param {object} ctrl Controller (controller.js) と同じ形のもの
 * @returns {import('../../webext7-api').WebExt7ApiV1}
 */
export function createApiV1(ctrl) {
    const api = {
        apiMajor: API_MAJOR,
        apiMinor: API_MINOR,
        capabilities: new Set([...CAPABILITIES_V1, ...CAPABILITIES_V1_1]),

        openPanel: (options) => ctrl.openPanel(options),
        get isPanelOpen() { return ctrl.isPanelOpen; },

        getConfig: () => ctrl.getConfig(),
        onDidChangeConfig: ctrl.onDidChangeConfig,

        reset: (options) => ctrl.reset(options),
        mountTape: (t77, options) => ctrl.mountTape(t77, options),
        enterText: (text) => ctrl.enterText(text),
        runTape: (request) => ctrl.runTape(request),

        getState: () => ctrl.getState(),
        onDidChangeState: ctrl.onDidChangeState,
        onDidEnd: ctrl.onDidEnd,

        captureScreen: (kind) => ctrl.captureScreen(kind),

        exportTape: (format) => ctrl.exportTape(format),
        sendWav: (wav, options) => ctrl.sendWav(wav, options),

        debug: createDebugApi(ctrl),
    };
    return Object.freeze(api);
}

/** @returns {import('../../webext7-api').WebExt7Exports} */
export function createExports(ctrl) {
    const v1 = createApiV1(ctrl);
    return Object.freeze({
        apiMajors: Object.freeze([API_MAJOR]),
        getApi(major) {
            return major === API_MAJOR ? v1 : undefined;
        },
    });
}
