; LEFT$
;
; 先頭 n 文字を一時スロットに作る。n が長さを超えるときは全体 (`RIGHT$("ABC",5)` と同じ規則)。
; n が 0〜255 の外は Illegal Function Call (5)。n=0 は長さ 0。
; 入口: X = ディスクリプタ、D = n / 出口: X = 一時スロット、A, B, Y, CC 破壊。U 保存
; 持ち越し: 元のディスクリプタのアドレスと n をスタックに置き、str_tmp_push・str_alloc
;   (コンパクションあり) をまたぐ。本体のアドレスは確保の後に読み直す。

                include "ABI.inc"

                section str_left
                export  str_left
                import  str_tmp_push
                import  str_alloc
                import  err_raise

str_left
                tsta
                bne     lf_err
                cmpb    ,x
                bls     lf_n
                ldb     ,x                      ; n > 長さ → 長さ
lf_n
                pshs    x,b                     ; 0,s = n、1,s = 元
                lbsr    str_tmp_push
                ldb     ,s
                lbsr    str_alloc               ; X = スロット、Y = 本体
                ldb     ,s
                beq     lf_done
                pshs    x                       ; 0,s = スロット、2,s = n、3,s = 元
                ldx     3,s
                ldx     1,x                     ; 元の本体
lf_copy
                lda     ,x+
                sta     ,y+
                decb
                bne     lf_copy
                puls    x
lf_done
                leas    3,s
                rts
lf_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
