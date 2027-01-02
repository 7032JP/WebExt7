; 倍精度の格納形を FAC へ読む
;
; [X] の倍精度 8 B を FAC に展開する。FAC_GRD は 0 にする。
; 入口: X = 倍精度の格納形 8 B
; 出口: FAC。A, B, CC 破壊。X, Y, U 保存
; 持ち越し: なし (下位ルーチンを呼ばない)

                include "ABI.inc"

                section float_ldd
                export  float_ldd

float_ldd
                lda     ,x
                sta     <FAC_EXP
                lda     1,x
                anda    #FLT_SIGN
                sta     <FAC_SGN
                lda     1,x
                ora     #FLT_SIGN
                sta     <FAC_M
                ldd     2,x
                std     <FAC_M+1
                ldd     4,x
                std     <FAC_M+3
                ldd     6,x
                std     <FAC_M+5
                clr     <FAC_GRD
                rts

                end
