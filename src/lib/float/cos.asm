; COS (余弦)
;
; cos x = sin(x + π/2)。π/2 は仮数 32 ビットの定数で、float_addc で足す。
; 入口: FAC = x
; 出口: FAC (単精度)。A, B, X, Y, CC 破壊。ARG_*、FAC_GRD、FLT_TMP、WK_TMP 破壊。U 保存。範囲外は err_raise
; 持ち越し: なし

                include "ABI.inc"

                section float_cos
                export  float_cos
                import  float_rnds
                import  float_addc
                import  float_sin

float_cos
                lbsr    float_rnds
                leax    cos_pi2,pcr
                lbsr    float_addc
                lbra    float_sin

cos_pi2         fcb     $81,$49,$0F,$DA,$A2  ; π/2 (float_addc の形)

                end
