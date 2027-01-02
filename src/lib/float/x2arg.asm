; 格納形を ARG へ展開する (浮動小数の下位ルーチン)
;
; [X] の格納形を ARG_EXP・ARG_M・ARG_SGN に展開する。仮数の最上位ビット (格納形では符号の位置) は
; 明示の 1 にし、符号は ARG_SGN のビット 7 に出す (ほかのビットは 0)。単精度は仮数 3 バイトを写し、
; ARG_M+3〜ARG_M+6 を 0 にする。E = 0 (値 0) のときも同じく写す (呼び出し側が ARG_EXP で判定する)。
; 入口: X = 格納形 (単精度 4 B / 倍精度 8 B)、B = 0 単精度 / 0 以外 倍精度
; 出口: ARG_EXP・ARG_M・ARG_SGN。A, B, CC 破壊。X, Y, U 保存
; 持ち越し: なし (下位ルーチンを呼ばない)

                include "ABI.inc"

                section float_x2arg
                export  float_x2arg

float_x2arg
                lda     ,x
                sta     <ARG_EXP
                lda     1,x
                anda    #FLT_SIGN
                sta     <ARG_SGN
                lda     1,x
                ora     #FLT_SIGN
                sta     <ARG_M
                tstb
                bne     x2arg_dbl
                ldd     2,x
                std     <ARG_M+1
                clra
                clrb
                std     <ARG_M+3
                std     <ARG_M+5
                rts
x2arg_dbl
                ldd     2,x
                std     <ARG_M+1
                ldd     4,x
                std     <ARG_M+3
                ldd     6,x
                std     <ARG_M+5
                rts

                end
