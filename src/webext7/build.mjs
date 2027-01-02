#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 7032 / Naomitsu Tsugiiwa
// =============================================================================
// build.mjs — WebExt7 (7032.webext7) の束ねと vsix の作成
//
//   node src/webext7/build.mjs [--out DIR] [--vsix]
//
//   DIR (既定 build/webext7/) の ext/ に拡張の中身を作る
//   (--extensionDevelopmentPath にそのまま渡せる):
//     dist/extension.cjs   拡張本体 (Node の拡張ホストで動く CommonJS。vscode は外部)
//     dist/basic.cjs       BASIC の道具 (basic/build.mjs の出力)。syntaxes/、language-configuration.json、LICENSE-BASIC.md も同じ出力から写す
//     dist/webview.js      Webview の仲介 (src/webview/bridge.js) + WebM7 のコアと描画・音・キーの
//                          モジュールを 1 ファイルに (ES Modules)。WebM7 の audio_output.js が AudioWorklet の処理を
//                          自分の隣のファイルから読む指定は、処理を埋め込んだ Blob URL に置き換える (WebM7 のソースは変えない)
//     assets/altroms/      同梱互換 ROM 15 本と、その権利表示文書 (LICENSE / LICENSE-MIT.md /
//                          LICENSE-FONT.md / docs/LEGAL.md / SHA256SUMS / README.md)。
//                          build/parts/altroms/ (scripts/fetch_parts.mjs で取得・検証したもの) から写す
//     LICENSE, LICENSE-ymfm.md, LICENSE-AltROMs.md, LICENSE-Shinonome.md
//                          WebM7 のライセンス文書 (WebM7 の公開イメージと同じ相対位置に置き、文書の中の
//                          相対パスがそのまま辿れるようにする)
//     assets/icon.png      アイコン (WebM7 の icons/icon-192.png の写し)
//     package.json (manifest.json に basic/manifest.json の分を足したもの), README.md, CHANGELOG.md, LICENSE-MIT.md (適用範囲を拡張の中身に合わせたもの), webext7-api.d.ts
//   --vsix   DIR/webext7-<バージョン>.vsix も作る (@vscode/vsce)
//
//   生成物 (build/) はコミットしない。
// =============================================================================

import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import * as esbuild from 'esbuild';
import { BUILTIN_FILES } from './src/roms.js';
import { DEFAULT_OUT as BASIC, buildBasic } from './basic/build.mjs';
import { PARTS, isLocal } from './scripts/fetch_parts.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');
const ALTROMS = join(PARTS, 'altroms');
const WEBM7 = join(PARTS, 'webm7');
const ALTROM_DOCS = ['LICENSE', 'LICENSE-MIT.md', 'LICENSE-FONT.md', 'SHA256SUMS', 'README.md', join('docs', 'LEGAL.md')];
const BASIC_FILES = ['language-configuration.json', 'LICENSE-BASIC.md', join('syntaxes', '7tbasic.tmLanguage.json')];
const WEBM7_DOCS = ['LICENSE', 'LICENSE-ymfm.md', 'LICENSE-AltROMs.md', 'LICENSE-Shinonome.md'];

function parseArgs(argv) {
    const o = { out: join(REPO, 'build', 'webext7'), vsix: false };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--out') o.out = resolve(argv[++i]);
        else if (a === '--vsix') o.vsix = true;
        else { console.error(`build.mjs: 不明な引数: ${a}`); process.exit(2); }
    }
    return o;
}

function copy(src, dst) {
    mkdirSync(dirname(dst), { recursive: true });
    copyFileSync(src, dst);
}

/** 拡張に入れる文書の場所。公開リポジトリでは、リポジトリの直下に置く */
const doc = (f) => [join(HERE, f), join(REPO, f)].find(existsSync);

/** リポジトリの直下に置く、拡張に入るものと同じ文書とアイコン (拡張の中と同じ相対位置) */
export const REPO_FILES = ['README.md', 'CHANGELOG.md', 'LICENSE-MIT.md', 'LICENSE-BASIC.md', ...WEBM7_DOCS, join('assets', 'icon.png'),
    ...ALTROM_DOCS.map((f) => join('assets', 'altroms', f))];

/** package.json に BASIC の道具の分 (basic/manifest.json) を足す。同じ種類の項目は後ろに並べる */
export function mergeBasic(m, basic) {
    const c = { ...m.contributes };
    for (const [k, v] of Object.entries(basic.contributes)) {
        if (k === 'configuration') c[k] = [c[k], v];
        else if (k === 'configurationDefaults') c[k] = { ...c[k], ...v };
        else if (Array.isArray(v)) c[k] = [...(c[k] ?? []), ...v];
        else {   // menus
            c[k] = { ...c[k] };
            for (const [menu, items] of Object.entries(v)) c[k][menu] = [...(c[k][menu] ?? []), ...items];
        }
    }
    const add = (k) => [...new Set([...m[k], ...basic[k]])];
    return {
        ...m, contributes: c, activationEvents: add('activationEvents'), keywords: add('keywords'),
        categories: add('categories').filter((x) => x !== 'Other'),
    };
}

/** 拡張の package.json */
export function extensionManifest() {
    const pkg = JSON.parse(readFileSync(join(HERE, 'manifest.json'), 'utf8'));
    const m = mergeBasic(pkg, JSON.parse(readFileSync(join(HERE, 'basic', 'manifest.json'), 'utf8')));
    m.license = 'SEE LICENSE IN LICENSE';
    m.files = ['dist/**', 'assets/**', 'syntaxes/**', 'language-configuration.json', 'LICENSE*', 'README.md', 'CHANGELOG.md', 'webext7-api.d.ts'];
    return m;
}

/** WebM7 の audio_output.js が AudioWorklet の処理を読む指定 (これを Blob URL に置き換える) */
export const WORKLET_REF = "new URL('./audio-worklet-processor.js', import.meta.url)";

/**
 * esbuild のプラグイン: WebM7 の audio_output.js の WORKLET_REF を、同じフォルダの
 * audio-worklet-processor.js の中身から作る Blob URL に置き換える。Webview では束ねたファイルの隣の
 * ファイルを AudioWorklet に読ませられないため (CSP は blob: を許している)。指定が見つからなければ失敗にする。
 */
function inlineWorklet() {
    return {
        name: 'webext7-inline-worklet',
        setup(b) {
            b.onLoad({ filter: /[\\/]webm7[\\/]core[\\/]audio_output\.js$/ }, (args) => {
                const src = readFileSync(args.path, 'utf8');
                const parts = src.split(WORKLET_REF);
                if (parts.length < 2) return { errors: [{ text: `${args.path} に ${WORKLET_REF} が見つかりません` }] };
                const proc = readFileSync(join(dirname(args.path), 'audio-worklet-processor.js'), 'utf8');
                const head = 'let __webext7Worklet = null;\n'
                    + `const __webext7WorkletUrl = () => __webext7Worklet || (__webext7Worklet = URL.createObjectURL(new Blob([${JSON.stringify(proc)}], { type: 'text/javascript' })));\n`;
                return { contents: head + parts.join('__webext7WorkletUrl()'), loader: 'js', resolveDir: dirname(args.path) };
            });
        },
    };
}

/** Webview の束ね (単一の ES Modules ファイル) */
export async function bundleWebview(outfile) {
    await esbuild.build({
        entryPoints: [join(HERE, 'src', 'webview', 'bridge.js')],
        outfile, bundle: true, platform: 'browser', format: 'esm', target: 'es2022',
        sourcemap: false, logLevel: 'warning', legalComments: 'inline', plugins: [inlineWorklet()],
    });
}

async function main() {
    const opt = parseArgs(process.argv.slice(2));
    if (![join(ALTROMS, 'SHA256SUMS'), join(WEBM7, 'core', 'fm7.js')].every(existsSync)) {
        console.error('build.mjs: build/parts/ がありません (scripts/fetch_parts.mjs で取得する)');
        return 2;
    }
    const ext = join(opt.out, 'ext');
    rmSync(ext, { recursive: true, force: true });
    mkdirSync(join(ext, 'dist'), { recursive: true });

    await esbuild.build({
        entryPoints: [join(HERE, 'src', 'extension', 'extension.js')],
        outfile: join(ext, 'dist', 'extension.cjs'),
        bundle: true, platform: 'node', format: 'cjs', target: 'node18',
        external: ['vscode'], sourcemap: false, logLevel: 'warning', legalComments: 'inline',
    });
    await bundleWebview(join(ext, 'dist', 'webview.js'));
    await buildBasic();

    const manifest = extensionManifest();
    writeFileSync(join(ext, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
    for (const f of ['README.md', 'CHANGELOG.md', 'LICENSE-MIT.md', 'webext7-api.d.ts']) copy(doc(f), join(ext, f));
    copy(join(BASIC, 'basic.cjs'), join(ext, 'dist', 'basic.cjs'));
    for (const f of BASIC_FILES) copy(join(BASIC, f), join(ext, f));
    for (const f of [...BUILTIN_FILES, ...ALTROM_DOCS]) copy(join(ALTROMS, f), join(ext, 'assets', 'altroms', f));
    for (const f of WEBM7_DOCS) copy(join(WEBM7, f), join(ext, f));
    copy(join(WEBM7, 'icons', 'icon-192.png'), join(ext, 'assets', 'icon.png'));

    const size = (p) => statSync(p).size;
    console.log(`build.mjs: ${relative(REPO, ext)}/ (extension.cjs ${size(join(ext, 'dist', 'extension.cjs'))} B, webview.js ${size(join(ext, 'dist', 'webview.js'))} B, basic.cjs ${size(join(ext, 'dist', 'basic.cjs'))} B, ROM ${BUILTIN_FILES.length} 本)`);

    if (opt.vsix) {
        const vsce = join(REPO, 'node_modules', '@vscode', 'vsce', 'vsce');
        if (!existsSync(vsce)) { console.error('build.mjs: @vscode/vsce が入っていません (npm ci)'); return 2; }
        const vsix = join(opt.out, `${manifest.name}-${manifest.version}${isLocal() ? '-local' : ''}.vsix`);
        const r = spawnSync(process.execPath, [vsce, 'package', '--no-dependencies', ...(manifest.repository ? [] : ['--allow-missing-repository']), '-o', vsix],
            { cwd: ext, stdio: ['ignore', 'inherit', 'inherit'] });
        if (r.status !== 0) { console.error('build.mjs: vsce package が失敗しました'); return 1; }
        console.log(`build.mjs: ${relative(REPO, vsix)} (${size(vsix)} B)`);
    }
    return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(await main());
