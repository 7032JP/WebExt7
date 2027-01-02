; RIGHT$
;
; 末尾 n 文字を一時スロットに作る。n が長さを超えるときは全体 (`RIGHT$("ABC",5)` → `ABC`)。
; n が 0〜255 の外は Illegal Function Call (5)。n=0 は長さ 0。
; 入口: X = ディスクリプタ、D = n / 出口: X = 一時スロット、A, B, Y, CC 破壊。U 保存
; 持ち越し: 元のディスクリプタのアドレスと n をスタックに置き、str_tmp_push・str_alloc
;   (コンパクションあり) をまたぐ。本体のアドレスは確保の後に読み直す。

                include "ABI.inc"

                section str_right
                export  str_right
                import  str_tmp_push
                import  str_alloc
                import  err_raise

str_right
                tsta
                bne     rt_err
                cmpb    ,x
                bls     rt_n
                ldb     ,x                      ; n > 長さ → 長さ
rt_n
                pshs    x,b                     ; 0,s = n、1,s = 元
                lbsr    str_tmp_push
                ldb     ,s
                lbsr    str_alloc               ; X = スロット、Y = 本体
                ldb     ,s
                beq     rt_done
                pshs    x                       ; 0,s = スロット、2,s = n、3,s = 元
                ldx     3,s
                lda     ,x                      ; 長さ
                suba    2,s                     ; 長さ - n = 開始位置 (0〜254)
                tfr     a,b
                clra
                ldx     1,x
                leax    d,x                     ; 元の本体 + 開始位置
                ldb     2,s
rt_copy
                lda     ,x+
                sta     ,y+
                decb
                bne     rt_copy
                puls    x
rt_done
                leas    3,s
                rts
rt_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
