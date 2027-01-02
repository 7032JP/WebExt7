; ON ERROR GOTO n
;
; 飛び先の実行時アドレス (コンパイラが `leax l_n,pcr` で求める) を WK_ONERR に置く。
; エラー処理の中でも同じ動作でよい (WK_ERRFLAG は触らないので、処理中のエラーは引き続き捕捉されない)。
; 入口: X = 飛び先の実行時アドレス / 出口: CC 破壊 (stx)。A, B, X, Y, U 保存
; 持ち越し: なし

                include "ABI.inc"

                section err_onerr_set
                export  err_onerr_set

err_onerr_set
                stx     <WK_ONERR
                rts

                end
