; STICK(n)
;
; 入口: D = 番号 (1、2) / 出口: D = 方向 (0〜8)。X, CC 破壊。Y, U 保存
; 持ち越し: なし

                include "ABI.inc"

                section av_stick
                export  av_stick
                import  av_joy

av_stick
                lbsr    av_joy
                andb    #$0F
                leax    stick_table,pcr
                ldb     b,x
                clra
                rts

stick_table
                fcb     0,0,0,0,0,4,2,3,0,6,8,7,0,5,1,0

                end
