#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// build.mjs — WebExt7 (7032.webext7) に組み込む BASIC の道具の一式を作る
//
//   node src/webext7/basic/build.mjs [--out build/webext7-basic]
//
//   作るもの:
//     basic.cjs           道具の本体 (src/webext7/basic) + 7tbc (src/compiler) + 7T-ASM (src/asm) + ライブラリの asm (src/lib) を 1 ファイルに。
//                         activateBasic(context, api) を出す。require するのは vscode だけ
//     manifest.json       WebExt7 の package.json に足す分 (コマンド・キー・設定・言語・デバッガなど)
//     syntaxes/7tbasic.tmLanguage.json  src/webext7/basic/src/grammar.ts から生成
//     language-configuration.json, LICENSE-BASIC.md
//
// エミュレータ (WebM7 のコア)・ROM・Webview は拡張の本体 (src/webext7/) の側にある。
// 拡張の束ね (src/webext7/build.mjs) がこれを呼び、出来たものを .vsix に入れる。

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import ts from 'typescript';
import { LANGUAGE_ID, buildGrammar } from './src/grammar.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const PROJECT = resolve(HERE, '..', '..', '..');

export const DEFAULT_OUT = join(PROJECT, 'build', 'webext7-basic');

function parseArgs(argv) {
    const o = { out: DEFAULT_OUT };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--out') o.out = resolve(argv[++i]);
        else { console.error(`build.mjs: 不明な引数: ${a}`); process.exit(2); }
    }
    return o;
}

/**
 * asm の注釈を落とす。行の数は変えない (アセンブラの誤りの行番号を保つ)。
 * 引用符の中の `;` は残す
 */
export function stripAsmComments(text) {
    return text.split('\n').map((line) => {
        if (/^\s*[;*]/.test(line)) return '';
        let quote = '';
        for (let i = 0; i < line.length; i++) {
            const c = line[i];
            if (quote) { if (c === quote) quote = ''; }
            else if (c === '"') quote = c;
            else if (c === ';') return line.slice(0, i).trimEnd();
        }
        return line.trimEnd();
    }).join('\n');
}

/** 束ねた JS の注釈を落とす。構文を読んで書き出し直すので、文字列の中は変わらない */
export function stripJsComments(text) {
    return ts.transpileModule(text, {
        fileName: 'basic.js',
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None, removeComments: true, newLine: ts.NewLineKind.LineFeed },
    }).outputText;
}

const BANNER = '// SPDX-License-Identifier: MIT\n// WebExt7 の BASIC の道具 (束ねたもの)。ライセンスは LICENSE-BASIC.md\n';

/** 拡張が使わないので、束に入れないライブラリ */
export const LIB_UNUSED = ['boot/ipl.asm', 'str/val_int.asm'];

/** src/lib の *.asm と *.inc → { 相対パス: 中身 (注釈なし) }。LIB_UNUSED は入れない */
export function libFiles() {
    const lib = join(PROJECT, 'src', 'lib');
    const out = {};
    const walk = (d) => {
        for (const e of readdirSync(d).sort()) {
            const p = join(d, e);
            if (statSync(p).isDirectory()) walk(p);
            else if (/\.(asm|inc)$/.test(e) && !LIB_UNUSED.includes(relative(lib, p).split('\\').join('/'))) out[relative(lib, p).split('\\').join('/')] = stripAsmComments(readFileSync(p, 'utf8'));
        }
    };
    walk(lib);
    return out;
}

// 仮想モジュール basic:lib (ライブラリの asm)
const libPlugin = {
    name: 'basic-lib',
    setup(b) {
        b.onResolve({ filter: /^basic:lib$/ }, () => ({ path: 'lib', namespace: 'basic' }));
        b.onLoad({ filter: /^lib$/, namespace: 'basic' }, () => ({ contents: JSON.stringify(libFiles(), null, 1), loader: 'json' }));
    },
};

function copy(src, dst) {
    mkdirSync(dirname(dst), { recursive: true });
    copyFileSync(src, dst);
}

/** 道具の一式を dest に作る。別の場所 (out) で作り終えてから 1 ファイルずつ置き換えるので、作り直しの間も dest は読める */
export async function buildBasic(dest = DEFAULT_OUT) {
    const out = `${dest}.${process.pid}.new`;
    rmSync(out, { recursive: true, force: true });
    mkdirSync(join(out, 'syntaxes'), { recursive: true });

    // platform は browser: Node の組み込みを読むと束ねが失敗するので、使っていないことの確かめになる
    await esbuild.build({
        entryPoints: [join(HERE, 'src', 'extension.ts')], absWorkingDir: PROJECT,
        outfile: join(out, 'basic.cjs'),
        bundle: true, platform: 'browser', format: 'cjs', target: 'es2022', charset: 'utf8',
        external: ['vscode'], plugins: [libPlugin], sourcemap: false, logLevel: 'warning', legalComments: 'inline',
    });
    // 診断の文などから、括弧に入れた文書の節の番号を落とす
    const main = join(out, 'basic.cjs');
    const code = stripJsComments(readFileSync(main, 'utf8'));
    writeFileSync(main, BANNER + code.replace(/ ?\((?:docs\/)?[A-Z_]+\.md §[^()\n]*\)/g, ''));
    writeFileSync(join(out, 'syntaxes', `${LANGUAGE_ID}.tmLanguage.json`), JSON.stringify(buildGrammar(), null, 2) + '\n');
    for (const f of ['manifest.json', 'language-configuration.json', 'LICENSE-BASIC.md']) copy([join(HERE, f), join(PROJECT, f)].find(existsSync), join(out, f));
    mkdirSync(join(dest, 'syntaxes'), { recursive: true });
    for (const e of readdirSync(out, { recursive: true, withFileTypes: true }).filter((x) => x.isFile())) {
        const f = relative(out, join(e.parentPath, e.name));
        renameSync(join(out, f), join(dest, f));
    }
    rmSync(out, { recursive: true });
    console.log(`build.mjs: ${relative(PROJECT, dest)}/ (basic.cjs ${statSync(join(dest, 'basic.cjs')).size} B)`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await buildBasic(parseArgs(process.argv.slice(2)).out);
