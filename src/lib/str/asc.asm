; ASC
;
; 先頭 1 バイトの文字コードを返す。長さ 0 は Illegal Function Call (5)。
; 7T-BASIC 3.1 は長さ 0 でも誤りにならず、ディスクリプタが指す先の 1 バイトを返す (`ASC("")` は
; 34)。
; 入口: X = ディスクリプタ / 出口: D = 文字コード (0〜255)、CC 破壊。X, Y, U 保存。長さ 0 は err_raise
; 持ち越し: なし

                include "ABI.inc"

                section str_asc
                export  str_asc
                import  err_raise

str_asc
                clra
                ldb     ,x
                beq     asc_err                 ; 長さ 0
                ldb     [1,x]
                rts
asc_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
