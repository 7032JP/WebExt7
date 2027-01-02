; FAC を倍精度で格納する (倍精度の変数への代入)
;
; [X] に [E][S|M1][M2]…[M7] を書く。FAC は演算のたびに 56 ビットへ丸め済みなので、ここでは丸めない
; (単精度の FAC は下位が 0 なので値を変えずに倍精度になる)。値 0 は 8 バイトとも 0。
; 入口: FAC、X = 置き先 8 B
; 出口: [X]。A, B, CC 破壊。X, Y, U 保存
; 持ち越し: なし (下位ルーチンを呼ばない)

                include "ABI.inc"

                section float_std
                export  float_std

float_std
                lda     <FAC_EXP
                beq     std_zero
                sta     ,x
                lda     <FAC_M
                anda    #$7F
                tst     <FAC_SGN
                bpl     std_pos
                ora     #FLT_SIGN
std_pos
                sta     1,x
                ldd     <FAC_M+1
                std     2,x
                ldd     <FAC_M+3
                std     4,x
                ldd     <FAC_M+5
                std     6,x
                rts
std_zero
                clra
                clrb
                std     ,x
                std     2,x
                std     4,x
                std     6,x
                rts

                end
