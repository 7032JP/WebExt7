; SPACE$
;
; 空白 n 個の文字列を一時スロットに作る。n は 0〜255、範囲外は Illegal Function Call (5)。
; 入口: D = n / 出口: X = 一時スロット、A, B, Y, CC 破壊。U 保存
; 持ち越し: n をスタックに置き、str_tmp_push・str_alloc をまたぐ。

                include "ABI.inc"

                section str_space
                export  str_space
                import  str_tmp_push
                import  str_alloc
                import  err_raise

str_space
                tsta
                bne     sp_err
                pshs    b                       ; 0,s = n
                lbsr    str_tmp_push
                ldb     ,s
                lbsr    str_alloc               ; X = スロット、Y = 本体
                ldb     ,s
                beq     sp_done
                lda     #$20
sp_fill
                sta     ,y+
                decb
                bne     sp_fill
sp_done
                leas    1,s
                rts
sp_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
