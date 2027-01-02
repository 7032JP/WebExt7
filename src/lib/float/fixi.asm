; 実数を整数へ 0 方向に切り捨てる (グラフィックの横座標・半径など。飽和付き)
;
; FAC の整数部 (0 方向へ切り捨て) を D に返す。−32768〜32767 に収まらなければ端の値に飽和させて
; C = 1 (収まれば C = 0)。整数部は float_cint と同じく WK_TMP の上位 2 バイトに求める。
; 入口: FAC (単精度・倍精度)
; 出口: D = 整数、C = 飽和したら 1。A, B, CC 破壊。WK_TMP 破壊。X, Y, U、FAC 保存
; 持ち越し: なし (下位ルーチンを呼ばない)

                include "ABI.inc"

                section float_fixi
                export  float_fixi

float_fixi
                lda     <FAC_EXP
                cmpa    #FLT_BIAS+1
                blo     fixi_zero               ; |x| < 1 (0 を含む)
                cmpa    #FLT_BIAS+16
                bhi     fixi_sat                ; |x| >= 65536
                ldd     <FAC_M
                std     <WK_TMP
                lda     #FLT_BIAS+16
                suba    <FAC_EXP                ; 右へずらす量 0〜15
                cmpa    #8
                blo     fixi_bit
                ldb     <WK_TMP
                stb     <WK_TMP+1
                clr     <WK_TMP
                suba    #8
fixi_bit
                tsta
                beq     fixi_int
                lsr     <WK_TMP
                ror     <WK_TMP+1
                deca
                bra     fixi_bit
fixi_int
                ldd     <WK_TMP
                tst     <FAC_SGN
                bmi     fixi_neg
                tsta
                bmi     fixi_sat                ; 32768 以上
                andcc   #$FE
                rts
fixi_neg
                cmpd    #$8000
                bhi     fixi_sat                ; 32769 以上
                coma
                comb
                addd    #1
                andcc   #$FE
                rts
fixi_zero
                ldd     #0
                andcc   #$FE
                rts
fixi_sat
                ldd     #32767
                tst     <FAC_SGN
                bpl     fixi_satret
                ldd     #-32768
fixi_satret
                orcc    #1
                rts

                end
