; CHR$
;
; 文字コード 1 文字の文字列を一時スロットに作る。0〜255 の外は Illegal Function Call (5)
; (CHR$(256)、CHR$(-1) とも誤り 5)。
; 入口: D = 文字コード / 出口: X = 一時スロット、A, B, Y, CC 破壊。U 保存
; 持ち越し: 文字コードをスタックに置き、str_tmp_push・str_alloc をまたぐ。

                include "ABI.inc"

                section str_chr
                export  str_chr
                import  str_tmp_push
                import  str_alloc
                import  err_raise

str_chr
                tsta
                bne     ch_err
                pshs    b
                lbsr    str_tmp_push            ; X = スロット
                ldb     #1
                lbsr    str_alloc               ; Y = 本体
                puls    b
                stb     ,y
                rts
ch_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
