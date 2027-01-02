; DATE$ (参照)
;
; DATE$ は設定した値を保持するだけで進まない。設定前は "00/00/00"。
; WK_DATE の 8 B を一時スロットへ写す。
; 入口: なし / 出口: X = 一時スロット、A, B, Y, CC 破壊。U 保存。WK_STRBUF を使う
; 持ち越し: なし

                include "ABI.inc"

                section time_date_get
                export  time_date_get
                import  str_tmp_push
                import  str_copy_buf

time_date_get
                ldx     #WK_DATE
                ldy     #WK_STRBUF
                ldb     #8
                stb     ,y+
dg_copy
                lda     ,x+
                sta     ,y+
                decb
                bne     dg_copy
                lbsr    str_tmp_push
                lbra    str_copy_buf

                end
