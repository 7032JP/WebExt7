; 実数を整数へ丸める (CINT、整数変数への代入、論理演算・\・MOD の被演算子)
;
; float_rnds で単精度へ丸めてから (倍精度の CINT は単精度へ落としてから丸める)、最近接の整数にする。
; 端数 0.5 は 0 から遠い側 (2.5 → 3、−2.5 → −3)。ただし −0.5 ちょうどは 0 (7T-BASIC 3.1 の動作)。
; 結果が −32768〜32767 の外なら Overflow (6)。
; 整数部と丸めのビットは、仮数 [M1 M2 M3] を (144 − E) ビット右へずらした WK_TMP の上位 2 バイトと
; WK_TMP+2 のビット 7 から得る。
; 入口: FAC
; 出口: D = 整数。A, B, CC 破壊。FAC (単精度に丸めた値)、WK_TMP 破壊。X, Y, U 保存。範囲外は err_raise
; 持ち越し: なし (float_rnds は A, B, CC だけを壊す)

                include "ABI.inc"

                section float_cint
                export  float_cint
                import  float_rnds
                import  err_raise

float_cint
                lbsr    float_rnds
                lda     <FAC_EXP
                cmpa    #FLT_BIAS
                blo     cint_zero               ; |x| < 0.5 (0 を含む)
                cmpa    #FLT_BIAS+16
                bhi     cint_ovf                ; |x| >= 65536
                cmpa    #FLT_BIAS
                bne     cint_go
                tst     <FAC_SGN                ; −0.5 ちょうどは 0 (7T-BASIC 3.1 の動作)
                bpl     cint_go
                ldd     <FAC_M
                cmpd    #$8000
                bne     cint_go
                tst     <FAC_M+2
                bne     cint_go
cint_zero
                ldd     #0
                rts
cint_go
                ldd     <FAC_M
                std     <WK_TMP
                lda     <FAC_M+2
                sta     <WK_TMP+2
                lda     #FLT_BIAS+16
                suba    <FAC_EXP                ; 右へずらす量 0〜16
cint_byte
                cmpa    #8
                blo     cint_bit
                ldb     <WK_TMP+1
                stb     <WK_TMP+2
                ldb     <WK_TMP
                stb     <WK_TMP+1
                clr     <WK_TMP
                suba    #8
                bra     cint_byte
cint_bit
                tsta
                beq     cint_int
                lsr     <WK_TMP
                ror     <WK_TMP+1
                ror     <WK_TMP+2
                deca
                bra     cint_bit
cint_int
                ldd     <WK_TMP                 ; 整数部
                tst     <WK_TMP+2               ; 丸め (端数 0.5 以上は 0 から遠い側)
                bpl     cint_sign
                addd    #1
                bcs     cint_ovf
cint_sign
                tst     <FAC_SGN
                bmi     cint_neg
                tsta
                bmi     cint_ovf                ; 32768 以上
                rts
cint_neg
                cmpd    #$8000
                bhi     cint_ovf                ; 32769 以上
                coma
                comb
                addd    #1
                rts
cint_ovf
                lda     #ERR_OVERFLOW
                lbra    err_raise

                end
