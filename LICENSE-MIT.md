# 本プロジェクトの成果物のライセンス（MIT License）

VS Code 拡張 WebExt7 と、同梱している WebM7 のコアと画面・音・キーの部分は、
「ライセンスの案内」の表で別の区分とするものを除いて、MIT License で提供します。ライセンス本文（生テキスト）は [`LICENSE`](LICENSE) にあります。
配布物全体のライセンスの区分は、本書の「ライセンスの案内」の表が示します。

```
MIT License

Copyright (c) 2026 7032 / Naomitsu Tsugiiwa
```

## 適用範囲

MIT License は次の成果物に適用されます。

- JavaScript のソースコード（拡張の本体と画面の部分（`src/`）、WebM7 の `core/` と画面・音・キーの部分。
  配布物では `dist/extension.cjs` と `dist/webview.js` に束ねています）と、API の型定義（`webext7-api.d.ts`）。
  公開リポジトリ（<https://github.com/7032JP/WebExt7>）では、`src/webext7/`（BASIC の部分の
  `src/webext7/basic/` を除く）のソースとビルドの道具がこれに当たり、
  WebM7 の部分はビルドのときに公開済みの WebM7 から取得します。
  ただし、下記「ライセンスの案内」の表に挙げる別の区分（BASIC の部分と、第三者のコード・素材）を除きます
- 本プロジェクトが作成したドキュメント（`README.md`、`CHANGELOG.md`、
  `assets/altroms/README.md`・`assets/altroms/SHA256SUMS`、公開リポジトリの `BUILD.md`）
- アイコン（`assets/icon.png`）

## ライセンスの案内

配布物には、本書の対象のほかに、別の文書でライセンスを示す部分（BASIC の部分、互換 ROM セット、
第三者のコード・素材）が含まれます。どのファイル・モジュールにどのライセンスが
適用されるかは次の表のとおりで、詳細はそれぞれの文書を参照してください。

| 範囲（ファイル・モジュール） | ライセンス | 詳細 |
| --- | --- | --- |
| 本プロジェクトの成果物（JavaScript、API の型定義、文書、アイコン） | MIT License（[`LICENSE`](LICENSE)） | 本書 |
| BASIC の編集・コンパイル・デバッグの部分（`dist/basic.cjs`、`syntaxes/`、`language-configuration.json`。公開リポジトリのソースは `src/webext7/basic/`、`src/compiler/`、`src/asm/`、`src/lib/`） | MIT License | [`LICENSE-BASIC.md`](LICENSE-BASIC.md) |
| FM 音源の移植部（`core/opn_fm.js` のファイル全体。`dist/webview.js` に束ねています） | BSD 3-Clause License（上流は ymfm） | [`LICENSE-ymfm.md`](LICENSE-ymfm.md) |
| 同梱の互換 ROM セット（`assets/altroms/`。第三者素材由来の漢字字形、`LICENSE-FONT.md` 内の原ライセンス文の写し、本プロジェクトが作った `README.md`・`SHA256SUMS` を除く） | MIT License（別配布物。原文 `assets/altroms/LICENSE`） | [`LICENSE-AltROMs.md`](LICENSE-AltROMs.md) |
| 漢字フォント素材（互換 ROM セット内の `kanji.rom` / `kanji2.rom` に含まれる第三者素材由来の字形） | パブリックドメインとして提供（上流の宣言。原文 `assets/altroms/LICENSE-FONT.md` 第 4 節） | [`LICENSE-Shinonome.md`](LICENSE-Shinonome.md) |

## 商標

機種名・製品名は対応対象を示すために使用しています。本プロジェクトは各メーカーの承認を受けたものではありません。
