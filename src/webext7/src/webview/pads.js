// SPDX-License-Identifier: MIT
// Copyright (c) 2026 7032 / Naomitsu Tsugiiwa
// =============================================================================
// pads.js — ジョイスティック 1 / 2 へのゲームパッドの割り当て (DOM に依存しない)
//
//   割り当ての値: 'auto' (もう一方で使っていない最初のパッド)、'' (なし)、パッドの名前。
//   同じ名前のパッドが 2 つあるときは、2 つ目から名前の後ろに番号を付けて区別する。
//   パッドの読み取りと FM-7 の入力への変換は webui の FM7Browser が行う。
// =============================================================================

export const DEFAULT_PADS = ['auto', ''];

/** つながっているパッドの一覧。@returns {{ key: string, index: number }[]} */
export function listPads(gamepads) {
    const seen = new Map();
    const out = [];
    for (const gp of gamepads || []) {
        if (!gp || !gp.connected) continue;
        const id = gp.id || `Gamepad ${gp.index}`;
        const n = (seen.get(id) || 0) + 1;
        seen.set(id, n);
        out.push({ key: n === 1 ? id : `${id} #${n}`, index: gp.index });
    }
    return out;
}

/** 保存してある割り当てを正す (未知の形は既定) */
export function normalizePads(v) {
    return DEFAULT_PADS.map((d, i) => (Array.isArray(v) && typeof v[i] === 'string' ? v[i] : d));
}

/** ジョイスティック 1 / 2 に使うパッドの番号 (無ければ null) */
export function assignPads(pads, prefs) {
    const out = prefs.map((p) => pads.find((x) => p !== 'auto' && p !== '' && x.key === p)?.index ?? null);
    prefs.forEach((p, i) => {
        if (p === 'auto') out[i] = pads.find((x) => !out.includes(x.index))?.index ?? null;
    });
    return out;
}
