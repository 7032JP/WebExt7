; ON ERROR GOTO 0
;
; WK_ONERR を 0 にする。エラー処理の中 (WK_ERRFLAG bit0 = 1) なら、保留中のエラー (WK_ERR / WK_ERL) を
; err_raise_at で表示して停止する (WK_ONERR = 0 なので捕捉されない)。
; 入口: なし / 出口: 処理中でなければ戻る (A, B, CC 破壊。X, Y, U 保存)。処理中は戻らない
; 持ち越し: なし

                include "ABI.inc"

                section err_onerr_off
                export  err_onerr_off
                import  err_raise_at

err_onerr_off
                clra
                clrb
                std     <WK_ONERR               ; トラップ解除
                ldb     <WK_ERRFLAG
                bitb    #1
                beq     oo_ret
                lda     <WK_ERR                 ; 保留中のエラーを発生行で表示して停止
                ldx     <WK_ERL
                lbra    err_raise_at
oo_ret
                rts

                end
