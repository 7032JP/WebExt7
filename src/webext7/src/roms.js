// SPDX-License-Identifier: MIT
// Copyright (c) 2026 7032 / Naomitsu Tsugiiwa
// =============================================================================
// roms.js — ROM の欄の純粋な部分 (vscode にも DOM にも依存しない)
//
//   - 機種ごとに表示する欄と、その欄の要否 (起動の判定に数える欄は
//     WebM7 の Web UI の電源投入の判定と同じ)
//   - 欄ごとの同梱互換 ROM のファイル (WebM7 の公開 UI の同梱互換の割り当てと同じ)
//   - フォルダの中のファイル名と欄の突き合わせ (大文字小文字を区別しない)
//   - 欄ごとの供給元・読込状態 (builtin / loaded / filled / missing / error) と、
//     ROM Set の表示・起動できるかの判定
//
// 拡張本体 (Node) とテストから使う。欄の名前・状態の名前は webext7-api.d.ts と同じ。
// =============================================================================

/** 機種の並び (機種タブの順) */
export const MACHINES = ['fm7', 'fm77', 'fm77av', 'fm77av20', 'fm77av40', 'fm77av20ex', 'fm77av40ex'];

/** 機種タブの表示名 */
export const MACHINE_LABELS = {
    fm7: 'FM-7', fm77: 'FM-77', fm77av: 'FM77AV', fm77av20: 'FM77AV20',
    fm77av40: 'FM77AV40', fm77av20ex: 'FM77AV20EX', fm77av40ex: 'FM77AV40EX',
};

/** 欄の並び (ROM 欄の表示順) */
export const SLOTS = [
    'fbasic', 'bootdos', 'bootbas', 'subsys_c', 'kanji',
    'initiate', 'subsys_a', 'subsys_b', 'cg',
    'kanji2', 'extsub', 'dicrom',
];

/** 欄の表示名 (利用者が自分の ROM を読み込むときのファイル名) */
export const SLOT_LABELS = {
    fbasic: 'FBASIC30.ROM', bootdos: 'BOOT_DOS.ROM', bootbas: 'BOOT_BAS.ROM',
    subsys_c: 'SUBSYS_C.ROM', kanji: 'KANJI.ROM', initiate: 'INITIATE.ROM',
    subsys_a: 'SUBSYS_A.ROM', subsys_b: 'SUBSYS_B.ROM', cg: 'SUBSYSCG.ROM',
    kanji2: 'KANJI2.ROM', extsub: 'EXTSUB.ROM', dicrom: 'DICROM.ROM',
};

/**
 * 欄ごとに受け付ける大きさ (バイト)。コアの読み込みの大きさに合わせる。
 * SUBSYS_A / SUBSYS_B は 8KB と 10KB の両方の形がある (コアの loadSubROM_A / _B)。
 */
export const SLOT_SIZES = {
    fbasic: [0x7C00], bootdos: [0x200], bootbas: [0x200], subsys_c: [0x2800],
    kanji: [0x20000], initiate: [0x2000], subsys_a: [0x2000, 0x2800],
    subsys_b: [0x2000, 0x2800], cg: [0x2000], kanji2: [0x20000],
    extsub: [0xC000], dicrom: [0x40000],
};

/** 同梱互換 ROM の全ファイル (拡張に同梱するもの。15 本) */
export const BUILTIN_FILES = [
    '7tbasic3.rom', 'boot_bas.rom', 'boot_dos.rom', 'subsys_c.rom',
    'initav1.rom', 'initbase.rom', 'initex.rom', 'initiate.rom',
    'subsys_a.rom', 'subsys_b.rom', 'subsyscg.rom',
    'kanji.rom', 'kanji2.rom', 'extsub.rom', 'dicrom.rom',
];

export function isAVMachine(machine) {
    return machine !== 'fm7' && machine !== 'fm77';
}

/** 起動モードの値を正す (未知の値は basic) */
export function normalizeBootMode(v) {
    return v === 'dos' ? 'dos' : 'basic';
}

/** 機種の値を正す (未知の値は fm7) */
export function normalizeMachine(v) {
    return MACHINES.includes(v) ? v : 'fm7';
}

/**
 * ドライブ 0 にディスクがあるときだけ必須の欄 (AV 系の SUBSYS_A / SUBSYS_B。WebM7 の Web UI と同じ)。
 * 要否は 'optional' として返し、resolveSlots の hasDisk が真のときだけ起動の判定に数える。
 */
export const DISK_ONLY_SLOTS = ['subsys_a', 'subsys_b'];

/**
 * パネルのバッジの区分。要否 (RomRequirement) に、ディスクのときだけ必須の欄 ('requiredWithDisk') を足し、
 * AV 系の BOOT_DOS / BOOT_BAS ('optional') を WebM7 の欄と同じ「DOS時必須」「BASIC時必須」にしたもの。
 * 'requiredWithDisk' はパネルの表示だけに使い、API には出さない。
 */
export function badgeOf(slot, requirement) {
    if (requirement !== 'optional') return requirement;
    if (DISK_ONLY_SLOTS.includes(slot)) return 'requiredWithDisk';
    // AV 系の BOOT_DOS / BOOT_BAS は WebM7 の欄と同じく FM-7 / FM-77 と同じバッジを出す
    if (slot === 'bootdos') return 'requiredForDosBoot';
    if (slot === 'bootbas') return 'requiredForBasicBoot';
    return requirement;
}

/**
 * 機種で表示する欄と要否。表示しない欄は含めない。
 * 必須は WebM7 の Web UI の電源投入の判定と同じ欄だけ: FBASIC30・SUBSYS_C、FM-7 / FM-77 の
 * 起動モードに応じた BOOT_BAS / BOOT_DOS、AV 系の INITIATE (と、ディスクがあるときの SUBSYS_A / SUBSYS_B)。
 * KANJI・SUBSYSCG・KANJI2・EXTSUB・DICROM は 'optional' で、無ければ同梱互換で補うだけで起動は止めない。
 * AV 系の BOOT_DOS / BOOT_BAS は WebM7 の Web UI と同じくコアへ読み込み (使うかどうかはコアが決める)、
 * 起動の判定には数えないので
 * 'optional' (パネルのバッジは WebM7 の欄と同じ「DOS時必須」「BASIC時必須」。badgeOf)。
 * AV 系の SUBSYS_A / SUBSYS_B は「ディスク時必須」で、ここでは 'optional' (DISK_ONLY_SLOTS)。
 * @returns {{ slot: string, requirement: string }[]}
 */
export function slotsForMachine(machine) {
    const av = isAVMachine(machine);
    const out = [
        { slot: 'fbasic', requirement: 'required' },
        { slot: 'bootdos', requirement: av ? 'optional' : 'requiredForDosBoot' },
        { slot: 'bootbas', requirement: av ? 'optional' : 'requiredForBasicBoot' },
        { slot: 'subsys_c', requirement: 'required' },
        { slot: 'kanji', requirement: 'optional' },
    ];
    if (av) {
        out.push(
            { slot: 'initiate', requirement: 'required' },
            { slot: 'subsys_a', requirement: 'optional' },
            { slot: 'subsys_b', requirement: 'optional' },
            { slot: 'cg', requirement: 'optional' },
        );
    }
    if (machine === 'fm77av40' || machine === 'fm77av40ex') {
        out.push({ slot: 'kanji2', requirement: 'optional' });
    }
    if (machine === 'fm77av40ex') {
        out.push({ slot: 'extsub', requirement: 'optional' }, { slot: 'dicrom', requirement: 'optional' });
    }
    return out;
}

/** その要否で、起動モードを踏まえて必須か */
export function isRequiredFor(requirement, bootMode) {
    if (requirement === 'required') return true;
    if (requirement === 'requiredForBasicBoot') return bootMode !== 'dos';
    if (requirement === 'requiredForDosBoot') return bootMode === 'dos';
    return false;
}

/**
 * 欄の同梱互換 ROM のファイル名。INITIATE.ROM は機種ごとに別のもの
 * (WebM7 の同梱互換の割り当てと同じ)。
 */
export function builtinFileFor(slot, machine) {
    switch (slot) {
        case 'fbasic': return '7tbasic3.rom';
        case 'bootdos': return 'boot_dos.rom';
        case 'bootbas': return 'boot_bas.rom';
        case 'subsys_c': return 'subsys_c.rom';
        case 'kanji': return 'kanji.rom';
        case 'initiate':
            return {
                fm77av: 'initav1.rom', fm77av20: 'initbase.rom', fm77av40: 'initiate.rom',
                fm77av20ex: 'initex.rom', fm77av40ex: 'initex.rom',
            }[machine] || 'initiate.rom';
        case 'subsys_a': return 'subsys_a.rom';
        case 'subsys_b': return 'subsys_b.rom';
        case 'cg': return 'subsyscg.rom';
        case 'kanji2': return 'kanji2.rom';
        case 'extsub': return 'extsub.rom';
        case 'dicrom': return 'dicrom.rom';
        default: return null;
    }
}

/** 大きさが欄に合うか */
export function sizeFits(slot, size) {
    return (SLOT_SIZES[slot] || []).includes(size);
}

/**
 * フォルダの中のファイル名を欄の表示名と突き合わせる (大文字小文字を区別しない)。
 * @param {string[]} names フォルダの中のファイル名
 * @returns {Record<string, string>} 欄 → 見つかったファイル名 (見つからない欄は含めない)
 */
export function matchFolder(names) {
    const out = {};
    for (const slot of SLOTS) {
        const want = SLOT_LABELS[slot].toLowerCase();
        const hit = names.find((n) => n.toLowerCase() === want);
        if (hit !== undefined) out[slot] = hit;
    }
    return out;
}

/**
 * 欄ごとの状態を決める。
 * @param {object} p
 * @param {string} p.machine
 * @param {string} p.bootMode
 * @param {Record<string, 'user'>} p.sources 欄 → 'user' (無い欄は同梱互換)
 * @param {Record<string, string>} p.files 欄 → 自分の ROM の URI の文字列
 * @param {(slot: string) => { ok: true, size: number } | { ok: false, reason: 'notFound' | 'unreadable', message?: string }} p.probeUser
 *        自分の ROM のファイルを読んだ結果 (指定のある欄だけ呼ばれる)
 * @param {(slot: string) => boolean} p.hasBuiltin 同梱互換のファイルがあるか
 * @param {boolean} [p.hasDisk] ドライブ 0 にディスクがあるか
 * @returns {{ roms: object[], bootable: boolean, blocking: string[], romSetLabel: string, feed: Record<string, 'user' | 'builtin'> }}
 *          blocking は起動を止めている必須の欄の表示名 (bootable が true なら空)。
 *          feed は電源投入時にコアへ読み込む供給元 (読み込まない欄は含めない)
 */
export function resolveSlots({ machine, bootMode, sources = {}, files = {}, probeUser, hasBuiltin, hasDisk = false }) {
    const roms = [];
    const feed = {};
    const blocking = [];
    let userCount = 0, filledCount = 0;
    for (const { slot, requirement } of slotsForMachine(machine)) {
        const label = SLOT_LABELS[slot];
        const source = sources[slot] === 'user' ? 'user' : 'builtin';
        const userFile = source === 'user' && files[slot] ? files[slot] : undefined;
        const builtinOk = hasBuiltin(slot);
        let status, message;
        if (source === 'user') {
            userCount++;
            const r = userFile ? probeUser(slot) : { ok: false, reason: 'notFound' };
            if (r.ok && sizeFits(slot, r.size)) {
                status = 'loaded';
                feed[slot] = 'user';
            } else if (r.ok) {
                status = 'error';
                message = `大きさが合いません (${r.size} バイト。期待 ${SLOT_SIZES[slot].join(' / ')} バイト)`;
            } else if (r.reason === 'unreadable') {
                status = 'error';
                message = r.message || 'ファイルを読めません';
            } else if (builtinOk) {
                status = 'filled';
                message = userFile ? 'ファイルが見つからないため同梱互換で補っています' : '未登録のため同梱互換で補っています';
                feed[slot] = 'builtin';
                filledCount++;
            } else {
                status = 'missing';
                message = 'ファイルが見つかりません';
            }
        } else if (builtinOk) {
            status = 'builtin';
            feed[slot] = 'builtin';
        } else {
            status = 'missing';
            message = '同梱互換 ROM が見つかりません';
        }
        const needed = isRequiredFor(requirement, bootMode) || (hasDisk && DISK_ONLY_SLOTS.includes(slot));
        if (needed && status !== 'builtin' && status !== 'loaded' && status !== 'filled') blocking.push(label);
        const st = { slot, label, requirement, source, status };
        if (userFile) st.userFile = userFile;
        if (message) st.message = message;
        roms.push(st);
    }
    let romSetLabel = '同梱互換 ROM';
    if (userCount > 0) {
        romSetLabel += ` ＋ 自分の ROM ${userCount} 件`;
        if (filledCount > 0) romSetLabel += `（${filledCount} 件を補完中）`;
    }
    return { roms, bootable: blocking.length === 0, blocking, romSetLabel, feed };
}
