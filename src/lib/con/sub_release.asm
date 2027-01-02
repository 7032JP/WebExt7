; サブ CPU HALT 解除
;
; 入口: なし / 出口: CC 破壊 (CLR による)。A, B, X, Y, U 保存

                include "ABI.inc"

                section con_sub_release
                export  con_sub_release

con_sub_release
                clr     IO_SUBCTRL
                rts

                end
