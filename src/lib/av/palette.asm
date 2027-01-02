; PALETTE n, b, r, g
;
;
; 毎回 VSYNC を待って書く。待ちは上限付き。640 モードでは見えないがエラーにしない。
; 入口: スタック 8,s = n (0〜4095)、6,s = b、4,s = r、2,s = g (0〜15)。外は Illegal Function Call。
;       スタックは呼び手が戻す
; 出口: A, B, X, CC 破壊。Y, U 保存
; 持ち越し: なし

                include "ABI.inc"

                section av_palette
                export  av_palette
                import  err_raise

VSYNC_LIMIT     equ     20000           ; VSYNC 待ちの上限 (ループ回数。1 フレームより十分に長い)
SUBMODE_VSYNC   equ     $01             ; $FD12 ビット 0

av_palette
                ldd     8,s
                cmpd    #4095
                bhi     apal_err
                ldd     6,s
                cmpd    #15
                bhi     apal_err
                ldd     4,s
                cmpd    #15
                bhi     apal_err
                ldd     2,s
                cmpd    #15
                bhi     apal_err
                ldx     #VSYNC_LIMIT
apal_wait
                lda     IO_SUBMODE
                bita    #SUBMODE_VSYNC
                bne     apal_write
                leax    -1,x
                bne     apal_wait
apal_write
                pshs    cc
                orcc    #$10
                ldd     9,s                     ; (cc の分だけずれる) n
                sta     IO_APAL_HI
                stb     IO_APAL_LO
                lda     8,s
                sta     IO_APAL_B
                lda     6,s
                sta     IO_APAL_R
                lda     4,s
                sta     IO_APAL_G
                puls    cc,pc
apal_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
