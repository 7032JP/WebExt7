#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// fetch_parts.mjs — WebExt7 が使う公開済みの成果物を取得し、確かめて build/parts/ に置く
//
//   node src/webext7/scripts/fetch_parts.mjs            固定したバージョンを取得する (置いてあれば確かめるだけ)
//   node src/webext7/scripts/fetch_parts.mjs --pin webm7=<タグかコミット> [altroms=<タグかコミット>]
//                                                        固定するバージョンを変える (parts.lock.json を書き換える)
//   node src/webext7/scripts/fetch_parts.mjs --local webm7=<フォルダ>
//                                                        手元の WebM7 の一式 (公開物と同じ並びのフォルダ) で試す。
//                                                        build/parts/LOCAL を残し、.vsix の名前に -local が付く
//
//   build/parts/webm7/    WebM7 のコアと画面・音・キーの部品 (core/)、ライセンスの文書、アイコン
//   build/parts/altroms/  互換 ROM 15 本と権利表示の文書
//
// バージョンとファイルごとの SHA-256 は parts.lock.json に固定する。どれか一つでも合わなければ失敗にする。
// 取得は公開リポジトリから読むだけで、認証は要らない。

import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { BUILTIN_FILES } from '../src/roms.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const PROJECT = resolve(HERE, '..', '..', '..');
const LOCK = join(HERE, '..', 'parts.lock.json');
export const PARTS = join(PROJECT, 'build', 'parts');
const LOCAL_MARK = join(PARTS, 'LOCAL');

const REPOS = { webm7: '7032JP/WebM7', altroms: '7032JP/7032AltROMs' };
const NOTICES = ['LICENSE', 'LICENSE-MIT.md', 'LICENSE-FONT.md', 'docs/LEGAL.md'];
const WANTED = {
    webm7: (f) => /^core\/[^/]+$/.test(f) || /^LICENSE[^/]*$/.test(f) || f === 'icons/icon-192.png',
    altroms: (f) => NOTICES.includes(f) || BUILTIN_FILES.some((r) => f === `roms/${r}`),
};
/** 置き場所での相対パス (ROM はフォルダの直下に置く) */
const placed = (f) => f.replace(/^roms\//, '');
const sha256 = (b) => createHash('sha256').update(b).digest('hex');

function run(cmd, args) {
    const r = spawnSync(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 28 });
    if (r.status !== 0) throw new Error(`${cmd} ${args[0]} が失敗しました`);
    return r.stdout;
}

/** リポジトリの一つのバージョンを展開したフォルダを fn に渡す */
function withSource(repo, commit, fn) {
    const tmp = join(PROJECT, 'build', `parts-tmp-${process.pid}`);
    mkdirSync(join(tmp, 'x'), { recursive: true });
    try {
        run('curl', ['-fsSL', '--retry', '3', '-o', join(tmp, 'a.tgz'), `https://codeload.github.com/${repo}/tar.gz/${commit}`]);
        run('tar', ['-xzf', join(tmp, 'a.tgz'), '-C', join(tmp, 'x'), '--strip-components=1']);
        return fn(join(tmp, 'x'));
    } finally { rmSync(tmp, { recursive: true, force: true }); }
}

function listFiles(dir) {
    return readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
        .map((e) => relative(dir, join(e.parentPath, e.name)).split('\\').join('/')).sort();
}

/** 合わないファイルの一覧 (空なら合格) */
export function verifyPart(name, lock, dir = join(PARTS, name)) {
    return Object.entries(lock[name].files)
        .filter(([f, h]) => !existsSync(join(dir, placed(f))) || sha256(readFileSync(join(dir, placed(f)))) !== h).map(([f]) => f);
}

/** 互換 ROM の一式に添える、ハッシュの一覧と説明を dir に書く */
function writeAltromsNotes(dir, lock) {
    writeFileSync(join(dir, 'SHA256SUMS'), Object.entries(lock.altroms.files).map(([f, h]) => `${h}  ${placed(f)}\n`).join(''));
    writeFileSync(join(dir, 'README.md'), readFileSync(join(HERE, 'altroms-readme.md'), 'utf8').replaceAll('{{TAG}}', lock.altroms.tag));
}

function place(name, lock, src) {
    const dst = join(PARTS, name), next = `${dst}.new`;
    rmSync(next, { recursive: true, force: true });
    for (const f of Object.keys(lock[name].files)) {
        mkdirSync(dirname(join(next, placed(f))), { recursive: true });
        cpSync(join(src, f), join(next, placed(f)));
    }
    const bad = verifyPart(name, lock, next);
    if (bad.length) { rmSync(next, { recursive: true, force: true }); throw new Error(`${name}: 固定した内容と合いません: ${bad.join(', ')}`); }
    if (name === 'altroms') writeAltromsNotes(next, lock);
    rmSync(dst, { recursive: true, force: true });
    renameSync(next, dst);
}

/** タグかコミットを解決して、parts.lock.json の 1 件を作る */
function pin(name, ref) {
    const refs = run('git', ['ls-remote', `https://github.com/${REPOS[name]}`]).toString().trim().split('\n').map((l) => l.split('\t'));
    const of = (r) => refs.find(([, n]) => n === r)?.[0];
    const commit = of(`refs/tags/${ref}^{}`) ?? of(`refs/tags/${ref}`) ?? (/^[0-9a-f]{40}$/.test(ref) ? ref : null);
    if (!commit) throw new Error(`${REPOS[name]} に ${ref} がありません (タグか 40 桁のコミットで指定する)`);
    return withSource(REPOS[name], commit, (src) => {
        const files = Object.fromEntries(listFiles(src).filter(WANTED[name]).map((f) => [f, sha256(readFileSync(join(src, f)))]));
        return { repo: REPOS[name], tag: ref, commit, files };
    });
}

function main(argv) {
    const mode = argv[0]?.startsWith('--') ? argv.shift() : null;
    const pairs = argv.map((a) => a.split(/=(.*)/s).slice(0, 2));
    if (![null, '--pin', '--local'].includes(mode) || (!mode && pairs.length) || (mode && !pairs.length) || pairs.some(([n, v]) => !(n in REPOS) || !v)
        || (mode === '--local' && pairs.some(([n]) => n !== 'webm7'))) {
        console.error('fetch_parts.mjs: 使い方はこのファイルの先頭にあります'); return 2;
    }
    const lock = existsSync(LOCK) ? JSON.parse(readFileSync(LOCK, 'utf8')) : {};
    if (mode === '--pin') {
        for (const [n, ref] of pairs) lock[n] = pin(n, ref);
        writeFileSync(LOCK, JSON.stringify(lock, null, 2) + '\n');
    }
    if (mode === '--local') {
        const src = resolve(pairs[0][1]), dst = join(PARTS, 'webm7');
        rmSync(dst, { recursive: true, force: true });
        for (const f of listFiles(src).filter(WANTED.webm7)) cpSync(join(src, f), join(dst, f));
        writeFileSync(LOCAL_MARK, 'webm7\n');
        console.log('fetch_parts.mjs: 公開前の WebM7 の一式を置きました (試し用)');
        return 0;
    }
    rmSync(LOCAL_MARK, { force: true });
    for (const name of Object.keys(REPOS)) {
        if (verifyPart(name, lock).length || mode === '--pin') withSource(lock[name].repo, lock[name].commit, (src) => place(name, lock, src));
        else if (name === 'altroms') writeAltromsNotes(join(PARTS, name), lock);   // 取得済みでも、説明の直しは反映する
        console.log(`fetch_parts.mjs: ${name} ${lock[name].tag} (${lock[name].commit.slice(0, 12)}、${Object.keys(lock[name].files).length} ファイル) を確かめました`);
    }
    return 0;
}

/** 公開前の一式で試しているか */
export const isLocal = () => existsSync(LOCAL_MARK);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try { process.exit(main(process.argv.slice(2))); } catch (e) { console.error(`fetch_parts.mjs: ${e.message}`); process.exit(1); }
}
