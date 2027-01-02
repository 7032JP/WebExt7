; EXP (指数関数)
;
; float_rnds で引数を単精度にする。|x| >= 128 なら、正は Overflow (6)、負は 0。それ以外は次の手順で求める: t = x·log₂e を単精度へ丸め、n = t に最も近い整数 (ちょうど 1/2 は 0 から遠い方)、
; z = (t − n)·ln2 を単精度へ丸め、e^z を 6 次のテイラー展開で Horner 法により求める (一段ごとに積と和を
; 単精度へ丸める)。e^x = 2^n·e^z。
; 指数に n を足してちょうど 256 なら 0、それを超えれば Overflow、1 未満なら 0 (単精度の 2^-127 未満は
; float_rnds が 0 にする)。
; 入口: FAC = x
; 出口: FAC (単精度)。A, B, X, Y, CC 破壊。ARG_*、FAC_GRD、FLT_TMP、WK_TMP 破壊。U 保存。桁あふれは err_raise
; 持ち越し: スタックの一時 0,s = t / z、8,s〜9,s = n、10,s〜11,s = 次の係数の位置。下位ルーチン (A, B, X, Y,
;   CC 破壊、U 保存) をまたいでスタックの値だけを持つ

                include "ABI.inc"

                section float_exp
                export  float_exp
                import  float_rnds
                import  float_cint
                import  float_ldi
                import  float_ldd
                import  float_std
                import  float_muld
                import  float_subd
                import  float_cmpd
                import  float_addd
                import  err_raise

float_exp
                lbsr    float_rnds
                tst     <FAC_EXP
                bne     exp_nz
                leax    exp_one,pcr             ; EXP(0) = 1
                lbra    float_ldd
exp_nz
                lda     <FAC_EXP
                cmpa    #FLT_BIAS+8
                blo     exp_go                  ; |x| < 128
                tst     <FAC_SGN
                lbmi    exp_zero
exp_ovf
                lda     #ERR_OVERFLOW
                lbra    err_raise
exp_go
                leas    -12,s
                leax    exp_log2e,pcr
                lbsr    float_muld              ; x·log₂e
                lbsr    float_rnds              ; t
                tfr     s,x
                lbsr    float_std               ; 0,s = t
                lbsr    float_cint              ; n
                std     8,s
                lbsr    float_ldi
                tfr     s,x
                lbsr    float_subd              ; t − n
                ldd     8,s
                bne     exp_z
                leax    exp_mh,pcr
                lbsr    float_cmpd              ; t がちょうど −1/2 なら n = −1 (1/2 は 0 から遠い方へ)
                cmpd    #0
                bne     exp_z
                lda     <FAC_SGN
                eora    #FLT_SIGN
                sta     <FAC_SGN
                ldd     #-1
                std     8,s
exp_z
                leax    exp_ln2,pcr
                lbsr    float_muld
                lbsr    float_rnds              ; z
                tfr     s,x
                lbsr    float_std               ; 0,s = z
                leax    exp_k,pcr
                lbsr    float_ldd               ; 1/6!
                leax    exp_k+8,pcr
                stx     10,s
exp_loop
                tfr     s,x
                lbsr    float_muld
                lbsr    float_rnds              ; 積を単精度へ
                ldx     10,s
                lbsr    float_addd
                lbsr    float_rnds              ; 和を単精度へ
                ldx     10,s
                leax    8,x
                stx     10,s
                leay    exp_log2e,pcr           ; 係数表の終わり
                pshs    y
                cmpx    ,s++
                bne     exp_loop
                ldb     <FAC_EXP                ; 指数 + n
                clra
                addd    8,s
                leas    12,s
                cmpd    #256
                lbeq    exp_zero                ; 指数がちょうど 256 なら 0
                tsta
                lbne    exp_far
                tstb
                lbeq    exp_zero
                stb     <FAC_EXP
                lbra    float_rnds
exp_far
                lbpl    exp_ovf
exp_zero
                clra
                clrb
                sta     <FAC_EXP
                sta     <FAC_SGN
                std     <FAC_M
                std     <FAC_M+2
                std     <FAC_M+4
                sta     <FAC_M+6
                sta     <FAC_GRD
                rts

exp_k           fcb     $77,$36,$0B,$60,$B6,$0B,$60,$B6  ; 1/6!
                fcb     $7A,$08,$88,$88,$88,$88,$88,$89  ; 1/5!
                fcb     $7C,$2A,$AA,$AA,$AA,$AA,$AA,$AB  ; 1/4!
                fcb     $7E,$2A,$AA,$AA,$AA,$AA,$AA,$AB  ; 1/3!
                fcb     $80,$00,$00,$00,$00,$00,$00,$00  ; 1/2!
                fcb     $81,$00,$00,$00,$00,$00,$00,$00  ; 1/1!
                fcb     $81,$00,$00,$00,$00,$00,$00,$00  ; 1/0!
exp_log2e       fcb     $81,$38,$AA,$3B,$29,$5C,$17,$F1  ; log₂e = 1.4426950408889634074
exp_ln2         fcb     $80,$31,$72,$17,$F7,$D1,$CF,$7A  ; ln2 = 0.69314718055994530942
exp_mh          fcb     $80,$80,$00,$00,$00,$00,$00,$00  ; −1/2
exp_one         fcb     $81,$00,$00,$00,$00,$00,$00,$00  ; 1

                end
