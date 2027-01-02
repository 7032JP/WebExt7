; 単精度の加算 FAC ← FAC + [X] (演算子 +)
;
; [X] を ARG に展開し、絶対値の大きい方を FAC に置く (小さければ FAC と ARG を入れ替える)。
; 指数の差だけ ARG を右へずらす (はみ出したビットは ARG_M+3 の保護バイトへ、その下は捨てる。粘着
; ビットは持たない)。符号が同じなら仮数を足し、違えば引いて、float_norm で正規化して丸める。
; 指数の差が 32 以上なら ARG は結果に効かない (FAC のまま)。
; 入口: FAC (単精度)、X = 単精度の格納形 4 B
; 出口: FAC。A, B, X, Y, CC 破壊。ARG_*、FAC_GRD、FLT_TMP 破壊。
;       U 保存。桁あふれは err_raise (Overflow)
; 持ち越し: なし (float_x2arg・float_norm の後に保持する値は無い)

                include "ABI.inc"

                section float_adds
                export  float_adds
                import  float_x2arg
                import  float_norm

float_adds
                clrb
                lbsr    float_x2arg
                tst     <ARG_EXP
                beq     adds_ret                ; FAC + 0 = FAC
                tst     <FAC_EXP
                bne     adds_both
                lda     <ARG_EXP                ; 0 + ARG = ARG
                sta     <FAC_EXP
                lda     <ARG_SGN
                sta     <FAC_SGN
                ldd     <ARG_M
                std     <FAC_M
                lda     <ARG_M+2
                sta     <FAC_M+2
                clra
                clrb
                std     <FAC_M+3
                std     <FAC_M+5
                sta     <FAC_GRD
adds_ret
                rts
; 絶対値の比較 (指数 → 仮数)。FAC の方が小さければ入れ替える
adds_both
                lda     <FAC_EXP
                cmpa    <ARG_EXP
                bhi     adds_ord
                blo     adds_swap
                ldd     <FAC_M
                cmpd    <ARG_M
                bhi     adds_ord
                blo     adds_swap
                lda     <FAC_M+2
                cmpa    <ARG_M+2
                bhs     adds_ord
adds_swap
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
                lda     <FAC_M+2
                ldb     <ARG_M+2
                sta     <ARG_M+2
                stb     <FAC_M+2
adds_ord
                clr     <ARG_M+3                ; ARG の保護バイト
                clr     <FAC_GRD
                lda     <FAC_EXP
                suba    <ARG_EXP                ; 指数の差 (0〜254)
                cmpa    #32
                bhs     adds_ret                ; ARG は保護バイトより下へ出切る
adds_byte
                cmpa    #8
                blo     adds_bit
                ldb     <ARG_M+2
                stb     <ARG_M+3
                ldb     <ARG_M+1
                stb     <ARG_M+2
                ldb     <ARG_M
                stb     <ARG_M+1
                clr     <ARG_M
                suba    #8
                bra     adds_byte
adds_bit
                tsta
                beq     adds_aligned
                lsr     <ARG_M
                ror     <ARG_M+1
                ror     <ARG_M+2
                ror     <ARG_M+3
                deca
                bra     adds_bit
adds_aligned
                clr     <FLT_TMP                ; 指数 (16 ビット) = FAC_EXP
                lda     <FAC_EXP
                sta     <FLT_TMP+1
                lda     <FAC_SGN
                eora    <ARG_SGN
                bmi     adds_sub
                lda     <ARG_M+3                ; 加算 (FAC_GRD は 0 なので保護バイトは ARG のもの)
                sta     <FAC_GRD
                ldd     <FAC_M+1
                addd    <ARG_M+1
                std     <FAC_M+1
                lda     <FAC_M
                adca    <ARG_M
                sta     <FAC_M
                bcc     adds_norm
                ror     <FAC_M                  ; 桁上がり: C を最上位へ入れて 1 ビット右へ
                ror     <FAC_M+1
                ror     <FAC_M+2
                ror     <FAC_GRD
                inc     <FLT_TMP+1
                bne     adds_norm
                inc     <FLT_TMP
                bra     adds_norm
adds_sub
                clra                            ; 減算 (|FAC| >= |ARG| なので結果は 0 以上)
                suba    <ARG_M+3
                sta     <FAC_GRD
                lda     <FAC_M+2
                sbca    <ARG_M+2
                sta     <FAC_M+2
                lda     <FAC_M+1
                sbca    <ARG_M+1
                sta     <FAC_M+1
                lda     <FAC_M
                sbca    <ARG_M
                sta     <FAC_M
adds_norm
                clrb
                lbra    float_norm

                end
