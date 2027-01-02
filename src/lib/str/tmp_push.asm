; 一時ディスクリプタの確保
;
; WK_STRTMP の次のスロット (WK_STRSP 番目) を len=0、ptr=0 にして返し、WK_STRSP を 1 進める。
; STRTMP_MAX (16) を超えると String Formula Too Complex (16)。コンパイラは深さを静的に数えるので
; 通常はここで止まらない。
; 入口: なし / 出口: X = スロット、A, B, CC 破壊。Y, U 保存
; 持ち越し: なし

                include "ABI.inc"

                section str_tmp_push
                export  str_tmp_push
                import  err_raise

str_tmp_push
                ldb     <WK_STRSP
                cmpb    #STRTMP_MAX
                blo     tp_ok
                lda     #ERR_STRCOMPLEX
                lbra    err_raise
tp_ok
                inc     <WK_STRSP
                lda     #3
                mul                             ; D = スロット番号 × 3
                ldx     #WK_STRTMP
                leax    d,x
                clr     ,x
                clr     1,x
                clr     2,x
                rts

                end
