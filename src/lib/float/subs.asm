; 単精度の減算 FAC ← [X] − FAC (演算子 -)
;
; FAC の符号を反転して float_adds で [X] を足す ([X] − FAC = [X] + (−FAC))。
; 入口: FAC (単精度)、X = 単精度の格納形 4 B (左辺)
; 出口: FAC。A, B, X, Y, CC 破壊。ARG_*、FAC_GRD、FLT_TMP 破壊。U 保存。桁あふれは err_raise
; 持ち越し: なし

                include "ABI.inc"

                section float_subs
                export  float_subs
                import  float_adds

float_subs
                lda     <FAC_SGN
                eora    #FLT_SIGN
                sta     <FAC_SGN
                lbra    float_adds

                end
