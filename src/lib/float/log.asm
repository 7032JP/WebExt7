; LOG (自然対数)
;
; float_rnds で引数を単精度にする。x <= 0 は Illegal Function Call (5)。それ以外は次の手順で求める: x = m·2^e (m ∈ [181/256, 181/128))、
; z = (m − 1)/(m + 1)、w = z² とし、log m = 2z·(1 + w/3 + w²/5 + w³/7 + w⁴/9) を Horner 法で求める。
; log x = log m + e·ln2。m + 1、z、w、一段ごとの積と和、e·ln2 はそれぞれ単精度へ丸める。
; 入口: FAC = x
; 出口: FAC (単精度)。A, B, X, Y, CC 破壊。ARG_*、FAC_GRD、FLT_TMP、WK_TMP 破壊。U 保存。x <= 0 は err_raise
; 持ち越し: スタックの一時 0,s = m / m − 1 / z、8,s = m + 1 / w / log m、16,s〜17,s = e、18,s〜19,s = 次の係数の
;   位置。下位ルーチン (A, B, X, Y, CC 破壊、U 保存) をまたいでスタックの値だけを持つ

                include "ABI.inc"

                section float_log
                export  float_log
                import  float_rnds
                import  float_ldi
                import  float_ldd
                import  float_std
                import  float_muld
                import  float_addd
                import  float_subd
                import  float_divd
                import  float_cmpd
                import  err_raise

float_log
                lbsr    float_rnds
                tst     <FAC_EXP
                beq     log_err
                tst     <FAC_SGN
                bpl     log_go
log_err
                lda     #ERR_ILLFUNC
                lbra    err_raise
log_go
                leas    -20,s
                ldb     <FAC_EXP
                subb    #FLT_BIAS
                sex
                std     16,s                    ; e
                lda     #FLT_BIAS
                sta     <FAC_EXP                ; m = 仮数 (0.5 以上 1 未満)
                leax    log_r2,pcr
                lbsr    float_cmpd              ; 181/256 と m の比較
                cmpd    #1
                bne     log_m
                inc     <FAC_EXP                ; m < 181/256: m = 2m、e = e − 1
                ldd     16,s
                subd    #1
                std     16,s
log_m
                tfr     s,x
                lbsr    float_std               ; 0,s = m
                leax    log_one,pcr
                lbsr    float_addd              ; m + 1
                lbsr    float_rnds
                leax    8,s
                lbsr    float_std               ; 8,s = m + 1
                tfr     s,x
                lbsr    float_ldd
                leax    log_one,pcr
                lbsr    float_subd              ; 1 − m
                lda     <FAC_SGN
                eora    #FLT_SIGN
                sta     <FAC_SGN                ; m − 1
                tfr     s,x
                lbsr    float_std               ; 0,s = m − 1
                leax    8,s
                lbsr    float_ldd
                tfr     s,x
                lbsr    float_divd              ; (m − 1)/(m + 1)
                lbsr    float_rnds              ; z
                tfr     s,x
                lbsr    float_std               ; 0,s = z
                tfr     s,x
                lbsr    float_muld
                lbsr    float_rnds              ; w = z²
                leax    8,s
                lbsr    float_std               ; 8,s = w
                leax    log_k,pcr
                lbsr    float_ldd               ; 1/9
                leax    log_k+8,pcr
                stx     18,s
log_loop
                leax    8,s
                lbsr    float_muld
                lbsr    float_rnds              ; 積を単精度へ
                ldx     18,s
                lbsr    float_addd
                lbsr    float_rnds              ; 和を単精度へ
                ldx     18,s
                leax    8,x
                stx     18,s
                leay    log_r2,pcr              ; 係数表の終わり
                pshs    y
                cmpx    ,s++
                bne     log_loop
                tfr     s,x
                lbsr    float_muld
                lbsr    float_rnds
                tst     <FAC_EXP
                beq     log_two
                inc     <FAC_EXP                ; log m = 2 × 積
log_two
                leax    8,s
                lbsr    float_std               ; 8,s = log m
                ldd     16,s
                lbsr    float_ldi
                leax    log_ln2,pcr
                lbsr    float_muld
                lbsr    float_rnds              ; e·ln2
                leax    8,s
                lbsr    float_addd
                leas    20,s
                lbra    float_rnds

log_k           fcb     $7D,$63,$8E,$38,$E3,$8E,$38,$E4  ; 1/9
                fcb     $7E,$12,$49,$24,$92,$49,$24,$92  ; 1/7
                fcb     $7E,$4C,$CC,$CC,$CC,$CC,$CC,$CD  ; 1/5
                fcb     $7F,$2A,$AA,$AA,$AA,$AA,$AA,$AB  ; 1/3
                fcb     $81,$00,$00,$00,$00,$00,$00,$00  ; 1
log_r2          fcb     $80,$35,$00,$00,$00,$00,$00,$00  ; 181/256 = 0.70703125
log_ln2         fcb     $80,$31,$72,$17,$F7,$D1,$CF,$7A  ; ln2 = 0.69314718055994530942
log_one         fcb     $81,$00,$00,$00,$00,$00,$00,$00  ; 1

                end
