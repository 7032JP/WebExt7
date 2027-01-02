// SPDX-License-Identifier: MIT
// Copyright (c) 2026 7032 / Naomitsu Tsugiiwa
// =============================================================================
// disks.js — ディスクドライブ 0 / 1 の出し入れと、書き込みの取り出し (DOM に依存しない)
//
//   ディスクの中身の持ち主は拡張本体 (controller.js)。ここでは装着したものをコアへ渡し、
//   BASIC などが書き込んだら、書き込みが WRITE_SETTLE_MS 途切れたところで中身を拡張本体へ返す
//   (パネルを閉じても書いたものが残るように)。
//   イメージの種類 (D77・2D / 2DD のベタ・HFE) の見分けと、D77 への書き出しはコアが行う。
// =============================================================================

import { FloppyImage } from '#webm7/fdc.js';

export const DRIVES = 2;
export const WRITE_SETTLE_MS = 500;

/** 論理フォーマット済みの空のディスク (D77)。大きさは 40 / 80 シリンダ × 2 面 × 16 セクタ × 256 バイト */
export function blankDisk(kind) {
    const cylinders = kind === '2DD' ? 80 : 40;
    const d = new FloppyImage();
    d.parseRaw2D(new ArrayBuffer(cylinders * 2 * 16 * 256));
    d.formatForFBasic();
    d.name = kind === '2DD' ? 'BLANK_2DD' : 'BLANK_2D';
    return new Uint8Array(d.serializeD77());
}

export class DiskDrives {
    /**
     * @param {object} p
     * @param {object} p.fm7 コアの FM7 (またはそれを継いだもの)
     * @param {(drive: number, data: Uint8Array) => void} p.onWritten 書き込みが途切れたとき
     * @param {() => void} [p.onChange] 装着・取り出し・枚の切り替えで表示が変わるとき
     */
    constructor({ fm7, onWritten, onChange }) {
        this.fm7 = fm7;
        this.onWritten = onWritten;
        this.onChange = onChange || (() => {});
        this.names = new Array(DRIVES).fill('');
        this._unsent = new Array(DRIVES).fill(false);
        this._timer = null;
    }

    /** @returns {{ name: string, disks: string[], index: number, geometry: object | null } | null} */
    info(drive) {
        const g = this.fm7.fdc.getGeometry(drive);
        const list = this.fm7.fdc.getDiskList(drive);
        if (!g && list.names.length === 0) return null;
        return { name: this.names[drive], disks: list.names, index: list.index, geometry: g };
    }

    /** 装着する。読めないイメージなら false (入っていたディスクはそのまま) */
    mount(drive, data, name = '', index = 0) {
        const buf = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
        if (!this.fm7.loadDisk(drive, buf, index)) return false;
        this.fm7.clearDiskDirty(drive);
        this.names[drive] = name;
        this._unsent[drive] = false;
        this.onChange();
        return true;
    }

    eject(drive) {
        this.fm7.fdc.ejectDisk(drive);
        this.names[drive] = '';
        this._unsent[drive] = false;
        this.onChange();
    }

    /** 1 つのイメージに複数枚入っているときの切り替え */
    select(drive, index) {
        const ok = this.fm7.fdc.selectDisk(drive, index);
        if (ok) this.onChange();
        return ok;
    }

    /** 1 フレームごと: 新しい書き込みがあれば、途切れるのを待って返す */
    poll() {
        for (let d = 0; d < DRIVES; d++) {
            if (!this.fm7.isDiskDirty(d)) continue;
            this.fm7.clearDiskDirty(d);
            this._unsent[d] = true;
            clearTimeout(this._timer);
            this._timer = setTimeout(() => this.flush(), WRITE_SETTLE_MS);
        }
    }

    /** まだ返していない書き込みをすぐ返す */
    flush() {
        clearTimeout(this._timer);
        this._timer = null;
        for (let d = 0; d < DRIVES; d++) {
            if (!this._unsent[d] && !this.fm7.isDiskDirty(d)) continue;
            this._unsent[d] = false;
            this.fm7.clearDiskDirty(d);
            const buf = this.fm7.saveDiskImage(d);
            if (buf) this.onWritten(d, new Uint8Array(buf));
        }
    }
}
