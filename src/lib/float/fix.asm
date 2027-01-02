; FIX (0 方向への切り捨て)
;
; FAC の小数部のビット (指数 E のとき仮数の上位 E − 128 ビットより下) を 0 にする。
; |x| < 1 は 0。単精度・倍精度とも同じ手順。
; 入口: FAC
; 出口: FAC。A, B, X, CC 破壊。FLT_TMP 破壊。Y, U 保存
; 持ち越し: なし (下位ルーチンを呼ばない)

                include "ABI.inc"

                section float_fix
                export  float_fix

float_fix
                lda     <FAC_EXP
                beq     fix_ret
                cmpa    #FLT_BIAS+1
                blo     fix_small              ; |x| < 1
                cmpa    #FLT_BIAS+56
                bhs     fix_ret                ; 小数部が無い
                suba    #FLT_BIAS               ; 残すビット数 1〜55
                clr     <FLT_TMP                ; 0 にしたビットの論理和
                ldx     #FAC_M
fix_skip
                cmpa    #8
                blo     fix_part
                leax    1,x
                suba    #8
                bra     fix_skip
fix_part
                sta     <FLT_TMP+1              ; このバイトで残すビット数 0〜7
                clrb                            ; 残すビットのマスク = $FF << (8 − A)
fix_mask
                tsta
                beq     fix_cut
                lsrb
                orb     #$80
                deca
                bra     fix_mask
fix_cut
                pshs    b
                comb
                andb    ,x                      ; 捨てるビット
                orb     <FLT_TMP
                stb     <FLT_TMP
                puls    b
                andb    ,x
                stb     ,x+
fix_clr
                cmpx    #FAC_M+7
                beq     fix_cutdone
                ldb     ,x
                orb     <FLT_TMP
                stb     <FLT_TMP
                clr     ,x+
                bra     fix_clr
fix_cutdone
                clr     <FAC_GRD
fix_ret
                rts
fix_small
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
