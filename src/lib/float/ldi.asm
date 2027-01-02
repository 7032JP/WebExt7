; 整数 (INT16) を FAC へ
;
; D (−32768〜32767) を FAC に置く (正確)。負なら絶対値を float_ldu で置いてから符号を負にする
; (−32768 の絶対値 32768 は符号なしの $8000 として正しく扱われる)。
; 入口: D = 符号付き整数
; 出口: FAC。A, B, CC 破壊。X, Y, U 保存
; 持ち越し: なし (float_ldu の後に符号を置くだけ)

                include "ABI.inc"

                section float_ldi
                export  float_ldi
                import  float_ldu

float_ldi
                tsta
                lbpl    float_ldu
                coma                            ; D = −D
                comb
                addd    #1
                lbsr    float_ldu
                lda     #FLT_SIGN
                sta     <FAC_SGN
                rts

                end
