; STR$ (実数)
;
; PRINT と同じ形式 (num_to_str。正と 0 は先頭に空白、負は `-`) で、末尾の空白は付けない
; (`STR$(1/3)` → ` .333333`、`STR$(1D17)` → ` 1D+17`、`STR$(0#)` → ` 0` (長さ 2))。
; WK_STRBUF に写して str_copy_buf で一時スロットへ写す。
; 入口: FAC、B = 0 (単精度) / 1 (倍精度)
; 出口: X = 一時スロット、A, B, Y, CC 破壊。U 保存。FAC は保存。WK_NUMBUF、WK_STRBUF を使う
; 持ち越し: なし (WK_STRBUF に長さと本体を置いてから str_tmp_push・str_copy_buf を呼ぶ)

                include "ABI.inc"

                section str_str_num
                export  str_str_num
                import  num_to_str
                import  str_tmp_push
                import  str_copy_buf

str_str_num
                lbsr    num_to_str              ; X = WK_NUMBUF、B = 長さ
                ldy     #WK_STRBUF
                stb     ,y+
sn_cp
                lda     ,x+
                sta     ,y+
                decb
                bne     sn_cp
                lbsr    str_tmp_push            ; X = スロット
                lbra    str_copy_buf

                end
