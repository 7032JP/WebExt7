// SPDX-License-Identifier: MIT
// Copyright (c) 2026 7032 / Naomitsu Tsugiiwa
// =============================================================================
// prefs.js — パネルの操作部の好み: 音量・マウス・矢印キーの使い方 (DOM に依存しない)
//
//   拡張本体は中身を見ずに保存するだけで、読むときはここで正しい形に直す。
//   選択肢は WebM7 のページと同じ。
// =============================================================================

export const MOUSE_KINDS = ['none', 'bus', 'port1', 'port2'];

/** 矢印キーをテンキーの 8 / 2 / 4 / 6 として渡すときの対応 (押したキー → 渡すキー) */
export const ARROWS_TO_KEYPAD = { ArrowUp: 'Numpad8', ArrowDown: 'Numpad2', ArrowLeft: 'Numpad4', ArrowRight: 'Numpad6' };

/** @returns {{ volume: number, mouse: string, arrowsToKeypad: boolean }} volume は 0〜100 */
export function normalizePrefs(p) {
    const v = p && p.volume;
    return {
        volume: Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : 50,
        mouse: p && MOUSE_KINDS.includes(p.mouse) ? p.mouse : 'none',
        arrowsToKeypad: !!(p && p.arrowsToKeypad),
    };
}

/** 実際につなぐマウス。ジョイスティック端子のマウスは、その端子が無い機械 (FM 音源カードの無い FM-7 / FM-77) ではつながない */
export function mouseToConnect(kind, hasPorts) {
    return kind === 'bus' || hasPorts ? kind : 'none';
}
