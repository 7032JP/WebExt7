; 正規化と保護バイトの丸め (浮動小数の下位ルーチン)
;
; 作業値 (FAC_M の仮数と FAC_GRD の保護バイト。単精度は FAC_M〜FAC_M+2 の 3 バイト、倍精度は 7 バイト)
; を、最上位ビットが 1 になるまで左へずらし (下から 0 を入れる)、保護バイトのビット 7 が 1 なら絶対値を
; 1 増やす (同点は 0 から遠い側)。繰り上がりで仮数があふれたら 0.1 (2 進) にして指数を 1 増やす。
; 指数は 16 ビットの符号付きで FLT_TMP (上位)・FLT_TMP+1 (下位) に置いて渡す (乗除算の途中で
; 0〜255 の外になるため)。仕上げの指数が 255 を超えたら Overflow (6)。単精度は 2 未満、倍精度は
; 1 未満なら 0 にする (7T-BASIC 3.1 の単精度の最小は 2^-127、倍精度は 2^-128)。作業値が 0 なら値 0。
; 入口: FAC_M、FAC_GRD、FAC_SGN、FLT_TMP〜FLT_TMP+1 = 指数 (16 ビット)、B = 0 単精度 / 0 以外 倍精度
; 出口: FAC (FAC_GRD = 0。単精度は FAC_M+3〜FAC_M+6 = 0)。A, B, CC 破壊。FLT_TMP 破壊。X, Y, U 保存
;       桁あふれは err_raise (戻らない)
; 持ち越し: B (精度) をスタック 0,s に置く

                include "ABI.inc"

                section float_norm
                export  float_norm
                import  err_raise

float_norm
                pshs    b
                tstb
                bne     norm_zd
                lda     <FAC_M
                ora     <FAC_M+1
                ora     <FAC_M+2
                ora     <FAC_GRD
                lbeq    norm_zero
                bra     norm_byte
norm_zd
                lda     <FAC_M
                ora     <FAC_M+1
                ora     <FAC_M+2
                ora     <FAC_M+3
                ora     <FAC_M+4
                ora     <FAC_M+5
                ora     <FAC_M+6
                ora     <FAC_GRD
                lbeq    norm_zero
; 最上位バイトが 0 の間、8 ビットずつ左へ
norm_byte
                tst     <FAC_M
                bne     norm_bit
                tst     ,s
                bne     norm_byte_d
                ldd     <FAC_M+1
                std     <FAC_M
                lda     <FAC_GRD
                sta     <FAC_M+2
                bra     norm_byte_e
norm_byte_d
                ldd     <FAC_M+1
                std     <FAC_M
                ldd     <FAC_M+3
                std     <FAC_M+2
                ldd     <FAC_M+5
                std     <FAC_M+4
                lda     <FAC_GRD
                sta     <FAC_M+6
norm_byte_e
                clr     <FAC_GRD
                ldd     <FLT_TMP
                subd    #8
                std     <FLT_TMP
                bra     norm_byte
; 最上位ビットが 0 の間、1 ビットずつ左へ
norm_bit
                tst     <FAC_M
                bmi     norm_round
                tst     ,s
                bne     norm_bit_d
                asl     <FAC_GRD
                rol     <FAC_M+2
                rol     <FAC_M+1
                rol     <FAC_M
                bra     norm_bit_e
norm_bit_d
                asl     <FAC_GRD
                rol     <FAC_M+6
                rol     <FAC_M+5
                rol     <FAC_M+4
                rol     <FAC_M+3
                rol     <FAC_M+2
                rol     <FAC_M+1
                rol     <FAC_M
norm_bit_e
                ldd     <FLT_TMP
                subd    #1
                std     <FLT_TMP
                bra     norm_bit
; 保護バイトで丸める
norm_round
                tst     <FAC_GRD
                bpl     norm_range
                tst     ,s
                bne     norm_inc_d
                ldd     <FAC_M+1
                addd    #1
                std     <FAC_M+1
                bcc     norm_range
                inc     <FAC_M
                bne     norm_range
                bra     norm_carry
norm_inc_d
                ldd     <FAC_M+5
                addd    #1
                std     <FAC_M+5
                bcc     norm_range
                ldd     <FAC_M+3
                addd    #1
                std     <FAC_M+3
                bcc     norm_range
                ldd     <FAC_M+1
                addd    #1
                std     <FAC_M+1
                bcc     norm_range
                inc     <FAC_M
                bne     norm_range
norm_carry
                lda     #FLT_SIGN               ; 仮数が 1.0 に繰り上がった (下位はすべて 0)
                sta     <FAC_M
                ldd     <FLT_TMP
                addd    #1
                std     <FLT_TMP
; 指数の範囲
norm_range
                clr     <FAC_GRD
                ldd     <FLT_TMP
                tsta
                bne     norm_far
                tst     ,s
                bne     norm_min_d
                cmpb    #2
                blo     norm_zero
                stb     <FAC_EXP
                clra
                clrb
                std     <FAC_M+3
                std     <FAC_M+5
                puls    b,pc
norm_min_d
                tstb
                beq     norm_zero
                stb     <FAC_EXP
                puls    b,pc
norm_far
                bmi     norm_zero               ; 負の指数は桁落ち (0)
                leas    1,s
                lda     #ERR_OVERFLOW
                lbra    err_raise
norm_zero
                clra
                clrb
                sta     <FAC_EXP
                sta     <FAC_SGN
                std     <FAC_M
                std     <FAC_M+2
                std     <FAC_M+4
                sta     <FAC_M+6
                sta     <FAC_GRD
                puls    b,pc

                end
