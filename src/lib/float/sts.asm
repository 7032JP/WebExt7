; FAC を単精度へ丸めて格納する (単精度の変数への代入)
;
; float_rnds で FAC を単精度へ丸めてから、[X] に [E][S|M1][M2][M3] を書く。値 0 は 4 バイトとも 0。
; 入口: FAC、X = 置き先 4 B
; 出口: [X]、FAC (単精度に丸めた値)。A, B, CC 破壊。X, Y, U 保存
; 持ち越し: X (置き先) を float_rnds (A, B, CC 破壊。X 保存) をまたいで持つ

                include "ABI.inc"

                section float_sts
                export  float_sts
                import  float_rnds

float_sts
                lbsr    float_rnds
                lda     <FAC_EXP
                beq     sts_zero
                sta     ,x
                lda     <FAC_M
                anda    #$7F
                tst     <FAC_SGN
                bpl     sts_pos
                ora     #FLT_SIGN
sts_pos
                sta     1,x
                ldd     <FAC_M+1
                std     2,x
                rts
sts_zero
                clra
                clrb
                std     ,x
                std     2,x
                rts

                end
