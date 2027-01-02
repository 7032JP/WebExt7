; LEN
;
; 入口: X = ディスクリプタ / 出口: D = 長さ (0〜255)、CC 破壊。X, Y, U 保存
; 持ち越し: なし

                include "ABI.inc"

                section str_len
                export  str_len

str_len
                clra
                ldb     ,x
                rts

                end
