; 倍精度の加算 FAC ← FAC + [X] (演算子 +)
;
; float_adds と同じ手順を仮数 7 バイトで行う。ARG を右へずらすときの保護バイトには、符号を取り出した
; 後の ARG_SGN の位置 (ARG_M+7。ARG_M と続いている) を使う。保護バイトより下へ出たビットは捨てる。
; 指数の差が 64 以上なら ARG は結果に効かない (FAC のまま)。
; 入口: FAC (倍精度)、X = 倍精度の格納形 8 B
; 出口: FAC。A, B, X, Y, CC 破壊。ARG_*、FAC_GRD、FLT_TMP 破壊。U 保存。桁あふれは err_raise (Overflow)
; 持ち越し: 符号が同じかどうかを FLT_TMP+2 に置く (float_norm を呼ぶ前に使い終える)

                include "ABI.inc"

                section float_addd
                export  float_addd
                import  float_x2arg
                import  float_norm

float_addd
                ldb     #1
                lbsr    float_x2arg
                tst     <ARG_EXP
                lbeq    addd_ret                ; FAC + 0 = FAC
                tst     <FAC_EXP
                bne     addd_both
                lda     <ARG_EXP                ; 0 + ARG = ARG
                sta     <FAC_EXP
                lda     <ARG_SGN
                sta     <FAC_SGN
                ldd     <ARG_M
                std     <FAC_M
                ldd     <ARG_M+2
                std     <FAC_M+2
                ldd     <ARG_M+4
                std     <FAC_M+4
                lda     <ARG_M+6
                sta     <FAC_M+6
                clr     <FAC_GRD
                rts
; 絶対値の比較 (指数 → 仮数)。FAC の方が小さければ入れ替える
addd_both
                lda     <FAC_EXP
                cmpa    <ARG_EXP
                bhi     addd_ord
                blo     addd_swap
                ldd     <FAC_M
                cmpd    <ARG_M
                bhi     addd_ord
                blo     addd_swap
                ldd     <FAC_M+2
                cmpd    <ARG_M+2
                bhi     addd_ord
                blo     addd_swap
                ldd     <FAC_M+4
                cmpd    <ARG_M+4
                bhi     addd_ord
                blo     addd_swap
                lda     <FAC_M+6
                cmpa    <ARG_M+6
                bhs     addd_ord
addd_swap
                lda     <FAC_EXP
                ldb     <ARG_EXP
                sta     <ARG_EXP
                stb     <FAC_EXP
                lda     <FAC_SGN
                ldb     <ARG_SGN
                sta     <ARG_SGN
                stb     <FAC_SGN
                ldd     <FAC_M
                ldx     <ARG_M
                std     <ARG_M
                stx     <FAC_M
                ldd     <FAC_M+2
                ldx     <ARG_M+2
                std     <ARG_M+2
                stx     <FAC_M+2
                ldd     <FAC_M+4
                ldx     <ARG_M+4
                std     <ARG_M+4
                stx     <FAC_M+4
                lda     <FAC_M+6
                ldb     <ARG_M+6
                sta     <ARG_M+6
                stb     <FAC_M+6
addd_ord
                lda     <FAC_SGN
                eora    <ARG_SGN
                sta     <FLT_TMP+2              ; ビット 7 = 符号が違う
                clr     <ARG_M+7                ; ARG_SGN の位置を ARG の保護バイトに使う
                clr     <FAC_GRD
                lda     <FAC_EXP
                suba    <ARG_EXP                ; 指数の差 (0〜254)
                cmpa    #64
                lbhs    addd_ret                ; ARG は保護バイトより下へ出切る
addd_byte
                cmpa    #8
                blo     addd_bit
                ldb     <ARG_M+6
                stb     <ARG_M+7
                ldb     <ARG_M+5
                stb     <ARG_M+6
                ldb     <ARG_M+4
                stb     <ARG_M+5
                ldb     <ARG_M+3
                stb     <ARG_M+4
                ldb     <ARG_M+2
                stb     <ARG_M+3
                ldb     <ARG_M+1
                stb     <ARG_M+2
                ldb     <ARG_M
                stb     <ARG_M+1
                clr     <ARG_M
                suba    #8
                bra     addd_byte
addd_bit
                tsta
                beq     addd_aligned
                lsr     <ARG_M
                ror     <ARG_M+1
                ror     <ARG_M+2
                ror     <ARG_M+3
                ror     <ARG_M+4
                ror     <ARG_M+5
                ror     <ARG_M+6
                ror     <ARG_M+7
                deca
                bra     addd_bit
addd_aligned
                clr     <FLT_TMP                ; 指数 (16 ビット) = FAC_EXP
                lda     <FAC_EXP
                sta     <FLT_TMP+1
                tst     <FLT_TMP+2
                bmi     addd_sub
                lda     <ARG_M+7                ; 加算 (FAC_GRD は 0)
                sta     <FAC_GRD
                ldd     <FAC_M+5
                addd    <ARG_M+5
                std     <FAC_M+5
                lda     <FAC_M+4
                adca    <ARG_M+4
                sta     <FAC_M+4
                lda     <FAC_M+3
                adca    <ARG_M+3
                sta     <FAC_M+3
                lda     <FAC_M+2
                adca    <ARG_M+2
                sta     <FAC_M+2
                lda     <FAC_M+1
                adca    <ARG_M+1
                sta     <FAC_M+1
                lda     <FAC_M
                adca    <ARG_M
                sta     <FAC_M
                bcc     addd_norm
                ror     <FAC_M                  ; 桁上がり: 1 ビット右へ
                ror     <FAC_M+1
                ror     <FAC_M+2
                ror     <FAC_M+3
                ror     <FAC_M+4
                ror     <FAC_M+5
                ror     <FAC_M+6
                ror     <FAC_GRD
                inc     <FLT_TMP+1
                bne     addd_norm
                inc     <FLT_TMP
                bra     addd_norm
addd_sub
                clra                            ; 減算 (|FAC| >= |ARG|)
                suba    <ARG_M+7
                sta     <FAC_GRD
                lda     <FAC_M+6
                sbca    <ARG_M+6
                sta     <FAC_M+6
                lda     <FAC_M+5
                sbca    <ARG_M+5
                sta     <FAC_M+5
                lda     <FAC_M+4
                sbca    <ARG_M+4
                sta     <FAC_M+4
                lda     <FAC_M+3
                sbca    <ARG_M+3
                sta     <FAC_M+3
                lda     <FAC_M+2
                sbca    <ARG_M+2
                sta     <FAC_M+2
                lda     <FAC_M+1
                sbca    <ARG_M+1
                sta     <FAC_M+1
                lda     <FAC_M
                sbca    <ARG_M
                sta     <FAC_M
addd_norm
                ldb     #1
                lbra    float_norm
addd_ret
                rts

                end
