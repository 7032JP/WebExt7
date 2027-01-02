; PLAY a$[,b$[,c$]]
;
; 7T-BASIC 3.1 と同じく声ごとの待ち行列に積んで戻る (前の演奏の終わりは待たない)。
;   1. 与えられた声ごとに MML をスタック上の作業域 (声ごとに 256 B: [事象の数:1][MML ≦ 254 B][$00]) へ
;      写し (空白は除き、小文字は大文字にする。ヒープの本体はコンパクションで動くので写す)、snd_mml で
;      終端まで検査して、事象 (音・休符・V・S・M。文字 A〜G、N、R、V、S、M の数) を数える。
;   2. 声 0 → 1 → 2 の順に、LB_PLAY の声の欄 (256 B) の待ち行列の末尾へ区切り $01 と MML を足す。
;      欄の空きが足りなければ、読み終えた分を前へ詰め、それでも足りなければ空くまで待つ。
;      足したら VS_QCNT (まだ始まっていない事象の数) に事象の数を足し、声が止まっていれば
;      読み位置を足した MML の区切りに置いて演奏を始める。
;   3. その声の VS_QCNT が SP_QMAX (16) 以下になるまで待ってから次の声へ進む。
;      始まっていない事象が 16 個を超える PLAY は、
;      16 個以下になるまで戻らない ("V0L1C" は 10 回目で待つ。"L1CC" は 9 回目で待つ。
;      "V0V0V0V0L1C" は 5 回目で待つ。V も事象に数える)。
; R7 は鳴らす声があれば $B8 にする。MML に誤りがあれば、誤りの項目より前の最後の音・休符までを積み
; (その後ろの O・L・T・V・S・M は積まない)、Illegal Function Call (5) にする
; ("CDEL0" は C D E が鳴って誤り 5)。3 声とも空 (または省略) なら何もしない。
; 1 声の MML が空白を除いて 254 文字を超えるときは 254 文字までを使う (欄の大きさのため)。
; 入口: X = 声 0 のディスクリプタ、Y = 声 1、2,s = 声 2 (省略は 0。呼び出し側が leas で捨てる)
; 出口: A, B, X, Y, CC 破壊。U 保存。スタックを 800 B ほど使う
; 持ち越し: 3 つのディスクリプタ・作業域 (768 B)・誤りの有無をスタックに置き、snd_init・sp_prep・
;   sp_append をまたいで持ち越す。sp_prep は検査用の声の状態 (16 B) をスタックに作り snd_mml (Y, U 保存)
;   をまたいで持ち越す。待ち行列の欄と声の状態を書き換える間は IRQ を止める (snd_irq が同じ欄を読むため)。

                include "ABI.inc"

                section snd_play
                export  snd_play
                import  snd_init
                import  snd_mml
                import  err_raise

SP_WHOLE_T120   equ     985                     ; (118227 + 60) ÷ 120
SP_MARK         equ     $01                     ; PLAY 文の区切り
SP_QMAX         equ     16                      ; 始まっていない事象の上限
SP_TEXTMAX      equ     254
SP_BUF          equ     2                       ; 作業域 (声 v は SP_BUF + 256 × v)
SP_D0           equ     770                     ; 声 0 のディスクリプタ
SP_D1           equ     772
SP_D2           equ     776                     ; (774 は戻り先)

snd_play
                pshs    x,y                     ; 0,s 声 0、2,s 声 1、4,s 戻り先、6,s 声 2
                leas    -768,s
                clra
                clrb
                pshs    d                       ; 0,s 鳴らす声の有無、1,s 誤り、2〜769,s 作業域、770,s 声 0 …
                ldx     SP_D0,s
                leay    SP_BUF,s
                lbsr    sp_prep
                lbsr    sp_flags
                ldx     SP_D1,s
                leay    SP_BUF+256,s
                lbsr    sp_prep
                lbsr    sp_flags
                ldx     SP_D2,s
                leay    SP_BUF+512,s
                lbsr    sp_prep
                lbsr    sp_flags
                ldx     <WK_HOOK_SND
                bne     sp_ready
                lbsr    snd_init
sp_ready
                tst     ,s
                beq     sp_done
                pshs    cc
                orcc    #$10                    ; PSG の 2 段の書き込みを IRQ と競合させない
                lda     #7
                sta     IO_PSG_DATA
                lda     #$03
                sta     IO_PSG_CMD
                clr     IO_PSG_CMD
                lda     #PSG_MIXER_TONE
                sta     IO_PSG_DATA
                lda     #$02
                sta     IO_PSG_CMD
                clr     IO_PSG_CMD
                puls    cc
                leax    SP_BUF,s
                clrb
                lbsr    sp_append
                leax    SP_BUF+256,s
                ldb     #1
                lbsr    sp_append
                leax    SP_BUF+512,s
                ldb     #2
                lbsr    sp_append
sp_done
                ldb     1,s
                leas    774,s
                tstb
                bne     sp_err
                rts
sp_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

; sp_prep の結果を呼び出し元の 2,s (鳴らす声の有無)・3,s (誤り) に足す。
; 入口: A = 0 以外なら鳴らす、C = 1 なら誤り / 出口: A, CC 破壊
sp_flags
                bcc     sp_flags_ok
                inc     3,s
sp_flags_ok
                ora     2,s
                sta     2,s
                rts

; ディスクリプタ X (0 は省略) の MML を作業域 Y ([事象の数][MML][$00]) へ写して検査し、事象を数える。
; A = MML が空でなければ 0 以外。C = 1 なら誤り (誤りの項目より前の最後の音・休符の後ろで切り詰めた)。B, X, Y, CC 破壊
sp_prep
                clr     ,y                      ; 事象の数
                clr     1,y                     ; MML (空)
                cmpx    #0
                bne     sp_prep_go
                clra                            ; C = 0
                rts
sp_prep_go
                leay    1,y
                pshs    y                       ; 0,s MML の先頭
                ldb     ,x
                ldx     1,x
                lda     #SP_TEXTMAX
                pshs    a                       ; 0,s 写せる残り、1,s MML の先頭
                tstb
                beq     sp_prep_term
sp_prep_copy
                lda     ,x+
                cmpa    #' '
                beq     sp_prep_skip            ; 空白は除く ("V 5C" は V5、"C 8" は C8)
                cmpa    #'a'
                blo     sp_prep_put
                cmpa    #'z'
                bhi     sp_prep_put
                suba    #$20                    ; 小文字は大文字に
sp_prep_put
                tst     ,s
                beq     sp_prep_skip            ; 254 文字を超えた分は捨てる
                dec     ,s
                sta     ,y+
sp_prep_skip
                decb
                bne     sp_prep_copy
sp_prep_term
                clr     ,y
                leas    1,s                     ; 0,s MML の先頭
                ldx     ,s
                leas    -VS_SIZE,s              ; 検査用の声の状態
                leay    ,s
                stx     VS_PTR,y
                lbsr    sp_reset
sp_prep_chk
                ldx     VS_PTR,y
                pshs    x                       ; 項目の始まり
                lbsr    snd_mml
                puls    x                       ; (CC は変わらない)
                bcs     sp_prep_bad
                tsta
                bne     sp_prep_chk
                clrb
                bra     sp_prep_count
sp_prep_bad
                clr     ,x                      ; 誤りの項目より前の最後の音・休符の後ろで切り詰める
                ldb     #1
sp_prep_count
                leas    VS_SIZE,s               ; 0,s MML の先頭
                puls    x
                pshs    b                       ; 0,s 誤り
                leay    -1,x                    ; 事象の数の欄
                clrb
sp_prep_scan
                lda     ,x+
                beq     sp_prep_scanned
                cmpa    #'A'
                blo     sp_prep_scan
                cmpa    #'G'
                bls     sp_prep_ev
                cmpa    #'N'
                beq     sp_prep_ev
                cmpa    #'R'
                beq     sp_prep_ev
                cmpa    #'V'
                beq     sp_prep_ev
                cmpa    #'S'
                beq     sp_prep_ev
                cmpa    #'M'
                bne     sp_prep_scan
sp_prep_ev
                incb
                bra     sp_prep_scan
sp_prep_scanned
                stb     ,y
                lda     1,y                     ; MML の最初の文字 (空なら 0)
                ldb     ,s+
                beq     sp_prep_ok
                orcc    #$01
                rts
sp_prep_ok
                andcc   #$FE
                rts

; 作業域 X の MML を声 B (0〜2) の待ち行列へ足し、始まっていない事象が SP_QMAX 以下になるまで待つ。
; A, B, X, Y, CC 破壊。U 保存
sp_append
                lda     1,x
                bne     sp_ap_go
                rts                             ; 空
sp_ap_go
                pshs    u
                pshs    b,x                     ; 0,s 声、1,s 作業域、3,s U
                tfr     b,a
                clrb                            ; D = 声 × 256
                ldy     <WK_LIBBSS
                leay    d,y
                leay    LB_PLAY,y               ; Y = 声の待ち行列の欄 (以下ずっと)
                ldb     ,s
                lda     #VS_SIZE
                mul
                ldu     <WK_LIBBSS
                leau    d,u
                leau    LB_VOICE,u              ; U = 声の状態 (以下ずっと)
                ldx     1,s
                leax    1,x
                clrb
sp_ap_len
                tst     ,x+
                beq     sp_ap_lend
                incb
                bra     sp_ap_len
sp_ap_lend
                pshs    b                       ; 0,s 長さ、1,s 声、2,s 作業域、4,s U
                ldb     1,s
                lda     #1
                tstb
                beq     sp_ap_mask
sp_ap_shift
                lsla
                decb
                bne     sp_ap_shift
sp_ap_mask
                pshs    a                       ; 0,s 声のビット、1,s 長さ、2,s 声、3,s 作業域、5,s U
sp_ap_try
                orcc    #$10                    ; 待ち行列と声の状態を IRQ と競合させない
                lda     <WK_SNDACT
                anda    ,s
                bne     sp_ap_fitchk
                clr     VS_WOFF,u               ; 止まっている声: 待ち行列を空にする
                clr     ,y
sp_ap_fitchk
                ldb     VS_WOFF,u
                clra
                addb    1,s
                adca    #0
                cmpd    #SP_TEXTMAX             ; 終端の位置 + 長さ + 区切り + 終端 ≦ 256
                bls     sp_ap_fit
                ldd     VS_PTR,u                ; 読み終えた分 = 読み位置 − 欄の先頭
                pshs    y
                subd    ,s++
                tstb
                beq     sp_ap_wait              ; 詰められない → 空くまで待つ
                tfr     y,x
                abx                             ; X = 読み位置
                pshs    b,y
sp_ap_move
                lda     ,x+
                sta     ,y+
                bne     sp_ap_move              ; 終端まで前へ詰める
                puls    b,y
                sty     VS_PTR,u
                pshs    b
                lda     VS_WOFF,u
                suba    ,s+
                sta     VS_WOFF,u
                bra     sp_ap_fitchk
sp_ap_wait
                andcc   #$EF                    ; IRQ を通して読み進めてもらう
                bra     sp_ap_try
sp_ap_fit
                ldb     VS_WOFF,u
                tfr     y,x
                abx                             ; X = 今の終端 (区切りに置き換える位置)
                pshs    x,y                     ; 0,s 区切りの位置、2,s 欄、4,s 声のビット、5,s 長さ、7,s 作業域
                leax    1,x
                ldy     7,s
                leay    1,y
sp_ap_copy
                lda     ,y+
                sta     ,x+
                bne     sp_ap_copy              ; 新しい終端まで
                lda     VS_WOFF,u
                adda    5,s
                inca
                sta     VS_WOFF,u
                ldx     7,s
                ldb     ,x                      ; 事象の数
                clra
                addd    VS_QCNT,u
                std     VS_QCNT,u
                puls    x,y
                lda     #SP_MARK
                sta     ,x                      ; 前の終端を区切りに (演奏中ならそのまま続けて読まれる)
                lda     <WK_SNDACT
                anda    ,s
                bne     sp_ap_started
                stx     VS_PTR,u                ; 止まっていた声: 区切りから読み始める
                clr     VS_CNT,u
                clr     VS_CNT+1,u
                lda     <WK_SNDACT
                ora     ,s
                sta     <WK_SNDACT
sp_ap_started
                andcc   #$EF
sp_ap_q
                ldd     VS_QCNT,u
                cmpd    #SP_QMAX
                bhi     sp_ap_q                 ; 始まっていない事象が 16 個以下になるまで待つ
                leas    5,s
                puls    u,pc

; 声の状態 Y を PLAY 文の始めの既定 (O4、L4、T120、残り 0、事象 0) に。B, CC 破壊。A, X, Y 保存
sp_reset
                pshs    a
                clra
                clrb
                std     VS_CNT,y
                std     VS_QCNT,y
                lda     #4
                sta     VS_OCT,y
                sta     VS_LEN,y
                lda     #120
                sta     VS_TEMPO,y
                ldd     #SP_WHOLE_T120
                std     VS_WHOLE,y
                puls    a,pc

                end
