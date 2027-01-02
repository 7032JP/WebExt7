; 倍精度の減算 FAC ← [X] − FAC (演算子 -)
;
; FAC の符号を反転して float_addd で [X] を足す ([X] − FAC = [X] + (−FAC))。
; 入口: FAC (倍精度)、X = 倍精度の格納形 8 B (左辺)
; 出口: FAC。A, B, X, Y, CC 破壊。ARG_*、FAC_GRD、FLT_TMP 破壊。U 保存。桁あふれは err_raise
; 持ち越し: なし

                include "ABI.inc"

                section float_subd
                export  float_subd
                import  float_addd

float_subd
                lda     <FAC_SGN
                eora    #FLT_SIGN
                sta     <FAC_SGN
                lbra    float_addd

                end
