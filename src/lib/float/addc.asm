; 仮数 32 ビットの定数の加算 (浮動小数の下位ルーチン。SIN 系・ATN)
;
; FAC (単精度) + [X] を、仮数 24 ビット + 保護バイトの 32 ビットの幅で足す。指数の小さい方を右へずらして下を
; 捨て、float_norm で単精度へ丸める。float_adds と違い、定数の仮数の下位 8 ビットも足す。
; [X] の形: 指数 1 B、符号と仮数の上位 7 ビット 1 B、仮数の残り 3 B (単精度の格納形の後ろに 1 B 足した形)
; 入口: FAC (単精度)、X = 定数 (5 B)
; 出口: FAC (単精度)。A, B, X, CC 破壊。ARG_*、FAC_GRD、FLT_TMP 破壊。Y, U 保存。桁あふれは err_raise
; 持ち越し: なし

                include "ABI.inc"

                section float_addc
                export  float_addc
                import  float_norm

float_addc
                lda     ,x
                sta     <ARG_EXP
                lda     1,x
                tfr     a,b
                anda    #FLT_SIGN
                sta     <ARG_SGN
                orb     #FLT_SIGN
                stb     <ARG_M
                ldd     2,x
                std     <ARG_M+1
                lda     4,x
                sta     <ARG_M+3
                clr     <FAC_GRD
                lda     <FAC_EXP
                cmpa    <ARG_EXP
                bhi     ac_ord
                blo     ac_swap
                ldd     <FAC_M
                cmpd    <ARG_M
                bhi     ac_ord
                blo     ac_swap
                lda     <FAC_M+2
                cmpa    <ARG_M+2
                bhi     ac_ord
                blo     ac_swap
                tst     <ARG_M+3
                beq     ac_ord
ac_swap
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
                lda     <ARG_M+3
                sta     <FAC_GRD
                clr     <ARG_M+3
ac_ord
                clr     <FLT_TMP
                lda     <FAC_EXP
                sta     <FLT_TMP+1
                suba    <ARG_EXP
                cmpa    #32
                bhs     ac_norm
ac_byte
                cmpa    #8
                blo     ac_bit
                ldb     <ARG_M+2
                stb     <ARG_M+3
                ldb     <ARG_M+1
                stb     <ARG_M+2
                ldb     <ARG_M
                stb     <ARG_M+1
                clr     <ARG_M
                suba    #8
                bra     ac_byte
ac_bit
                tsta
                beq     ac_al
                lsr     <ARG_M
                ror     <ARG_M+1
                ror     <ARG_M+2
                ror     <ARG_M+3
                deca
                bra     ac_bit
ac_al
                lda     <FAC_SGN
                eora    <ARG_SGN
                bmi     ac_sub
                lda     <FAC_GRD
                adda    <ARG_M+3
                sta     <FAC_GRD
                lda     <FAC_M+2
                adca    <ARG_M+2
                sta     <FAC_M+2
                lda     <FAC_M+1
                adca    <ARG_M+1
                sta     <FAC_M+1
                lda     <FAC_M
                adca    <ARG_M
                sta     <FAC_M
                bcc     ac_norm
                ror     <FAC_M
                ror     <FAC_M+1
                ror     <FAC_M+2
                ror     <FAC_GRD
                inc     <FLT_TMP+1
                bne     ac_norm
                inc     <FLT_TMP
                bra     ac_norm
ac_sub
                lda     <FAC_GRD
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
ac_norm
                clrb
                lbra    float_norm

                end
