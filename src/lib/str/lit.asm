; 文字列定数からディスクリプタを作る
;
; イメージ内の定数 [len:1][bytes] を指すディスクリプタを Y に作る。本体は定数を共有し、ヒープを
; 使わない (ヒープ外なのでコンパクションの対象にならない)。コンパイラは文字列定数を式の中で使う
; とき str_tmp_push で得たスロットを Y に渡す。
; 入口: X = 定数 [len][bytes]、Y = 置き先ディスクリプタ
; 出口: X = Y (ディスクリプタ)、B, CC 破壊。A, Y, U 保存
; 持ち越し: なし

                include "ABI.inc"

                section str_lit
                export  str_lit

str_lit
                ldb     ,x+                     ; len
                stb     ,y
                stx     1,y                     ; ptr = 定数の本体
                tfr     y,x
                rts

                end
