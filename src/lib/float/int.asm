; INT (床関数。x を超えない最大の整数)
;
; FAC の小数部のビット (指数 E のとき仮数の上位 E − 128 ビットより下) を 0 にする。
; 負の値で 0 にしたビットに 1 があれば、絶対値に 1 を足す (−2.5 → −3)。足した結果が仮数からあふれたら
; 0.1 (2 進) にして指数を 1 増やす。|x| < 1 は正なら 0、負なら −1。単精度・倍精度とも同じ手順
; (単精度の FAC は下位が 0 なので結果も単精度で表せる)。
; 入口: FAC
; 出口: FAC。A, B, X, CC 破壊。FAC_GRD、FLT_TMP 破壊。Y, U 保存
; 持ち越し: なし (下位ルーチンを呼ばない)

                include "ABI.inc"

                section float_int
                export  float_int

float_int
                lda     <FAC_EXP
                lbeq    int_ret
                cmpa    #FLT_BIAS+1
                lblo    int_small              ; |x| < 1
                cmpa    #FLT_BIAS+56
                lbhs    int_ret                ; 小数部が無い
                suba    #FLT_BIAS               ; 残すビット数 1〜55
                clr     <FLT_TMP                ; 0 にしたビットの論理和
                ldx     #FAC_M
int_skip
                cmpa    #8
                blo     int_part
                leax    1,x
                suba    #8
                bra     int_skip
int_part
                sta     <FLT_TMP+1              ; このバイトで残すビット数 0〜7
                clrb                            ; 残すビットのマスク = $FF << (8 − A)
int_mask
                tsta
                beq     int_cut
                lsrb
                orb     #$80
                deca
                bra     int_mask
int_cut
                pshs    b
                comb
                andb    ,x                      ; 捨てるビット
                orb     <FLT_TMP
                stb     <FLT_TMP
                puls    b
                andb    ,x
                stb     ,x+
int_clr
                cmpx    #FAC_M+7
                beq     int_cutdone
                ldb     ,x
                orb     <FLT_TMP
                stb     <FLT_TMP
                clr     ,x+
                bra     int_clr
int_cutdone
                clr     <FAC_GRD
                tst     <FAC_SGN
                bpl     int_ret
                tst     <FLT_TMP
                beq     int_ret
; 負で端数があった: 整数部の最下位 (残した最後のビット) に 1 を足す
                lda     <FAC_EXP
                suba    #FLT_BIAS+1             ; 最下位ビットの位置 (上から 0 始まり)
                ldx     #FAC_M
int_unit
                cmpa    #8
                blo     int_unitbit
                leax    1,x
                suba    #8
                bra     int_unit
int_unitbit
                ldb     #$80
int_unitsh
                tsta
                beq     int_add
                lsrb
                deca
                bra     int_unitsh
int_add
                addb    ,x
                stb     ,x
                bcc     int_ret
int_carry
                cmpx    #FAC_M
                beq     int_over
                leax    -1,x
                inc     ,x
                beq     int_carry
                bra     int_ret
int_over
                lda     #FLT_SIGN               ; 仮数があふれた: 0.1 (2 進) × 2
                sta     <FAC_M
                inc     <FAC_EXP
int_ret
                rts
int_small
                tst     <FAC_SGN
                bmi     int_m1
                lbra    int_zero
int_m1
                lda     #FLT_BIAS+1             ; −1
                sta     <FAC_EXP
                lda     #FLT_SIGN
                sta     <FAC_M
                clra
                clrb
                std     <FAC_M+1
                std     <FAC_M+3
                std     <FAC_M+5
                sta     <FAC_GRD
                rts
int_zero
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

                end
