; STRING$
;
; 同じ文字を n 個並べた文字列を一時スロットに作る。文字は X$ の先頭 1 文字 (`STRING$(2,"AB")` → `AA`)
; か、文字コード m (X = 0 のとき Y の下位バイト)。
; n が 0〜255 の外 (256、-1) と m が 0〜255 の外 (256) は Illegal Function Call (5)。
; X$ が空のときは誤りにせず、文字コード 0 を並べる (ASC("") を 0 にしたのと同じ扱い)。
; 入口: D = n、X = 文字列のディスクリプタ (文字の形式) または X = 0 と Y = m (文字コードの形式)
; 出口: X = 一時スロット、A, B, Y, CC 破壊。U 保存
; 持ち越し: n と文字をスタックに置き、str_tmp_push・str_alloc をまたぐ。

                include "ABI.inc"

                section str_string
                export  str_string
                import  str_tmp_push
                import  str_alloc
                import  err_raise

str_string
                tsta
                bne     sg_err                  ; n が 0〜255 の外
                pshs    b                       ; 0,s = n
                cmpx    #0
                bne     sg_chr
                tfr     y,d
                tsta
                bne     sg_err                  ; m が 0〜255 の外
                bra     sg_have
sg_chr
                ldb     ,x
                beq     sg_have                 ; 空 → 0 (B = 0)
                ldb     [1,x]                   ; 先頭 1 文字
sg_have
                pshs    b                       ; 0,s = 文字、1,s = n
                lbsr    str_tmp_push
                ldb     1,s
                lbsr    str_alloc               ; X = スロット、Y = 本体
                ldb     1,s
                beq     sg_done
                lda     ,s
sg_fill
                sta     ,y+
                decb
                bne     sg_fill
sg_done
                leas    2,s
                rts
sg_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
