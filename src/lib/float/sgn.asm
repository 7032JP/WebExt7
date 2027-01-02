; SGN
;
; FAC が負なら D = −1、0 なら 0、正なら 1 (単精度・倍精度とも)。FAC は変えない。
; 入口: FAC
; 出口: D = −1／0／1。CC 破壊。X, Y, U、FAC 保存
; 持ち越し: なし (下位ルーチンを呼ばない)

                include "ABI.inc"

                section float_sgn
                export  float_sgn

float_sgn
                ldd     #0
                tst     <FAC_EXP
                beq     sgn_ret
                ldd     #1
                tst     <FAC_SGN
                bpl     sgn_ret
                ldd     #-1
sgn_ret
                rts

                end
