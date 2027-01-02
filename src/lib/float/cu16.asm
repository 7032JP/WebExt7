; 実数を 16 ビットのビット並びへ (HEX$・OCT$ の引数、アドレスなど)
;
; float_rnds で単精度へ丸めてから 0 方向へ切り捨て、絶対値が 65536 未満ならその 2 の補数の下位 16 ビットを
; D に返す (2.5 → 2、−1 → $FFFF、−32769 → $7FFF)。絶対値が 65536 以上なら
; Illegal Function Call (5)。
; 入口: FAC
; 出口: D = 16 ビット。A, B, CC 破壊。FAC (単精度に丸めた値)、WK_TMP 破壊。X, Y, U 保存。範囲外は err_raise
; 持ち越し: なし (float_rnds は A, B, CC だけを壊す)

                include "ABI.inc"

                section float_cu16
                export  float_cu16
                import  float_rnds
                import  err_raise

float_cu16
                lbsr    float_rnds
                lda     <FAC_EXP
                cmpa    #FLT_BIAS+1
                blo     cu16_zero               ; |x| < 1 (0 を含む)
                cmpa    #FLT_BIAS+16
                bhi     cu16_err                ; |x| >= 65536
                ldd     <FAC_M
                std     <WK_TMP
                lda     #FLT_BIAS+16
                suba    <FAC_EXP                ; 右へずらす量 0〜15
                cmpa    #8
                blo     cu16_bit
                ldb     <WK_TMP
                stb     <WK_TMP+1
                clr     <WK_TMP
                suba    #8
cu16_bit
                tsta
                beq     cu16_int
                lsr     <WK_TMP
                ror     <WK_TMP+1
                deca
                bra     cu16_bit
cu16_int
                ldd     <WK_TMP
                tst     <FAC_SGN
                bpl     cu16_ret
                coma
                comb
                addd    #1
cu16_ret
                rts
cu16_zero
                ldd     #0
                rts
cu16_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
