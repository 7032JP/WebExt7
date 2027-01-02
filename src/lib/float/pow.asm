; べき乗 FAC ← [X] ^ FAC (演算子 ^)
;
; 底 x = [X] (単精度)、指数 y = FAC (float_rnds で単精度にする)。7T-BASIC 3.1 の動作に合わせて:
;   y = 0 なら 1 (0^0 = 1)。x = 0 なら 0 (0^−1 も 0。誤りにしない)。
;   y が 255 までの正の整数なら x を y − 1 回掛ける (掛けるたびに単精度へ丸める)。
;   それ以外は EXP(y*LOG(|x|)) と同じ結果にする (float_log と float_exp を呼ぶ。LOG の結果も積も単精度へ
;   丸めて続くので、7T-BASIC 3.1 と同じく 10^(-10) は 9.99998E-11)。x < 0 は y が整数のときだけ (符号は
;   y の奇偶)、そうでなければ Illegal Function Call (5)。結果が上限を超えれば Overflow (6)、下限を下回れば 0。
; 最後に単精度へ丸める。
; 入口: FAC = y、X = 底の単精度の格納形 4 B
; 出口: FAC (単精度)。A, B, X, Y, CC 破壊。ARG_*、FAC_GRD、FLT_TMP、WK_TMP 破壊。U 保存。誤りは err_raise
; 持ち越し: スタックの一時 0,s = y、8,s = x、16,s = 底の位置、32,s = 残りの回数、34,s = 結果の符号。
;  下位ルーチン (A, B, X, Y, CC 破壊、U 保存) をまたいでスタックの値だけを持つ

                include "ABI.inc"

                section float_pow
                export  float_pow
                import  float_rnds
                import  float_fixi
                import  float_fix
                import  float_lds
                import  float_ldd
                import  float_std
                import  float_muld
                import  float_cmpd
                import  float_log
                import  float_exp
                import  err_raise

float_pow
                leas    -35,s
                stx     16,s                    ; 底の位置 (一時)
                lbsr    float_rnds
                tfr     s,x
                lbsr    float_std               ; 0,s = y
                ldx     16,s
                lbsr    float_lds
                leax    8,s
                lbsr    float_std               ; 8,s = x
                clr     34,s
                tst     0,s
                bne     pow_ynz
                leax    pow_one,pcr             ; y = 0: 1
                lbsr    float_ldd
                lbra    pow_ret
pow_ynz
                tst     8,s
                lbeq    pow_ret                 ; x = 0: 0 (FAC は x = 0)
                tfr     s,x                     ; y は整数か
                lbsr    float_ldd
                lbsr    float_fix
                tfr     s,x
                lbsr    float_cmpd
                cmpd    #0
                lbne    pow_real
                lda     1,s
                lbmi    pow_bigint              ; 負の整数の指数
                lda     <FAC_EXP
                cmpa    #FLT_BIAS+8
                lbhi    pow_bigint              ; 256 以上
; ---- 255 までの正の整数の指数: x を y − 1 回掛ける ----
                lbsr    float_fixi
                stb     32,s
                leax    8,s
                lbsr    float_ldd               ; 積 = x
pow_iloop
                dec     32,s
                lbeq    pow_ret
                leax    8,s
                lbsr    float_muld
                lbsr    float_rnds              ; 一度ごとに単精度へ丸める
                bra     pow_iloop
; ---- 負の整数と 256 以上の整数の指数: x < 0 なら符号は y の奇偶 ----
pow_bigint
                lda     9,s
                bpl     pow_log                 ; x > 0
                lda     0,s                     ; y の整数部の最下位ビット (仮数の上から E − 129 番目)
                suba    #FLT_BIAS+1
                cmpa    #24
                bhs     pow_abs                 ; 単精度の仮数より下: 偶数
                leax    1,s
pow_bbyte
                cmpa    #8
                blo     pow_bbit
                leax    1,x
                suba    #8
                bra     pow_bbyte
pow_bbit
                ldb     #$80
pow_bmask
                tsta
                beq     pow_btest
                lsrb
                deca
                bra     pow_bmask
pow_btest
                andb    ,x
                beq     pow_abs
                com     34,s                    ; 奇数: 結果は負
                bra     pow_abs
; ---- 整数でない指数 ----
pow_real
                lda     9,s
                bpl     pow_log
                lda     #ERR_ILLFUNC            ; 負の底と整数でない指数
                lbra    err_raise
pow_abs
                lda     9,s
                anda    #$7F
                sta     9,s                     ; |x|
; ---- EXP(y*LOG(|x|)) ----
pow_log
                leax    8,s
                lbsr    float_ldd
                lbsr    float_log
                tfr     s,x
                lbsr    float_muld              ; t = y·log|x|
                lbsr    float_exp               ; t を単精度にしてから e^t
                tst     34,s
                beq     pow_ret
                tst     <FAC_EXP
                beq     pow_ret
                lda     <FAC_SGN
                eora    #FLT_SIGN
                sta     <FAC_SGN
pow_ret
                leas    35,s
                lbra    float_rnds

pow_one         fcb     $81,$00,$00,$00,$00,$00,$00,$00  ; 1

                end
