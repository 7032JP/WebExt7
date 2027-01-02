; ABI.inc
;
; すべて EQU (定数) のみで、コード・データは含みません。
;
; 使い方:
;   - DP ページ ($00〜$FF) のワークは必ず強制ダイレクト `<WK_xxx` で触る
;     (DP は core_entry で $00 に固定)。
;   - I/O・共有 RAM・ベクタ ($FC80〜$FFFF) のみ拡張アドレッシングで触ってよい。
;     例外は固定アドレスで動く高速テープの第 1 段 boot/tapeload.asm。このファイルは読まない。
;   - 文字列ヒープのブロックは [len:1][back:2][本体]。back はそのブロックを指す
;     ディスクリプタのアドレス。HEAP_HDR がヘッダの大きさ。
;   - DATA ストリーム (prog_data) のタグは DATA_TAG_xxx。
;   - イメージ内の参照はすべて PC 相対 (LEAX label,PCR / LBSR / LBRA)。

; ---------------------------------------------------------------
; メモリ配置 (エントリスタブ実行後)
; ---------------------------------------------------------------
WK_DP_PAGE      equ     $0000           ; DP ページ。DP レジスタ = $00
WK_COMMON       equ     $0100           ; ライブラリ共通ワーク先頭 (入力バッファ、文字列一時、数値・描画・AV の状態)
WK_COMMON_END   equ     $03FF           ; 同末尾
; 共通ワークの割り当て。アドレスは即値 (#WK_INBUF) かレジスタ経由でのみ触る
WK_INBUF        equ     $0100           ; 256B INPUT の 1 行バッファ (key_input_line)。文字の後に終端 $00
WK_INBUF_MAX    equ     254             ; 受け付ける最大文字数
WK_INBUF_END    equ     $01FF           ; バッファ最終バイト (終端 $00 が入りうる最後の位置)
;               $0200〜$03FF (アドレスは即値 #WK_xxx かレジスタ経由でのみ触る)
WK_STRTMP       equ     $0200           ; 48B 文字列式の一時ディスクリプタ STRTMP_MAX スロット x [len:1][ptr:2]
STRTMP_MAX      equ     16              ; 一時スロット数 (超えると ERR_STRCOMPLEX。コンパイラが静的に数える)
STRTMP_SIZE     equ     STRTMP_MAX*3    ; 48
WK_USINGFMT     equ     $0230           ; 3B PRINT USING の書式ディスクリプタの写し
WK_USINGBUF     equ     $0233           ; 32B PRINT USING の数値欄の組立
;               $0253〜$02CA (アドレスは即値 #WK_xxx かレジスタ経由でのみ触る)
WK_NUMBUF       equ     $0253           ; 48B 数値の文字列化 (PRINT / STR$ / PRINT USING の数値欄)
WK_NUMBUF_SIZE  equ     48
WK_FLTSTK       equ     $0283           ; 32B 関数の内部で使う一時の格納形 (倍精度 8B x 4)
WK_RNDST        equ     $02A3           ; 8B RND の状態 (+RND_STATE 4B) と初期化済みの印 (+RND_INITMARK 4B)
RND_STATE       equ     0               ; WK_RNDST 内: 系列の状態 4B
RND_INITMARK    equ     4               ; WK_RNDST 内: 初期化済みの印 4B
WK_DATE         equ     $02AB           ; 8B DATE$ ("YY/MM/DD"。core_entry が "00/00/00" にする)
WK_GFX          equ     $02B3           ; 16B グラフィックスと CONSOLE の状態 (GFX_xxx のオフセット)
WK_PALETTE      equ     $02C3           ; 8B パレットの写し ($FD38〜$FD3F は書き込み専用。core_entry が 0〜7)
;               $02CB〜$02DA (アドレスは即値 #WK_AV かレジスタ経由でのみ触る)
WK_AV           equ     $02CB           ; 16B #target fm77av の状態 (AV_xxx のオフセット)
;               $02DB〜$02FF 予約
; WK_AV 内のオフセット
AV_D430         equ     0               ; 1B $D430 の書き込みの写し (書いた値は読み戻せない)
AV_SUBMON       equ     1               ; 1B 今のサブモニタ (0 = C、1 = A、2 = B)
AV_OFS0         equ     2               ; 2B ページ 0 の VRAM オフセット
AV_OFS1         equ     4               ; 2B ページ 1 の VRAM オフセット
AV_ALUCMD       equ     6               ; 1B ALU のコマンド ($D410)
AV_ALUCOL       equ     7               ; 1B ALU の色 ($D411)
AV_ALUMASK      equ     8               ; 1B ALU のビットマスク ($D412)
AV_MON_C        equ     0               ; AV_SUBMON の値
AV_MON_A        equ     1
AV_MON_B        equ     2
SUBMODE_320     equ     $40             ; $FD12 ビット 6: 320 モード
SUBBANK_A       equ     1               ; $FD13: タイプ A
SUBBANK_B       equ     2               ; $FD13: タイプ B
; サブ I/O (サブ CPU で動くコードだけが使う)
SUBIO           equ     $D400           ; サブ I/O の先頭 (即値で X に置く)
SUBIO_OFSH      equ     $0E             ; スクリーン RAM のオフセット (上位)
SUBIO_OFSL      equ     $0F             ; 同 (下位)
SUBIO_ALU       equ     $10             ; ALU のコマンド。+1 色、+2 マスク
SUBIO_ALUBANK   equ     $1B             ; ALU のバンクの無効
SUBIO_LINE      equ     $20             ; 直線補間のアドレスオフセット。+2 スタイル、+4〜+11 始点と終点
SUBIO_D430      equ     $30             ; 書き: NMI マスク・ページ・OA イネーブル・CG、読み: 状態
SUBWK_OFS       equ     $D008           ; サブモニタのオフセットの保存先 (即値で Y に置く)
D430_ACTIVE     equ     $20             ; 書き: アクティブページ
D430_DISPLAY    equ     $40             ; 書き: ディスプレイページ
D430_OAEN       equ     $04             ; 書き: OA0〜OA4 イネーブル
D430_VSYNC      equ     $04             ; 読み: VSYNC
D430_LINE_READY equ     $10             ; 読み: 直線補間の完了
; WK_GFX 内のオフセット (core_entry が既定値を置く)
GFX_FG          equ     0               ; 1B 前景色 (既定 7)
GFX_BG          equ     1               ; 1B 背景色 (既定 0)
GFX_WMASK       equ     2               ; 1B SCREEN の書き込み面マスク (既定 7)
GFX_DMASK       equ     3               ; 1B SCREEN の表示面マスク (既定 7)
GFX_LASTX       equ     4               ; 2B 直前の点の横座標 (LINE -(X,Y) の始点。既定 0)
GFX_LASTY       equ     6               ; 2B 同 縦座標
GFX_CTOP        equ     8               ; 1B CONSOLE のスクロール領域の開始行 (既定 0)
GFX_CLINES      equ     9               ; 1B 同 行数 (既定 20)
GFX_PFROW       equ     10              ; 1B 機能キー行の表示 (0 / 1。既定 0)
GFX_MONO        equ     11              ; 1B 単色表示 (0 / 1。既定 0)
GFX_SFPEND      equ     12              ; 1B 次の PUT の先頭に付ける SF の保留 (bit7 = 保留あり、bit0〜2 = アトリビュート。con_color が置き con_print_raw が送る)
; 13〜15 は予約で、今はどのルーチンも使わない
GFX_SBAPEND     equ     13              ; 1B 予約 (SBA の保留。bit7 = 保留あり)
GFX_SBAX        equ     14              ; 1B 予約 (SBA の X)
GFX_SBAY        equ     15              ; 1B 予約 (SBA の Y)
WK_STRBUF       equ     $0300           ; 256B 文字列の組立バッファ [len:1][bytes:255] (STR$ / HEX$ / INPUT の項目 / USING の文字列欄)
WK_STRBUF_MAX   equ     255
IMG_DEFAULT_ORG equ     $2000           ; イメージ既定ロード先 (LOADM 経路)
STACK_INIT      equ     $FC80           ; S の初期値。6809 はプッシュ時に先に減算するので
                                        ; 最初の 1 バイトは $FC7F に置かれる (= 共有 RAM 直下)
SHARED_RAM      equ     $FC80           ; 共有 RAM 先頭 ($FC80〜$FCFF)
SHARED_RAM_END  equ     $FCFF

; 共有 RAM の相対配置
SH_STAT0        equ     SHARED_RAM+0    ; 相対 0: READY REQ (MSB) / ERROR CODE
SH_STAT1        equ     SHARED_RAM+1    ; 相対 1: STATUS (継続フラグ MSB など)
SH_CMD          equ     SHARED_RAM+2    ; 相対 2: COMMAND (コマンドコード)
SH_PARAM        equ     SHARED_RAM+3    ; 相対 3〜127: DATA (パラメータ)
SH_PARAM_MAX    equ     125             ; 相対 3〜127 = 125 バイト
SH_PUT_MAX      equ     124             ; PUT ($03) の 1 回あたり最大バイト数 N

; ---------------------------------------------------------------
; I/O (メイン側 $FD00〜$FDFF)
; ---------------------------------------------------------------
IO_KEYDATA_HI   equ     $FD00           ; R: キーデータ bit8 (D7)
IO_KEYDATA      equ     $FD01           ; R: キーデータ bit0〜7
IO_IRQMASK      equ     $FD02           ; W: IRQ マスク 0=マスク 1=許可 (bit0 KEY, bit1 PRINTER, bit2 TIMER)
IO_IRQFLAG      equ     $FD03           ; R: IRQ 要因 0=あり (bit0 KEY, bit1 PRINTER, bit2 TIMER, bit3 拡張)
IO_FIRQFLAG     equ     $FD04           ; R: FIRQ 要因 0=あり (bit0 ATTENTION, bit1 BREAK キー)
IO_SUBCTRL      equ     $FD05           ; W: bit7 HALT 要求, bit6 CANCEL / R: bit7 BUSY (1=ビジー)
IO_PSG_CMD      equ     $FD0D           ; W: PSG コマンド ($03 レジスタ指定, $02 書込み, $01 読出し, $00 終了)
IO_PSG_DATA     equ     $FD0E           ; RW: PSG データ
IO_BANK         equ     $FD0F           ; W: RAM モード / R: ROM モード
IO_INITROM      equ     $FD10           ; W: AV イニシエータ ROM 0=有効 1=無効
IO_OPN_CMD      equ     $FD15           ; W: OPN コマンド
IO_OPN_DATA     equ     $FD16           ; RW: OPN データ
IO_OPN_IRQ      equ     $FD17           ; R: OPN の IRQ 要因 (bit3)
IO_APAL_HI      equ     $FD30           ; W: アナログパレット番号の上位
IO_APAL_LO      equ     $FD31           ; W: アナログパレット番号の下位
IO_APAL_B       equ     $FD32           ; W: 青
IO_APAL_R       equ     $FD33           ; W: 赤
IO_APAL_G       equ     $FD34           ; W: 緑
IO_SUBMODE      equ     $FD12           ; RW: AV サブモード (書き: ビット 6 で 320 モード、読み: ステータス)
IO_SUBBANK      equ     $FD13           ; W: AV サブバンク
IO_MULTIPAGE    equ     $FD37           ; W: マルチページ bit0-2 CPU から B/R/G を切り離す、bit4-6 B/R/G を表示しない
IO_PALETTE      equ     $FD38           ; W: パレット $FD38〜$FD3F (パレットコード 0〜7 → カラーコード)
IO_AVMODE       equ     $FD93           ; RW: AV モードセレクト。bit0 ブート RAM 0=RO 1=R/W

IRQMASK_KEY     equ     $01             ; IO_IRQMASK / IO_IRQFLAG の KEY ビット
IRQMASK_PRINTER equ     $02
IRQMASK_TIMER   equ     $04
SUBCTRL_HALT    equ     $80             ; IO_SUBCTRL bit7
SUBCTRL_CANCEL  equ     $40             ; IO_SUBCTRL bit6
SUBSTAT_BUSY    equ     $80             ; IO_SUBCTRL 読出し bit7

; ---------------------------------------------------------------
; ベクタ ($FFF2〜$FFFD をユーザーが設定する。
;      $FFFE/$FFFF のリセットベクタは $FE00 固定なので触らない
; ---------------------------------------------------------------
VEC_SWI3        equ     $FFF2
VEC_SWI2        equ     $FFF4
VEC_FIRQ        equ     $FFF6
VEC_IRQ         equ     $FFF8
VEC_SWI         equ     $FFFA
VEC_NMI         equ     $FFFC

; ---------------------------------------------------------------
; DP ページ ($0000〜$00FF) の割り当て
; ---------------------------------------------------------------
; $00〜$0F ライブラリ内部
WK_BSS          equ     $00             ; 2B BSS 先頭 (= イメージ末尾 core_imgend の実行時アドレス)
WK_HEAP         equ     $02             ; 2B 文字列ヒープ先頭 (= BSS 末尾)
WK_HEAPEND      equ     $04             ; 2B 文字列ヒープ末尾
WK_IMGBASE      equ     $06             ; 2B イメージ基点 (core_entry の実行時アドレス)
WK_MACHINE      equ     $08             ; 1B 機種フラグ (MACH_xxx)
WK_ERR          equ     $09             ; 1B エラー状態 (0 = なし)
WK_LINE         equ     $0A             ; 2B 実行中の行番号 (コンパイラが各行の先頭で格納。err_raise が表示)
WK_COL          equ     $0C             ; 1B 現在の表示桁 (0〜WK_WIDTH の値 −1。con_print_raw が進め、con_newline が 0 に戻す)
WK_STRSP        equ     $0D             ; 1B WK_STRTMP の使用中スロット数 (0〜STRTMP_MAX。str_tmp_reset が 0 に戻す)
WK_HEAPTOP      equ     $0E             ; 2B 文字列ヒープの空き先頭 (WK_HEAP <= WK_HEAPTOP <= WK_HEAPEND)
; $10〜$1F FAC の指数・仮数と一時 (浮動小数の展開形)
WK_FAC          equ     $10             ; 8B FAC_EXP と FAC_M のまとまり (core_entry が 0 にする)
WK_FAC_SIZE     equ     8
FAC_EXP         equ     $10             ; 1B FAC の指数 (0 なら値は 0)
FAC_M           equ     $11             ; 7B FAC の仮数 (最上位ビットは明示の 1。単精度は $11〜$13 で、単精度の結果では +3〜+6 を常に 0)
WK_TMP          equ     $18             ; 8B ライブラリ汎用一時 ($18〜$1F)。呼び出しをまたいで保持しない
; $20〜$2F ライブラリ内部 (エラー処理・DATA・PRINT USING)
WK_ERL          equ     $20             ; 2B 最後に起きたエラーの行番号 (ERL。RESUME で戻らない)
WK_ONERR        equ     $22             ; 2B ON ERROR GOTO の飛び先 (実行時アドレス。0 = 未設定)
WK_ERRFLAG      equ     $24             ; 1B bit0 = エラー処理の中 (err_raise が立て、err_resume_check が落とす)
WK_STMT         equ     $25             ; 2B 実行中の文の通し番号 (RESUME / RESUME NEXT を使うプログラムだけコンパイラが格納)
WK_STMTS        equ     $27             ; 2B 文の先頭での S (ON ERROR GOTO を使うプログラムだけコンパイラが格納。err_raise が巻き戻す)
WK_DATAPTR      equ     $29             ; 2B READ の次の読み出し位置 (DATA ストリーム内)
WK_DATALINE     equ     $2B             ; 2B 直近に通過した DATA 文の行番号 (READ の Syntax Error の表示と ERL)
WK_USING        equ     $2D             ; 2B PRINT USING の書式内の現在位置
WK_ROW          equ     $2F             ; 1B 現在の表示行 (CSRLIN。con_newline / con_locate が更新)
; $30〜$3F 浮動小数の領域 B と画面の桁数・行数
WK_FLT          equ     $30             ; 14B FAC の符号・保護バイト、ARG、浮動小数の一時のまとまり ($30〜$3D)
WK_FLT_SIZE     equ     14
FAC_SGN         equ     $30             ; 1B FAC の符号 (bit7)
FAC_GRD         equ     $31             ; 1B 丸め用の保護バイト (仮数の次の 8 ビット。粘着ビットは持たない。同点は 0 から遠い側へ)
ARG_EXP         equ     $32             ; 1B ARG の指数
ARG_M           equ     $33             ; 7B ARG の仮数 ($33〜$39)
ARG_SGN         equ     $3A             ; 1B ARG の符号 (bit7)
FLT_TMP         equ     $3B             ; 3B 乗除のループ計数など ($3B〜$3D。呼び出しをまたいで保持しない)
FLT_NEXP        equ     FLT_TMP         ; 2B float_norm の入口の指数 (16 ビット、バイアス込み、符号付き)
WK_WIDTH        equ     $3E             ; 1B 1 行の桁数 (WIDTH。core_entry が CON_WIDTH)
WK_LINES        equ     $3F             ; 1B 行数 (core_entry が CON_LINES)
; $40〜$BF コンパイラが割り当てる頻出スカラ変数 (整数 2B、単精度 4B、倍精度 8B。整数換算 64 スロット。
;          文字列ディスクリプタは BSS に置く)
WK_VAR          equ     $40
WK_VAR_END      equ     $BF
; $C0〜$FF 割り込みハンドラ専用 (ハンドラはこの範囲以外を触らない)
WK_IRQ          equ     $C0
WK_KEYBUF       equ     $C0             ; 1B 直近キーコード (0 = なし)。core_irq が書き key_inkey が読んで消す
WK_TICK         equ     $C1             ; 2B タイマー IRQ 計数 (core_irq が進める)
WK_HOOK_SND     equ     $C3             ; 2B タイマー IRQ から呼ぶ snd_irq の実行時アドレス (0 = 無し。snd_init が設定)
WK_HOOK_TIME    equ     $C5             ; 2B 同 time_irq (time_init が設定)
WK_EVENT        equ     $C7             ; 1B 割り込みの保留 (EV_xxx)
WK_EVMODE       equ     $C8             ; 1B INTERVAL (bit0-1) と TIME (bit2-3) の状態 (EVM_OFF / EVM_ON / EVM_STOP)
WK_INTVCNT      equ     $C9             ; 4B INTERVAL の残り (タイマー IRQ の回数)
WK_INTVLOAD     equ     $CD             ; 4B 同 再設定値
WK_ALARM        equ     $D1             ; 4B 割込予約時刻までの残り (タイマー IRQ の回数)
WK_SNDACT       equ     $D5             ; 1B bit0-2 演奏中の声、bit7 BEEP 中
WK_BEEPCNT      equ     $D6             ; 1B BEEP の残り (タイマー IRQ の回数)
WK_LIBBSS       equ     $D7             ; 2B LIBBSS の先頭 (= ヒープ末尾。core_entry が設定。ハンドラも読む)
WK_IRQMASK      equ     $D9             ; 1B $FD02 (IRQ マスク、書き込み専用) に最後に書いた値の写し。$FD02 は必ずこれを更新してから書く
;               $DA〜$FF 予約
; 4 B のワークの下位 2 B (DP 相対で 16 ビットずつ触るための名前)
WK_INTVCNT_LO   equ     WK_INTVCNT+2
WK_INTVLOAD_LO  equ     WK_INTVLOAD+2
WK_ALARM_LO     equ     WK_ALARM+2
WK_IRQ_CLR      equ     $C3             ; core_entry が 0 にする範囲の先頭 ($C3〜$D6)
WK_IRQ_CLR_N    equ     20
EV_INTERVAL     equ     $01             ; WK_EVENT bit0 INTERVAL の保留
EV_TIME         equ     $02             ; bit1 TIME の保留
EV_KEY          equ     $04             ; bit2 KEY(n) の保留
EV_RUNNING      equ     $80             ; bit7 割り込みルーチン実行中
EVM_OFF         equ     0
EVM_ON          equ     1
EVM_STOP        equ     2

; ---------------------------------------------------------------
; LIBBSS (ライブラリ専用の BSS。ヒープ末尾の直後に LIBBSS_SIZE、core_entry がゼロ初期化)
; 参照は ldx <WK_LIBBSS → LB_xxx,x
; ---------------------------------------------------------------
LB_PLAY         equ     0               ; 768B PLAY の 3 声の MML の写し (各 256B)
LB_VOICE        equ     768             ; 48B 声ごとの状態 x 3
LB_PFKEY        equ     816             ; 176B KEY の割り当ての写し 11 x 16B
LB_EVENT        equ     992             ; 32B ON INTERVAL / ON TIME / ON KEY(n) の飛び先と KEY(n) の状態
LIBBSS_SIZE     equ     1024
; LB_VOICE の 1 声分 (VS_SIZE バイト、声 v は LB_VOICE + VS_SIZE × v。snd 群)
VS_PTR          equ     0               ; 2B MML の読み位置 (実行時アドレス)
VS_CNT          equ     2               ; 2B 今の音・休符の残り (タイマー IRQ の回数)
VS_OCT          equ     4               ; 1B オクターブ (On)
VS_LEN          equ     5               ; 1B 既定の長さ (Ln)
VS_TEMPO        equ     6               ; 1B テンポ (Tn)
VS_VOL          equ     7               ; 1B 音量 (Vn)
VS_ENV          equ     8               ; 1B エンベロープ形状 (Sn。bit4 = エンベロープを使う)。bit6 = VS_ENV_MUTE
VS_ENV_MUTE     equ     $40             ; VS_ENV の bit6: 次の IRQ で R(8+ch) を 0 にする (消音の保留)
VS_MPER         equ     9               ; 2B エンベロープ周期 (Mn)
VS_WHOLE        equ     11              ; 2B 全音符の長さ (タイマー IRQ の回数。テンポから求める)
VS_WOFF         equ     13              ; 1B 待ち行列の終端の位置 (声の LB_PLAY の先頭から)
VS_QCNT         equ     14              ; 2B 待ち行列のうちまだ始まっていない事象の数
VS_SIZE         equ     16
; LB_EVENT の内訳 (time 群)
EVT_INTV        equ     0               ; 2B ON INTERVAL GOSUB の飛び先 (実行時アドレス。0 = 未登録)
EVT_TIME        equ     2               ; 2B ON TIME GOSUB の飛び先
EVT_KEY         equ     4               ; 20B ON KEY(n) GOSUB の飛び先 (n = 1〜10、EVT_KEY + 2 × (n − 1))
EVT_KEYMODE     equ     24              ; 5B KEY(n) の状態 (1 キー 4 ビット、EVM_xxx。n − 1 が偶数なら上位 4 ビット、奇数なら下位)
EVT_KEYPEND     equ     29              ; 2B KEY(n) の保留 (ビット n − 1)。31 は予約

; ---------------------------------------------------------------
; 浮動小数の格納形
;   [E][S|M1][M2]...  値 = (-1)^S x 0.1M1M2...(2 進) x 2^(E-128)。E = 0 は値 0。
;   M1 の最上位ビットが符号 (隠しビットの位置)。仮数は単精度 24 ビット、倍精度 56 ビット (隠しビット込み)
; ---------------------------------------------------------------
SNG_SIZE        equ     4               ; 単精度の格納形の大きさ
DBL_SIZE        equ     8               ; 倍精度の格納形の大きさ
FLT_BIAS        equ     128             ; 指数バイアス
FLT_SNG_EMIN    equ     2               ; 単精度の桁落ちの境界 (E < 2 は 0)
FLT_DBL_EMIN    equ     1               ; 倍精度の桁落ちの境界 (E < 1 は 0)
FLT_SIGN        equ     $80             ; 格納形の 2 バイト目 / FAC_SGN の符号ビット

; ---------------------------------------------------------------
; 文字列ヒープと DATA ストリーム
; ---------------------------------------------------------------
HEAP_HDR        equ     3               ; ブロックヘッダ [len:1][back:2] の大きさ
HEAP_LEN        equ     0               ; ヘッダ内のオフセット: 本体の長さ
HEAP_BACK       equ     1               ; ヘッダ内のオフセット: 逆ポインタ (ディスクリプタのアドレス)
STR_MAXLEN      equ     255             ; 文字列 1 個の最大長 (ディスクリプタ len:1。超えると ERR_STRLONG)
DATA_TAG_END    equ     $00             ; DATA ストリームの終わり (READ で ERR_DATA)
DATA_TAG_LINE   equ     $01             ; 続く 2B は DATA 文の行番号 (WK_DATALINE へ)
DATA_TAG_ITEM   equ     $02             ; 続く [len:1][bytes] が値 1 個

; ---------------------------------------------------------------
; コンソールの桁 (起動状態は 40 桁 × 20 行。今の桁数は WK_WIDTH)
; ---------------------------------------------------------------
CON_WIDTH       equ     40              ; 起動時の 1 行の桁数 (WK_WIDTH の初期値)
CON_ZONE        equ     14              ; PRINT の `,` のゾーン幅
CON_LINES       equ     20              ; 起動時の行数 (WK_LINES の初期値)

; ---------------------------------------------------------------
; エラー番号 (err_raise の A に渡す)
; ---------------------------------------------------------------
ERR_NEXT        equ     1               ; Next Without For
ERR_SYNTAX      equ     2               ; Syntax Error
ERR_RETURN      equ     3               ; Return Without Gosub
ERR_DATA        equ     4               ; Out Of Data
ERR_ILLFUNC     equ     5               ; Illegal Function Call
ERR_OVERFLOW    equ     6               ; Overflow
ERR_MEMORY      equ     7               ; Out Of Memory
ERR_LINE        equ     8               ; Undefined Line Number
ERR_SUBSCRIPT   equ     9               ; Subscript Out Of Range
ERR_DUPDEF      equ     10              ; Duplicate Definition
ERR_DIV0        equ     11              ; Division By Zero
ERR_DIRECT      equ     12              ; Illegal Direct
ERR_TYPE        equ     13              ; Type Mismatch
ERR_STRSPACE    equ     14              ; Out Of String Space
ERR_STRLONG     equ     15              ; String Too Long
ERR_STRCOMPLEX  equ     16              ; String Formula Too Complex
ERR_CONT        equ     17              ; Can't Continue
ERR_USERFN      equ     18              ; Undefined User Function
ERR_NORESUME    equ     19              ; NO Resume
ERR_RESUME      equ     20              ; Resume Without Error
ERR_UNPRINT     equ     21              ; Unprintable Error
ERR_OPERAND     equ     22              ; Missing Operand
ERR_FOR         equ     23              ; For Without Next
ERR_WHILE       equ     24              ; While without Wend
ERR_WEND        equ     25              ; Wend without While

; ---------------------------------------------------------------
; 機種フラグの値
; ---------------------------------------------------------------
MACH_UNKNOWN    equ     $FF             ; 判定していない
MACH_FM7        equ     $00
MACH_FM77AV     equ     $01

; ---------------------------------------------------------------
; サブシステムコマンド
; ---------------------------------------------------------------
SCMD_INIT       equ     $01             ; コンソール機能の初期化
SCMD_ERASE      equ     $02             ; 画面消去とコンソールバッファ初期化
SCMD_PUT        equ     $03             ; 文字列表示 (オーダを含む)
SCMD_CONCTRL    equ     $0C             ; CONSOLE CONTROL (制御フラグ CF)
SCMD_GETBADR    equ     $0A             ; GET Buffer Address (戻り値を読んだ後の後始末に使う)
SCMD_ERASE2     equ     $0D             ; ERASE 2 (W、BC、FC 文字色)
SCMD_GETCB1     equ     $06             ; GET Character BLOCK 1
SCMD_PUTCB1     equ     $07             ; PUT Character BLOCK 1
SCMD_GETCB2     equ     $08             ; GET Character BLOCK 2
SCMD_PUTCB2     equ     $09             ; PUT Character BLOCK 2
SCMD_CHRLINE    equ     $20             ; CHARACTER LINE
SCMD_LINE       equ     $15             ; LINE
SCMD_CHAIN      equ     $16             ; CHAIN
SCMD_POINT      equ     $17             ; POINT
SCMD_PAINT      equ     $18             ; PAINT
SCMD_SYMBOL     equ     $19             ; SYMBOL
SCMD_CHGCOLOR   equ     $1A             ; CHANGE COLOR
SCMD_GETBLK1    equ     $1B             ; GET BLOCK 1
SCMD_PUTBLK1    equ     $1C             ; PUT BLOCK 1
SCMD_GETBLK2    equ     $1D             ; GET BLOCK 2
SCMD_PUTBLK2    equ     $1E             ; PUT BLOCK 2
SCMD_GCURSOR    equ     $1F             ; GRAPHIC CURSOR
SCMD_DEFPF      equ     $2A             ; Define String of PF
SCMD_GETPF      equ     $2B             ; Get String of PF
SCMD_PFINT      equ     $2C             ; Interrupt Control
SCMD_CONTINUE   equ     $64             ; CONTINUE
SCMD_SETTIMER   equ     $3D             ; SET TIMER
SCMD_READTIMER  equ     $3E             ; READ TIMER
SH_TIMER_T1     equ     SHARED_RAM+5    ; SET / READ TIMER の相対 5〜8: T1 (時、分、秒、20 ms)
SH_TIMER_T1I    equ     SHARED_RAM+9    ;                     相対 9〜12: T1-I (割込予約時刻)
TIMER_RS_T1     equ     $02             ; SET TIMER の RS bit1: T1
TIMER_RS_T1I    equ     $04             ;               bit2: T1-I
PSG_MIXER_TONE  equ     $B8             ; snd 群が書く R7 (トーン 3 声有効・ノイズ無効、上位 2 ビット 1・0)
SCMD_INKEY      equ     $29             ; キーコード読取り (キーは IRQ で読むので使わない)

; CONSOLE CONTROL の制御フラグ CF (RESET 時 $23)
CF_CURSOR       equ     $01             ; bit0 カーソル表示
CF_ORDER        equ     $02             ; bit1 オーダ動作 (CR/LF 等の制御コードを解釈)
CF_TAB          equ     $04             ; bit2 TAB 動作
CF_PAGEWAIT     equ     $08             ; bit3 ページウェイト
CF_PUTWAIT      equ     $10             ; bit4 プットウェイト
CF_AUTOLF       equ     $20             ; bit5 オート LF (CR で LF も行う)

; PUT のオーダコード
ORD_BS          equ     $08             ; Back Space (バッファアドレスを 1 つ戻す)
ORD_LF          equ     $0A
ORD_HOME        equ     $0B
ORD_EA          equ     $0C             ; Erase All
ORD_CR          equ     $0D             ; 改行 (オート LF 有効時は LF も行う)
ORD_SF          equ     $11             ; SF (Start Field)、アトリビュート文字が続く
ORD_SBA         equ     $12             ; Set Buffer Address, X, Y が続く
