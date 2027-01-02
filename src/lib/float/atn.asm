; ATN (逆正接)
;
; 7T-BASIC 3.1 と同じ手順: y = |x|。y > 1 なら y ← 1/y。y >= √2 − 1 (単精度) なら
; z = (y − 1)/(y + 1) として π/4 + 級数(z) (y = 1 ちょうどは π/4 を 24 ビットに切り捨てた値)、それ以外は
; 級数(y)。級数は float_poly (係数は ±1/(2i+1))。y ← 1/y とした時は π/2 − 値。符号は x の符号。
; π/4、π/2 は仮数 32 ビットの定数で、float_addc で足す。
; 入口: FAC = x
; 出口: FAC (単精度)。A, B, X, Y, CC 破壊。ARG_*、FAC_GRD、FLT_TMP 破壊。U 保存
; 持ち越し: スタックの一時 (下の A_xxx。A_SG = x の符号、A_FL = 1/y にした印、A_Y・A_D = 単精度の途中の値)。
;   下位ルーチン (A, B, X, Y, CC 破壊、U 保存) をまたいでスタックの値だけを持つ

                include "ABI.inc"

                section float_atn
                export  float_atn
                import  float_rnds
                import  float_lds
                import  float_sts
                import  float_adds
                import  float_subs
                import  float_divs
                import  float_addc
                import  float_poly

A_SG            equ     0
A_FL            equ     1
A_Y             equ     2
A_D             equ     6
A_F             equ     10

float_atn
                lbsr    float_rnds
                tst     <FAC_EXP
                bne     atn_go
                rts
atn_go
                leas    -A_F,s
                lda     <FAC_SGN
                sta     A_SG,s
                clr     <FAC_SGN
                clr     A_FL,s
                lda     <FAC_EXP
                cmpa    #FLT_BIAS
                bls     at_le1
                cmpa    #FLT_BIAS+1
                bne     at_gt1
                ldd     <FAC_M
                cmpd    #$8000
                bne     at_gt1
                tst     <FAC_M+2
                beq     at_le1
at_gt1
                inc     A_FL,s
                leax    atn_one,pcr
                lbsr    float_divs              ; 1/y
at_le1
                lda     <FAC_EXP
                cmpa    #FLT_BIAS-1
                blo     at_dir
                bhi     at_z
                ldd     <FAC_M
                cmpd    #$D413
                blo     at_dir
                bhi     at_z
                lda     <FAC_M+2
                cmpa    #$CD
                bhs     at_z
at_dir
                leax    atn_c,pcr
                lbsr    float_poly
                bra     at_fin
at_z
                leax    A_Y,s
                lbsr    float_sts               ; y
                leax    atn_one,pcr
                lbsr    float_adds              ; y + 1
                leax    A_D,s
                lbsr    float_sts
                leax    atn_one,pcr
                lbsr    float_lds
                leax    A_Y,s
                lbsr    float_subs              ; y − 1
                tst     <FAC_EXP
                bne     at_nz
                leax    atn_p4t,pcr             ; y = 1
                lbsr    float_lds
                bra     at_fin
at_nz
                leax    A_Y,s
                lbsr    float_sts
                leax    A_D,s
                lbsr    float_lds
                leax    A_Y,s
                lbsr    float_divs              ; z = (y − 1)/(y + 1)
                leax    atn_c,pcr
                lbsr    float_poly
                leax    atn_pi4,pcr
                lbsr    float_addc
at_fin
                tst     A_FL,s
                beq     at_sg
                lda     <FAC_SGN
                eora    #FLT_SIGN
                sta     <FAC_SGN
                leax    atn_pi2,pcr
                lbsr    float_addc
at_sg
                lda     A_SG,s
                sta     <FAC_SGN
                leas    A_F,s
                rts

; 級数の係数と定数
atn_c           fcb     $7D,$1D,$89,$D9  ; 1/13
                fcb     $7D,$BA,$2E,$8B,$A3  ; −1/11
                fcb     $7D,$63,$8E,$38,$E4  ; 1/9
                fcb     $7E,$92,$49,$24,$92  ; −1/7
                fcb     $7E,$4C,$CC,$CC,$CD  ; 1/5
                fcb     $7F,$AA,$AA,$AA,$AB  ; −1/3
atn_pi4         fcb     $80,$49,$0F,$DA,$A2  ; π/4 (float_addc の形)
atn_pi2         fcb     $81,$49,$0F,$DA,$A2  ; π/2 (float_addc の形)
atn_p4t         fcb     $80,$49,$0F,$DA  ; π/4 を 24 ビットに切り捨てた値
atn_one         fcb     $81,$00,$00,$00  ; 1

                end
