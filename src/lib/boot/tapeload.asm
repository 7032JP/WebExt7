; tapeload.asm — 高速テープの第 1 段のローダー
;
; 標準の形式の機械語ファイルとして LOADM"",,R で $2000 に読まれ、次の順に動く:
;   1. 先頭のブートストラップが IRQ/FIRQ を止めて RAM モードにし ($FD0F)、
;      PC 相対で自分の位置を求めて全体を LOADER_BASE へ写し、写した側へ飛ぶ
;   2. モータを回し、パイロットの周期を平均して 0 と 1 を分けるしきい値を決める。しきい値を定数で持たないので、
;      CPU のクロックの違いを吸収する
;   3. 同期の 16 ビットを探し、ブロックを読む
;   4. 終わりのブロックでモータを止めて実行アドレスへ飛ぶ
; 読み取りの誤り (検査の不一致、信号の途切れ) はモータを止めてブザーを鳴らし、そのまま止まる。
; やり直しはしない (WAV の再生は巻き戻せない)。リセットで戻る。
;
; 波形は 1 ビット = 1 周期。立ち上がりから立ち上がりまでの長さで 0 と 1 を分けるので極性に依存しない。
; CMT の入力は $FD02 ビット 7、リモートは $FD00 ビット 1。
; ブロック: [ロード先:2][長さ:2][データ][検査:2]。長さ 0 のブロックは [実行アドレス:2][0:2][検査:2]。
; 数値はビッグエンディアン、バイトは LSB から。検査は検査の前までの全バイトの 16 ビットの和。
;
; このローダーは固定アドレスで動く (位置独立ではない)。
; src/compiler/media/fasttape.ts が 7tasm の API でその場で組み立てる。

LOADER_BASE     equ     $F000           ; 写し先 = 組み立てのアドレス (fasttape.ts の FAST.LOADER_BASE と同じ)
STACK_TOP       equ     $FC80           ; S の初期値

IO_CMT_OUT      equ     $FD00           ; W: ビット 1 リモート、ビット 0 出力 (書き込み専用)
IO_CMT_IN       equ     $FD02           ; R: ビット 7 入力
IO_BUZZER       equ     $FD03           ; W: ビット 7 連続ブザー、ビット 0 スピーカ
IO_BANK         equ     $FD0F           ; 書き込みで RAM モード

MOTOR_ON        equ     $02             ; リモートの極性はこの 2 つの定数だけで決める
MOTOR_OFF       equ     $00
BUZZER_ON       equ     $80             ; スピーカのビットが 0 でも 1 でも鳴るように、両方の値で鳴らす
BUZZER_ON2      equ     $81
BUZZER_OFF      equ     $00

PILOT_RUN       equ     32              ; パイロットとみなす、続いた周期の数
PILOT_TOL       equ     8               ; 周期の許容の差 (ループ回数。1 回 13 サイクル)
PILOT_AVG       equ     32              ; 平均を取る周期 (32 = 2 の 5 乗。下の lsra/rorb の回数と対)
SYNC_WORD       equ     $A55A           ; 同期の並び (fasttape.ts の FAST.SYNC と同じ)

                section boot_tapeload

start
                orcc    #$50            ; IRQ/FIRQ 禁止
                clr     IO_BANK         ; RAM モード (写し先が ROM のままだと見えない)
                leax    start,pcr       ; X = ロード位置
                ldy     #LOADER_BASE    ; Y = 写し先
copy_loop
                lda     ,x+
                sta     ,y+
                cmpy    #loader_end
                bne     copy_loop
                jmp     main            ; 写した側へ (絶対ジャンプ)

; ---- ここから先は LOADER_BASE 側で動く ----
main
                lds     #STACK_TOP
                lda     #MOTOR_ON
                sta     IO_CMT_OUT
                clr     armed           ; 同期までは信号の途切れを誤りにしない
; パイロットを見つける。LOADM は機械語の終わりの印を読むとブロックの残りとエンドブロックを読まずに戻るので、
; ここへ来た時点のテープの位置は標準の形式の途中である。標準の形式はスタートビットとストップビットで 0 と 1 が
; 必ず入れ替わり、同じ長さの周期が 10 個までしか続かないので、続く周期の数でパイロットと区別できる
find_pilot
                lbsr    getper
                tstb
                beq     find_pilot      ; 信号が来るまで待つ
                stb     acc             ; 基準の周期
                ldy     #PILOT_RUN
run_loop
                lbsr    getper
                subb    acc
                bpl     run_abs
                negb
run_abs
                cmpb    #PILOT_TOL
                bhi     find_pilot
                leay    -1,y
                bne     run_loop
; 周期の平均 → しきい値 = 平均の 3/4 (0 は 1 の半分の周期)
                clra
                clrb
                std     sum
                ldy     #PILOT_AVG
cal_loop
                lbsr    getper
                tstb
                beq     cal_loop
                clra
                addd    sum
                std     sum
                leay    -1,y
                bne     cal_loop
                lsra
                rorb
                lsra
                rorb
                lsra
                rorb
                lsra
                rorb
                lsra
                rorb                    ; B = 平均
                stb     acc
                lsrb
                lsrb                    ; B = 平均 / 4
                subb    acc             ; B = −(平均 × 3/4)
                stb     negthr
; 同期を探す
sync_loop
                bsr     getbit
                rol     shift+1
                rol     shift
                ldd     shift
                cmpd    #SYNC_WORD
                bne     sync_loop
                inc     armed
; ブロックを読む
block
                clra
                clrb
                std     sum
                bsr     getword         ; ロード先 (終わりのブロックでは実行アドレス)
                std     addr
                bsr     getword         ; 長さ
                tfr     d,y
                leay    ,y              ; (tfr はフラグを変えない)
                beq     block_end
                ldx     addr
data_loop
                bsr     getbyte
                sta     ,x+
                leay    -1,y
                bne     data_loop
                bsr     check
                bra     block
block_end
                bsr     check
                lda     #MOTOR_OFF
                sta     IO_CMT_OUT
                jmp     [addr]          ; 実行アドレスへ (エントリスタブ)

; 検査の 2 バイトを読んで比べる。読む前の和を写しておく
check
                ldd     sum
                std     shift
                bsr     getword
                cmpd    shift
                bne     fail
                rts

; ---- 2 バイト (ビッグエンディアン) → D ----
getword
                bsr     getbyte
                sta     word
                bsr     getbyte
                tfr     a,b
                lda     word
                rts

; ---- 1 バイト (LSB から) → A。和に足す。X, Y 保存 ----
getbyte
                lda     #8
                sta     count
byte_loop
                bsr     getbit
                ror     acc
                dec     count
                bne     byte_loop
                ldb     acc
                clra
                addd    sum
                std     sum
                lda     acc
                rts

; ---- 1 ビット → C (1 周期の長さがしきい値以上なら 1)。A, B 破壊 ----
getbit
                bsr     getper
                addb    negthr
                rts

; ---- 1 周期の長さ → B (ループ回数)。信号が途切れたら armed のとき誤り、それ以外は B = 0 で戻る ----
getper
                clrb
per_high
                incb
                beq     per_timeout
                lda     IO_CMT_IN
                bmi     per_high
per_low
                incb
                beq     per_timeout
                lda     IO_CMT_IN
                bpl     per_low
                rts
per_timeout
                tst     armed
                beq     per_quiet
                bra     fail
per_quiet
                rts

; ---- 誤り: モータを止めてブザーを鳴らし、止まる ----
fail
                lda     #MOTOR_OFF
                sta     IO_CMT_OUT
                lda     #BUZZER_ON
                bsr     buzz
                lda     #BUZZER_ON2
                bsr     buzz
                lda     #BUZZER_OFF
                sta     IO_BUZZER
hang
                bra     hang

buzz
                sta     IO_BUZZER
                ldx     #0              ; 65536 回のループ (約 0.3 秒)
buzz_loop
                leax    -1,x
                bne     buzz_loop
                rts

armed           fcb     0
negthr          fcb     0
acc             fcb     0
count           fcb     0
word            fcb     0
addr            fdb     0
sum             fdb     0
shift           fdb     0
loader_end

                ends
                end
