; 倍精度の除算 FAC ← [X] ÷ FAC (演算子 /)
;
; float_divs と同じ引き戻し法を仮数 56 ビットで行い、商を 64 ビット (仮数 56 ＋保護バイト 8) と、その次の
; 1 ビットまで求める。次のビットが 1 なら保護バイトの位置で 1 を足してから (2 段の丸め)
; float_norm で仮数へ丸める。剰余 R は ARG_EXP (上位の 1 バイト) と ARG_M〜ARG_M+6、商は WK_TMP〜WK_TMP+7。
; 入口: FAC (倍精度、除数)、X = 倍精度の格納形 8 B (被除数)
; 出口: FAC。A, B, X, Y, CC 破壊。ARG_*、FAC_GRD、FLT_TMP、WK_TMP 破壊。U 保存。
;       0 除算・桁あふれは err_raise
; 持ち越し: 繰り返しの計数を FLT_TMP+2 に置く (置いた後に呼ぶ下位ルーチンは最後の float_norm だけ。float_x2arg は置く前に呼ぶ)

                include "ABI.inc"

                section float_divd
                export  float_divd
                import  float_x2arg
                import  float_norm
                import  err_raise

float_divd
                ldb     #1
                lbsr    float_x2arg
                tst     <FAC_EXP
                bne     divd_nz
                lda     #ERR_DIV0
                lbra    err_raise
divd_nz
                tst     <ARG_EXP
                bne     divd_go
                clra                            ; 0 ÷ B = 0
                clrb
                sta     <FAC_EXP
                sta     <FAC_SGN
                std     <FAC_M
                std     <FAC_M+2
                std     <FAC_M+4
                sta     <FAC_M+6
                sta     <FAC_GRD
                rts
divd_go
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
                std     <WK_TMP+4
                std     <WK_TMP+6
                sta     <ARG_EXP                ; R の上位バイト
                lda     #65                     ; 64 ビット＋次の 1 ビット
                sta     <FLT_TMP+2
                lbsr    divd_cmp                ; A >= B ?
                blo     divd_loop
                lbsr    divd_subr               ; R = A − B、Q = 1、指数 + 1
                inc     <WK_TMP+7
                dec     <FLT_TMP+2
                ldd     <FLT_TMP
                addd    #1
                std     <FLT_TMP
divd_loop
                asl     <ARG_M+6                ; R = 2R
                rol     <ARG_M+5
                rol     <ARG_M+4
                rol     <ARG_M+3
                rol     <ARG_M+2
                rol     <ARG_M+1
                rol     <ARG_M
                rol     <ARG_EXP
                lbsr    divd_cmp
                blo     divd_b0
                lbsr    divd_subr
                ldb     #1                      ; 商のビット 1
                bra     divd_b
divd_b0
                clrb                            ; 商のビット 0
divd_b
                dec     <FLT_TMP+2
                beq     divd_round              ; 最後の 1 ビット (保護バイトの次) は B に残す
                lsrb                            ; C = 商のビット
                rol     <WK_TMP+7
                rol     <WK_TMP+6
                rol     <WK_TMP+5
                rol     <WK_TMP+4
                rol     <WK_TMP+3
                rol     <WK_TMP+2
                rol     <WK_TMP+1
                rol     <WK_TMP
                bra     divd_loop
divd_round
                tstb
                beq     divd_put
                ldd     <WK_TMP+6               ; 保護バイトの位置で 1 を足す (64 ビット)
                addd    #1
                std     <WK_TMP+6
                bcc     divd_put
                ldd     <WK_TMP+4
                addd    #1
                std     <WK_TMP+4
                bcc     divd_put
                ldd     <WK_TMP+2
                addd    #1
                std     <WK_TMP+2
                bcc     divd_put
                ldd     <WK_TMP
                addd    #1
                std     <WK_TMP
                bcc     divd_put
                lda     #FLT_SIGN               ; 2^64 へ繰り上がった: 0.1 (2 進) にして指数を 1 増やす
                sta     <WK_TMP
                ldd     <FLT_TMP
                addd    #1
                std     <FLT_TMP
divd_put
                ldd     <WK_TMP                 ; 仮数 = Q の上位 56 ビット、保護バイト = 下位 8 ビット
                std     <FAC_M
                ldd     <WK_TMP+2
                std     <FAC_M+2
                ldd     <WK_TMP+4
                std     <FAC_M+4
                ldd     <WK_TMP+6
                sta     <FAC_M+6
                stb     <FAC_GRD
                ldb     #1
                lbra    float_norm

; R >= B なら C = 0、R < B なら C = 1 (blo で分岐できる形)。A, B 破壊
divd_cmp
                tst     <ARG_EXP
                bne     divd_cmp_ge
                ldd     <ARG_M
                cmpd    <FAC_M
                bne     divd_cmp_ret
                ldd     <ARG_M+2
                cmpd    <FAC_M+2
                bne     divd_cmp_ret
                ldd     <ARG_M+4
                cmpd    <FAC_M+4
                bne     divd_cmp_ret
                lda     <ARG_M+6
                cmpa    <FAC_M+6
divd_cmp_ret
                rts
divd_cmp_ge
                andcc   #$FE
                rts

; R = R − B (R >= B の前提)。A 破壊
divd_subr
                lda     <ARG_M+6
                suba    <FAC_M+6
                sta     <ARG_M+6
                lda     <ARG_M+5
                sbca    <FAC_M+5
                sta     <ARG_M+5
                lda     <ARG_M+4
                sbca    <FAC_M+4
                sta     <ARG_M+4
                lda     <ARG_M+3
                sbca    <FAC_M+3
                sta     <ARG_M+3
                lda     <ARG_M+2
                sbca    <FAC_M+2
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
                rts

                end
