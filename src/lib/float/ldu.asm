; 符号なし 16 ビットの整数を FAC へ
;
; D (0〜65535) を FAC に置く (正確)。仮数の上位 2 バイトに D を置き、最上位ビットが 1 になるまで
; 左へずらす (指数は 128 + 16 から 1 ずつ減らす)。下位の仮数と FAC_GRD は 0、符号は正。
; 単精度の FAC としても倍精度の FAC としても使える (下位が 0)。
; 入口: D = 符号なし整数
; 出口: FAC。A, B, CC 破壊。X, Y, U 保存
; 持ち越し: なし (下位ルーチンを呼ばない)

                include "ABI.inc"

                section float_ldu
                export  float_ldu

float_ldu
                std     <FAC_M
                clra
                clrb
                sta     <FAC_SGN
                sta     <FAC_GRD
                std     <FAC_M+2
                std     <FAC_M+4
                sta     <FAC_M+6
                ldd     <FAC_M
                beq     ldu_zero
                ldb     #FLT_BIAS+16
                tst     <FAC_M
                bne     ldu_bit
                lda     <FAC_M+1                ; 上位バイトが 0: 8 ビット左へ
                sta     <FAC_M
                clr     <FAC_M+1
                ldb     #FLT_BIAS+8
ldu_bit
                tst     <FAC_M
                bmi     ldu_done
                asl     <FAC_M+1
                rol     <FAC_M
                decb
                bra     ldu_bit
ldu_done
                stb     <FAC_EXP
                rts
ldu_zero
                sta     <FAC_EXP
                rts

                end
