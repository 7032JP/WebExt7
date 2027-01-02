; 文字列の連結 X$+Y$
;
; 結果は新しい一時スロット (str_tmp_push) に置き、ヒープに本体を確保して X$、Y$ の順に写す。
; 長さの和が 255 を超えると String Too Long (15)。
; 入口: X, Y = ディスクリプタ / 出口: X = 一時スロット、A, B, Y, CC 破壊。U 保存
; 持ち越し: 両ディスクリプタのアドレスと長さの和をスタックに置き、str_tmp_push・str_alloc
;   (コンパクションあり) をまたぐ。本体のアドレスは確保の後にディスクリプタから読み直す。

                include "ABI.inc"

                section str_cat
                export  str_cat
                import  str_tmp_push
                import  str_alloc
                import  err_raise

str_cat
                lda     ,x
                ldb     ,y
                pshs    x,y                     ; 0,s = X、2,s = Y
                pshs    b
                adda    ,s+                     ; A = 長さの和、C = 255 超え
                bcs     ct_long
                pshs    a                       ; 0,s = 和、1,s = X、3,s = Y
                lbsr    str_tmp_push            ; X = スロット
                ldb     ,s
                lbsr    str_alloc               ; X 保存、Y = 本体
                pshs    x                       ; 0,s = スロット、2,s = 和、3,s = X、5,s = Y
                ldx     3,s
                ldb     ,x
                beq     ct_skip1
                ldx     1,x
ct_copy1
                lda     ,x+
                sta     ,y+
                decb
                bne     ct_copy1
ct_skip1
                ldx     5,s
                ldb     ,x
                beq     ct_skip2
                ldx     1,x
ct_copy2
                lda     ,x+
                sta     ,y+
                decb
                bne     ct_copy2
ct_skip2
                puls    x
                leas    5,s
                rts
ct_long
                lda     #ERR_STRLONG
                lbra    err_raise

                end
