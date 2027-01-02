; INPUT$(n)
;
; key_wait で n 個のキーを待ち、WK_STRBUF に集めてから一時文字列にする。n は 1〜255 で、外は
; err_raise (5)。
; 入口: D = n / 出口: X = 一時スロット。A, B, Y, CC 破壊。U 保存
; 持ち越し: 残りの数をスタックに置き、key_wait (X, Y 保存) をまたぐ。書込み位置は X。

                include "ABI.inc"

                section key_input_n
                export  key_input_n
                import  key_wait
                import  str_tmp_push
                import  str_copy_buf
                import  err_raise

key_input_n
                tsta
                bne     kin_err
                tstb
                beq     kin_err
                ldx     #WK_STRBUF
                stb     ,x+                     ; 長さ
                pshs    b
kin_loop
                pshs    x
                lbsr    key_wait                ; B = コード
                puls    x
                stb     ,x+
                dec     ,s
                bne     kin_loop
                leas    1,s
                lbsr    str_tmp_push            ; X = スロット
                lbra    str_copy_buf
kin_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
