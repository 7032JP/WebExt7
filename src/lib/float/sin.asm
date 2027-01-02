; SIN (正弦)
;
; 7T-BASIC 3.1 と同じ手順で単精度の結果を求める。π_32、(1/π)_32 は π、1/π を仮数 32 ビットへ丸めた値。
; 縮約: n = CINT(x·(1/π)_32 (倍精度の乗算) を単精度へ丸めた値) (範囲外は Overflow (6))、P = nπ_32 (倍精度) を
; 単精度へ丸めた値、r = x − P (単精度の減算)。sin x = (−1)^n sin r。sin r は級数 (float_poly。係数は ±1/(2i+1)!)。
; 縮約の速い道: 1.5 <= |x| < 2^17 なら q' = |x|·(2/π_s)·2^-1 を固定小数点で求め、小数部が 0.5 から 2^-7 以上
; 離れていれば n = round(q') (単精度の商でも同じ側にあるので上の n と同じ)。P は n × π_32 を 24 ビットへ最近接で
; 丸めた値、r = |x| − P は単精度で正確に表せる (n >= 1 なら P/2 <= |x| <= 2P)。それ以外 (|x| >= 2^17、0.5 の近く、
; n > 32767) は上の縮約を浮動小数のルーチンで行う。|x| < 1.5 なら n = 0。
; 入口: FAC = x
; 出口: FAC (単精度)。A, B, X, Y, CC 破壊。ARG_*、FAC_GRD、FLT_TMP、WK_TMP 破壊。U 保存。範囲外は err_raise
; 持ち越し: スタックの一時 (下の S_xxx。S_X = x (単精度)、S_N = n、S_FL = 結果の符号の反転、
;   S_A〜S_D = 速い道の途中の値 (7 B ずつ)、S_K = 指数)。下位ルーチン (A, B, X, Y, CC 破壊、U 保存) をまたいで
;   スタックの値だけを持つ。U は float_fxmul の積の置き場を指すのに使う (呼び出し元の U はスタックに保存)

                include "ABI.inc"

                section float_sin
                export  float_sin
                import  float_rnds
                import  float_cint
                import  float_ldi
                import  float_lds
                import  float_sts
                import  float_subs
                import  float_muld
                import  float_poly
                import  float_fxmul

S_X             equ     0
S_N             equ     4
S_FL            equ     6
S_A             equ     7
S_B             equ     14
S_C             equ     21
S_K             equ     28
S_D             equ     29
S_F             equ     36

float_sin
                lbsr    float_rnds
                tst     <FAC_EXP
                bne     sin_go
                rts
sin_go
                pshs    u
                leas    -S_F,s
                clr     S_FL,s
                tfr     s,x
                lbsr    float_sts               ; S_X = x (単精度)
                lda     <FAC_EXP                ; |x| < 1.5 なら n = 0、r = x
                cmpa    #FLT_BIAS+1
                lblo    sin_n0
                bhi     sin_q
                lda     <FAC_M
                cmpa    #$C0
                lblo    sin_n0
sin_q
                lda     <FAC_EXP
                cmpa    #FLT_BIAS+17
                lbhi    sin_old                 ; |x| >= 2^17
                ldx     #FAC_M                  ; Q = 0.M × 2/π_s (q = |x|/π_s = Q·2^(E−129))
                leay    sin_k2pi,pcr
                leau    S_A,s
                lbsr    float_fxmul
                clra
                clrb
                std     S_B,s                   ; W = [0, 0, Q0〜Q4] (整数部 2 B ＋ 小数部)
                ldd     S_A,s
                std     S_B+2,s
                ldd     S_A+2,s
                std     S_B+4,s
                lda     S_A+4,s
                sta     S_B+6,s
                ldb     <FAC_EXP
                subb    #FLT_BIAS+1             ; 左へずらすビット数 (0〜16)
                leax    S_B,s
sq_byte
                cmpb    #8
                blo     sq_bit
                leax    1,x
                subb    #8
                bra     sq_byte
sq_bit
                tstb
                beq     sq_ok
                asl     3,x
                rol     2,x
                rol     1,x
                rol     ,x
                decb
                bra     sq_bit
sq_ok
                lda     2,x                     ; 小数部の上位 8 ビット
                cmpa    #$7E
                blo     sq_far
                cmpa    #$82
                lblo    sin_old                 ; 0.5 から 2^-7 以内: 浮動小数のルーチンの縮約に任せる
sq_far
                ldd     ,x
                tst     2,x
                bpl     sq_nr
                addd    #1
sq_nr
                tsta
                lbmi    sin_old                 ; n > 32767 (Overflow の判定も任せる)
                std     S_N,s
                lbeq    sin_red                 ; n = 0 (FAC = x = r のまま)
                std     S_C,s                   ; a = [n, 0, 0, 0, 0]
                clra
                clrb
                std     S_C+2,s
                std     S_C+4,s
                leax    S_C,s
                leay    sin_pi32,pcr
                leau    S_D,s
                lbsr    float_fxmul             ; S_D = n × π_32 (7 B、正確。値は ×2^-38)
                ldb     #146                    ; 指数 = 146 − 左へずらしたビット数
                leax    S_D,s
sp_byte
                tst     ,x
                bne     sp_bit
                leax    1,x
                subb    #8
                bra     sp_byte
sp_bit
                tst     ,x
                bmi     sp_rnd
                asl     3,x
                rol     2,x
                rol     1,x
                rol     ,x
                decb
                bra     sp_bit
sp_rnd
                stb     S_K,s                   ; P の指数
                lda     3,x
                bpl     sp_nr
                ldd     1,x                     ; 24 ビットへ最近接で丸める
                addd    #1
                std     1,x
                bcc     sp_nr
                inc     ,x
                bne     sp_nr
                lda     #$80
                sta     ,x
                inc     S_K,s
sp_nr
                clr     S_C,s                   ; B = [0, P の仮数]
                lda     ,x
                sta     S_C+1,s
                ldd     1,x
                std     S_C+2,s
                clr     S_A,s                   ; A = [0, |x| の仮数]
                lda     <FAC_M
                sta     S_A+1,s
                ldd     <FAC_M+1
                std     S_A+2,s
                lda     <FAC_EXP                ; 指数の差 (−1〜1)
                suba    S_K,s
                beq     sr_e0
                cmpa    #1
                beq     sr_ea
                cmpa    #-1
                lbne    sin_old                 ; 起きないはず (念のため任せる)
                asl     S_C+3,s                 ; |x| の方が小さい: B を 1 ビット左へ。指数の小さい方 = E(x)
                rol     S_C+2,s
                rol     S_C+1,s
                rol     S_C,s
                ldb     <FAC_EXP
                bra     sr_sub
sr_ea
                asl     S_A+3,s                 ; P の方が小さい: A を 1 ビット左へ
                rol     S_A+2,s
                rol     S_A+1,s
                rol     S_A,s
sr_e0
                ldb     S_K,s
sr_sub
                stb     S_K,s                   ; 指数の小さい方
                ldd     S_A+2,s                 ; D = A − B
                subd    S_C+2,s
                std     S_A+2,s
                ldd     S_A,s
                sbcb    S_C+1,s
                sbca    S_C,s
                std     S_A,s
                lda     <FAC_SGN
                bcc     sr_pos
                eora    #FLT_SIGN               ; |x| < P
                sta     <FAC_SGN
                ldd     #0
                subd    S_A+2,s
                std     S_A+2,s
                ldd     #0
                sbcb    S_A+1,s
                sbca    S_A,s
                std     S_A,s
sr_pos
                ldb     S_K,s                   ; r の指数 = 指数の小さい方 + 8 − 左へずらしたビット数
                addb    #8
                lda     S_A,s
                ora     S_A+1,s
                ora     S_A+2,s
                ora     S_A+3,s
                bne     sr_nz
                clr     <FAC_EXP                ; r = 0
                clr     <FAC_SGN
                bra     sr_set
sr_nz
                tst     S_A,s
                bmi     sr_nzd
                asl     S_A+3,s
                rol     S_A+2,s
                rol     S_A+1,s
                rol     S_A,s
                decb
                bra     sr_nz
sr_nzd
                stb     <FAC_EXP
sr_set
                lda     S_A,s                   ; FAC = r (単精度)
                sta     <FAC_M
                ldd     S_A+1,s
                std     <FAC_M+1
                clra
                clrb
                std     <FAC_M+3
                std     <FAC_M+5
                sta     <FAC_GRD
                lbra    sin_red
sin_old
                tfr     s,x
                lbsr    float_lds               ; FAC = x
                leax    sin_ipi,pcr
                lbsr    float_muld              ; x·(1/π)_32 (倍精度。正確)
                lbsr    float_rnds
                lbsr    float_cint              ; n (範囲外は Overflow)
                std     S_N,s
                lbsr    float_ldi
                leax    sin_pi,pcr
                lbsr    float_muld              ; nπ_32 (倍精度。正確)
                lbsr    float_rnds              ; P = nπ_32 を単精度へ丸めた値
                tfr     s,x
                lbsr    float_subs              ; r = x − P (単精度)
                bra     sin_red
sin_n0
                clr     S_N,s                   ; n = 0 (FAC = x = r のまま)
                clr     S_N+1,s
sin_red
                lda     S_N+1,s                 ; n が奇数なら符号を反転
                anda    #1
                beq     sc_even
                com     S_FL,s
sc_even
                tst     <FAC_EXP
                beq     sin_done                ; r = 0
                leax    sin_c,pcr
                lbsr    float_poly
sin_done
                tst     S_FL,s
                bpl     sin_ret
                lda     <FAC_SGN
                eora    #FLT_SIGN
                sta     <FAC_SGN
sin_ret
                leas    S_F,s
                puls    u
                lbra    float_rnds

sin_pi          fcb     $82,$49,$0F,$DA,$A2,$00,$00,$00  ; π_32 (倍精度の形)
sin_ipi         fcb     $7F,$22,$F9,$83,$6E,$00,$00,$00  ; (1/π)_32 (倍精度の形)
; 級数の係数 (float_poly の形)
sin_c           fcb     $60,$30,$92,$31  ; 1/13!
                fcb     $67,$D7,$32,$2B,$40  ; −1/11!
                fcb     $6E,$38,$EF,$1D,$2B  ; 1/9!
                fcb     $74,$D0,$0D,$00,$D0  ; −1/7!
                fcb     $7A,$08,$88,$88,$89  ; 1/5!
                fcb     $7E,$AA,$AA,$AA,$AB  ; −1/3!
; 縮約の速い道の定数
sin_k2pi        fcb     $A2,$F9,$83,$22,$00,$00  ; 2/π_s (π_s は単精度の π) を 4 B に丸めた値
sin_pi32        fcb     $C9,$0F,$DA,$A2,$00,$00  ; π_32 の仮数と 0 (固定小数点の形)

                end
