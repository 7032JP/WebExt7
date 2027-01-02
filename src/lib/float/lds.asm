; 単精度の格納形を FAC へ読む
;
; [X] の単精度 4 B を FAC に展開する。仮数の下位 (FAC_M+3〜FAC_M+6) と FAC_GRD は 0 にする
; (単精度の FAC はそのまま倍精度として読めるようにする)。
; 入口: X = 単精度の格納形 4 B
; 出口: FAC。A, B, CC 破壊。X, Y, U 保存
; 持ち越し: なし (下位ルーチンを呼ばない)

                include "ABI.inc"

                section float_lds
                export  float_lds

float_lds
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
                clra
                clrb
                std     <FAC_M+3
                std     <FAC_M+5
                sta     <FAC_GRD
                rts

                end
