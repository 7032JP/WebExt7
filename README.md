# WebExt7

VS Code の中で、富士通 FM-7 / FM-77 / FM77AV シリーズのシミュレータ「WebM7」を動かす拡張です。
VS Code で書いた BASIC のプログラムを、`F5` でそのまま動かせます。機械語へのコンパイルもできます。ROM を用意しなくても使えます。

*WebExt7 runs WebM7, an FM-7 / FM-77 / FM77AV series simulator, inside VS Code. Write a BASIC program in the editor and press F5 to run it, or compile it to 6809 machine code. It starts with a bundled, independently implemented compatible ROM set. No original ROM is included.*

## できること

- **BASIC のプログラムを作る**: `.bas` を編集し、`F5` で実行、`Ctrl+F5` で機械語にコンパイルして実行する。1 行ずつ止めて変数を見るデバッガもある
- **機種を選んで動かす**: FM-7 / FM-77 / FM77AV / FM77AV20 / FM77AV40 / FM77AV20EX / FM77AV40EX の 7 機種
- **テープを使う**: T77 のテープイメージを装着して読み込む。BASIC から保存したものは T77 か WAV のファイルにできる
- **ディスクを使う**: ドライブ 0 / 1 に D77 などのディスクイメージを入れて起動・読み書きし、D77 で保存できる
- **ジョイスティックとマウスを使う**: パソコンにつないだゲームパッドを、ジョイスティック 1 / 2 として使える。マウスもつなげる
- **実機へ送る**: WAV を鳴らして、実機のカセットの入力へ送り出す
- **自分の ROM を使う**: ROM ごとに、同梱の互換 ROM と自分の ROM を選べる
- **他の拡張から動かす**: 言語拡張などが、API を通してプログラムを実行できる

## 使い方

### VS Code で BASIC を書いて動かす

1. 「ファイル」→「新しいテキスト ファイル」を選び、`hello.bas` のように名前の最後を `.bas` にして保存する。
2. プログラムを書く。行番号のある行で Enter を押すと、次の行番号が入ります。

   ```basic
   10 FOR I=1 TO 5
   20 PRINT "HELLO";I
   30 NEXT
   ```

3. `F5` を押すと、右側にパネルが開き、プログラムを読み込んで実行します。

実行、T77 / WAV での保存、WAV の送出は、エディタの右クリックのメニューからも選べます。
コマンドパレット（`Ctrl+Shift+P`、macOS は `Cmd+Shift+P`）で「WebExt7 BASIC」と打つと、次の操作が全部並びます。

| 操作 | キー | すること |
|---|---|---|
| 実行 (BASIC のまま) | `F5` | テープから読み込む形で、パネルの BASIC に渡して実行する |
| コンパイルして実行 | `Ctrl+F5` | 7T-BASIC 3.51 のコンパイラで機械語にして実行する。計算や描画が速くなる |
| コンパイルして T77 / WAV / BIN で保存 | | 機械語をファイルにする。実機では `LOADM"",,R` で読み込む |
| コンパイルして WAV を送出 | | 機械語を音で鳴らし、実機のカセットの入力へ送る |
| 行番号を振り直す | | `GOTO` などの行き先も一緒に直す |
| コードを大文字にする | `Ctrl+Shift+U` | 文字列と注釈はそのまま残す |

`F5` で実行するプログラムに使えるのは、半角の英数字と記号です。

止めながら調べるときは、行番号の左を押して赤い丸 (ブレークポイント) を付け、メニューの「実行」→「デバッグの開始」を選びます。デバッガはコンパイルしたプログラムで動きます。

### パネルの BASIC に直接打つ

1. コマンドパレットで「WebExt7: パネルを開く」を選ぶ。
2. BASIC の画面に `Ready` が出たら、画面をクリックして文字を打つ。音も、画面を一度クリックしてから出ます。
3. 次のように打つと、最初のプログラムが動きます。

   ```basic
   10 PRINT "HELLO, FM-7"
   20 GOTO 10
   RUN
   ```

   止めるときは BREAK キー（`Esc`）を押します。

機種はパネルの上のタブで切り替えます。切り替えるとリセットされ、打ち込んだプログラムは消えます。

### 自分の ROM を使っているときの BASIC

- `F5` は、選んだ ROM の BASIC で実行します。同梱の 7T-BASIC とは動きが違うことがあるので、最初の 1 回に知らせます。
- `Ctrl+F5`、保存、送出、デバッガは、BASIC の ROM を使わない機械語を作るので、自分の ROM でもそのまま使えます。

### テープを読み込む

1. パネルの「テープ」の「装着…」で T77 のファイルを選ぶ。
2. BASIC のプログラムなら `LOAD""`、機械語なら `LOADM"",,R` と打って Enter を押す。

「巻き戻し」を押すと、テープの頭から読み直せます。

### ディスクを使う

1. パネルの「ドライブ 0」の「入れる…」で、D77 (2D / 2DD のベタイメージ、HFE も可) のファイルを選ぶ。
2. 「リセット」を押すと、ドライブ 0 のディスクから起動する。ディスクが起動用でなければ BASIC が起動します。

書き込んだ内容は、元のファイルには自動で書き戻しません。残すときは「保存…」で D77 に保存してください。
保存していない書き込みは、パネルを閉じても残りますが、VS Code を閉じると消えます。書き込んだ直後にパネルを閉じると、最後の書き込みが残らないことがあるので、閉じる前に「保存…」で保存してください。
書き込みをしていないディスクは、リセットのたびにファイルを読み直します。

### ジョイスティックを使う

1. ゲームパッドをつなぎ、パネルを開いたままボタンを 1 つ押す。「ジョイスティック 1」が自動でそのゲームパッドになります。
2. FM-7 / FM-77 では「FM 音源カード」にチェックを入れて「リセット」を押す (AV シリーズでは要りません)。

ジョイスティックに対応したソフトで使えます。

### マウスを使う

パネルの「マウス」で種類を選び、画面の上でマウスを動かします。種類は、使うソフトが対応しているものに合わせてください。

- 「バスマウス」は全機種で使えます。
- 「端子 1」「端子 2」は、ジョイスティックの端子につなぐマウスです。FM-7 / FM-77 では「FM 音源カード」が要ります。

### 音量、一時停止、矢印キー

- 音量はパネルのつまみで変えます。スピーカーのボタンで音を消せます。WAV の送出の音量は変わりません。
- 「一時停止」で機械全体を止め、「再開」で続きから動かします。デバッグ中は、VS Code のデバッグの操作を使ってください。
- 「矢印キーをテンキーにする」にチェックを入れると、矢印キーがテンキーの 8 / 2 / 4 / 6 になります。テンキーで動かすゲームに使えます。

### 作ったものを保存する

BASIC で `SAVE"名前"` と打ち、`Ready` が出るまで待ってから (短いプログラムでも 30 秒ほどかかります)、パネルの「T77 で保存」か「WAV で保存」を押します。
書いたものは、テープを取り出してもリセットしても残り、次の `SAVE` は後ろに足されます。新しく録り直すときは「録音を消す…」を押してください。

### 自分の ROM を使う

パネルの ROM Files の欄で「フォルダを選ぶ…」を押すと、`FBASIC30.ROM` などのファイル名で欄に割り当てます。
保存するのはファイルの場所だけです。ROM の中身は動かすときに読み込んで拡張の中だけで使い、保存も外部への送信もしません。
ROM は、ご自身が適法に所有する実機から取得したものをお使いください。

## 今はできないこと

- ソフトキーボード、キー割り当ての変更は使えません。使うときは、ブラウザで動く [WebM7](https://7032jp.github.io/WebM7/) をお使いください。
- 他の拡張から API でディスクを入れることはできません。`debug.start` と既定の `runTape` は、ディスクが入っていても BASIC の `Ready` から始めます。`runTape` に `waitFor: 'none'` を指定すると、`Ready` を待たずに始めます。

## 設定

| キー | 内容 |
|---|---|
| `webext7.machine` | 機種 (既定 `fm7`) |
| `webext7.bootMode` | 起動モード `basic` / `dos`。`basic` でもドライブ 0 に起動用のディスクがあればそこから起動するので、ふだんは `basic` のまま使う |
| `webext7.fmCard` | FM-7 / FM-77 に FM 音源カードを挿す (既定 `false`)。次のリセットから効く |
| `webext7.roms.folder` / `webext7.roms.files` / `webext7.roms.source` | 自分の ROM の場所と供給元 (machine スコープ) |
| `webext7.sendWav.countdown` | WAV を送出する前の待ち秒数 (既定 5) |
| `webext7.basic.autoLineNumber.enabled` | Enter で次の行番号を入れる (既定 `true`) |
| `webext7.basic.lineNumber.start` / `webext7.basic.lineNumber.increment` | 行番号の振り直しの開始の番号と増分 (既定 10 / 10) |
| `webext7.basic.autoUppercase` | 打った英字を大文字にする (既定 `true`) |
| `webext7.basic.fastTape` | コンパイルしたプログラムを高速テープで渡す。試験的な機能 (既定 `false`) |

## 拡張を作る方へ: API

```ts
const ext = vscode.extensions.getExtension<WebExt7Exports>('7032.webext7');
const api = (await ext?.activate())?.getApi(1);
api?.runTape({ t77, startupText: 'LOADM"",,R' });
```

型は同梱の `webext7-api.d.ts` にあります。

`capabilities` に `'debug'` があれば (`apiMinor` 1 以降)、`api.debug` で機械語のデバッグができます。

- `start({ image, breakAt, stopOnEntry })`: リセットして BASIC の Ready を待ち、LOADM 形式のイメージをメモリへ書き、実行アドレスから実行する。`stopOnEntry` が真なら、実行アドレスで止めて知らせる。
- `run` / `halt` / `stepInstruction(count)`: 再開・一時停止・命令を count 個実行して止める。停止は機械全体 (メイン・サブの CPU、タイマー、音) で、止まっている間も画面は表示し続ける。音は止める。
- `setBreakpoints(addrs)`: メイン CPU の命令の先頭のアドレス。止まったアドレスから再開したときは、その命令を一度だけ照合しない。
- `getRegisters` / `setRegisters` (止まっているときだけ) / `readMemory` / `writeMemory` / `loadBinary` / `loadLoadM` / `setPC`。I/O の $FD00〜$FDFF は読み書きしない (読みは $FF)。
- `onHalt` は、利用者に知らせる停止のたびに起きる (`start` の準備中には起きない)。`onBreakpointHit` は、ブレークポイントで止まったときだけ `onHalt` の前に起きる。

`captureScreen('colors')` は、8 色・640×200 の画面を色番号 (0〜7) の並び (横 640 × 縦 200、`colors: Uint8Array`) で返します (`apiMinor` 1 以降)。
ほかの表示モードやスクロールは反映しません。表示中の画面がそのまま要るときは `captureScreen('image')` を使ってください。

## お問い合わせ

不具合の報告やご要望は、[WebExt7 の Issue](https://github.com/7032JP/WebExt7/issues) へお寄せください。
VS Code のバージョン、OS、選んだ機種、何をしたらどうなったかを書いていただけると助かります。
ROM やソフトのファイルは添付しないでください。

## ソース

ソースとビルドの手順は [GitHub のリポジトリ](https://github.com/7032JP/WebExt7) で公開しています（`BUILD.md`）。

## ライセンス

- WebExt7 (拡張のコード、API の型定義、文書) と WebM7 のコア (下の FM 音源の移植を除く): MIT License (`LICENSE`、適用範囲は `LICENSE-MIT.md`)。
  WebM7 のコアと、WebM7 のページの画面・音・キーの部分は `dist/webview.js` に束ねています (文書の中の `core/` はこれに当たります)。
- BASIC の編集・コンパイル・デバッグの部分 (`dist/basic.cjs` など): MIT License (`LICENSE-BASIC.md`)。
- FM 音源の移植部 (`core/opn_fm.js` のファイル全体。ymfm の移植): BSD 3-Clause License (`LICENSE-ymfm.md`)。
- 同梱の互換 ROM セット (`assets/altroms/`): 別配布物の MIT License (`assets/altroms/LICENSE`、`LICENSE-AltROMs.md`)。
  漢字系 ROM の字形の条件は `assets/altroms/LICENSE-FONT.md` と `LICENSE-Shinonome.md` を参照してください。
- 純正 ROM は同梱していません。

## 商標と免責事項

- FM-7、FM-77、FM77AV、F-BASIC、富士通、Visual Studio Code、その他の会社名、製品名は、一般に各社の商標または登録商標です。
- 機種名と製品名は、対応する対象を示すために使っています。本拡張は非公式の独立したソフトウェアで、各社の承認や提携を受けたものではありません。
- 本ソフトウェアは現状のまま提供し、いかなる保証もありません。
