; RANDOMIZE n
;
; 状態を s = [n の 16 ビット][$2AF1] にして印を書き、float_rnd を正の引数で呼んで 1 歩進める
; (RANDOMIZE n の直後の RND(0) は、この 1 歩進めた状態の値)。引数を省いたときの問いと入力は
; 生成コードが先に行う。
; 入口: D = n (−32768〜32767)
; 出口: なし。A, B, X, Y, CC 破壊。FAC、FAC_GRD、FLT_TMP、WK_TMP 破壊。U 保存
; 持ち越し: なし (最後に float_rnd へ飛ぶ)

                include "ABI.inc"

                section float_randomize
                export  float_randomize
                import  float_rnd

float_randomize
                ldx     #WK_RNDST
                std     ,x
                ldd     #$2AF1
                std     2,x
                ldd     #$524E                  ; 印 (float_rnd と同じ)
                std     4,x
                ldd     #$44A5
                std     6,x
                lda     #FLT_BIAS+1             ; FAC = 1 (正の引数で 1 歩進める)
                sta     <FAC_EXP
                lda     #FLT_SIGN
                sta     <FAC_M
                clr     <FAC_SGN
                lbra    float_rnd

                end
