// SPDX-License-Identifier: MIT
// Copyright (c) 2026 7032 / Naomitsu Tsugiiwa
// =============================================================================
// screen.js — テキスト画面の読み取り (Ready の検出と captureScreen('text') に使う)
//
//   VRAM (640×200、3 面の OR) を 8×8 の文字パターンと突き合わせる。文字パターンは
//   FM-7 / FM-77 では SUBSYS_C.ROM の欄の先頭 2KB、AV 系では SUBSYSCG.ROM の欄の先頭 2KB
//   (AV 系はキャラクタジェネレータが別の ROM にある)。
//   WIDTH 40 のとき 1 文字は横 16 ドット (パターンを横 2 倍)、20 行のとき 1 行は縦 10 ライン。
//   今の呼び出し側は、どれも 40 桁 × 20 行として読む。
// =============================================================================

export class TextScreen {
    /**
     * @param {Uint8Array} font 8×8 の文字パターン 256 字 (2KB 以上)
     * @param {number} [width] 40 か 80
     * @param {number} [lines] 20 か 25
     */
    constructor(font, width = 40, lines = 20) {
        this.width = width;
        this.lines = lines;
        this.cellW = width === 40 ? 16 : 8;
        this.pitch = lines === 20 ? 10 : 8;
        // パターン (8 バイトを文字列化) → 文字。先に登録したものを優先する
        this.map = new Map();
        const add = (code, ch) => {
            const key = Array.from(font.subarray(code * 8, code * 8 + 8)).join(',');
            if (!this.map.has(key)) this.map.set(key, ch);
        };
        this.map.set('0,0,0,0,0,0,0,0', ' ');
        this.map.set('255,255,255,255,255,255,255,255', ' ');   // カーソル・反転表示の空白
        for (let c = 0x20; c <= 0x7E; c++) add(c, String.fromCharCode(c));
        for (let c = 0xA1; c <= 0xDF; c++) add(c, String.fromCharCode(0xFF61 + (c - 0xA1)));
        for (let c = 0; c < 256; c++) add(c, '#');
    }

    /** 1 文字セルの 8×8 パターン (3 面の OR) */
    _cell(vram, col, row) {
        const x0 = col * this.cellW, y0 = row * this.pitch;
        const step = this.cellW / 8;
        const pat = new Array(8);
        for (let r = 0; r < 8; r++) {
            const line = (y0 + r) * 80;
            let bits = 0;
            for (let x = 0; x < 8; x++) {
                const px = x0 + x * step;
                const i = line + (px >> 3), m = 0x80 >> (px & 7);
                if ((vram[i] | vram[0x4000 + i] | vram[0x8000 + i]) & m) bits |= 0x80 >> x;
            }
            pat[r] = bits;
        }
        return pat;
    }

    /** @returns {string[]} 各行の文字列 (文字の割り当ての無いパターンは '#'、どのパターンとも合わないセルは '?') */
    read(vram) {
        const out = [];
        for (let row = 0; row < this.lines; row++) {
            let s = '';
            for (let col = 0; col < this.width; col++) {
                const pat = this._cell(vram, col, row);
                let ch = this.map.get(pat.join(','));
                if (ch === undefined) ch = this.map.get(pat.map((b) => b ^ 0xFF).join(','));  // 反転表示
                if (ch === undefined) ch = (pat.every((b) => b === 0xFF) || pat.every((b) => b === 0)) ? ' ' : '?';
                s += ch;
            }
            out.push(s);
        }
        return out;
    }
}

/** 空白でない最後の行が `Ready` だけか (BASIC が入力を待っている) */
export function lastLineIsReady(lines) {
    for (let i = lines.length - 1; i >= 0; i--) {
        const l = lines[i].replace(/\s+$/, '');
        if (l !== '') return l === 'Ready';
    }
    return false;
}

export const COLOR_SCREEN_WIDTH = 640;
export const COLOR_SCREEN_HEIGHT = 200;

/**
 * 画面の色番号の並び (captureScreen('colors'))。横 640 × 縦 200 の 128000 バイト、行優先。
 * 各ドットは TTL パレットを通した色番号 (0〜7): palette[(G << 2) | (R << 1) | B] & 7。
 * B・R・G はバンク 0 の $0000 / $4000 / $8000 の面の同じビット (1 ライン 80 バイト。スクロールは掛けない)。
 * 表示から外した面 ($FD37 のビット 4〜6) は 0 として合わせる。
 * @param {{ vramBanks: Uint8Array[], palette: Uint8Array, planeMaskBits: number }} display
 */
export function colorIndices(display) {
    const vram = display.vramBanks[0];
    const pal = display.palette;
    const mask = display.planeMaskBits | 0;
    const showB = (mask & 0x10) === 0, showR = (mask & 0x20) === 0, showG = (mask & 0x40) === 0;
    const out = new Uint8Array(COLOR_SCREEN_WIDTH * COLOR_SCREEN_HEIGHT);
    const rowBytes = COLOR_SCREEN_WIDTH / 8;
    let o = 0;
    for (let i = 0; i < rowBytes * COLOR_SCREEN_HEIGHT; i++) {
        const b = showB ? vram[i] : 0;
        const r = showR ? vram[0x4000 + i] : 0;
        const g = showG ? vram[0x8000 + i] : 0;
        for (let bit = 0x80; bit !== 0; bit >>= 1) {
            const n = ((g & bit) ? 4 : 0) | ((r & bit) ? 2 : 0) | ((b & bit) ? 1 : 0);
            out[o++] = pal[n] & 7;
        }
    }
    return out;
}
