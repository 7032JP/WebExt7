; 単精度の除算 FAC ← [X] ÷ FAC (演算子 /)
;
; 被除数 A = [X] の仮数、除数 B = FAC の仮数 (いずれも 24 ビット) から、引き戻し法で商を 1 ビットずつ
; 32 ビット (仮数 24 ＋保護バイト 8) 求める。A >= B なら指数を 1 増やし、最初のビットを 1 として残り
; 31 ビットを求める (商を [1/2, 1) に収める)。保護バイトより下は捨て、float_norm で丸める。
; 剰余 R は ARG_EXP (上位の 1 バイト) と ARG_M〜ARG_M+2 に置く。商は WK_TMP〜WK_TMP+3 に積む。
; 指数は ARG_EXP − FAC_EXP + 128 (16 ビット)。FAC = 0 は Division By Zero (11)。
; 入口: FAC (単精度、除数)、X = 単精度の格納形 4 B (被除数)
; 出口: FAC。A, B, X, Y, CC 破壊。ARG_*、FAC_GRD、FLT_TMP、WK_TMP 破壊。U 保存。
;       0 除算・桁あふれは err_raise
; 持ち越し: 繰り返しの計数を FLT_TMP+2 に置く (置いた後に呼ぶのは最後の float_norm だけ)

                include "ABI.inc"

                section float_divs
                export  float_divs
                import  float_x2arg
                import  float_norm
                import  err_raise

float_divs
                clrb
                lbsr    float_x2arg
                tst     <FAC_EXP
                bne     divs_nz
                lda     #ERR_DIV0
                lbra    err_raise
divs_nz
                tst     <ARG_EXP
                bne     divs_go
                clra                            ; 0 ÷ B = 0
                clrb
                sta     <FAC_EXP
                sta     <FAC_SGN
                std     <FAC_M
                sta     <FAC_M+2
                sta     <FAC_GRD
                rts
divs_go
                lda     <FAC_SGN
                eora    <ARG_SGN
                anda    #FLT_SIGN
                sta     <FAC_SGN
                clra
                ldb     <ARG_EXP
                addd    #FLT_BIAS
                subb    <FAC_EXP
                sbca    #0
                std     <FLT_TMP                ; 指数 (16 ビット)
                clra
                clrb
                std     <WK_TMP                 ; 商 Q = 0
                std     <WK_TMP+2
                sta     <ARG_EXP                ; R の上位バイト
                lda     #32
                sta     <FLT_TMP+2
                ldd     <ARG_M                  ; A >= B ?
                cmpd    <FAC_M
                bhi     divs_ge
                blo     divs_loop
                lda     <ARG_M+2
                cmpa    <FAC_M+2
                blo     divs_loop
divs_ge
                lda     <ARG_M+2                ; R = A − B、Q = 1、残り 31 ビット、指数 + 1
                suba    <FAC_M+2
                sta     <ARG_M+2
                lda     <ARG_M+1
                sbca    <FAC_M+1
                sta     <ARG_M+1
                lda     <ARG_M
                sbca    <FAC_M
                sta     <ARG_M
                inc     <WK_TMP+3
                dec     <FLT_TMP+2
                ldd     <FLT_TMP
                addd    #1
                std     <FLT_TMP
divs_loop
                asl     <ARG_M+2                ; R = 2R
                rol     <ARG_M+1
                rol     <ARG_M
                rol     <ARG_EXP
                tst     <ARG_EXP                ; R >= B ?
                bne     divs_sub
                ldd     <ARG_M
                cmpd    <FAC_M
                bhi     divs_sub
                blo     divs_zero_bit
                lda     <ARG_M+2
                cmpa    <FAC_M+2
                blo     divs_zero_bit
divs_sub
                lda     <ARG_M+2
                suba    <FAC_M+2
                sta     <ARG_M+2
                lda     <ARG_M+1
                sbca    <FAC_M+1
                sta     <ARG_M+1
                lda     <ARG_M
                sbca    <FAC_M
                sta     <ARG_M
                lda     <ARG_EXP
                sbca    #0
                sta     <ARG_EXP
                orcc    #1                      ; 商のビット 1
                bra     divs_shift
divs_zero_bit
                andcc   #$FE                    ; 商のビット 0
divs_shift
                rol     <WK_TMP+3
                rol     <WK_TMP+2
                rol     <WK_TMP+1
                rol     <WK_TMP
                dec     <FLT_TMP+2
                bne     divs_loop
                ldd     <WK_TMP                 ; 仮数 = Q の上位 24 ビット、保護バイト = 下位 8 ビット
                std     <FAC_M
                ldd     <WK_TMP+2
                sta     <FAC_M+2
                stb     <FAC_GRD
                clrb
                lbra    float_norm

                end
