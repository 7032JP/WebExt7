; 単精度の乗算 FAC ← FAC × [X] (演算子 *)
;
; 仮数 24 ビット × 24 ビットの正確な積 (48 ビット) を 8×8 の MUL 9 回で求め、上位 24 ビットを仮数、
; 次の 8 ビットを保護バイトにして (それより下は捨てる) float_norm で正規化して丸める。
; 指数は FAC_EXP + ARG_EXP − 128 (16 ビットで求め、範囲は float_norm が判定する)。
; 入口: FAC (単精度)、X = 単精度の格納形 4 B
; 出口: FAC。A, B, X, Y, CC 破壊。ARG_*、FAC_GRD、FLT_TMP 破壊。U 保存。桁あふれは err_raise (Overflow)
; 持ち越し: 積の 6 バイトをスタック 0,s〜5,s に置く (下位ルーチンを呼ぶ前に FAC へ移す)

                include "ABI.inc"

                section float_muls
                export  float_muls
                import  float_x2arg
                import  float_norm

float_muls
                clrb
                lbsr    float_x2arg
                tst     <FAC_EXP
                beq     muls_zero
                tst     <ARG_EXP
                bne     muls_go
muls_zero
                clra
                clrb
                sta     <FAC_EXP
                sta     <FAC_SGN
                std     <FAC_M
                sta     <FAC_M+2
                sta     <FAC_GRD
                rts
muls_go
                lda     <FAC_SGN
                eora    <ARG_SGN
                anda    #FLT_SIGN
                sta     <FAC_SGN
                clra
                ldb     <FAC_EXP
                addb    <ARG_EXP
                adca    #0
                subd    #FLT_BIAS
                std     <FLT_TMP                ; 指数 (16 ビット)
                leas    -6,s                    ; 積 P0〜P5 (上位から) = 0,s〜5,s
                lda     <FAC_M+2                ; a2 × b2 → P4:P5
                ldb     <ARG_M+2
                mul
                std     4,s
                lda     <FAC_M                  ; a0 × b0 → P0:P1
                ldb     <ARG_M
                mul
                std     0,s
                lda     <FAC_M+1                ; a1 × b1 → P2:P3
                ldb     <ARG_M+1
                mul
                std     2,s
                lda     <FAC_M+1                ; a1 × b2 → P3:P4
                ldb     <ARG_M+2
                mul
                addd    3,s
                std     3,s
                bcc     muls_c1
                inc     2,s
                bne     muls_c1
                inc     1,s
                bne     muls_c1
                inc     0,s
muls_c1
                lda     <FAC_M+2                ; a2 × b1 → P3:P4
                ldb     <ARG_M+1
                mul
                addd    3,s
                std     3,s
                bcc     muls_c2
                inc     2,s
                bne     muls_c2
                inc     1,s
                bne     muls_c2
                inc     0,s
muls_c2
                lda     <FAC_M                  ; a0 × b2 → P2:P3
                ldb     <ARG_M+2
                mul
                addd    2,s
                std     2,s
                bcc     muls_c3
                inc     1,s
                bne     muls_c3
                inc     0,s
muls_c3
                lda     <FAC_M+2                ; a2 × b0 → P2:P3
                ldb     <ARG_M
                mul
                addd    2,s
                std     2,s
                bcc     muls_c4
                inc     1,s
                bne     muls_c4
                inc     0,s
muls_c4
                lda     <FAC_M                  ; a0 × b1 → P1:P2
                ldb     <ARG_M+1
                mul
                addd    1,s
                std     1,s
                bcc     muls_c5
                inc     0,s
muls_c5
                lda     <FAC_M+1                ; a1 × b0 → P1:P2
                ldb     <ARG_M
                mul
                addd    1,s
                std     1,s
                bcc     muls_c6
                inc     0,s
muls_c6
                ldd     0,s                     ; 仮数 = P0〜P2、保護バイト = P3 (P4・P5 は捨てる)
                std     <FAC_M
                ldd     2,s
                sta     <FAC_M+2
                stb     <FAC_GRD
                leas    6,s
                clrb
                lbra    float_norm

                end
