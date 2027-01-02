; TAN (正接)
;
; 7T-BASIC 3.1 と同じく tan x = sin x ÷ cos x を単精度の除算で求める。範囲外は float_sin・
; float_cos のどちらかが Overflow (6) にする。cos x が 0 になる x は float_divs が Division By Zero (11) にする (7T-BASIC 3.1 も同じ)。
; 入口: FAC = x
; 出口: FAC (単精度)。A, B, X, Y, CC 破壊。ARG_*、FAC_GRD、FLT_TMP、WK_TMP 破壊。U 保存。範囲外は err_raise
; 持ち越し: スタックの一時 0,s = x、4,s = sin x (単精度 4 B ずつ)。float_sin・float_cos (A, B, X, Y, CC 破壊、
;   U 保存) をまたいでスタックの値だけを持つ

                include "ABI.inc"

                section float_tan
                export  float_tan
                import  float_rnds
                import  float_lds
                import  float_sts
                import  float_sin
                import  float_cos
                import  float_divs

float_tan
                lbsr    float_rnds
                leas    -8,s
                tfr     s,x
                lbsr    float_sts               ; 0,s = x
                lbsr    float_sin
                leax    4,s
                lbsr    float_sts               ; 4,s = sin x
                tfr     s,x
                lbsr    float_lds
                lbsr    float_cos               ; FAC = cos x
                leax    4,s
                lbsr    float_divs              ; sin x ÷ cos x
                leas    8,s
                rts

                end
