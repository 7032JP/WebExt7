; FAC を単精度へ丸める (CSNG、単精度への代入)
;
; FAC の仮数を 24 ビットへ最近接で丸める (FAC_M+3 のビット 7 が 1 なら絶対値を 1 増やす。同点は
; 0 から遠い側)。FAC_M+3〜FAC_M+6 と FAC_GRD は 0 にする。単精度の FAC (下位が 0) は変わらない。
; 7T-BASIC 3.1 の動作に合わせ、E = 255 で丸めの繰り上がりが起きたときと、E < 2 (単精度の最小 2^-127 未満) の
; ときは 0 にする (誤りにしない)。
; 入口: FAC
; 出口: FAC (単精度の値)。A, B, CC 破壊。X, Y, U 保存
; 持ち越し: なし (下位ルーチンを呼ばない)

                include "ABI.inc"

                section float_rnds
                export  float_rnds

float_rnds
                lda     <FAC_EXP
                beq     rnds_zero
                tst     <FAC_M+3
                bpl     rnds_cut
                ldd     <FAC_M+1
                addd    #1
                std     <FAC_M+1
                bcc     rnds_cut
                inc     <FAC_M
                bne     rnds_cut
                lda     #FLT_SIGN               ; 仮数が 1.0 に繰り上がった: 0.1 (2 進) × 2 にする
                sta     <FAC_M
                inc     <FAC_EXP
                beq     rnds_zero               ; E = 255 からの繰り上がりは 0 (7T-BASIC 3.1 の動作)
rnds_cut
                lda     <FAC_EXP
                cmpa    #2
                blo     rnds_zero
                clra
                clrb
                std     <FAC_M+3
                std     <FAC_M+5
                sta     <FAC_GRD
                rts
rnds_zero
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
