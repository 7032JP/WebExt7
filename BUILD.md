# ソースからビルドする

配布している `.vsix` は、このリポジトリのソースから次の手順で作っています。

用意するもの: Node.js 22.18 以上、`curl`、`tar`（Windows では WSL で動かしてください）。

```bash
npm ci          # 道具（esbuild、TypeScript、vsce）を入れる
npm run parts   # 公開済みの WebM7 と互換 ROM を取得して、build/parts/ に置く
npm run vsix    # build/webext7/webext7-<バージョン>.vsix を作る
```

`npm run parts` は、`src/webext7/parts.lock.json` に固定したバージョンを取得し、ファイルごとに SHA-256 を照合します。

## ソースの構成

| 場所 | 中身 |
|---|---|
| `src/webext7/src/` | 拡張の本体（`extension/`）と、パネルの画面の側（`webview/`） |
| `src/webext7/basic/` | BASIC の編集、実行、デバッグの機能 |
| `src/compiler/` | 7T-BASIC 3.51 のコンパイラと、T77 / WAV / BIN の生成 |
| `src/asm/` | 6809 のアセンブラ |
| `src/lib/` | コンパイルしたプログラムに入るサポートライブラリ（6809 のアセンブリ言語） |
| `src/webext7/build.mjs`、`src/webext7/scripts/` | ビルドの道具 |

エミュレータのコアと画面・音・キーの部分は [WebM7](https://github.com/7032JP/WebM7)、互換 ROM は [7032 AltROMs](https://github.com/7032JP/7032AltROMs) のものを使い、このリポジトリには入れていません。

ソースの注釈にある「7T-BASIC 3.1」は、7032 AltROMs に収録した、同じ作者の BASIC インタプリタです。コンパイラ（7T-BASIC 3.51）の細かな動きは、その出力に合わせています。

ライセンスの区分は [`LICENSE-MIT.md`](LICENSE-MIT.md) にあります。FM 音源の移植部（WebM7 の `core/opn_fm.js`）は BSD 3-Clause License です（[`LICENSE-ymfm.md`](LICENSE-ymfm.md)）。
